const test = require('node:test');
const assert = require('node:assert/strict');
const goals = require('../lib/goals');

const set = (exerciseId, fields) => ({ exerciseId, weightKg: null, reps: null, durationSecs: null, distanceMeters: null, ...fields });
const bench = (target, qualifier = null) => ({ type: 'exercise', exerciseId: 1, metric: 'weight', target, qualifier, start: null, manual: null });

test('weight goals use the heaviest set, and only sets with enough reps when asked', () => {
  const sets = [set(1, { weightKg: 80, reps: 2 }), set(1, { weightKg: 70, reps: 5 }), set(2, { weightKg: 200, reps: 5 })];
  assert.equal(goals.bestFromSets(bench(100), sets), 80);
  assert.equal(goals.bestFromSets(bench(100, { reps: 5 }), sets), 70);
  assert.equal(goals.bestFromSets(bench(100, { reps: 6 }), sets), null);
});

test('time goals only count runs close to the goal distance, scaled to it', () => {
  const goal = { type: 'exercise', exerciseId: 3, metric: 'time', target: 1500, qualifier: { distance: 5000 } };
  const sets = [
    set(3, { distanceMeters: 3000, durationSecs: 600 }), // too short to count
    set(3, { distanceMeters: 5100, durationSecs: 1530 }), // 1500 s at 5000 m
  ];
  assert.equal(goals.bestFromSets(goal, sets), 1500);
  assert.equal(goals.isComplete(goal, 1500), true);
  assert.equal(goals.isComplete(goal, 1501), false);
});

test('a result logged by hand counts when it beats logged sets', () => {
  const goal = { ...bench(100), manual: 95 };
  assert.equal(goals.currentFor(goal, [set(1, { weightKg: 90, reps: 1 })], {}), 95);
  assert.equal(goals.currentFor({ ...goal, manual: null }, [], {}), null);
});

test('progress runs from the starting result to the target', () => {
  assert.equal(goals.progress({ ...bench(100), start: 60 }, 80), 0.5);
  assert.equal(goals.progress({ ...bench(100), start: 60 }, 50), 0);
  assert.equal(goals.progress({ ...bench(100), start: 60 }, 120), 1);
  assert.equal(goals.progress(bench(100), null), 0);
  // Lower is better for time: 30:00 -> 25:00, now 27:30 is halfway
  const run = { type: 'exercise', metric: 'time', target: 1500, start: 1800 };
  assert.equal(goals.progress(run, 1650), 0.5);
});

test('count goals measure from the baseline', () => {
  const goal = { type: 'workouts', baseline: 10, target: 14 };
  assert.equal(goals.currentFor(goal, [], { workouts: 12, sets: 99 }), 12);
  assert.equal(goals.progress(goal, 12), 0.5);
  assert.equal(goals.isComplete(goal, 13), false);
  assert.equal(goals.isComplete(goal, 14), true);
});

test('describeGoal reads well in either weight unit', () => {
  assert.deepEqual(goals.describeGoal({ ...bench(100, { reps: 5 }), exercise: 'Bench Press', unit: 'km' }, 'kg'),
    { title: 'Bench Press', detail: 'Weight at least 100 kg for 5+ reps' });
  assert.equal(goals.describeGoal({ ...bench(100), exercise: 'Bench Press', unit: 'km' }, 'lb').detail, 'Weight at least 220.5 lb');
  assert.equal(goals.describeGoal({ type: 'exercise', exercise: 'Running', metric: 'time', target: 1500, qualifier: { distance: 5000 }, unit: 'km' }).detail,
    'Time under 25:00 over 5 km');
  assert.deepEqual(goals.describeGoal({ type: 'sets', baseline: 40, target: 140 }), { title: 'Log more sets', detail: '100 more sets' });
});

test('parseGoalInput accepts valid goals and keeps only their fields', () => {
  assert.deepEqual(goals.parseGoalInput({ type: 'workouts', more: 3, deadline: '2027-02-01', extra: 1 }),
    { goal: { type: 'workouts', more: 3, deadline: '2027-02-01' } });
  assert.deepEqual(goals.parseGoalInput({ type: 'exercise', metric: 'weight', target: 100, qualifier: { reps: 5 } }, 'weight_and_reps'),
    { goal: { type: 'exercise', metric: 'weight', target: 100, unit: 'km', qualifier: { reps: 5 }, deadline: null } });
});

test('parseGoalInput rejects bad goals', () => {
  const bad = [
    [{ type: 'prs', more: 1 }],
    [{ type: 'workouts', more: 0 }],
    [{ type: 'workouts', more: 1.5 }],
    [{ type: 'workouts', more: 1, deadline: '2027-02-30' }],
    [{ type: 'exercise', metric: 'nope', target: 1 }],
    [{ type: 'exercise', metric: 'pace', target: 1 }, 'weight_and_reps'],
    [{ type: 'exercise', metric: 'weight', target: -5 }, 'weight_and_reps'],
    [{ type: 'exercise', metric: 'weight', target: '100' }, 'weight_and_reps'],
    [{ type: 'exercise', metric: 'reps', target: 10.5 }, 'reps_only'],
    [{ type: 'exercise', metric: 'time', target: 1500 }, 'distance'],
    [{ type: 'exercise', metric: 'weight', target: 100, qualifier: { distance: 5 } }, 'weight_and_reps'],
    [{ type: 'exercise', metric: 'volume', target: 100, qualifier: { reps: 5 } }, 'weight_and_reps'],
    [{ type: 'exercise', metric: 'distance', target: 100, unit: 'ft' }, 'distance'],
  ];
  for (const [body, tracking] of bad) assert.ok(goals.parseGoalInput(body, tracking).error, JSON.stringify(body));
});
