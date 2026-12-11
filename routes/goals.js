const express = require('express');
const { pool, getGoals, createGoal, deleteGoal, logGoalResult } = require('../db');
const { parseGoalInput } = require('../lib/goals');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const MAX_ID = 2 ** 31 - 1;
const validId = (v) => /^\d+$/.test(String(v)) && Number(v) >= 1 && Number(v) <= MAX_ID;
const MAX_ACTIVE_GOALS = 50;

// GET /api/goals            every goal, with current result and progress (0..1)
// GET /api/goals?workout=ID  only goals that workout completed, for the end-of-workout summary
router.get('/', wrap(async (req, res) => {
  const { workout } = req.query;
  if (workout != null && !validId(workout)) return res.status(400).json({ error: 'Invalid workout id' });
  const goals = await getGoals(req.user.id, { completedBy: workout ? Number(workout) : null, weightUnit: req.user.weight_unit });
  res.json({ goals, weightUnit: req.user.weight_unit });
}));

// POST /api/goals
//   exercise goal: { type: 'exercise', exerciseId | exercise (name), metric, target, qualifier?, unit?, deadline? }
//   count goal:    { type: 'workouts' | 'sets', more, deadline? }
router.post('/', wrap(async (req, res) => {
  const body = req.body || {};
  let exercise = null;
  if (body.type === 'exercise') {
    if (validId(body.exerciseId)) {
      ({ rows: [exercise] } = await pool.query('SELECT id, tracking_type FROM exercises WHERE id = $1', [body.exerciseId]));
    } else if (typeof body.exercise === 'string' && body.exercise.trim()) {
      ({ rows: [exercise] } = await pool.query(
        'SELECT id, tracking_type FROM exercises WHERE lower(name) = lower($1)', [body.exercise.trim()]));
    }
    if (!exercise) return res.status(400).json({ error: 'Pick an exercise from the exercise library' });
  }
  const { error, goal: input } = parseGoalInput(body, exercise?.tracking_type);
  if (error) return res.status(400).json({ error });

  const { rows: [{ active }] } = await pool.query(
    'SELECT count(*)::int AS active FROM goals WHERE user_id = $1 AND completed_at IS NULL', [req.user.id]);
  if (active >= MAX_ACTIVE_GOALS) return res.status(400).json({ error: `You can have up to ${MAX_ACTIVE_GOALS} active goals` });

  const result = await createGoal(req.user.id, input, exercise?.id ?? null, req.user.weight_unit);
  if (result.error) return res.status(409).json({ error: result.error });
  res.status(201).json({ goal: result.goal });
}));

// POST /api/goals/:id/results { value }  a result done outside a logged workout, in the goal's base unit
router.post('/:id/results', wrap(async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid goal id' });
  const value = req.body?.value;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1e7) {
    return res.status(400).json({ error: 'value must be a positive number' });
  }
  const result = await logGoalResult(req.user.id, Number(req.params.id), value, req.user.weight_unit);
  if (!result) return res.status(404).json({ error: 'Goal not found' });
  if (result.error) return res.status(400).json({ error: result.error });
  res.json(result);
}));

router.delete('/:id', wrap(async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid goal id' });
  if (!await deleteGoal(req.user.id, Number(req.params.id))) return res.status(404).json({ error: 'Goal not found' });
  res.json({ ok: true });
}));

module.exports = router;
