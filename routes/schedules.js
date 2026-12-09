// Repeating plan schedules: put a plan's days on the calendar on chosen weekdays, for a number of
// weeks or until stopped. Mounted at /api/schedules behind requireAuth; users only see their own.
const express = require('express');
const { pool } = require('../db');
const { occurrences, endDateFor, isDate } = require('../lib/schedule');

const router = express.Router();
const MAX_ID = 2 ** 31 - 1; // Postgres INTEGER
const MAX_RANGE_DAYS = 62;

const validId = (v) => Number.isInteger(Number(v)) && /^\d+$/.test(String(v)) && Number(v) >= 1 && Number(v) <= MAX_ID;
const columns = `id, name, template_ids AS "templateIds", weekdays,
  to_char(start_date, 'YYYY-MM-DD') AS "startDate", to_char(end_date, 'YYYY-MM-DD') AS "endDate"`;

function validate(body) {
  const { name, templateIds, weekdays, startDate, weeks } = body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120) return 'Enter a schedule name (up to 120 characters).';
  if (!Array.isArray(templateIds) || templateIds.length < 1 || templateIds.length > 14 ||
      !templateIds.every((id) => Number.isInteger(id) && validId(id))) return 'Choose 1 to 14 plan days.';
  if (!Array.isArray(weekdays) || weekdays.length < 1 || new Set(weekdays).size !== weekdays.length ||
      !weekdays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) return 'Choose at least one weekday.';
  if (!isDate(startDate)) return 'Choose a valid start date.';
  if (Object.hasOwn(body, 'endDate')) {
    // Editing can keep an end date that isn't a whole number of weeks, e.g. after "Stop after today"
    if (body.endDate !== null && !(isDate(body.endDate) && body.endDate >= startDate)) return 'The end date must be on or after the start date.';
  } else if (weeks !== null && !(Number.isInteger(weeks) && weeks >= 1 && weeks <= 52)) {
    return 'Repeat for 1 to 52 weeks, or until stopped.';
  }
  return null;
}

// Every plan day must belong to the user; returns an error or null
async function checkOwned(userId, templateIds) {
  const unique = [...new Set(templateIds)];
  const { rows } = await pool.query(
    'SELECT id FROM workout_templates WHERE user_id = $1 AND id = ANY($2::int[])', [userId, unique]);
  return rows.length === unique.length ? null : 'Choose plan days from your own plans.';
}

const endDateOf = (body) => (Object.hasOwn(body, 'endDate') ? body.endDate : endDateFor(body.startDate, body.weeks));

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${columns} FROM plan_schedules WHERE user_id = $1 ORDER BY start_date, id`, [req.user.id]);
  res.json({ schedules: rows });
});

// Body: { name, templateIds: [plan day ids in rotation order], weekdays: [1-7], startDate, weeks: 1-52 | null }
router.post('/', async (req, res) => {
  const error = validate(req.body);
  if (error) return res.status(400).json({ error });
  const { name, templateIds, weekdays, startDate } = req.body;
  const ownErr = await checkOwned(req.user.id, templateIds);
  if (ownErr) return res.status(400).json({ error: ownErr });
  const { rows: [schedule] } = await pool.query(
    `INSERT INTO plan_schedules (user_id, name, template_ids, weekdays, start_date, end_date)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${columns}`,
    [req.user.id, name.trim(), templateIds, [...weekdays].sort(), startDate, endDateOf(req.body)]);
  res.status(201).json({ schedule });
});

// Edit a schedule: same body as creating, or { ..., endDate: date | null } in place of weeks.
// Skipped days stay skipped if the schedule still has a plan day on them.
router.put('/:id', async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid schedule id.' });
  const error = validate(req.body);
  if (error) return res.status(400).json({ error });
  const { name, templateIds, weekdays, startDate } = req.body;
  const ownErr = await checkOwned(req.user.id, templateIds);
  if (ownErr) return res.status(400).json({ error: ownErr });
  const { rows: [schedule] } = await pool.query(
    `UPDATE plan_schedules SET name = $3, template_ids = $4, weekdays = $5, start_date = $6, end_date = $7
      WHERE id = $1 AND user_id = $2 RETURNING ${columns}`,
    [Number(req.params.id), req.user.id, name.trim(), templateIds, [...weekdays].sort(), startDate, endDateOf(req.body)]);
  if (!schedule) return res.status(404).json({ error: 'Schedule not found.' });
  res.json({ schedule });
});

// Stop a schedule: body { endDate } keeps the days up to and including endDate
router.patch('/:id', async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid schedule id.' });
  const { endDate } = req.body || {};
  if (!isDate(endDate)) return res.status(400).json({ error: 'Choose a valid end date.' });
  const { rows: [schedule] } = await pool.query(
    `UPDATE plan_schedules SET end_date = $3
      WHERE id = $1 AND user_id = $2 AND start_date <= $3::date
      RETURNING ${columns}`,
    [Number(req.params.id), req.user.id, endDate]);
  if (!schedule) return res.status(404).json({ error: 'Schedule not found, or it starts after that date.' });
  res.json({ schedule });
});

router.delete('/:id', async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid schedule id.' });
  const { rowCount } = await pool.query(
    'DELETE FROM plan_schedules WHERE id = $1 AND user_id = $2', [Number(req.params.id), req.user.id]);
  if (!rowCount) return res.status(404).json({ error: 'Schedule not found.' });
  res.json({ ok: true });
});

// Dated plan days from every schedule between two dates, for the planner calendar.
// GET /api/schedules/occurrences?from=YYYY-MM-DD&to=YYYY-MM-DD (at most 62 days).
// Plan days deleted since the schedule was made leave a rest day in their place.
// Skipped days are included with skipped: true so they can be undone.
router.get('/occurrences', async (req, res) => {
  const { from, to } = req.query;
  if (!isDate(from) || !isDate(to)) return res.status(400).json({ error: 'from and to must be dates (YYYY-MM-DD).' });
  const span = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (span < 0 || span > MAX_RANGE_DAYS) return res.status(400).json({ error: `Choose a range of up to ${MAX_RANGE_DAYS} days.` });
  const { rows } = await pool.query(
    `SELECT ${columns} FROM plan_schedules
      WHERE user_id = $1 AND start_date <= $3::date AND (end_date IS NULL OR end_date >= $2::date)
      ORDER BY start_date, id`,
    [req.user.id, from, to]);
  const { rows: templates } = await pool.query(
    'SELECT id, name FROM workout_templates WHERE user_id = $1 AND id = ANY($2::int[])',
    [req.user.id, [...new Set(rows.flatMap((s) => s.templateIds))]]);
  const names = new Map(templates.map((t) => [t.id, t.name]));
  const { rows: skips } = await pool.query(
    `SELECT schedule_id, to_char(date, 'YYYY-MM-DD') AS date FROM schedule_skips
      WHERE schedule_id = ANY($1::int[]) AND date BETWEEN $2::date AND $3::date`,
    [rows.map((s) => s.id), from, to]);
  const skipped = new Set(skips.map((k) => `${k.schedule_id}:${k.date}`));
  const result = rows.flatMap((s) => occurrences(s, from, to)
    .filter((o) => names.has(o.templateId))
    .map((o) => ({
      ...o, name: names.get(o.templateId), scheduleId: s.id, scheduleName: s.name,
      skipped: skipped.has(`${s.id}:${o.date}`),
    })));
  res.json({ occurrences: result.sort((a, b) => a.date.localeCompare(b.date)) });
});

// Skip one day of a schedule, or undo the skip: PUT or DELETE /api/schedules/:id/skips/:date.
// The date must be one the schedule puts a plan day on.
async function setSkip(req, res, skip) {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid schedule id.' });
  if (!isDate(req.params.date)) return res.status(400).json({ error: 'Choose a valid date.' });
  const { rows: [schedule] } = await pool.query(
    `SELECT ${columns} FROM plan_schedules WHERE id = $1 AND user_id = $2`, [Number(req.params.id), req.user.id]);
  if (!schedule) return res.status(404).json({ error: 'Schedule not found.' });
  if (!occurrences(schedule, req.params.date, req.params.date).length) {
    return res.status(400).json({ error: 'That schedule has no plan day on that date.' });
  }
  await pool.query(skip
    ? 'INSERT INTO schedule_skips (schedule_id, date) VALUES ($1, $2) ON CONFLICT DO NOTHING'
    : 'DELETE FROM schedule_skips WHERE schedule_id = $1 AND date = $2',
  [schedule.id, req.params.date]);
  res.json({ ok: true, skipped: skip });
}
router.put('/:id/skips/:date', (req, res) => setSkip(req, res, true));
router.delete('/:id/skips/:date', (req, res) => setSkip(req, res, false));

module.exports = router;
