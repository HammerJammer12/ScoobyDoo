const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;
test('saved workouts can be edited by their owner', { skip: !databaseUrl }, async (t) => {
  // Every run gets an isolated schema; existing application records are untouched.
  const schema = `test_edit_workout_${crypto.randomBytes(8).toString('hex')}`;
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
       VALUES ('Edit Squat', 'quadriceps', 'weight_and_reps') RETURNING id`
    );
    const { rows: [plank] } = await db.pool.query(
      `INSERT INTO exercises (name, primary_muscle, tracking_type)
       VALUES ('Edit Plank', 'abdominals', 'duration') RETURNING id`
    );
    const alice = await userClient('alice_edit');
    const bob = await userClient('bob_edit');
    const saved = await alice('POST', '/api/recommendations/save', {
      name: 'Block', days: [{ name: 'Legs', exercises: [{ exercise_id: squat.id, sets: 3, rep_min: 5, rep_max: 8 }] }],
    });
    const legsId = saved.body.plan.templates[0].id;
    const original = {
      name: 'Legs', templateId: legsId, plannedFor: '2026-11-30',
      exercises: [{ exerciseId: squat.id, sets: [{ weightKgs: 100, reps: 5 }, { weightKgs: 100, reps: 5 }] }],
    };
    const { body: { id } } = await alice('POST', '/api/workouts', original);
    const { rows: [before] } = await db.pool.query('SELECT completed_at FROM workouts WHERE id = $1', [id]);

    await t.test('editing replaces the name, exercises and sets', async () => {
      const edited = await alice('PUT', `/api/workouts/${id}`, {
        name: 'Legs and core',
        exercises: [
          { exerciseId: squat.id, sets: [{ weightKgs: 102.5, reps: 5 }] },
          { exerciseId: plank.id, sets: [{ durationSecs: 60 }, { durationSecs: 45 }] },
        ],
      });
      assert.equal(edited.status, 200);
      const { body: { workout } } = await alice('GET', `/api/workouts/${id}`);
      assert.equal(workout.name, 'Legs and core');
      assert.deepEqual(workout.exercises.map((e) => [e.name, e.sets.length]), [['Edit Squat', 1], ['Edit Plank', 2]]);
      assert.equal(Number(workout.exercises[0].sets[0].weightKgs), 102.5);
      assert.deepEqual(workout.exercises[1].sets.map((s) => s.setNumber), [1, 2]);
      const { rows: [{ count }] } = await db.pool.query(
        `SELECT count(*)::int FROM workout_sets ws JOIN workout_exercises we ON we.id = ws.workout_exercise_id
          WHERE we.workout_id = $1`, [id]);
      assert.equal(count, 3, 'old sets are removed');
    });

    await t.test('the logged date, plan day and calendar Done mark stay the same', async () => {
      const { rows: [after] } = await db.pool.query('SELECT completed_at, template_id, planned_for::text FROM workouts WHERE id = $1', [id]);
      assert.equal(after.completed_at.getTime(), before.completed_at.getTime());
      assert.equal(after.template_id, legsId);
      const { body } = await alice('GET', '/api/templates/completions?from=2026-11-30&to=2026-12-06');
      assert.deepEqual(body.completions.map((c) => [c.workout_id, c.planned_for]), [[id, '2026-11-30']]);
    });

    await t.test('effort can be set and cleared while editing', async () => {
      const edit = (effort) => alice('PUT', `/api/workouts/${id}`, { ...original, effort });
      assert.equal((await edit(8)).status, 200);
      assert.equal((await alice('GET', `/api/workouts/${id}`)).body.workout.effort, 8);
      assert.equal((await alice('GET', '/api/effort/pending')).body.workout, null);
      assert.equal((await edit(null)).status, 200);
      assert.equal((await alice('GET', `/api/workouts/${id}`)).body.workout.effort, null);
      for (const bad of [0, 11, 6.5, '7']) assert.equal((await edit(bad)).status, 400);
      // Leaving effort out keeps the current rating
      await edit(6);
      await alice('PUT', `/api/workouts/${id}`, original);
      assert.equal((await alice('GET', `/api/workouts/${id}`)).body.workout.effort, 6);
    });

    await t.test('only the owner can edit, and bad edits change nothing', async () => {
      assert.equal((await bob('PUT', `/api/workouts/${id}`, original)).status, 404);
      assert.equal((await alice('PUT', '/api/workouts/999999', original)).status, 404);
      assert.equal((await alice('PUT', '/api/workouts/abc', original)).status, 400);
      for (const bad of [{ name: '' }, { exercises: [] }, { exercises: [{ exerciseId: squat.id, sets: [{ reps: 5 }] }] },
        { exercises: [{ exerciseId: 999999, sets: [{ reps: 5 }] }] }]) {
        assert.equal((await alice('PUT', `/api/workouts/${id}`, { ...original, ...bad })).status, 400, JSON.stringify(bad));
      }
      const { body: { workout } } = await alice('GET', `/api/workouts/${id}`);
      assert.equal(workout.name, 'Legs');
      assert.equal(workout.exercises[0].sets.length, 2);
      assert.equal((await fetch(`${base}/api/workouts/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(original) })).status, 401);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
