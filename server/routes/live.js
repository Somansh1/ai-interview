/**
 * live.js — Ephemeral token endpoint for Gemini Live API
 *
 * Uses @google/genai (newer SDK) which has proper authTokens.create() support.
 *
 * POST /api/live/token
 * Body: { targetRole, company, resumeText, jobDescription, candidateName }
 *
 * Returns: { wsUrl }
 *   wsUrl — the full authenticated WebSocket URL the browser connects to directly
 *
 * Token is locked to the model + system prompt + config so the browser
 * never sees the real API key.
 */

const express = require('express');
const router = express.Router();
const { GoogleGenAI } = require('@google/genai');

const { buildInterviewerPrompt } = require('../prompts/interviewer');

const LIVE_MODEL = 'gemini-2.5-flash-live-preview';

// ─── POST /api/live/token ─────────────────────────────────────────────────────
router.post('/token', async (req, res) => {
  try {
    const {
      targetRole, company, resumeText, jobDescription, candidateName,
    } = req.body;

    if (!targetRole) {
      return res.status(400).json({ error: 'targetRole is required' });
    }

    // Build system prompt server-side — never sent to browser
    const systemPrompt = buildInterviewerPrompt(
      targetRole, company, resumeText || '', jobDescription
    );

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { apiVersion: 'v1alpha' },
    });

    const expireTime = new Date(Date.now() + 35 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(Date.now() + 2 * 60 * 1000).toISOString();

    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
        httpOptions: { apiVersion: 'v1alpha' },
        liveConnectConstraints: {
          model: `models/${LIVE_MODEL}`,
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Aoede' }, // warm female voice
              },
            },
            systemInstruction: {
              parts: [{ text: systemPrompt }],
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
        },
      },
    });

    // token.name is the short-lived key (format: "authTokens/<uuid>")
    const wsUrl =
      `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha` +
      `.GenerativeService.BidiGenerateContentConstrained?access_token=${token.name}`;

    console.log(`[live/token] Issued ephemeral token — expires ${expireTime}`);
    res.json({ wsUrl });

  } catch (err) {
    console.error('[live/token] Error:', err?.message ?? err);
    res.status(500).json({
      error: 'Token provisioning failed',
      details: err?.message ?? String(err),
    });
  }
});

module.exports = router;
