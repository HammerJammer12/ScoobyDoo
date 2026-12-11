const test = require('node:test');
const assert = require('node:assert/strict');
const { computeRecords, estimateOneRepMax, newestFirst, backfillRecords } = require('../lib/records');
const crypto = require('node:crypto');
const { Pool } = require('pg');


const row = (workoutId, exerciseId, trackingType, fields) => ({
  workout_id: workoutId, workout_name: `W${workoutId}`, completed_at: null,
  exercise_id: exerciseId, exercise_name: `Ex${exerciseId}`, tracking_type: trackingType,
  weight_kgs: null, reps: null, duration_secs: null, distance_meters: null, ...fields,
});
const find = (records, exerciseId, type) => records.find((r) => r.exerciseId === exerciseId && r.type === type);

test('weight records track heaviest, most reps, best set volume and estimated 1RM', () => {
  const records = computeRecords([
    row(1, 1, 'weight_and_reps', { weight_kgs: '60.000', reps: 10 }),
    row(1, 1, 'weight_and_reps', { weight_kgs: 80, reps: 3 }),
  ]);
  assert.equal(find(records, 1, 'max_weight').value, 80);
  assert.equal(find(records, 1, 'max_reps').value, 10);
  assert.equal(find(records, 1, 'max_set_volume').value, 600);
  assert.equal(find(records, 1, 'max_est_1rm').value, 88); // 80 kg x 3 beats 60 kg x 10 (80)
  assert.equal(estimateOneRepMax(100, 5), 116.7);
  assert.equal(estimateOneRepMax(100, 1), 100);
  assert.ok(records.every((r) => r.previous === null && r.workoutId === 1));
});

test('a record keeps the workout that set it and the best it beat', () => {
  const records = computeRecords([
    row(1, 1, 'weight_and_reps', { weight_kgs: 80, reps: 5 }),
    row(2, 1, 'weight_and_reps', { weight_kgs: 85, reps: 5 }),
    row(2, 1, 'weight_and_reps', { weight_kgs: 90, reps: 1 }),
    row(3, 1, 'weight_and_reps', { weight_kgs: 90, reps: 1 }), // a tie is not a new record
  ]);
  const heaviest = find(records, 1, 'max_weight');
  assert.equal(heaviest.value, 90);
  assert.equal(heaviest.workoutId, 2);
  assert.equal(heaviest.previous, 80);
});

test('cardio and timed exercises get distance, pace and duration records', () => {
  const records = computeRecords([
    row(1, 2, 'distance', { distance_meters: 5000, duration_secs: 1500 }),
    row(2, 2, 'distance', { distance_meters: 3000, duration_secs: 840 }),
    row(2, 3, 'duration', { duration_secs: 90 }),
    row(2, 4, 'reps_only', { reps: 15 }),
  ]);
  assert.equal(find(records, 2, 'longest_distance').value, 5000);
  const pace = find(records, 2, 'best_pace');
  assert.equal(pace.value, 0.28); // lower is better: 840 s / 3000 m beats 0.3
  assert.equal(pace.previous, 0.3);
  assert.equal(pace.goalMetric, 'pace');
  assert.equal(find(records, 3, 'longest_duration').value, 90);
  assert.equal(find(records, 4, 'max_reps').value, 15);
  assert.equal(find(records, 4, 'max_weight'), undefined);
  assert.deepEqual(newestFirst(records).map((r) => r.workoutId).slice(0, 1), [2]);
});

const databaseUrl = process.env.TEST_DATABASE_URL;
test('personal records follow saved and edited workouts', { skip: !databaseUrl }, async (t) => {
  // Every run gets an isolated schema; existing application records are untouched.
  const schema = `test_records_${crypto.randomBytes(8).toString('hex')}`;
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
    const exercise = async (name, type) => (await db.pool.query(
      `INSERT INTO exercises (name, primary_muscle, tracking_type) VALUES ($1, 'chest', $2) RETURNING id`,
      [name, type])).rows[0].id;
    const bench = await exercise('Records Bench', 'weight_and_reps');
    const pushup = await exercise('Records Push-up', 'reps_only');
    const plank = await exercise('Records Plank', 'duration');
    const alice = await userClient('alice_records');
    const bob = await userClient('bob_records');

    const lift = (...sets) => ({ exerciseId: bench, sets: sets.map(([weightKgs, reps]) => ({ weightKgs, reps })) });
    const save = async (who, exercises) => {
      const res = await who('POST', '/api/workouts', { name: 'Session', exercises });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.id;
    };
    // { 'max_weight': [100, 105], ... } for one user, oldest first
    const records = async (username) => {
      const { rows } = await db.pool.query(`
        SELECT record_type, value FROM personal_records pr JOIN users u ON u.id = pr.user_id
         WHERE u.username = $1 ORDER BY pr.record_type, pr.set_id`, [username]);
      const out = {};
      for (const r of rows) (out[r.record_type] ??= []).push(r.value);
      return out;
    };

    let first; let second;
    await t.test('the first workout is a baseline, a better one sets records', async () => {
      first = await save(alice, [lift([100, 5], [100, 5]), { exerciseId: plank, sets: [{ durationSecs: 60 }] }]);
      assert.deepEqual(await records('alice_records'), {});

      // 105×4: weight and estimated 1RM (119 > 116.667) go up, volume (420 < 500) does not; timed sets never count
      second = await save(alice, [lift([105, 4]), { exerciseId: plank, sets: [{ durationSecs: 90 }] }]);
      assert.deepEqual(await records('alice_records'), { max_est_1rm: [119], max_weight: [105] });

      // Matching a best is not a new record; only one record per type per workout
      await save(alice, [lift([105, 3], [80, 8], [80, 8])]);
      assert.deepEqual(await records('alice_records'), { max_est_1rm: [119], max_weight: [105], max_set_volume: [640] });
    });

    await t.test('reps-only exercises track most reps; other users are separate', async () => {
      await save(alice, [{ exerciseId: pushup, sets: [{ reps: 20 }] }]);
      await save(alice, [{ exerciseId: pushup, sets: [{ reps: 25 }, { reps: 22 }] }]);
      assert.deepEqual((await records('alice_records')).max_reps, [25]);

      await save(bob, [lift([200, 1])]);
      await save(bob, [lift([60, 3])]);
      assert.deepEqual(await records('bob_records'), {});
      assert.equal((await records('alice_records')).max_weight.length, 1);
    });

    await t.test('editing a workout rebuilds the records it affects', async () => {
      // Lowering the record lift removes its records; the next workout's 105 kg now beats the 100 kg baseline
      await alice('PUT', `/api/workouts/${second}`, { name: 'Session', exercises: [lift([90, 3])] });
      assert.deepEqual(await records('alice_records'), { max_weight: [105], max_set_volume: [640], max_reps: [25] });

      // Raising the earlier baseline means no later workout beats it
      await alice('PUT', `/api/workouts/${first}`, { name: 'Session', exercises: [lift([110, 10])] });
      assert.deepEqual(await records('alice_records'), { max_reps: [25] });

      // Removing an exercise from a workout drops it from the comparison
      await alice('PUT', `/api/workouts/${first}`, { name: 'Session', exercises: [{ exerciseId: pushup, sets: [{ reps: 5 }] }] });
      assert.deepEqual(await records('alice_records'),
        { max_est_1rm: [115.5], max_weight: [105], max_set_volume: [640], max_reps: [20, 25] });
    });

    await t.test('the dashboard and workout page show them', async () => {
      const { body } = await alice('GET', '/api/dashboard');
      const count = Object.values(await records('alice_records')).flat().length;
      assert.equal(body.summary.personal_records, count);
      assert.ok(body.recentAchievements.length > 0);
      assert.ok(body.recentAchievements.every((r) => r.exercise_name.startsWith('Records')));
      // Third workout: 105×3 holds weight and 1RM, the first 80×8 holds volume (ties go to the earlier set)
      const { rows: [{ id }] } = await db.pool.query(`
        SELECT w.id FROM workouts w JOIN users u ON u.id = w.user_id
         WHERE u.username = 'alice_records' ORDER BY w.id OFFSET 2 LIMIT 1`);
      const { body: { workout } } = await alice('GET', `/api/workouts/${id}`);
      assert.deepEqual(workout.exercises[0].sets.map((set) => set.records ?? []),
        [['max_est_1rm', 'max_weight'], ['max_set_volume'], []]);
    });

    await t.test('the startup backfill rebuilds the same records once', async () => {
      const before = await db.pool.query('SELECT user_id, set_id, record_type, value FROM personal_records ORDER BY 1, 2, 3');
      await db.pool.query('DELETE FROM personal_records');
      await backfillRecords(db.pool);
      const after = await db.pool.query('SELECT user_id, set_id, record_type, value FROM personal_records ORDER BY 1, 2, 3');
      assert.deepEqual(after.rows, before.rows);
      await backfillRecords(db.pool); // not empty now, so nothing is added
      assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM personal_records')).rows[0].n, before.rows.length);
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
