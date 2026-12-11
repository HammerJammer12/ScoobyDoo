const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const databaseUrl = process.env.TEST_DATABASE_URL;
test('goals update from logged workouts and are reported when completed', { skip: !databaseUrl }, async (t) => {
  // Every run gets an isolated schema; existing application records are untouched.
  const schema = `test_goals_${crypto.randomBytes(8).toString('hex')}`;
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
    const { rows: [bench, run] } = await db.pool.query(
      `INSERT INTO exercises (name, primary_muscle, tracking_type)
       VALUES ('Goal Bench Press', 'chest', 'weight_and_reps'), ('Goal Run', 'cardio', 'distance') RETURNING id`
    );
    const alice = await userClient('alice_goals');
    const bob = await userClient('bob_goals');
    const save = async (client, exercises) => {
      const res = await client('POST', '/api/workouts', { name: 'Session', exercises });
      assert.equal(res.status, 201);
      return res.body;
    };

    await save(alice, [{ exerciseId: bench.id, sets: [{ weightKgs: 60, reps: 5 }] }]);

    await t.test('rejects goals that are invalid or already reached', async () => {
      const already = await alice('POST', '/api/goals', { type: 'exercise', exerciseId: bench.id, metric: 'weight', target: 50 });
      assert.equal(already.status, 409);
      assert.equal((await alice('POST', '/api/goals', { type: 'exercise', exerciseId: bench.id, metric: 'pace', target: 1 })).status, 400);
      assert.equal((await alice('POST', '/api/goals', { type: 'exercise', exercise: 'Not A Real Lift', metric: 'weight', target: 1 })).status, 400);
      assert.equal((await alice('POST', '/api/goals', { type: 'workouts', more: 0 })).status, 400);
    });

    let benchGoal;
    let workoutsGoal;
    await t.test('creates goals measured from where the user is now', async () => {
      const res = await alice('POST', '/api/goals', {
        type: 'exercise', exercise: 'goal bench press', metric: 'weight', target: 70, qualifier: { reps: 5 },
      });
      assert.equal(res.status, 201);
      benchGoal = res.body.goal;
      assert.equal(benchGoal.exerciseId, bench.id);
      assert.equal(benchGoal.start, 60);
      assert.equal(benchGoal.progress, 0);

      workoutsGoal = (await alice('POST', '/api/goals', { type: 'workouts', more: 2 })).body.goal;
      assert.equal(workoutsGoal.baseline, 1);
      assert.equal(workoutsGoal.target, 3);

      const timeGoal = await alice('POST', '/api/goals', {
        type: 'exercise', exerciseId: run.id, metric: 'time', target: 1500, qualifier: { distance: 5000 },
      });
      assert.equal(timeGoal.status, 201);
    });

    await t.test('saving a workout updates progress and reports completed goals', async () => {
      // 70 kg for only 3 reps does not meet "70 kg for 5+ reps"
      const first = await save(alice, [{ exerciseId: bench.id, sets: [{ weightKgs: 70, reps: 3 }] }]);
      assert.deepEqual(first.completedGoals, []);
      const { goals } = (await alice('GET', '/api/goals')).body;
      assert.equal(goals.find((g) => g.id === workoutsGoal.id).progress, 0.5);

      const second = await save(alice, [
        { exerciseId: bench.id, sets: [{ weightKgs: 72.5, reps: 5 }] },
        { exerciseId: run.id, sets: [{ distanceMeters: 5000, durationSecs: 1490 }] },
      ]);
      assert.deepEqual(second.completedGoals.map((g) => g.title).sort(), ['Goal Bench Press', 'Goal Run', 'Save more workouts']);

      // The workout details page asks which goals that workout completed
      const byWorkout = (await alice('GET', `/api/goals?workout=${second.id}`)).body.goals;
      assert.equal(byWorkout.length, 3);
      assert.ok(byWorkout.every((g) => g.completedWorkoutId === second.id && g.completedAt));

      // Goals complete once
      const third = await save(alice, [{ exerciseId: bench.id, sets: [{ weightKgs: 80, reps: 5 }] }]);
      assert.deepEqual(third.completedGoals, []);
    });

    await t.test('results logged by hand count toward a goal', async () => {
      const goal = (await alice('POST', '/api/goals', { type: 'exercise', exerciseId: bench.id, metric: 'reps', target: 20 })).body.goal;
      const low = await alice('POST', `/api/goals/${goal.id}/results`, { value: 12 });
      assert.equal(low.status, 200);
      assert.equal(low.body.goal.completedAt, null);
      assert.equal((await alice('POST', `/api/goals/${goal.id}/results`, { value: 12.5 })).status, 400);
      const done = await alice('POST', `/api/goals/${goal.id}/results`, { value: 20 });
      assert.ok(done.body.goal.completedAt);
      assert.equal(done.body.goal.completedWorkoutId, null);
    });

    await t.test('goals are private to their owner', async () => {
      assert.deepEqual((await bob('GET', '/api/goals')).body.goals, []);
      assert.equal((await bob('DELETE', `/api/goals/${benchGoal.id}`, {})).status, 404);
      assert.equal((await bob('POST', `/api/goals/${benchGoal.id}/results`, { value: 100 })).status, 404);
      // Bob's workouts never complete Alice's goals
      const aliceGoal = (await alice('POST', '/api/goals', { type: 'sets', more: 1 })).body.goal;
      await save(bob, [{ exerciseId: bench.id, sets: [{ weightKgs: 20, reps: 5 }] }]);
      const mine = (await alice('GET', '/api/goals')).body.goals.find((g) => g.id === aliceGoal.id);
      assert.equal(mine.completedAt, null);
      assert.equal((await alice('DELETE', `/api/goals/${aliceGoal.id}`, {})).status, 200);
    });

    await t.test('achievements list personal records and the ones a workout beat', async () => {
      const { body } = await alice('GET', '/api/achievements');
      const heaviest = body.records.find((r) => r.exerciseId === bench.id && r.type === 'max_weight');
      assert.equal(heaviest.value, 80);
      assert.equal(heaviest.previous, 72.5);
      assert.equal(body.totals.records, body.records.length);
      assert.ok(body.totals.goals_completed >= 3);
      const prWorkout = (await save(alice, [{ exerciseId: bench.id, sets: [{ weightKgs: 85, reps: 1 }] }])).id;
      const beaten = (await alice('GET', `/api/achievements?workout=${prWorkout}`)).body.records;
      // 85 kg x 1 is the heaviest bench yet, but its estimated 1RM (85) is below 80 kg x 5 (93.3)
      assert.deepEqual(beaten.map((r) => r.type).sort(), ['max_weight']);
      assert.match(beaten.find((r) => r.type === 'max_weight').text, /up from/);
      assert.deepEqual((await bob('GET', `/api/achievements?workout=${prWorkout}`)).body.records, []);
    });

    await t.test('requires login', async () => {
      assert.equal((await fetch(`${base}/api/achievements`)).status, 401);
      assert.equal((await fetch(`${base}/api/goals`)).status, 401);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
