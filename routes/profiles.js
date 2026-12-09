// GET /api/profiles/:username?tz=America/New_York  (mounted at /api/profiles behind requireAuth)
// A user's profile: their last 12 weeks of activity and their posts. Only the user and their
// accepted friends can see it; anyone else gets the same 404 as a missing user.
const express = require('express');
const { pool, getPosts } = require('../db');
const { loadInsights, validTimeZone } = require('./insights');

const router = express.Router();
const PROFILE_WEEKS = 12;

router.get('/:username', async (req, res) => {
  const tz = req.query.tz === undefined ? 'UTC' : req.query.tz;
  if (!validTimeZone(tz)) return res.status(400).json({ error: 'Unknown time zone.' });

  const { rows: [user] } = await pool.query(
    `SELECT u.id, u.username, u.created_at FROM users u
      WHERE lower(u.username) = lower($1)
        AND (u.id = $2 OR EXISTS (
          SELECT 1 FROM friendships f WHERE f.status = 'accepted'
            AND ((f.user_id = $2 AND f.friend_id = u.id) OR (f.friend_id = $2 AND f.user_id = u.id))))`,
    [req.params.username, req.user.id]
  );
  if (!user) return res.status(404).json({ error: 'Profile not found' });

  const insights = await loadInsights(user.id, { tz, weeks: PROFILE_WEEKS });
  res.json({
    profile: { username: user.username, joinedAt: user.created_at, isMe: user.id === req.user.id },
    // Activity only: effort notes and fatigue warnings stay on the owner's Insights page
    stats: {
      range: insights.range,
      totals: insights.totals,
      days: insights.days,
      groups: insights.groups.map(({ key, label, sets }) => ({ key, label, sets })),
    },
    posts: await getPosts(req.user.id, { authorId: user.id }),
  });
});

module.exports = router;
