const express = require('express');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');

const { startSession, sendMessage, deleteSession } = require('../services/gemini');
const { parseResume } = require('../services/resumeParser');
const { buildInterviewerPrompt } = require('../prompts/interviewer');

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
 * Accepts resume + role info, starts a Gemini chat session, returns opening message
 */
router.post('/start-interview', upload.single('resume'), async (req, res) => {
  try {
    const { targetRole, company, jobDescription, candidateName } = req.body;

    if (!targetRole) {
      return res.status(400).json({ error: 'Target role is required' });
    }

    let resumeText = '';
    if (req.file) {
      resumeText = await parseResume(req.file.buffer, req.file.mimetype);
    }

    const sessionId = uuidv4();
    const systemPrompt = buildInterviewerPrompt(targetRole, company, resumeText, jobDescription);

    const openingMessage = await startSession(
      sessionId,
      systemPrompt,
      `The mock interview is beginning now. The candidate's name is ${candidateName || 'the candidate'}. Greet them professionally and ask your first interview question.`
    );

    res.json({
      success: true,
      sessionId,
      openingMessage,
      resumeText,
    });
  } catch (err) {
    console.error('[start-interview]', err);
    res.status(500).json({ error: 'Failed to start interview', details: err.message });
  }
});

/**
 * POST /api/chat
 * Continues an interview session with a candidate's message
 */
router.post('/chat', async (req, res) => {
  try {
    const { sessionId, message } = req.body;

    if (!sessionId || !message) {
      return res.status(400).json({ error: 'sessionId and message are required' });
    }

    const response = await sendMessage(sessionId, message);
    const isComplete = response.toLowerCase().includes('that concludes our interview');

    if (isComplete) {
      // Clean up session after a delay (give client time to get response)
      setTimeout(() => deleteSession(sessionId), 30000);
    }

    res.json({ success: true, message: response, isComplete });
  } catch (err) {
    console.error('[chat]', err);
    res.status(500).json({ error: 'Chat failed', details: err.message });
  }
});

module.exports = router;
