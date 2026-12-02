const express = require('express');
const { getKey, setKey, mask } = require('../config');

const router = express.Router();
const validKey = (k) => typeof k === 'string' && /^[A-Za-z0-9._-]{20,200}$/.test(k.trim());

/** GET /api/settings: whether a key is set (masked only, never the full key) */
router.get('/settings', (req, res) => {
  const k = getKey();
  res.json({ hasKey: !!k, masked: mask(k) });
});

/** POST /api/settings { apiKey }: save the key ('' clears it) */
router.post('/settings', (req, res) => {
  const apiKey = String(req.body.apiKey ?? '').trim();
  if (apiKey && !validKey(apiKey)) return res.status(400).json({ error: 'That does not look like a Gemini API key.' });
  try {
    const persisted = setKey(apiKey);
    res.json({ hasKey: !!apiKey, masked: mask(apiKey), persisted });
  } catch (err) {
    res.status(500).json({ error: 'Could not save the key: ' + err.message });
  }
});

/** POST /api/settings/test { apiKey? }: cheap models-list call; tests the typed key or the saved one */
router.post('/settings/test', async (req, res) => {
  const typed = String(req.body.apiKey ?? '').trim();
  const k = typed || getKey();
  if (!k) return res.status(400).json({ error: 'Enter an API key first.' });
  if (typed && !validKey(typed)) return res.status(400).json({ error: 'That does not look like a Gemini API key.' });
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
      headers: { 'x-goog-api-key': k },
      signal: AbortSignal.timeout(10000),
    });
    if (r.ok) return res.json({ ok: true });
    res.status(400).json({ error: r.status === 400 || r.status === 403 ? 'Google rejected this key.' : `Google returned ${r.status}.` });
  } catch (err) {
    res.status(502).json({ error: 'Could not reach Google. Check your internet connection.' });
  }
});

module.exports = router;
