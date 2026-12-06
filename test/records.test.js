const test = require('node:test');
const assert = require('node:assert/strict');
const { computeRecords, estimateOneRepMax, newestFirst } = require('../lib/records');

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
