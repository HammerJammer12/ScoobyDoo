const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;
test('plan schedules repeat plan days on chosen weekdays', { skip: !databaseUrl }, async (t) => {
  // Every run gets an isolated schema; existing application records are untouched.
  const schema = `test_schedules_${crypto.randomBytes(8).toString('hex')}`;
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
       VALUES ('Schedule Squat', 'quadriceps', 'reps_only') RETURNING id`
    );
    const alice = await userClient('alice_schedule');
    const bob = await userClient('bob_schedule');
    const day = (name) => ({ name, exercises: [{ exercise_id: squat.id, sets: 3, rep_min: 5, rep_max: 8 }] });
    const saved = await alice('POST', '/api/recommendations/save', { name: 'Split', days: [day('A'), day('B')] });
    const [a, b] = saved.body.plan.templates.map((x) => x.id);
    // 2026-11-30 is a Monday
    const schedule = (extra) => ({ name: 'Split', templateIds: [a, b], weekdays: [1, 3, 5], startDate: '2026-11-30', weeks: 2, ...extra });

    await t.test('a schedule puts plan days on the calendar in rotation', async () => {
      const created = await alice('POST', '/api/schedules', schedule());
      assert.equal(created.status, 201);
      assert.equal(created.body.schedule.endDate, '2026-12-13');
      const { status, body } = await alice('GET', '/api/schedules/occurrences?from=2026-11-30&to=2026-12-31');
      assert.equal(status, 200);
      assert.deepEqual(body.occurrences.map((o) => `${o.date} ${o.name}`), [
        '2026-11-30 Split - A', '2026-12-02 Split - B', '2026-12-04 Split - A',
        '2026-12-07 Split - B', '2026-12-09 Split - A', '2026-12-11 Split - B',
      ]);
      assert.deepEqual((await bob('GET', '/api/schedules/occurrences?from=2026-11-30&to=2026-12-31')).body.occurrences, []);
    });

    await t.test('a schedule with no end repeats until it is stopped', async () => {
      const { body: { schedule: ongoing } } = await alice('POST', '/api/schedules', schedule({ weekdays: [6], startDate: '2027-01-02', weeks: null }));
      assert.equal(ongoing.endDate, null);
      const far = await alice('GET', '/api/schedules/occurrences?from=2028-01-01&to=2028-01-31');
      assert.equal(far.body.occurrences.length, 5);
      assert.equal((await bob('PATCH', `/api/schedules/${ongoing.id}`, { endDate: '2027-01-09' })).status, 404);
      assert.equal((await alice('PATCH', `/api/schedules/${ongoing.id}`, { endDate: '2026-12-01' })).status, 404);
      const stopped = await alice('PATCH', `/api/schedules/${ongoing.id}`, { endDate: '2027-01-09' });
      assert.equal(stopped.body.schedule.endDate, '2027-01-09');
      assert.deepEqual((await alice('GET', '/api/schedules/occurrences?from=2027-01-01&to=2027-02-28')).body.occurrences.map((o) => o.date),
        ['2027-01-02', '2027-01-09']);
    });

    await t.test('rejects bad schedules and other users\' plan days', async () => {
      for (const bad of [{ templateIds: [] }, { weekdays: [] }, { weekdays: [0] }, { weekdays: [1, 1] }, { startDate: '2026-02-30' },
        { weeks: 0 }, { weeks: 53 }, { name: ' ' }]) {
        assert.equal((await alice('POST', '/api/schedules', schedule(bad))).status, 400, JSON.stringify(bad));
      }
      assert.equal((await bob('POST', '/api/schedules', schedule())).status, 400);
      assert.equal((await alice('GET', '/api/schedules/occurrences?from=2026-01-01&to=2026-12-31')).status, 400);
    });

    await t.test('a single day can be skipped and the skip undone', async () => {
      const { body: { schedule: s } } = await alice('POST', '/api/schedules', schedule({ startDate: '2027-03-01', weeks: 1 }));
      const week = async () => (await alice('GET', '/api/schedules/occurrences?from=2027-03-01&to=2027-03-07')).body.occurrences
        .map((o) => `${o.date} ${o.name}${o.skipped ? ' skipped' : ''}`);
      assert.equal((await alice('PUT', `/api/schedules/${s.id}/skips/2027-03-03`, {})).status, 200);
      // The rotation carries on: Friday is still day A
      assert.deepEqual(await week(), ['2027-03-01 Split - A', '2027-03-03 Split - B skipped', '2027-03-05 Split - A']);
      assert.equal((await alice('PUT', `/api/schedules/${s.id}/skips/2027-03-03`, {})).status, 200); // skipping twice is fine
      assert.equal((await alice('PUT', `/api/schedules/${s.id}/skips/2027-03-02`, {})).status, 400); // a Tuesday
      assert.equal((await alice('PUT', `/api/schedules/${s.id}/skips/2027-02-30`, {})).status, 400);
      assert.equal((await bob('PUT', `/api/schedules/${s.id}/skips/2027-03-05`, {})).status, 404);
      assert.equal((await alice('DELETE', `/api/schedules/${s.id}/skips/2027-03-03`, {})).status, 200);
      assert.deepEqual(await week(), ['2027-03-01 Split - A', '2027-03-03 Split - B', '2027-03-05 Split - A']);
      await alice('DELETE', `/api/schedules/${s.id}`, {});
    });

    await t.test('a schedule can be edited, keeping a custom end date if asked', async () => {
      const { body: { schedule: s } } = await alice('POST', '/api/schedules', schedule({ startDate: '2027-04-05', weeks: 1 }));
      const edited = await alice('PUT', `/api/schedules/${s.id}`,
        schedule({ name: 'Split v2', templateIds: [b, a], weekdays: [2, 4], startDate: '2027-04-06', weeks: 2 }));
      assert.equal(edited.status, 200);
      assert.equal(edited.body.schedule.name, 'Split v2');
      assert.equal(edited.body.schedule.endDate, '2027-04-19');
      const { body } = await alice('GET', '/api/schedules/occurrences?from=2027-04-05&to=2027-04-11');
      assert.deepEqual(body.occurrences.map((o) => `${o.date} ${o.name}`), ['2027-04-06 Split - B', '2027-04-08 Split - A']);

      const kept = await alice('PUT', `/api/schedules/${s.id}`, { ...schedule({ startDate: '2027-04-06' }), weeks: undefined, endDate: '2027-04-10' });
      assert.equal(kept.body.schedule.endDate, '2027-04-10');
      const ongoing = await alice('PUT', `/api/schedules/${s.id}`, { ...schedule({ startDate: '2027-04-06' }), endDate: null });
      assert.equal(ongoing.body.schedule.endDate, null);

      assert.equal((await alice('PUT', `/api/schedules/${s.id}`, { ...schedule(), endDate: '2026-11-01' })).status, 400);
      assert.equal((await alice('PUT', `/api/schedules/${s.id}`, schedule({ weekdays: [] }))).status, 400);
      assert.equal((await bob('PUT', `/api/schedules/${s.id}`, schedule())).status, 400); // not bob's plan days
      const { rows: [bobTemplate] } = await db.pool.query(
        "INSERT INTO workout_templates (user_id, name) SELECT id, 'Bob day' FROM users WHERE username = 'bob_schedule' RETURNING id");
      assert.equal((await bob('PUT', `/api/schedules/${s.id}`, schedule({ templateIds: [bobTemplate.id] }))).status, 404);
      await alice('DELETE', `/api/schedules/${s.id}`, {});
    });

    await t.test('deleting a plan day leaves a rest day, and schedules can be deleted', async () => {
      await alice('DELETE', `/api/templates/${b}`, {});
      const { body } = await alice('GET', '/api/schedules/occurrences?from=2026-11-30&to=2026-12-06');
      assert.deepEqual(body.occurrences.map((o) => o.date), ['2026-11-30', '2026-12-04']);
      const { body: { schedules } } = await alice('GET', '/api/schedules');
      assert.equal(schedules.length, 2);
      for (const s of schedules) assert.equal((await alice('DELETE', `/api/schedules/${s.id}`, {})).status, 200);
      assert.deepEqual((await alice('GET', '/api/schedules')).body.schedules, []);
      assert.equal((await fetch(`${base}/api/schedules`)).status, 401);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
