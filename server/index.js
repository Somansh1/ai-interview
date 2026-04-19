require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');

const interviewRoutes = require('./routes/interview');
const reportRoutes = require('./routes/report');
const { buildInterviewerPrompt } = require('./prompts/interviewer');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(express.static(path.join(__dirname, '../public')));

app.use('/api', interviewRoutes);
app.use('/api', reportRoutes);

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// ─── Gemini Live WebSocket Proxy ───────────────────────────────────────────────
// Browser connects to ws://localhost:3000/live
// We proxy bidirectionally to the Gemini Live API, keeping the API key server-side.

const LIVE_MODEL = 'gemini-2.5-flash-native-audio-preview-12-2025';   // stable free-tier Live model
// Switch to 'gemini-2.5-flash-preview-native-audio-dialog' for native audio (paid tier)
const GEMINI_WS_URL =
  `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta` +
  `.GenerativeService.BidiGenerateContent?key=${process.env.GEMINI_API_KEY}`;

const wss = new WebSocket.Server({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname !== '/live') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (browserWs) => {
  console.log('[live-proxy] Browser connected');

  let geminiWs = null;
  let sessionInit = false;      // waiting for first message (session data)
  let pendingMessages = [];         // messages from browser while Gemini WS opens

  // ── Open Gemini WS immediately ─────────────────────────────────────────────
  geminiWs = new WebSocket(GEMINI_WS_URL);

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
    browserWs.close(1011, err.message);
  });

  geminiWs.on('close', (code, reason) => {
    console.log('[live-proxy] Gemini WS closed:', code, reason?.toString());
    if (browserWs.readyState === WebSocket.OPEN) {
      browserWs.close(code);
    }
  });

  // ── Browser → Gemini ───────────────────────────────────────────────────────
  browserWs.on('message', (data) => {
    const raw = data.toString();

    // First message from browser is the session init: { type:'init', ...sessionData }
    if (!sessionInit) {
      sessionInit = true;
      let sessionData;
      try { sessionData = JSON.parse(raw); } catch { sessionData = {}; }

      const { targetRole, company, resumeText, jobDescription } = sessionData;
      const systemPrompt = buildInterviewerPrompt(
        targetRole || 'Software Engineer',
        company || '',
        resumeText || '',
        jobDescription
      );

      console.log(`[live-proxy] Session init — role: "${targetRole}", model: ${LIVE_MODEL}`);

      const setupMsg = JSON.stringify({
        setup: {
          model: `models/${LIVE_MODEL}`,
          // generationConfig — NOT "config"
          generationConfig: {
            responseModalities: ['AUDIO'],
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

    // All subsequent messages go straight to Gemini
    if (geminiWs.readyState === WebSocket.OPEN) {
      geminiWs.send(raw);
    } else {
      pendingMessages.push(raw);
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

server.listen(PORT, () => {
  console.log('\n🎙  ZaraMock AI is running!');
  console.log(`🌐  http://localhost:${PORT}`);
  console.log('📄  Puppeteer will download Chrome on first PDF generation (~300MB)\n');
});
