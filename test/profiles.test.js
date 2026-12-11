const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;
test('profiles show activity and posts to the user and their friends', { skip: !databaseUrl }, async (t) => {
  // Every run gets an isolated schema; existing application records are untouched.
  const schema = `test_profiles_${crypto.randomBytes(8).toString('hex')}`;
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
      "INSERT INTO exercises (name, primary_muscle, tracking_type) VALUES ('Profile Squat', 'quadriceps', 'reps_only') RETURNING id"
    );
    const alice = await userClient('alice_profile');
    const bob = await userClient('bob_profile');
    const carol = await userClient('carol_profile');

    // Everyone starts as friends; make Carol a stranger to Alice
    await db.pool.query(
      `DELETE FROM friendships WHERE user_id IN (SELECT id FROM users WHERE username IN ('alice_profile', 'carol_profile'))
          AND friend_id IN (SELECT id FROM users WHERE username IN ('alice_profile', 'carol_profile'))`
    );

    const { body: { id } } = await bob('POST', '/api/workouts', {
      name: 'Bob legs', exercises: [{ exerciseId: squat.id, sets: [{ reps: 5 }, { reps: 5 }, { reps: 5 }] }],
    });
    await bob('PUT', `/api/effort/${id}`, { effort: 9 });
    await bob('POST', '/api/posts', { content: 'Leg day done' });
    await alice('POST', '/api/posts', { content: 'Alice was here' });

    await t.test('a friend sees 12 weeks of activity and only that user\'s posts', async () => {
      const { status, body } = await alice('GET', '/api/profiles/BOB_profile?tz=America/New_York');
      assert.equal(status, 200);
      assert.equal(body.profile.username, 'bob_profile');
      assert.equal(body.profile.isMe, false);
      assert.equal(body.stats.range.weeks, 12);
      assert.equal(body.stats.totals.workouts, 1);
      assert.equal(body.stats.totals.sets, 3);
      assert.equal(body.stats.groups.find((g) => g.key === 'legs').sets, 3);
      assert.equal(body.stats.days.reduce((n, d) => n + d.sets, 0), 3);
      assert.equal(body.stats.effort, undefined); // effort stays private
      assert.deepEqual(body.posts.map((p) => p.content), ['Leg day done']);
    });

    await t.test('the owner sees their own profile', async () => {
      const { status, body } = await alice('GET', '/api/profiles/alice_profile');
      assert.equal(status, 200);
      assert.equal(body.profile.isMe, true);
      assert.deepEqual(body.posts.map((p) => p.content), ['Alice was here']);
    });

    await t.test('strangers and unknown users get the same 404', async () => {
      const stranger = await alice('GET', '/api/profiles/carol_profile');
      const missing = await alice('GET', '/api/profiles/nobody_here');
      assert.equal(stranger.status, 404);
      assert.deepEqual(stranger.body, missing.body);
      assert.equal((await carol('GET', '/api/profiles/alice_profile')).status, 404);
    });

    await t.test('validates the time zone and requires login', async () => {
      assert.equal((await alice('GET', '/api/profiles/bob_profile?tz=Not/AZone')).status, 400);
      assert.equal((await fetch(`${base}/api/profiles/bob_profile`)).status, 401);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
