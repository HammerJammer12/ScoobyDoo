// Goal maths with no database access, shared by db.js (progress, completion) and routes/goals.js (validation).
//
// Every value is stored in a base unit so goals never depend on display settings:
//   weight kg, distance metres, duration seconds, pace seconds per metre, speed metres per second.
// The browser converts what the user types (lb, km, "25:00") into these before sending.

const { formatWeight } = require('../public/units');

// better: which direction is an improvement. qualifier: optional extra condition that makes a result comparable.
const METRICS = {
  weight:   { label: 'Weight',          kind: 'weight',   better: 'higher', qualifier: 'reps' },
  reps:     { label: 'Reps',            kind: 'count',    better: 'higher', qualifier: 'weight' },
  volume:   { label: 'Set volume',      kind: 'weight',   better: 'higher' },
  distance: { label: 'Distance',        kind: 'distance', better: 'higher' },
  duration: { label: 'Duration / hold', kind: 'duration', better: 'higher' },
  time:     { label: 'Time',            kind: 'duration', better: 'lower', qualifier: 'distance', qualifierRequired: true },
  pace:     { label: 'Pace',            kind: 'pace',     better: 'lower', qualifier: 'distance' },
  speed:    { label: 'Speed',           kind: 'speed',    better: 'higher', qualifier: 'distance' },
};

// Which metrics make sense for each exercises.tracking_type.
const TRACKING_METRICS = {
  weight_and_reps: ['weight', 'reps', 'volume'],
  reps_only: ['reps'],
  duration: ['duration'],
  distance: ['distance', 'time', 'pace', 'speed'],
};

// Goals that count things across all workouts rather than one exercise.
const COUNT_GOALS = {
  workouts: { noun: 'workouts', label: 'Save more workouts' },
  sets: { noun: 'sets', label: 'Log more sets' },
};

const DIST_UNITS = { m: 1, km: 1000, mi: 1609.344 };
const MAX_TARGET = 1e7;

const better = (metric, a, b) => (METRICS[metric].better === 'higher' ? a > b : a < b);
const bestOf = (metric, values) => (values.length ? values.reduce((best, v) => (better(metric, v, best) ? v : best)) : null);

function isMet(metric, current, target) {
  if (current == null) return false;
  return METRICS[metric].better === 'higher' ? current >= target : current <= target;
}

// Accepts snake_case rows from SQL or the logger's camelCase keys.
function normalizeSet(raw) {
  const num = (...keys) => {
    for (const key of keys) if (raw[key] != null && raw[key] !== '') return Number(raw[key]);
    return null;
  };
  return {
    exerciseId: num('exercise_id', 'exerciseId'),
    weightKg: num('weight_kgs', 'weightKgs'),
    reps: num('reps'),
    durationSecs: num('duration_secs', 'durationSecs'),
    distanceMeters: num('distance_meters', 'distanceMeters'),
  };
}

// Best result for an exercise goal across logged sets, or null when no set counts.
// Conditions: weight goals can need N+ reps, rep goals can need a minimum weight, and distance-based
// time/pace/speed goals only count sets within -2%/+5% of the goal distance (time is scaled to exactly
// that distance at the same average pace).
function bestFromSets(goal, sets) {
  const q = goal.qualifier || {};
  const nearGoalDistance = (d) => d >= q.distance * 0.98 && d <= q.distance * 1.05;
  const values = [];
  for (const s of sets) {
    if (goal.exerciseId == null || s.exerciseId !== goal.exerciseId) continue;
    let v = null;
    switch (goal.metric) {
      case 'weight': if (s.weightKg > 0 && (!q.reps || s.reps >= q.reps)) v = s.weightKg; break;
      case 'reps': if (s.reps > 0 && (!q.weight || s.weightKg >= q.weight - 0.01)) v = s.reps; break;
      case 'volume': if (s.weightKg > 0 && s.reps > 0) v = s.weightKg * s.reps; break;
      case 'duration': if (s.durationSecs > 0) v = s.durationSecs; break;
      case 'distance': if (s.distanceMeters > 0) v = s.distanceMeters; break;
      case 'time':
        if (q.distance && s.distanceMeters > 0 && s.durationSecs > 0 && nearGoalDistance(s.distanceMeters)) {
          v = s.durationSecs * (q.distance / s.distanceMeters);
        }
        break;
      case 'pace':
        if (s.distanceMeters > 0 && s.durationSecs > 0 && (!q.distance || nearGoalDistance(s.distanceMeters))) v = s.durationSecs / s.distanceMeters;
        break;
      case 'speed':
        if (s.distanceMeters > 0 && s.durationSecs > 0 && (!q.distance || nearGoalDistance(s.distanceMeters))) v = s.distanceMeters / s.durationSecs;
        break;
      default: break;
    }
    if (v !== null && Number.isFinite(v)) values.push(v);
  }
  return bestOf(goal.metric, values);
}

// Current result for a goal. counts: { workouts, sets } for the user right now.
function currentFor(goal, sets, counts) {
  if (goal.type !== 'exercise') return counts[goal.type] ?? 0;
  const fromSets = bestFromSets(goal, sets);
  return bestOf(goal.metric, [goal.manual, fromSets].filter((v) => v != null));
}

function isComplete(goal, current) {
  if (goal.type !== 'exercise') return current >= goal.target;
  return isMet(goal.metric, current, goal.target);
}

// Fraction of the way to the target, 0..1. Exercise goals measure from where you were when the goal was
// set; count goals from the baseline count.
function progress(goal, current) {
  if (goal.type !== 'exercise') {
    const needed = goal.target - goal.baseline;
    return needed > 0 ? Math.max(0, Math.min(1, (current - goal.baseline) / needed)) : 1;
  }
  if (current == null) return 0;
  if (isMet(goal.metric, current, goal.target)) return 1;
  const higher = METRICS[goal.metric].better === 'higher';
  const { start, target } = goal;
  const pct = start != null && start !== target
    ? (current - start) / (target - start)
    : (higher ? current / target : target / current);
  return Math.max(0, Math.min(1, pct));
}

// ---------- text, for the end-of-workout banner ----------
const fmtNumber = (n) => String(Number(n.toFixed(2)));
function formatDuration(total) {
  const s = Math.round(total);
  const pad = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function formatKind(kind, value, { distUnit = 'km', weightUnit = 'kg' } = {}) {
  const per = DIST_UNITS[distUnit] || 1000;
  switch (kind) {
    case 'weight': return formatWeight(value, weightUnit);
    case 'count': return `${value} reps`;
    case 'distance': return `${fmtNumber(value / per)} ${distUnit}`;
    case 'duration': return formatDuration(value);
    case 'pace': return `${formatDuration(value * per)} /${distUnit}`;
    case 'speed':
      if (distUnit === 'm') return `${fmtNumber(value)} m/s`;
      return `${fmtNumber((value * 3600) / per)} ${distUnit === 'mi' ? 'mph' : 'km/h'}`;
    default: return String(value);
  }
}

// { title, detail } such as { title: 'Bench Press', detail: 'Weight at least 100 kg for 5+ reps' }.
function describeGoal(goal, weightUnit = 'kg') {
  if (goal.type !== 'exercise') {
    const spec = COUNT_GOALS[goal.type];
    return { title: spec.label, detail: `${goal.target - goal.baseline} more ${spec.noun}` };
  }
  const m = METRICS[goal.metric];
  const opts = { distUnit: goal.unit, weightUnit };
  const q = goal.qualifier || {};
  let extra = '';
  if (q.distance) extra = ` over ${formatKind('distance', q.distance, opts)}`;
  else if (q.reps) extra = ` for ${q.reps}+ reps`;
  else if (q.weight) extra = ` at ${formatKind('weight', q.weight, opts)}`;
  const verb = m.better === 'higher' ? 'at least' : 'under';
  return { title: goal.exercise, detail: `${m.label} ${verb} ${formatKind(m.kind, goal.target, opts)}${extra}` };
}

// ---------- input validation ----------
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_TARGET;

function isDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

// Checks a POST /api/goals body. trackingType is the chosen exercise's tracking_type (exercise goals only).
// Returns { error } or { goal } with only the fields that belong to that goal type.
function parseGoalInput(body, trackingType) {
  if (!body || typeof body !== 'object') return { error: 'Body must be a JSON object' };
  const { type } = body;
  const deadline = body.deadline ?? null;
  if (deadline !== null && !isDate(deadline)) return { error: 'deadline must be a date (YYYY-MM-DD)' };

  if (COUNT_GOALS[type]) {
    if (!Number.isInteger(body.more) || body.more < 1 || body.more > 100000) return { error: 'more must be a whole number from 1 to 100000' };
    return { goal: { type, more: body.more, deadline } };
  }
  if (type !== 'exercise') return { error: 'type must be exercise, workouts or sets' };

  const metric = METRICS[body.metric];
  if (!metric) return { error: 'Unknown metric' };
  if (trackingType && !TRACKING_METRICS[trackingType].includes(body.metric)) {
    return { error: `${metric.label} goals don't apply to this exercise` };
  }
  if (!positive(body.target)) return { error: 'target must be a positive number' };
  if (metric.kind === 'count' && !Number.isInteger(body.target)) return { error: 'target must be a whole number of reps' };
  const unit = body.unit ?? 'km';
  if (!DIST_UNITS[unit]) return { error: 'unit must be m, km or mi' };

  let qualifier = null;
  const q = body.qualifier;
  if (q != null) {
    if (typeof q !== 'object' || !metric.qualifier) return { error: 'This metric has no extra condition' };
    const keys = Object.keys(q);
    const value = q[metric.qualifier];
    if (keys.length !== 1 || keys[0] !== metric.qualifier || !positive(value)) {
      return { error: `qualifier must be { ${metric.qualifier}: positive number }` };
    }
    if (metric.qualifier === 'reps' && !Number.isInteger(value)) return { error: 'qualifier reps must be a whole number' };
    qualifier = { [metric.qualifier]: value };
  }
  if (metric.qualifierRequired && !qualifier) return { error: `${metric.label} goals need a distance` };

  return { goal: { type, metric: body.metric, target: body.target, unit, qualifier, deadline } };
}

module.exports = {
  METRICS, TRACKING_METRICS, COUNT_GOALS, DIST_UNITS,
  better, isMet, normalizeSet, bestFromSets, currentFor, isComplete, progress,
  formatKind, describeGoal, parseGoalInput, isDate,
};
