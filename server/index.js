// Dev only: a stray .env in the user's working directory must not override the Settings key
if (!process.env.AALIYA_PACKAGED) require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');

const interviewRoutes = require('./routes/interview');
const reportRoutes = require('./routes/report');
const settingsRoutes = require('./routes/settings');
const { getKey, getApiToken } = require('./config');
const { buildInterviewerPrompt, buildSteerNote } = require('./prompts/interviewer');

const app = express();
const server = http.createServer(app);

// ─── Local-only guards ─────────────────────────────────────────────────────────
// Any web page can send requests to 127.0.0.1, so: (1) fixed Host allowlist against DNS
// rebinding, (2) a per-launch secret header on /api that other sites cannot read or set
// cross-origin, (3) JSON bodies only (no urlencoded/text forms).
const allowedHosts = () => { const p = server.address()?.port; return [`127.0.0.1:${p}`, `localhost:${p}`]; };
const hostOk = (h) => allowedHosts().includes(h);
const tokenOk = (t) => {
  const want = Buffer.from(getApiToken() || '');
  const got = Buffer.from(String(t || ''));
  return want.length > 0 && want.length === got.length && crypto.timingSafeEqual(want, got);
};

app.use((req, res, next) => (hostOk(req.headers.host) ? next() : res.status(403).end()));
app.use('/api', (req, res, next) => {
  if (!tokenOk(req.get('x-aaliya-token'))) return res.status(403).json({ error: 'Forbidden' });
  const ok = req.method === 'GET' || req.is('application/json') || (req.path === '/start-interview' && req.is('multipart/form-data'));
  return ok ? next() : res.status(415).json({ error: 'Unsupported content type' });
});

app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, '../public')));

app.use('/api', interviewRoutes);
app.use('/api', reportRoutes);
app.use('/api', settingsRoutes);

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// ─── Gemini Live WebSocket Proxy ───────────────────────────────────────────────
// Browser connects to ws://localhost:3000/live
// We proxy bidirectionally to the Gemini Live API, keeping the API key server-side.

const LIVE_MODEL = 'gemini-2.5-flash-native-audio-preview-12-2025';   // stable free-tier Live model
// Switch to 'gemini-2.5-flash-preview-native-audio-dialog' for native audio (paid tier)
const geminiWsUrl = () =>
  `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta` +
  `.GenerativeService.BidiGenerateContent?key=${getKey()}`;

const wss = new WebSocket.Server({ noServer: true, handleProtocols: (protocols) => [...protocols].find(p => p.startsWith('aaliya.')) || false });

server.on('upgrade', (req, socket, head) => {
  // Host AND Origin must match the allowlist built from the bound port (not from the
  // attacker-controlled Host header), and the secret travels as a WebSocket subprotocol.
  const url = new URL(req.url, 'http://x');
  const proto = String(req.headers['sec-websocket-protocol'] || '').split(',').map(s => s.trim()).find(s => s.startsWith('aaliya.'));
  const originOk = allowedHosts().some(h => req.headers.origin === `http://${h}`);
  if (url.pathname !== '/live' || !hostOk(req.headers.host) || !originOk || !proto || !tokenOk(proto.slice(7))) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

// ws throws on reserved codes (1005, 1006, 1015) that Gemini can report; map them to 1011
const safeClose = (ws, code) => {
  try {
    if (ws.readyState === WebSocket.OPEN) ws.close([1005, 1006, 1015].includes(code) || !code ? 1011 : code);
  } catch { try { ws.terminate(); } catch { /* already gone */ } }
};

wss.on('connection', (browserWs) => {
  console.log('[live-proxy] Browser connected');

  if (!getKey()) {
    browserWs.send(JSON.stringify({ error: 'No Gemini API key set. Add one in Settings.' }));
    browserWs.close();
    return;
  }

  let geminiWs = null;
  let sessionInit = false;      // waiting for first message (session data)
  let pendingMessages = [];         // messages from browser while Gemini WS opens

  // ── Open Gemini WS immediately ─────────────────────────────────────────────
  geminiWs = new WebSocket(geminiWsUrl());

  geminiWs.on('open', () => {
    console.log('[live-proxy] Gemini WS connected');

    // Flush any messages that arrived before Gemini was ready
    for (const msg of pendingMessages) {
      geminiWs.send(msg);
    }
    pendingMessages = [];
  });

  geminiWs.on('message', (data) => {
    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(data.toString());
    }
  });

  geminiWs.on('error', (err) => {
    console.error('[live-proxy] Gemini WS error:', err.message);
    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.send(JSON.stringify({ error: err.message }));
    }
    safeClose(browserWs, 1011);
  });

  geminiWs.on('close', (code, reason) => {
    console.log('[live-proxy] Gemini WS closed:', code, reason?.toString());
    safeClose(browserWs, code);
  });

  // ── Browser → Gemini ───────────────────────────────────────────────────────
  browserWs.on('message', (data) => {
    const raw = data.toString();

    // First message from browser is the session init: { type:'init', ...sessionData }
    if (!sessionInit) {
      sessionInit = true;
      let sessionData;
      try { sessionData = JSON.parse(raw); } catch { sessionData = {}; }

      const systemPrompt = buildInterviewerPrompt(sessionData);

      console.log(`[live-proxy] Session init — role: "${String(sessionData.targetRole).slice(0, 60)}", model: ${LIVE_MODEL}`);

      const setupMsg = JSON.stringify({
        setup: {
          model: `models/${LIVE_MODEL}`,
          // generationConfig — NOT "config"
          generationConfig: {
            responseModalities: ['AUDIO'],
            temperature: 0.3, // low: consistent, strict interviewer
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Aoede' },
              },
            },
          },
          // systemInstruction is a top-level field in setup, NOT inside generationConfig
          systemInstruction: {
            parts: [{ text: systemPrompt }],
          },
          // Transcription fields are also top-level in setup
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
      });

      if (geminiWs.readyState === WebSocket.OPEN) {
        geminiWs.send(setupMsg);
      } else {
        pendingMessages.unshift(setupMsg); // setup must be first
      }
      return;
    }

    // Steering / wrap-up requests become delimited facilitator notes (text turns);
    // everything else (audio, text) goes straight to Gemini
    let out = raw;
    if (raw.startsWith('{"type":')) try {
      const m = JSON.parse(raw);
      if (m.type === 'steer' || m.type === 'wrapup') {
        const note = m.type === 'steer'
          ? (String(m.text ?? '').trim() ? buildSteerNote(m.text) : '')
          : 'FACILITATOR NOTE: The time budget is used up. Wrap up now: at most one brief closing remark, then say your exact closing phrase.';
        if (!note) return;
        // Smoke-tested on gemini-2.5-flash-native-audio-preview-12-2025: clientContent with
        // turnComplete:false is silent but the model never applies it, so steering goes as
        // realtimeInput.text (applied; the interviewer replies with its next question). Wrap-up
        // as clientContent turnComplete:true works and yields the closing phrase.
        out = JSON.stringify(m.type === 'steer'
          ? { realtimeInput: { text: note } }
          : { clientContent: { turns: [{ role: 'user', parts: [{ text: note }] }], turnComplete: true } });
      }
    } catch { /* not JSON control message */ }
    if (geminiWs.readyState === WebSocket.OPEN) {
      geminiWs.send(out);
    } else {
      pendingMessages.push(out);
    }
  });

  browserWs.on('close', (code) => {
    console.log('[live-proxy] Browser disconnected:', code);
    if (geminiWs.readyState !== WebSocket.CLOSED) {
      geminiWs.close();
    }
  });

  browserWs.on('error', (err) => {
    console.error('[live-proxy] Browser WS error:', err.message);
    geminiWs?.close();
  });
});

module.exports = { server };
