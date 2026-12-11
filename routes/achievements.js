const express = require('express');
const { getAchievements } = require('../db');
const { formatKind } = require('../lib/goals');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const validId = (v) => /^\d+$/.test(String(v)) && Number(v) >= 1 && Number(v) <= 2 ** 31 - 1;

// GET /api/achievements             totals and every personal record, newest first
// GET /api/achievements?workout=ID  only the records that workout beat, for the end-of-workout summary
router.get('/', wrap(async (req, res) => {
  const { workout } = req.query;
  if (workout != null && !validId(workout)) return res.status(400).json({ error: 'Invalid workout id' });
  const weightUnit = req.user.weight_unit;
  const result = await getAchievements(req.user.id, { workoutId: workout ? Number(workout) : null });
  // Ready-to-show text, e.g. "Heaviest weight 185 lb (up from 175 lb)", so simple pages need no formatting code
  const opts = { weightUnit, distUnit: weightUnit === 'lb' ? 'mi' : 'km' };
  const records = result.records.map((r) => ({
    ...r,
    text: `${r.label} ${formatKind(r.kind, r.value, opts)}${r.previous != null ? ` (up from ${formatKind(r.kind, r.previous, opts)})` : ''}`,
  }));
  res.json({ ...result, records, weightUnit });
}));

module.exports = router;
