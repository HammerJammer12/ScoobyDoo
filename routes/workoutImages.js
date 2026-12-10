const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { pool } = require('../db');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'workouts');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + EXT[file.mimetype]),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, Boolean(EXT[file.mimetype])),
});

const remove = (name) => name && fs.promises.unlink(path.join(UPLOAD_DIR, name)).catch(() => {});

const router = express.Router();

router.post('/:id/image', upload.single('image'), async (req, res, next) => {
  const newFile = req.file?.filename;
  try {
    if (!/^\d+$/.test(req.params.id)) {
      await remove(newFile);
      return res.status(400).json({ error: 'Invalid workout id' });
    }
    if (!newFile) return res.status(400).json({ error: 'Attach a JPEG, PNG or WebP image (max 5 MB).' });

    const { rows: [old] } = await pool.query(
      'SELECT image_path FROM workouts WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (!old) { await remove(newFile); return res.status(404).json({ error: 'Workout not found' }); }

    await pool.query('UPDATE workouts SET image_path = $1 WHERE id = $2', [newFile, req.params.id]);
    await remove(old.image_path);
    res.json({ imageUrl: `/uploads/workouts/${newFile}` });
  } catch (e) {
    await remove(newFile);
    next(e);
  }
});

module.exports = router;