const test = require('node:test');
const assert = require('node:assert/strict');
const { buildInsights, GROUPS, mondayOf, addDays } = require('../lib/insights');

const TODAY = '2026-11-26'; // a Thursday
let nextId = 1;
const workout = (date, muscles, effort = null, name = 'Session') => ({ id: nextId++, name, date, effort, muscles });

test('date helpers find Mondays and step across months', () => {
  assert.equal(mondayOf('2026-11-26'), '2026-11-23');
  assert.equal(mondayOf('2026-11-23'), '2026-11-23');
  assert.equal(mondayOf('2026-11-01'), '2026-10-26'); // a Sunday belongs to the week before
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
});

test('covers whole weeks and ignores workouts outside the range', () => {
  const out = buildInsights([
    workout('2026-10-01', { chest: 5 }), // too old
    workout('2026-10-26', { chest: 3 }), // first day of the 5th week back: excluded at weeks=4
    workout('2026-11-02', { chest: 4 }),
    workout('2026-11-27', { chest: 2 }), // tomorrow
  ], { today: TODAY, weeks: 4 });
  assert.deepEqual(out.range, { from: '2026-11-02', to: TODAY, weeks: 4 });
  assert.equal(out.totals.workouts, 1);
  assert.equal(out.weeks.length, 4);
  assert.deepEqual(out.weeks.map((w) => w.start), ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23']);
  assert.equal(out.days.length, 25); // Nov 2 through Nov 26
  assert.equal(out.days[0].date, '2026-11-02');
  assert.equal(out.days.at(-1).date, TODAY);
});

test('groups muscles, counts sets, and reports when each group was last trained', () => {
  const out = buildInsights([
    workout('2026-11-20', { quadriceps: 4, hamstrings: 3, abdominals: 2 }),
    workout('2026-11-24', { chest: 4, triceps: 3, shoulders: 3 }),
    workout('2026-11-25', { lats: 4, biceps: 3, 'middle back': 2 }),
  ], { today: TODAY });
  const byKey = Object.fromEntries(out.groups.map((g) => [g.key, g]));
  assert.deepEqual(out.groups.map((g) => g.key), GROUPS.map((g) => g.key));
  assert.equal(byKey.legs.sets, 7);
  assert.equal(byKey.back.sets, 6);
  assert.equal(byKey.arms.sets, 6);
  assert.equal(byKey.arms.workouts, 2);
  assert.equal(byKey.legs.lastTrained, '2026-11-20');
  assert.equal(byKey.legs.daysSince, 6);
  assert.equal(out.totals.sets, 28);
  assert.equal(out.totals.activeDays, 3);
});

test('flags groups not trained for 10 days, but only once there is enough history', () => {
  const history = [
    workout('2026-11-10', { quadriceps: 5 }),
    workout('2026-11-24', { chest: 5 }),
    workout('2026-11-25', { lats: 5, shoulders: 2, biceps: 2, abdominals: 2 }),
  ];
  const out = buildInsights(history, { today: TODAY });
  assert.deepEqual(out.neglected, [{ key: 'legs', label: 'Legs', daysSince: 16 }]);
  assert.ok(out.notes.includes('Legs last trained 16 days ago.'));

  const single = buildInsights([workout('2026-11-25', { chest: 5 })], { today: TODAY });
  assert.deepEqual(single.neglected, []);
});

test('a workout is a leg day when legs make up at least a third of its sets', () => {
  const out = buildInsights([
    workout('2026-11-23', { quadriceps: 3, chest: 6 }), // exactly a third
    workout('2026-11-24', { calves: 2, chest: 6 }), // a quarter: not a leg day
  ], { today: TODAY });
  assert.equal(out.totals.legDays, 1);
  assert.equal(out.weeks.at(-1).legDays, 1);
});

test('reports effort averages, trend, and fatigue from the last three rated sessions', () => {
  const steady = buildInsights([
    workout('2026-11-16', { chest: 3 }, 5),
    workout('2026-11-17', { chest: 3 }, 5),
    workout('2026-11-18', { chest: 3 }, 6),
    workout('2026-11-19', { chest: 3 }, null), // unrated sessions are left out
    workout('2026-11-23', { chest: 3 }, 8),
    workout('2026-11-24', { chest: 3 }, 9),
    workout('2026-11-25', { chest: 3 }, 8),
  ], { today: TODAY });
  assert.equal(steady.effort.sessions.length, 6);
  assert.equal(steady.effort.recentAvg, 8.3);
  assert.equal(steady.effort.trend, 'up');
  assert.equal(steady.effort.fatigued, true);
  assert.match(steady.notes[0], /averaged 8.3\/10 effort/);
  assert.equal(steady.weeks.at(-1).avgEffort, 8.3);
  assert.equal(steady.weeks.at(-2).avgEffort, 5.3);

  const easy = buildInsights([workout('2026-11-24', { chest: 3 }, 4)], { today: TODAY });
  assert.equal(easy.effort.trend, null);
  assert.equal(easy.effort.fatigued, false);
});

test('says so when there is nothing to analyse', () => {
  const out = buildInsights([], { today: TODAY });
  assert.equal(out.totals.workouts, 0);
  assert.deepEqual(out.neglected, []);
  assert.equal(out.effort.average, null);
  assert.match(out.notes[0], /No workouts logged/);
});
