// Settings page API. Mounted at /api/settings behind requireAuth (see server.js),
// so req.user is always set here. Express 5 forwards async errors to the error handler.
const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const palettes = require('../public/palettes');
const { isWeightUnit } = require('../public/units');

const router = express.Router();

// Same rules as signup on the Peter branch (#15). Move them to one shared place once that merges.
const USERNAME_RE = /^[A-Za-z0-9_]{3,30}$/;
const USERNAME_MSG = 'Username must be 3–30 letters, numbers, or underscores.';
const PASSWORD_MSG = 'Password must have at least 8 characters and use no more than 72 bytes.';
const validPassword = (p) => typeof p === 'string' && p.length >= 8 && Buffer.byteLength(p, 'utf8') <= 72;

async function checkPassword(userId, password) {
  if (typeof password !== 'string' || !password) return false;
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  return rows.length > 0 && bcrypt.compare(password, rows[0].password_hash);
}

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT username, is_private, created_at, color_palette, color_mode, text_size, weight_unit FROM users WHERE id = $1',
    [req.user.id]
  );
  const u = rows[0];
  res.json({ username: u.username, isPrivate: u.is_private, createdAt: u.created_at, weightUnit: u.weight_unit, appearance: { palette: u.color_palette, mode: u.color_mode, textSize: u.text_size } });
});

router.patch('/appearance', async (req, res) => {
  const { palette, mode, textSize } = req.body || {};
  if ((typeof palette !== 'string' || !Object.hasOwn(palettes, palette)) || !['light', 'dark'].includes(mode)) {
    return res.status(400).json({ error: 'Choose an available palette and light or dark mode.' });
  }
  if (textSize !== undefined && !['default', 'large', 'extra-large'].includes(textSize)) {
    return res.status(400).json({ error: 'Choose Default, Large, or Extra large text.' });
  }
  const { rows: [saved] } = await pool.query(
    'UPDATE users SET color_palette=$1, color_mode=$2, text_size=COALESCE($3, text_size) WHERE id=$4 RETURNING text_size',
    [palette, mode, textSize ?? null, req.user.id]);
  res.json({ appearance: { palette, mode, textSize: saved.text_size } });
});

router.patch('/username', async (req, res) => {
  const { username } = req.body || {};
  if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
    return res.status(400).json({ error: USERNAME_MSG });
  }
  try {
    const { rows } = await pool.query(
      'UPDATE users SET username = $1 WHERE id = $2 RETURNING username',
      [username, req.user.id]
    );
    res.json({ username: rows[0].username });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Username already taken' });
    throw e;
  }
});

router.patch('/password', async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body || {};
  if (!validPassword(newPassword)) return res.status(400).json({ error: PASSWORD_MSG });
  if (newPassword !== confirmPassword) return res.status(400).json({ error: 'Passwords do not match.' });
  if (!(await checkPassword(req.user.id, currentPassword))) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }

  const hash = await bcrypt.hash(newPassword, 12);
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user.id]);
  // A changed password should kick out anyone else who was logged in as this user.
  await pool.query('DELETE FROM sessions WHERE user_id = $1 AND token <> $2', [req.user.id, req.sessionTokenHash]);
  res.json({ ok: true });
});

router.patch('/privacy', async (req, res) => {
  const { isPrivate } = req.body || {};
  if (typeof isPrivate !== 'boolean') return res.status(400).json({ error: 'isPrivate must be true or false' });
  await pool.query('UPDATE users SET is_private = $1 WHERE id = $2', [isPrivate, req.user.id]);
  res.json({ isPrivate });
});

// Display unit only: weights are always stored and sent as kg, pages convert with public/units.js
router.patch('/weight-unit', async (req, res) => {
  const { weightUnit } = req.body || {};
  if (!isWeightUnit(weightUnit)) return res.status(400).json({ error: "weightUnit must be 'lb' or 'kg'" });
  await pool.query('UPDATE users SET weight_unit = $1 WHERE id = $2', [weightUnit, req.user.id]);
  res.json({ weightUnit });
});

router.post('/logout-others', async (req, res) => {
  const { rowCount } = await pool.query(
    'DELETE FROM sessions WHERE user_id = $1 AND token <> $2',
    [req.user.id, req.sessionTokenHash]
  );
  res.json({ removed: rowCount });
});

router.delete('/account', async (req, res) => {
  const { password } = req.body || {};
  if (!(await checkPassword(req.user.id, password))) {
    return res.status(401).json({ error: 'Password is incorrect' });
  }
  // ON DELETE CASCADE removes sessions, workouts, templates and records.
  await pool.query('DELETE FROM users WHERE id = $1', [req.user.id]);
  res.clearCookie('sid');
  res.json({ ok: true });
});

module.exports = router;
