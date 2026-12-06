// Personal records worked out from logged sets (no database access).
//
// Records are computed from workout_sets every time instead of being stored, so they are always right,
// including after a workout is deleted. Values use the same base units as everything else:
// kg, reps, seconds, metres, and seconds per metre for pace.

// Which records each exercises.tracking_type has, how to read one from a set, and which way is better.
const RECORD_TYPES = {
  max_weight:       { label: 'Heaviest weight', kind: 'weight',   better: 'higher', from: (s) => (s.weightKg > 0 ? s.weightKg : null) },
  max_est_1rm:      { label: 'Estimated 1RM',   kind: 'weight',   better: 'higher', from: (s) => (s.weightKg > 0 && s.reps >= 1 && s.reps <= 10 ? estimateOneRepMax(s.weightKg, s.reps) : null) },
  max_set_volume:   { label: 'Best set volume', kind: 'weight',   better: 'higher', from: (s) => (s.weightKg > 0 && s.reps > 0 ? s.weightKg * s.reps : null) },
  max_reps:         { label: 'Most reps',       kind: 'count',    better: 'higher', from: (s) => (s.reps > 0 ? s.reps : null) },
  longest_duration: { label: 'Longest',         kind: 'duration', better: 'higher', from: (s) => (s.durationSecs > 0 ? s.durationSecs : null) },
  longest_distance: { label: 'Longest distance', kind: 'distance', better: 'higher', from: (s) => (s.distanceMeters > 0 ? s.distanceMeters : null) },
  best_pace:        { label: 'Best pace',       kind: 'pace',     better: 'lower',  from: (s) => (s.distanceMeters > 0 && s.durationSecs > 0 ? s.durationSecs / s.distanceMeters : null) },
};

const TRACKING_RECORDS = {
  weight_and_reps: ['max_weight', 'max_est_1rm', 'max_set_volume', 'max_reps'],
  reps_only: ['max_reps'],
  duration: ['longest_duration'],
  distance: ['longest_distance', 'best_pace'],
};

// The goal metric that matches each record, so the achievements page can offer "set a goal to beat this".
const GOAL_METRIC = {
  max_weight: 'weight', max_set_volume: 'volume', max_reps: 'reps',
  longest_duration: 'duration', longest_distance: 'distance', best_pace: 'pace',
};

// Epley formula, rounded to 0.1 kg. Only used for sets of 1 to 10 reps, where it is reasonable.
function estimateOneRepMax(weightKg, reps) {
  return reps === 1 ? weightKg : Math.round(weightKg * (1 + reps / 30) * 10) / 10;
}

const beats = (type, a, b) => (RECORD_TYPES[type].better === 'higher' ? a > b : a < b);

// rows: one per set, in the order the workouts were saved, with
//   { workout_id, workout_name, completed_at, exercise_id, exercise_name, tracking_type,
//     weight_kgs, reps, duration_secs, distance_meters }
// Returns one record per exercise and record type:
//   { exerciseId, exercise, type, label, kind, value, previous, workoutId, workoutName, achievedAt }
// previous is the best before the workout that set the record (null the first time an exercise is logged),
// so callers can tell a beaten record from a first result.
function computeRecords(rows) {
  const byKey = new Map();
  // Sets from one workout are compared against the best from earlier workouts only, so a record
  // reached twice in the same session still has the right "previous".
  let workoutBests = new Map();
  let currentWorkout = null;
  const flush = () => {
    for (const [key, candidate] of workoutBests) {
      const existing = byKey.get(key);
      if (!existing) byKey.set(key, { ...candidate, previous: null });
      else if (beats(candidate.type, candidate.value, existing.value)) byKey.set(key, { ...candidate, previous: existing.value });
    }
    workoutBests = new Map();
  };

  for (const row of rows) {
    if (row.workout_id !== currentWorkout) {
      flush();
      currentWorkout = row.workout_id;
    }
    const set = {
      weightKg: row.weight_kgs == null ? null : Number(row.weight_kgs),
      reps: row.reps == null ? null : Number(row.reps),
      durationSecs: row.duration_secs == null ? null : Number(row.duration_secs),
      distanceMeters: row.distance_meters == null ? null : Number(row.distance_meters),
    };
    for (const type of TRACKING_RECORDS[row.tracking_type] || []) {
      const value = RECORD_TYPES[type].from(set);
      if (value == null || !Number.isFinite(value)) continue;
      const key = `${row.exercise_id}:${type}`;
      const best = workoutBests.get(key);
      if (best && !beats(type, value, best.value)) continue;
      workoutBests.set(key, {
        exerciseId: row.exercise_id,
        exercise: row.exercise_name,
        trackingType: row.tracking_type,
        type,
        label: RECORD_TYPES[type].label,
        kind: RECORD_TYPES[type].kind,
        goalMetric: GOAL_METRIC[type] ?? null,
        value,
        workoutId: row.workout_id,
        workoutName: row.workout_name,
        achievedAt: row.completed_at ?? null,
      });
    }
  }
  flush();
  return [...byKey.values()];
}

// Newest first. Workouts saved before completed_at existed have no date, so save order (workout id) decides.
function newestFirst(records) {
  return [...records].sort((a, b) => b.workoutId - a.workoutId);
}

module.exports = { RECORD_TYPES, TRACKING_RECORDS, GOAL_METRIC, estimateOneRepMax, computeRecords, newestFirst };
