const express = require('express');
const { pool, completeReachedGoals } = require('../db');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const FIELDS = {
  weight_and_reps: { required: ['weightKgs', 'reps'], optional: [] },
  reps_only:       { required: ['reps'], optional: [] },
  duration:        { required: ['durationSecs'], optional: [] },
  distance:        { required: ['distanceMeters'], optional: ['durationSecs'] },
};
const INTEGER_FIELDS = new Set(['reps', 'durationSecs']);

const MAX_EXERCISES = 30;
const MAX_SETS = 30;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const MAX_ID = 2 ** 31 - 1;

// 'YYYY-MM-DD' that is a real calendar date
function isDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function validateBody(body) {
  if (!body || typeof body !== 'object') return 'Body must be a JSON object';
  if (typeof body.name !== 'string' || !body.name.trim()) return 'Workout name is required';
  if (body.name.length > 100) return 'Workout name is too long (max 100)';
  if (!Array.isArray(body.exercises) || body.exercises.length === 0) return 'Add at least one exercise';
  if (body.exercises.length > MAX_EXERCISES) return `Too many exercises (max ${MAX_EXERCISES})`;

  // Optional: the saved plan day this was started from, and the calendar day it was planned for
  if (body.templateId != null && !(Number.isInteger(body.templateId) && body.templateId >= 1 && body.templateId <= MAX_ID)) return 'Invalid templateId';
  if (body.plannedFor != null && !isDate(body.plannedFor)) return 'plannedFor must be a date (YYYY-MM-DD)';
  if (body.plannedFor != null && body.templateId == null) return 'plannedFor needs a templateId';

  for (const ex of body.exercises) {
    if (!ex || !Number.isInteger(ex.exerciseId)) return 'Each exercise needs a valid exerciseId';
    if (!Array.isArray(ex.sets) || ex.sets.length === 0) return 'Each exercise needs at least one set';
    if (ex.sets.length > MAX_SETS) return `Too many sets in one exercise (max ${MAX_SETS})`;
  }
  return null;
}

function validateSet(set, trackingType, exerciseName) {
  const spec = FIELDS[trackingType];
  if (!set || typeof set !== 'object') return `Invalid set for ${exerciseName}`;
  for (const f of [...spec.required, ...spec.optional]) {
    const v = set[f];
    if (v == null) {
      if (spec.required.includes(f)) return `${exerciseName}: every set needs ${f}`;
      continue;
    }
    if (!isNum(v) || v < 0) return `${exerciseName}: ${f} must be a non-negative number`;
    if (INTEGER_FIELDS.has(f) && !Number.isInteger(v)) return `${exerciseName}: ${f} must be a whole number`;
    if (f === 'reps' && v < 1) return `${exerciseName}: reps must be at least 1`;
  }
  return null;
}

router.get('/exercises', wrap(async (_req, res) => {
  const { rows } = await pool.query(
    'SELECT id, name, primary_muscle, tracking_type FROM exercises ORDER BY name'
  );
  res.json({ exercises: rows });
}));

router.post('/workouts', wrap(async (req, res) => {
  const err = validateBody(req.body);
  if (err) return res.status(400).json({ error: err });
  const { name, exercises, templateId = null, plannedFor = null } = req.body;

  const ids = [...new Set(exercises.map((e) => e.exerciseId))];
  const found = await pool.query(
    'SELECT id, name, tracking_type FROM exercises WHERE id = ANY($1::int[])',
    [ids]
  );
  const byId = new Map(found.rows.map((r) => [r.id, r]));

  for (const ex of exercises) {
    const meta = byId.get(ex.exerciseId);
    if (!meta) return res.status(400).json({ error: `Unknown exercise id ${ex.exerciseId}` });
    for (const set of ex.sets) {
      const setErr = validateSet(set, meta.tracking_type, meta.name);
      if (setErr) return res.status(400).json({ error: setErr });
    }
  }  if (templateId != null) {
    const { rowCount } = await pool.query(
      'SELECT 1 FROM workout_templates WHERE id = $1 AND user_id = $2', [templateId, req.user.id]);
    if (!rowCount) return res.status(400).json({ error: 'Unknown plan day' });
  }

  const client = await pool.connect();
  let workoutId;
  try {
    await client.query('BEGIN');
    const { rows: [w] } = await client.query(
      `INSERT INTO workouts (user_id, name, template_id, planned_for)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [req.user.id, name.trim(), templateId, plannedFor]
    );

    for (const [i, ex] of exercises.entries()) {
      const { rows: [we] } = await client.query(
        `INSERT INTO workout_exercises (workout_id, exercise_id, position_in_workout)
         VALUES ($1, $2, $3) RETURNING id`,
        [w.id, ex.exerciseId, i + 1]
      );
      for (const [j, set] of ex.sets.entries()) {
        await client.query(
          `INSERT INTO workout_sets
             (workout_exercise_id, set_number, weight_kgs, reps, duration_secs, distance_meters)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            we.id,
            j + 1,
            set.weightKgs ?? null,
            set.reps ?? null,
            set.durationSecs ?? null,
            set.distanceMeters ?? null,
          ]
        );
      }
    }
    await client.query('COMMIT');
    workoutId = w.id;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  // The workout is saved; a problem checking goals must not turn that into an error.
  let completedGoals = [];
  try {
    completedGoals = await completeReachedGoals(pool, req.user.id, workoutId, req.user.weight_unit);
  } catch (e) {
    console.error('Goal check failed for workout', workoutId, e);
  }
  res.status(201).json({ id: workoutId, completedGoals });
}));

module.exports = router;