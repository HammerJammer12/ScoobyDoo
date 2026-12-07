// Repeating plan schedules: a plan's days rotate in order across chosen weekdays from a start date.
// e.g. days [A, B] on Mon/Wed/Fri gives A B A, then B A B the next week, and so on.
// Dates are 'YYYY-MM-DD' strings; weekdays are ISO numbers (1 = Monday ... 7 = Sunday).
const DAY = 86400000;

const toTime = (date) => Date.parse(`${date}T00:00:00Z`);
const toDate = (time) => new Date(time).toISOString().slice(0, 10);
const isoWeekday = (time) => (new Date(time).getUTCDay() + 6) % 7 + 1;

function isDate(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(toTime(v)) && toDate(toTime(v)) === v;
}

// The last day of a schedule that runs for a number of weeks, or null when it repeats until stopped
function endDateFor(startDate, weeks) {
  return weeks ? toDate(toTime(startDate) + (weeks * 7 - 1) * DAY) : null;
}

// How many training days the schedule has from its start up to (not including) a day
function countBefore(startTime, time, weekdays) {
  const days = Math.round((time - startTime) / DAY);
  let count = Math.floor(days / 7) * weekdays.length;
  for (let i = days - (days % 7); i < days; i++) {
    if (weekdays.includes(isoWeekday(startTime + i * DAY))) count++;
  }
  return count;
}

// Every dated plan day the schedule puts between from and to, inclusive
function occurrences(schedule, from, to) {
  const { templateIds, weekdays, startDate, endDate } = schedule;
  if (!templateIds.length || !weekdays.length) return [];
  const start = toTime(startDate);
  const first = Math.max(start, toTime(from));
  const last = Math.min(endDate ? toTime(endDate) : Infinity, toTime(to));
  const result = [];
  let index = first <= last ? countBefore(start, first, weekdays) : 0;
  for (let time = first; time <= last; time += DAY) {
    if (!weekdays.includes(isoWeekday(time))) continue;
    result.push({ date: toDate(time), templateId: templateIds[index % templateIds.length] });
    index++;
  }
  return result;
}

module.exports = { occurrences, endDateFor, isDate, isoWeekday: (date) => isoWeekday(toTime(date)) };
