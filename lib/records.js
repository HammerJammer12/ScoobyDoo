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

// Personal records are worked out from logged sets, never entered by hand. A workout sets a
// record when its best set for an exercise beats every earlier workout's best for that exercise
// (the first time an exercise is logged is a baseline, not a record). Earlier means saved
// earlier, by workout id. Rebuilding from the sets means edits can add or remove records too.
//
// Record types, all for the best single set of a workout:
//   max_weight      heaviest weight (weight and reps exercises)
//   max_est_1rm     estimated one-rep max, weight × (1 + reps / 30), for sets of 1-12 reps
//   max_set_volume  weight × reps
//   max_reps        most reps (bodyweight, reps-only exercises)

// Values above this don't fit personal_records.value (NUMERIC(8,3)); they're skipped, not errors
const MAX_VALUE = 99999;

const REBUILD = `
  WITH sets AS (
    SELECT w.user_id, we.exercise_id, w.id AS workout_id, w.completed_at, ws.id AS set_id,
           e.tracking_type, ws.weight_kgs AS kg, ws.reps
      FROM workouts w
      JOIN workout_exercises we ON we.workout_id = w.id
      JOIN workout_sets ws ON ws.workout_exercise_id = we.id
      JOIN exercises e ON e.id = we.exercise_id
     WHERE ($1::integer IS NULL OR w.user_id = $1)
       AND ($2::integer[] IS NULL OR we.exercise_id = ANY($2))
  ), candidates AS (
    SELECT s.user_id, s.exercise_id, s.workout_id, s.completed_at, s.set_id, v.type, v.value
      FROM sets s
     CROSS JOIN LATERAL (VALUES
       ('max_weight', CASE WHEN s.tracking_type = 'weight_and_reps' AND s.kg > 0 THEN s.kg END),
       ('max_est_1rm', CASE WHEN s.tracking_type = 'weight_and_reps' AND s.kg > 0 AND s.reps BETWEEN 1 AND 12
                            THEN round(s.kg * (1 + s.reps / 30.0), 3) END),
       ('max_set_volume', CASE WHEN s.tracking_type = 'weight_and_reps' AND s.kg > 0 THEN s.kg * s.reps END),
       ('max_reps', CASE WHEN s.tracking_type = 'reps_only' THEN s.reps END)
     ) AS v(type, value)
     WHERE v.value IS NOT NULL AND v.value <= ${MAX_VALUE}
  ), workout_best AS (
    -- One best set per workout, exercise and type; the earliest set wins ties
    SELECT DISTINCT ON (user_id, exercise_id, type, workout_id) *
      FROM candidates
     ORDER BY user_id, exercise_id, type, workout_id, value DESC, set_id
  ), compared AS (
    SELECT *, max(value) OVER (
             PARTITION BY user_id, exercise_id, type ORDER BY workout_id
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previous_best
      FROM workout_best
  )
  INSERT INTO personal_records (user_id, exercise_id, set_id, record_type, value, date_achieved)
  SELECT user_id, exercise_id, set_id, type, value, completed_at::date
    FROM compared
   WHERE value > previous_best`;

// Rebuilds one user's records for the given exercises, inside the caller's transaction.
// The lock keeps two saves by the same user from interleaving their delete and insert.
async function rebuildRecords(client, userId, exerciseIds) {
  const ids = [...new Set(exerciseIds)];
  if (!ids.length) return;
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`personal_records:${userId}`]);
  await client.query('DELETE FROM personal_records WHERE user_id = $1 AND exercise_id = ANY($2::integer[])', [userId, ids]);
  await client.query(REBUILD, [userId, ids]);
}

// Fills in records for databases that logged workouts before records were tracked. Runs only
// while the table is empty, so it does nothing on later startups.
async function backfillRecords(pool) {
  const { rows: [{ empty }] } = await pool.query(`
    SELECT NOT EXISTS (SELECT 1 FROM personal_records) AND EXISTS (SELECT 1 FROM workout_sets) AS empty`);
  if (empty) await pool.query(REBUILD, [null, null]);
}

module.exports = {
  RECORD_TYPES,
  TRACKING_RECORDS,
  GOAL_METRIC,
  estimateOneRepMax,
  computeRecords,
  newestFirst,
  rebuildRecords,
  backfillRecords
};
