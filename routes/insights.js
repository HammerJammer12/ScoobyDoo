// GET /api/insights?weeks=4&tz=America/New_York  (mounted at /api/insights behind requireAuth)
// Loads the signed-in user's recent workouts with sets per primary muscle and hands them to
// lib/insights.js. tz is the browser's time zone, so "today" and each workout's day are local.
const express = require('express');
const { pool } = require('../db');
const { buildInsights } = require('../lib/insights');

const router = express.Router();
const WEEK_OPTIONS = [4, 8, 12];

function validTimeZone(tz) {
  if (typeof tz !== 'string' || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// Builds insights for one user from their workouts in the last `weeks` whole weeks
async function loadInsights(userId, { tz, weeks }) {
  // 'en-CA' formats as YYYY-MM-DD
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());

  // Workouts logged before completed_at existed have no date and are left out.
  // A week of slack covers the partial first week; lib/insights.js trims to whole weeks.
  const { rows } = await pool.query(
    `SELECT w.id, w.name, w.effort,
            to_char(w.completed_at AT TIME ZONE $2, 'YYYY-MM-DD') AS date,
            COALESCE((SELECT json_object_agg(m.muscle, m.sets) FROM (
                SELECT e.primary_muscle AS muscle, count(ws.id)::int AS sets
                  FROM workout_exercises we
                  JOIN exercises e ON e.id = we.exercise_id
                  JOIN workout_sets ws ON ws.workout_exercise_id = we.id
                 WHERE we.workout_id = w.id AND e.primary_muscle IS NOT NULL
                 GROUP BY e.primary_muscle) m), '{}') AS muscles
       FROM workouts w
      WHERE w.user_id = $1 AND w.completed_at >= now() - make_interval(days => $3)
      ORDER BY w.completed_at, w.id`,
    [userId, tz, weeks * 7 + 7]
  );
  return buildInsights(rows, { today, weeks });
}

router.get('/', async (req, res) => {
  const weeks = req.query.weeks === undefined ? 4 : Number(req.query.weeks);
  if (!WEEK_OPTIONS.includes(weeks)) return res.status(400).json({ error: `weeks must be one of ${WEEK_OPTIONS.join(', ')}.` });
  const tz = req.query.tz === undefined ? 'UTC' : req.query.tz;
  if (!validTimeZone(tz)) return res.status(400).json({ error: 'Unknown time zone.' });
  res.json({ insights: await loadInsights(req.user.id, { tz, weeks }) });
});

module.exports = router;
module.exports.loadInsights = loadInsights;
module.exports.validTimeZone = validTimeZone;
