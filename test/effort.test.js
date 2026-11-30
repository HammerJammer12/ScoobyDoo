const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;
test('workouts can be rated for effort after they are logged', { skip: !databaseUrl }, async (t) => {
  // Every run gets an isolated schema; existing application records are untouched.
  const schema = `test_effort_${crypto.randomBytes(8).toString('hex')}`;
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
       VALUES ('Effort Squat', 'quadriceps', 'reps_only') RETURNING id`
    );
    const alice = await userClient('alice_effort');
    const bob = await userClient('bob_effort');
    const logWorkout = async (client, name) => (await client('POST', '/api/workouts', {
      name, exercises: [{ exerciseId: squat.id, sets: [{ reps: 5 }] }],
    })).body.id;

    await t.test('a just-saved workout is waiting for a rating, then rating it clears the prompt', async () => {
      assert.equal((await alice('GET', '/api/effort/pending')).body.workout, null);
      const id = await logWorkout(alice, 'Legs');
      const pending = await alice('GET', '/api/effort/pending');
      assert.equal(pending.status, 200);
      assert.equal(pending.body.workout.id, id);
      assert.equal(pending.body.workout.name, 'Legs');

      const rated = await alice('PUT', `/api/effort/${id}`, { effort: 7 });
      assert.equal(rated.status, 200);
      assert.equal(rated.body.workout.effort, 7);
      assert.equal((await alice('GET', '/api/effort/pending')).body.workout, null);
    });

    await t.test('skipping stops the prompt, and old or other users\' workouts are never asked about', async () => {
      const skipped = await logWorkout(alice, 'Skipped');
      assert.equal((await alice('PUT', `/api/effort/${skipped}`, { skip: true })).body.workout.effort_skipped, true);
      assert.equal((await alice('GET', '/api/effort/pending')).body.workout, null);

      const old = await logWorkout(alice, 'Last week');
      await db.pool.query("UPDATE workouts SET completed_at = now() - interval '3 days' WHERE id = $1", [old]);
      assert.equal((await alice('GET', '/api/effort/pending')).body.workout, null);

      await logWorkout(bob, 'Bob day');
      assert.equal((await alice('GET', '/api/effort/pending')).body.workout, null);
    });

    await t.test('rejects bad ratings and other users\' workouts', async () => {
      const id = await logWorkout(alice, 'Push');
      for (const body of [{ effort: 0 }, { effort: 11 }, { effort: 6.5 }, { effort: '7' }, {}]) {
        assert.equal((await alice('PUT', `/api/effort/${id}`, body)).status, 400);
      }
      assert.equal((await alice('PUT', '/api/effort/abc', { effort: 5 })).status, 400);
      assert.equal((await bob('PUT', `/api/effort/${id}`, { effort: 5 })).status, 404);
    });

    await t.test('requires login', async () => {
      assert.equal((await fetch(`${base}/api/effort/pending`)).status, 401);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
