const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;
test('plan days can go on the planner calendar and are marked done when started', { skip: !databaseUrl }, async (t) => {
  // Every run gets an isolated schema; existing application records are untouched.
  const schema = `test_plan_days_${crypto.randomBytes(8).toString('hex')}`;
  const admin = new Pool({ connectionString: databaseUrl });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-c search_path=${schema}`);
  process.env.DATABASE_URL = url.toString();
  const db = require('../db');
  const app = require('../server');
  await db.init();
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  // Signs up a user and returns a fetch helper that sends their session cookie
  async function userClient(username) {
    const res = await fetch(`${base}/api/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'password123', confirmPassword: 'password123' }),
    });
    assert.equal(res.status, 201);
    const cookie = res.headers.get('set-cookie').split(';')[0];
    return async (method, path, body) => {
      const r = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: r.status, body: await r.json() };
    };
  }

  try {
    const { rows: [squat] } = await db.pool.query(
      `INSERT INTO exercises (name, primary_muscle, tracking_type)
       VALUES ('Calendar Squat', 'quadriceps', 'reps_only') RETURNING id`
    );
    const alice = await userClient('alice_calendar');
    const bob = await userClient('bob_calendar');
    const saved = await alice('POST', '/api/recommendations/save', {
      name: 'Block',
      days: [{ name: 'Legs', exercises: [{ exercise_id: squat.id, sets: 3, rep_min: 5, rep_max: 8 }] }],
    });
    const legsId = saved.body.plan.templates[0].id;
    const week = (entries) => ({ name: 'Week', type: 'weekly', startDate: '2026-11-30', days: [entries, [], [], [], [], [], []] });
    const legsWorkout = (extra) => ({ name: 'Block - Legs', exercises: [{ exerciseId: squat.id, sets: [{ reps: 8 }] }], ...extra });

    await t.test('calendar days accept the user\'s own plan days alongside saved workouts', async () => {
      const created = await alice('POST', '/api/plans', week([`t${legsId}`]));
      assert.equal(created.status, 201);
      assert.deepEqual((await alice('GET', `/api/plans/${created.body.id}`)).body.plan.days[0], [`t${legsId}`]);
      assert.equal((await bob('POST', '/api/plans', week([`t${legsId}`]))).status, 400);
      for (const bad of ['t', 'tx', 't0', 'x1']) assert.equal((await alice('POST', '/api/plans', week([bad]))).status, 400);
    });

    await t.test('saving a workout started from the calendar records the plan day and date', async () => {
      assert.equal((await alice('POST', '/api/workouts', legsWorkout({ templateId: legsId, plannedFor: '2026-11-30' }))).status, 201);
      assert.equal((await bob('POST', '/api/workouts', legsWorkout({ templateId: legsId }))).status, 400);
      assert.equal((await alice('POST', '/api/workouts', legsWorkout({ plannedFor: '2026-11-30' }))).status, 400);
      assert.equal((await alice('POST', '/api/workouts', legsWorkout({ templateId: legsId, plannedFor: '2026-02-30' }))).status, 400);

      const { status, body } = await alice('GET', '/api/templates/completions?from=2026-11-30&to=2026-12-06');
      assert.equal(status, 200);
      assert.deepEqual(body.completions.map((c) => [c.template_id, c.planned_for]), [[legsId, '2026-11-30']]);
      assert.deepEqual((await bob('GET', '/api/templates/completions?from=2026-11-30&to=2026-12-06')).body.completions, []);
    });

    await t.test('workouts started from My plans count on the day they were completed', async () => {
      assert.equal((await alice('POST', '/api/workouts', legsWorkout({ templateId: legsId }))).status, 201);
      const today = new Date().toISOString().slice(0, 10);
      const { body } = await alice('GET', `/api/templates/completions?from=${today}&to=${today}`);
      assert.ok(body.completions.some((c) => c.template_id === legsId && c.planned_for === null));
    });

    await t.test('validates the completions range', async () => {
      for (const q of ['', '?from=2026-11-30', '?from=2026-11-30&to=nope', '?from=2026-12-06&to=2026-11-30', '?from=2026-01-01&to=2026-06-01']) {
        assert.equal((await alice('GET', `/api/templates/completions${q}`)).status, 400, q);
      }
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
