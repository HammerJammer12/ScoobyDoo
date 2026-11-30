// Perceived effort for a logged workout. The create page asks right after saving; the dashboard asks
// again for a recent workout that was never rated. Mounted at /api/effort behind requireAuth.
const express = require('express');
const { pool } = require('../db');

const router = express.Router();
const MAX_ID = 2 ** 31 - 1; // Postgres INTEGER
const PROMPT_HOURS = 48; // after this a rating is mostly a guess, so stop asking

const validId = (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= MAX_ID;

// The latest recent workout that has not been rated or skipped, or null
router.get('/pending', async (req, res) => {
  const { rows: [workout] } = await pool.query(
    `SELECT id, name, completed_at
       FROM workouts
      WHERE user_id = $1 AND effort IS NULL AND NOT effort_skipped
        AND completed_at > now() - make_interval(hours => $2)
      ORDER BY completed_at DESC, id DESC
      LIMIT 1`,
    [req.user.id, PROMPT_HOURS]
  );
  res.json({ workout: workout || null });
});

// Body: { effort: 1-10 } to rate, or { skip: true } to stop being asked
router.put('/:workoutId', async (req, res) => {
  if (!validId(req.params.workoutId)) return res.status(400).json({ error: 'Invalid workout id.' });
  const { effort, skip } = req.body || {};
  if (skip !== true && !(Number.isInteger(effort) && effort >= 1 && effort <= 10)) {
    return res.status(400).json({ error: 'Effort must be a whole number from 1 to 10.' });
  }
  const { rows: [workout] } = await pool.query(
    `UPDATE workouts SET effort = $3, effort_skipped = $4
      WHERE id = $1 AND user_id = $2
      RETURNING id, effort, effort_skipped`,
    [Number(req.params.workoutId), req.user.id, skip === true ? null : effort, skip === true]
  );
  if (!workout) return res.status(404).json({ error: 'Workout not found.' });
  res.json({ workout });
});

module.exports = router;
