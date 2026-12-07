const { test } = require('node:test');
const assert = require('node:assert/strict');
const { occurrences, endDateFor, isDate } = require('../lib/schedule');

// 2026-11-30 is a Monday
const base = { templateIds: [1, 2], weekdays: [1, 3, 5], startDate: '2026-11-30', endDate: null };
const list = (s, from, to) => occurrences(s, from, to).map((o) => `${o.date}:${o.templateId}`);

test('plan days rotate in order across the chosen weekdays and carry over into the next week', () => {
  assert.deepEqual(list(base, '2026-11-30', '2026-12-13'), [
    '2026-11-30:1', '2026-12-02:2', '2026-12-04:1',
    '2026-12-07:2', '2026-12-09:1', '2026-12-11:2',
  ]);
});

test('a range far from the start keeps the same rotation', () => {
  const all = list(base, '2026-11-30', '2027-06-30');
  assert.deepEqual(list(base, '2027-03-01', '2027-03-14'), all.filter((o) => o >= '2027-03-01' && o < '2027-03-15'));
});

test('nothing is scheduled before the start or after the end', () => {
  const s = { ...base, startDate: '2026-12-02', endDate: endDateFor('2026-12-02', 1) };
  assert.equal(s.endDate, '2026-12-08');
  assert.deepEqual(list(s, '2026-11-23', '2026-12-31'), ['2026-12-02:1', '2026-12-04:2', '2026-12-07:1']);
  assert.deepEqual(list(s, '2027-01-01', '2027-01-31'), []);
});

test('repeats with no end keep going, and a mid-week start counts from its first training day', () => {
  const s = { templateIds: [7, 8, 9], weekdays: [2, 4], startDate: '2026-12-03', endDate: null };
  assert.deepEqual(list(s, '2026-12-01', '2026-12-10'), ['2026-12-03:7', '2026-12-08:8', '2026-12-10:9']);
  assert.equal(occurrences(s, '2030-01-01', '2030-12-31').length, 105); // 53 Tuesdays + 52 Thursdays
});

test('endDateFor and isDate', () => {
  assert.equal(endDateFor('2026-11-30', 4), '2026-12-27');
  assert.equal(endDateFor('2026-11-30', null), null);
  assert.equal(isDate('2026-02-30'), false);
  assert.equal(isDate('2026-12-01'), true);
});
