const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;
test('insights summarise the signed-in user\'s recent workouts', { skip: !databaseUrl }, async (t) => {
  // Every run gets an isolated schema; existing application records are untouched.
  const schema = `test_insights_${crypto.randomBytes(8).toString('hex')}`;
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
    const { rows: [squat, bench] } = await db.pool.query(
      `INSERT INTO exercises (name, primary_muscle, tracking_type) VALUES
         ('Insights Squat', 'quadriceps', 'reps_only'), ('Insights Bench', 'chest', 'reps_only')
       RETURNING id`
    );
    const alice = await userClient('alice_insights');
    const bob = await userClient('bob_insights');
    const logWorkout = async (client, name, exerciseId, sets, daysAgo) => {
      const { body: { id } } = await client('POST', '/api/workouts', {
        name, exercises: [{ exerciseId, sets: Array.from({ length: sets }, () => ({ reps: 5 })) }],
      });
      await db.pool.query("UPDATE workouts SET completed_at = now() - make_interval(days => $2) WHERE id = $1", [id, daysAgo]);
      return id;
    };

    await t.test('counts sets per muscle group, effort, and days for the heat map', async () => {
      const legs = await logWorkout(alice, 'Legs', squat.id, 4, 1);
      await logWorkout(alice, 'Chest', bench.id, 3, 0);
      await logWorkout(alice, 'Old legs', squat.id, 5, 120); // outside every window
      await logWorkout(bob, 'Bob chest', bench.id, 9, 0);
      await alice('PUT', `/api/effort/${legs}`, { effort: 6 });

      const { status, body: { insights } } = await alice('GET', '/api/insights?weeks=4&tz=America/New_York');
      assert.equal(status, 200);
      assert.equal(insights.range.weeks, 4);
      assert.equal(insights.totals.workouts, 2);
      assert.equal(insights.totals.sets, 7);
      const byKey = Object.fromEntries(insights.groups.map((g) => [g.key, g.sets]));
      assert.equal(byKey.legs, 4);
      assert.equal(byKey.chest, 3);
      assert.deepEqual(insights.effort.sessions.map((s) => [s.name, s.effort]), [['Legs', 6]]);
      assert.equal(insights.days.reduce((n, d) => n + d.sets, 0), 7);
      assert.ok(Array.isArray(insights.notes) && insights.notes.length > 0);
    });

    await t.test('validates weeks and time zone, and requires login', async () => {
      assert.equal((await alice('GET', '/api/insights')).status, 200);
      assert.equal((await alice('GET', '/api/insights?weeks=12')).status, 200);
      assert.equal((await alice('GET', '/api/insights?weeks=5')).status, 400);
      assert.equal((await alice('GET', '/api/insights?tz=Not/AZone')).status, 400);
      assert.equal((await alice('GET', "/api/insights?tz=UTC';--")).status, 400);
      assert.equal((await fetch(`${base}/api/insights`)).status, 401);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
