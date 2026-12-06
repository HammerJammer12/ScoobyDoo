// Turns a user's recent workouts into insights: sets per muscle group, neglected groups, leg days per
// week, effort trend and a day-by-day activity grid (for the heat map). Pure: no database access,
// so it is unit tested directly. Dates are local 'YYYY-MM-DD' strings computed by the caller.

// The library's 17 primary muscles, grouped the way people talk about training
const GROUPS = [
  { key: 'chest', label: 'Chest', muscles: ['chest'] },
  { key: 'back', label: 'Back', muscles: ['lats', 'middle back', 'lower back', 'traps'] },
  { key: 'shoulders', label: 'Shoulders', muscles: ['shoulders', 'neck'] },
  { key: 'arms', label: 'Arms', muscles: ['biceps', 'triceps', 'forearms'] },
  { key: 'legs', label: 'Legs', muscles: ['quadriceps', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors'] },
  { key: 'core', label: 'Core', muscles: ['abdominals'] },
];
const GROUP_OF = Object.fromEntries(GROUPS.flatMap((g) => g.muscles.map((m) => [m, g.key])));

const NEGLECT_DAYS = 10; // a group untouched this long is called out
const MIN_WORKOUTS_FOR_NEGLECT = 2; // with fewer, everything would look neglected
const FATIGUE_EFFORT = 8; // recent sessions averaging this or more suggest a lighter day
const RECENT_RATED = 3; // how many rated sessions count as "recent"
const LEG_DAY_SHARE = 1 / 3; // a workout is a leg day when at least this share of its sets are legs

// --- date helpers on 'YYYY-MM-DD' strings (UTC math, so no DST surprises) ---
const toDate = (s) => new Date(`${s}T00:00:00Z`);
const toStr = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return toStr(d); };
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
const mondayOf = (s) => addDays(s, -((toDate(s).getUTCDay() + 6) % 7));

const round1 = (n) => Math.round(n * 10) / 10;
const average = (xs) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

// Sets per group for one workout, from its { muscle: sets } map
function groupSets(muscles) {
  const out = Object.fromEntries(GROUPS.map((g) => [g.key, 0]));
  for (const [muscle, sets] of Object.entries(muscles || {})) {
    const group = GROUP_OF[muscle];
    if (group) out[group] += sets;
  }
  return out;
}

/**
 * @param {Array<{id, name, date: string, effort: number|null, muscles: Object<string, number>}>} workouts
 * @param {{ today: string, weeks?: number }} options  today is the user's local date
 */
function buildInsights(workouts, { today, weeks = 4 }) {
  const from = mondayOf(addDays(today, -7 * (weeks - 1))); // whole weeks, current one included
  const inRange = workouts
    .filter((w) => w.date >= from && w.date <= today)
    .map((w) => {
      const byGroup = groupSets(w.muscles);
      const sets = Object.values(w.muscles || {}).reduce((a, b) => a + b, 0);
      return { ...w, byGroup, sets, legDay: sets > 0 && byGroup.legs / sets >= LEG_DAY_SHARE };
    })
    .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));

  // Muscle groups: volume and how long since each was last trained
  const groups = GROUPS.map((g) => {
    const trained = inRange.filter((w) => w.byGroup[g.key] > 0);
    const last = trained.length ? trained[trained.length - 1].date : null;
    return {
      key: g.key,
      label: g.label,
      sets: inRange.reduce((n, w) => n + w.byGroup[g.key], 0),
      workouts: trained.length,
      lastTrained: last,
      daysSince: last ? daysBetween(last, today) : null,
    };
  });

  const neglected = inRange.length >= MIN_WORKOUTS_FOR_NEGLECT
    ? groups.filter((g) => g.daysSince === null || g.daysSince >= NEGLECT_DAYS)
      .map(({ key, label, daysSince }) => ({ key, label, daysSince }))
    : [];

  // Week by week (Monday start), oldest first
  const weekRows = [];
  for (let i = 0; i < weeks; i++) {
    const start = addDays(from, 7 * i);
    const end = addDays(start, 6);
    const ws = inRange.filter((w) => w.date >= start && w.date <= end);
    weekRows.push({
      start,
      workouts: ws.length,
      legDays: ws.filter((w) => w.legDay).length,
      sets: ws.reduce((n, w) => n + w.sets, 0),
      avgEffort: average(ws.filter((w) => w.effort != null).map((w) => w.effort)),
    });
  }

  // Effort: recent sessions against the ones before them
  const rated = inRange.filter((w) => w.effort != null);
  const recent = rated.slice(-RECENT_RATED);
  const before = rated.slice(-2 * RECENT_RATED, -RECENT_RATED);
  const recentAvg = average(recent.map((w) => w.effort));
  const beforeAvg = average(before.map((w) => w.effort));
  let trend = null;
  if (recentAvg != null && beforeAvg != null) {
    const diff = recentAvg - beforeAvg;
    trend = diff >= 1 ? 'up' : diff <= -1 ? 'down' : 'steady';
  }
  const effort = {
    sessions: rated.map(({ id, name, date, effort: e }) => ({ id, name, date, effort: e })),
    average: average(rated.map((w) => w.effort)),
    recentAvg,
    trend,
    fatigued: recent.length === RECENT_RATED && recentAvg >= FATIGUE_EFFORT,
  };

  // One entry per day in range, for the heat map
  const days = [];
  for (let d = from; d <= today; d = addDays(d, 1)) {
    const ws = inRange.filter((w) => w.date === d);
    days.push({ date: d, workouts: ws.length, sets: ws.reduce((n, w) => n + w.sets, 0) });
  }

  return {
    range: { from, to: today, weeks },
    totals: {
      workouts: inRange.length,
      sets: inRange.reduce((n, w) => n + w.sets, 0),
      activeDays: days.filter((d) => d.workouts > 0).length,
      legDays: inRange.filter((w) => w.legDay).length,
    },
    groups,
    neglected,
    weeks: weekRows,
    effort,
    days,
    notes: buildNotes({ inRange, groups, neglected, weekRows, effort, weeks }),
  };
}

// Short plain-language takeaways, most useful first
function buildNotes({ inRange, groups, neglected, weekRows, effort, weeks }) {
  if (!inRange.length) return [`No workouts logged in the last ${weeks} weeks yet. Log one and check back.`];
  const notes = [];
  if (effort.fatigued) {
    notes.push(`Your last ${RECENT_RATED} sessions averaged ${effort.recentAvg}/10 effort. Consider a lighter day or a rest day.`);
  } else if (effort.trend === 'up') {
    notes.push(`Effort is climbing: your last ${RECENT_RATED} sessions averaged ${effort.recentAvg}/10.`);
  }
  for (const g of neglected) {
    notes.push(g.daysSince === null
      ? `${g.label} hasn't been trained in the last ${weeks} weeks.`
      : `${g.label} last trained ${g.daysSince} days ago.`);
  }
  const fullWeeks = weekRows.slice(0, -1); // the current week is still in progress
  if (fullWeeks.length) {
    const legs = average(fullWeeks.map((w) => w.legDays));
    if (legs < 1) notes.push(`About ${legs} leg days a week recently. Most plans aim for 1-2.`);
  }
  const trainedGroups = groups.filter((g) => g.sets > 0).sort((a, b) => b.sets - a.sets);
  if (trainedGroups.length >= 2) {
    const [top] = trainedGroups;
    const total = trainedGroups.reduce((n, g) => n + g.sets, 0);
    if (top.sets / total >= 0.4) notes.push(`${top.label} is ${Math.round((100 * top.sets) / total)}% of your sets. Spreading volume helps balance.`);
  }
  if (!notes.length) notes.push('Training looks balanced. Keep it up.');
  return notes;
}

module.exports = { buildInsights, GROUPS, mondayOf, addDays };
