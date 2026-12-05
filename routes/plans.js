const express = require('express');
const { pool } = require('../db');
const router = express.Router();
const validId = id => ['string', 'number'].includes(typeof id) && /^\d+$/.test(String(id)) && Number(id) > 0 && Number(id) <= 2147483647;
// A day entry is a saved workout id ("12") or a plan day (workout template) id prefixed with t ("t12").
const isTemplate = entry => typeof entry === 'string' && entry.startsWith('t');
const validEntry = entry => isTemplate(entry) ? validId(entry.slice(1)) : validId(entry);

function validatePlan(body) {
  const { name, type, startDate, days } = body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) return 'Enter a plan name (up to 80 characters).';
  if (!['weekly', 'monthly'].includes(type)) return 'Choose a weekly or monthly plan.';
  if (typeof startDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return 'Choose a valid start date.';
  const date = new Date(`${startDate}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== startDate || date.getUTCFullYear() < 1900 || date.getUTCFullYear() > 2200) return 'Choose a valid start date.';
  if (type === 'weekly' && date.getUTCDay() !== 1) return 'Weekly plans start on Monday.';
  if (type === 'monthly' && date.getUTCDate() !== 1) return 'Monthly plans start on the first day.';
  const length = type === 'weekly' ? 7 : new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  if (!Array.isArray(days) || days.length !== length || days.some(day => !Array.isArray(day) || day.length > 10 || day.some(id => !validEntry(id)))) return 'Use up to 10 workouts per day, with one entry for every day.';
  return null;
}
router.get('/', async (req, res) => {
  const { rows } = await pool.query('SELECT id::text, name, type, start_date::text AS "startDate" FROM workout_plans WHERE user_id=$1 ORDER BY updated_at DESC, id DESC', [req.user.id]);
  res.json({ plans: rows });
});
router.get('/:id', async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid plan ID.' });
  const { rows: [plan] } = await pool.query('SELECT id::text, name, type, start_date::text AS "startDate", days FROM workout_plans WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  if (!plan) return res.status(404).json({ error: 'Plan not found.' });
  res.json({ plan });
});
async function save(req, res) {
  if (req.params.id && !validId(req.params.id)) return res.status(400).json({ error: 'Invalid plan ID.' });
  const error = validatePlan(req.body);
  if (error) return res.status(400).json({ error });
  const { name, type, startDate, days } = req.body;
  const entries = days.flat();
  const ids = [...new Set(entries.filter(e => !isTemplate(e)).map(Number))];
  const templateIds = [...new Set(entries.filter(isTemplate).map(e => Number(e.slice(1))))];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Lock referenced workouts through the save so ownership cannot change mid-request.
    const { rows } = await client.query('SELECT id FROM workouts WHERE user_id=$1 AND id=ANY($2::integer[]) FOR SHARE', [req.user.id, ids]);
    const { rows: templates } = await client.query('SELECT id FROM workout_templates WHERE user_id=$1 AND id=ANY($2::integer[]) FOR SHARE', [req.user.id, templateIds]);
    if (rows.length !== ids.length || templates.length !== templateIds.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Choose workouts from your own saved workouts and plan days.' });
    }
    const values = [req.user.id, name.trim(), type, startDate, JSON.stringify(days.map(day => day.map(String)))];
    const result = req.params.id
      ? await client.query('UPDATE workout_plans SET name=$2,type=$3,start_date=$4,days=$5,updated_at=now() WHERE user_id=$1 AND id=$6 RETURNING id::text', [...values, req.params.id])
      : await client.query('INSERT INTO workout_plans (user_id,name,type,start_date,days) VALUES ($1,$2,$3,$4,$5) RETURNING id::text', values);
    await client.query('COMMIT');
    if (!result.rows.length) return res.status(404).json({ error: 'Plan not found.' });
    res.status(req.params.id ? 200 : 201).json({ id: result.rows[0].id });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
router.post('/', save);
router.put('/:id', save);
module.exports = router;
