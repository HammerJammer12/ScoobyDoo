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

module.exports = { rebuildRecords, backfillRecords };
