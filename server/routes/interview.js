const express = require('express');
const multer = require('multer');

const { parseResume } = require('../services/resumeParser');
const { normalizeSetup } = require('../prompts/interviewer');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf', 'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only PDF and Word documents are accepted'));
  },
});

/**
 * POST /api/start-interview
 * Validates the setup fields and parses the optional resume. The live voice
 * session itself is opened later over the /live WebSocket.
 */
router.post('/start-interview', upload.single('resume'), async (req, res) => {
  try {
    const setup = normalizeSetup(req.body);
    if (!setup.targetRole) {
      return res.status(400).json({ error: 'Target role is required' });
    }
    const resumeText = req.file ? await parseResume(req.file.buffer, req.file.mimetype) : '';
    res.json({ success: true, resumeText });
  } catch (err) {
    console.error('[start-interview]', err);
    res.status(500).json({ error: 'Failed to start interview', details: err.message });
  }
});

module.exports = router;
