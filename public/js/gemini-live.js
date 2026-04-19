/**
 * gemini-live.js — Gemini Live API client (via server-side WebSocket proxy)
 *
 * Connects to ws://localhost:3000/live (our proxy), which forwards to Gemini.
 * The API key stays server-side. The first message we send is session init data
 * (role, resume, etc.) — the server builds the system prompt and sends the
 * BidiGenerateContentSetup to Gemini.
 *
 * After setup is confirmed (setupComplete message), audio flows:
 *   Mic (16kHz PCM) → us → server proxy → Gemini
 *   Gemini audio (24kHz PCM b64) → server proxy → us → AudioContext → speakers
 *
 * Public API (matches old SpeechEngine interface used by interview.js):
 *   connect(sessionData)       Promise  — open proxy WS, send init, wait for setup
 *   startListening()           void     — start mic streaming
 *   stopListening()            void
 *   stopSpeaking()             void
 *   disconnect()               void
 *
 * Callbacks:
 *   onAISpeakStart / onAISpeakEnd
 *   onUserSpeechStart / onUserSpeechEnd(text)
 *   onUserTranscript(text)
 *   onAITranscript(text)
 *   onError(msg)
 *   onInterviewComplete(text)
 */

class GeminiLive {
  constructor() {
    this.supported = true;

    this._ws       = null;
    this._wsReady  = false;

    // Mic capture
    this._audioCtx    = null;
    this._micStream   = null;
    this._processor   = null;
    this._isListening = false;

    // Playback (gapless scheduling)
    this._playCtx        = null;
    this._nextPlayTime   = 0;
    this._isPlaying      = false;
    this._turnComplete   = false;
    this._pendingComplete = null;

    // Transcript accumulator for current AI turn
    this._outputTranscript = '';

    // Closing phrase that signals interview end
    this._CLOSING_PHRASE = 'that concludes our interview';

    // Callbacks
    this.onAISpeakStart      = null;
    this.onAISpeakEnd        = null;
    this.onUserSpeechStart   = null;
    this.onUserSpeechEnd     = null;
    this.onUserTranscript    = null;
    this.onAITranscript      = null;
    this.onError             = null;
    this.onInterviewComplete = null;
  }

  // ─── Public API ──────────────────────────────────────────────────────────────

  async connect(sessionData) {
    const wsUrl = `ws://${location.host}/live`;
    console.log('[GeminiLive] Connecting to proxy:', wsUrl);

    await this._openWebSocket(wsUrl, sessionData);
  }

  async startListening() {
    if (this._isListening) return;
    if (!this._wsReady) { console.warn('[GeminiLive] WS not ready'); return; }
    try {
      await this._initMic();
      this._isListening = true;
      if (this.onUserSpeechStart) this.onUserSpeechStart();
      console.log('[GeminiLive] Mic streaming started');
    } catch (err) {
      console.error('[GeminiLive] Mic error:', err);
      if (this.onError) this.onError('Microphone access failed: ' + err.message);
    }
  }

  stopListening() {
    this._stopMic();
    this._isListening = false;
  }

  /** Send a text message to Gemini (e.g. the opening context) */
  sendText(text) {
    if (!this._wsReady || this._ws?.readyState !== WebSocket.OPEN) {
      console.warn('[GeminiLive] Cannot send text — not ready');
      return;
    }
    this._ws.send(JSON.stringify({
      realtimeInput: { text },
    }));
  }

  stopSpeaking() {
    // Clear scheduled audio — can't cancel already-started AudioBufferSourceNodes
    // but we can flag that we don't want onAISpeakEnd to trigger more turns
    this._isPlaying   = false;
    this._turnComplete = false;
    if (this._playCtx) {
      this._playCtx.close().catch(() => {});
      this._playCtx = null;
      this._nextPlayTime = 0;
    }
    if (this.onAISpeakEnd) this.onAISpeakEnd();
  }

  disconnect() {
    this.stopListening();
    if (this._ws) { this._ws.close(); this._ws = null; }
    this._wsReady = false;
    if (this._playCtx) { this._playCtx.close().catch(() => {}); this._playCtx = null; }
  }

  // ─── WebSocket ────────────────────────────────────────────────────────────────

  _openWebSocket(url, sessionData) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this._ws = ws;

      const timeout = setTimeout(() => {
        reject(new Error('WebSocket connection timed out (15s)'));
        ws.close();
      }, 15000);

      ws.onopen = () => {
        console.log('[GeminiLive] Proxy WS open — sending session init');
        // Send session data as the very first message
        // Server uses this to build system prompt + send BidiGenerateContentSetup
        ws.send(JSON.stringify({
          type:           'init',
          targetRole:     sessionData.targetRole     || '',
          company:        sessionData.company        || '',
          resumeText:     sessionData.resumeText     || '',
          jobDescription: sessionData.jobDescription || '',
          candidateName:  sessionData.candidateName  || '',
        }));
      };

      ws.onmessage = (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }

        // The very first non-empty structured message is setupComplete
        if (!this._wsReady) {
          if (msg.setupComplete !== undefined || msg.serverContent !== undefined || msg.error) {
            if (msg.error) {
              clearTimeout(timeout);
              reject(new Error(msg.error));
              return;
            }
            clearTimeout(timeout);
            this._wsReady = true;
            console.log('[GeminiLive] Setup complete — ready');
            resolve();
            // If this first message also has serverContent, process it
            if (msg.serverContent) this._handleServerContent(msg.serverContent);
          }
          return;
        }

        // Normal message flow
        if (msg.error) {
          console.error('[GeminiLive] Server error:', msg.error);
          if (this.onError) this.onError(msg.error);
          return;
        }
        if (msg.serverContent) this._handleServerContent(msg.serverContent);
      };

      ws.onerror = (err) => {
        clearTimeout(timeout);
        console.error('[GeminiLive] WS error:', err);
        const msg = 'Connection to Gemini Live failed';
        if (!this._wsReady) reject(new Error(msg));
        if (this.onError) this.onError(msg);
      };

      ws.onclose = (ev) => {
        clearTimeout(timeout);
        console.log('[GeminiLive] WS closed:', ev.code, ev.reason);
        this._wsReady = false;
      };
    });
  }

  // ─── Message handler ─────────────────────────────────────────────────────────

  _handleServerContent(sc) {
    // ── Audio from Gemini ─────────────────────────────────────────────────────
    if (sc.modelTurn?.parts) {
      for (const part of sc.modelTurn.parts) {
        if (part.inlineData?.mimeType?.startsWith('audio/')) {
          const buf = this._b64ToArrayBuffer(part.inlineData.data);
          this._scheduleChunk(buf);
        }
      }
    }

    // ── User input transcription ───────────────────────────────────────────────
    if (sc.inputTranscription) {
      const { text, finished } = sc.inputTranscription;
      if (text && this.onUserTranscript) this.onUserTranscript(text);
      if (finished && this.onUserSpeechEnd) this.onUserSpeechEnd(text || '');
    }

    // ── Aaliya output transcription ────────────────────────────────────────────
    if (sc.outputTranscription?.text) {
      this._outputTranscript += sc.outputTranscription.text;
      if (this.onAITranscript) this.onAITranscript(this._outputTranscript);
    }

    // ── Turn complete ──────────────────────────────────────────────────────────
    if (sc.turnComplete) {
      const fullText         = this._outputTranscript.trim();
      this._outputTranscript = '';
      this._turnComplete     = true;

      if (fullText && this.onAITranscript) this.onAITranscript(fullText);

      // Check for interview closing phrase
      if (fullText.toLowerCase().includes(this._CLOSING_PHRASE)) {
        console.log('[GeminiLive] Closing phrase detected');
        this._pendingComplete = fullText;
      }
    }
  }

  // ─── Microphone (16kHz PCM → proxy WS) ───────────────────────────────────────

  async _initMic() {
    this._micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    this._audioCtx  = new AudioContext({ sampleRate: 16000 });
    const source    = this._audioCtx.createMediaStreamSource(this._micStream);
    this._processor = this._audioCtx.createScriptProcessor(4096, 1, 1);

    this._processor.onaudioprocess = (e) => {
      if (!this._isListening || !this._wsReady) return;
      if (this._ws?.readyState !== WebSocket.OPEN) return;
      const pcm16 = this._float32ToPCM16(e.inputBuffer.getChannelData(0));
      this._ws.send(JSON.stringify({
        realtimeInput: {
          audio: {
            data:     this._ab2b64(pcm16.buffer),
            mimeType: 'audio/pcm;rate=16000',
          },
        },
      }));
    };

    source.connect(this._processor);
    this._processor.connect(this._audioCtx.destination);
  }

  _stopMic() {
    this._processor?.disconnect();
    this._processor = null;
    this._micStream?.getTracks().forEach(t => t.stop());
    this._micStream = null;
    if (this._audioCtx) {
      this._audioCtx.close().catch(() => {});
      this._audioCtx = null;
    }
    this._isListening = false;
  }

  // ─── Gapless audio playback (24kHz PCM from Gemini) ──────────────────────────

  _scheduleChunk(pcmBuffer) {
    if (!this._playCtx) {
      this._playCtx      = new AudioContext({ sampleRate: 24000 });
      this._nextPlayTime = this._playCtx.currentTime + 0.05; // 50ms initial buffer
    }

    if (!this._isPlaying) {
      this._isPlaying = true;
      if (this.onAISpeakStart) this.onAISpeakStart();
    }

    // Convert raw 16-bit PCM to Float32
    const samples = pcmBuffer.byteLength / 2;
    const int16   = new Int16Array(pcmBuffer);
    const f32     = new Float32Array(samples);
    for (let i = 0; i < samples; i++) f32[i] = int16[i] / 32768;

    const audio = this._playCtx.createBuffer(1, samples, 24000);
    audio.copyToChannel(f32, 0);

    const src = this._playCtx.createBufferSource();
    src.buffer = audio;
    src.connect(this._playCtx.destination);

    const startAt      = Math.max(this._nextPlayTime, this._playCtx.currentTime + 0.01);
    src.start(startAt);
    this._nextPlayTime = startAt + audio.duration;

    src.onended = () => {
      const ctx = this._playCtx;
      if (!ctx) return;
      // Only call onAISpeakEnd when: this was the last chunk AND turn is complete
      const allDone = this._nextPlayTime <= ctx.currentTime + 0.08;
      if (allDone && this._turnComplete) {
        this._isPlaying    = false;
        this._turnComplete = false;
        if (this.onAISpeakEnd) this.onAISpeakEnd();

        if (this._pendingComplete) {
          const text = this._pendingComplete;
          this._pendingComplete = null;
          setTimeout(() => { if (this.onInterviewComplete) this.onInterviewComplete(text); }, 800);
        }
      }
    };
  }

  // ─── Utility ─────────────────────────────────────────────────────────────────

  _float32ToPCM16(f32) {
    const out = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) {
      const s = Math.max(-1, Math.min(1, f32[i]));
      out[i]  = s < 0 ? s * 0x8000 : s * 0x7FFF;
    }
    return out;
  }

  _ab2b64(buf) {
    const bytes  = new Uint8Array(buf);
    let   binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  _b64ToArrayBuffer(b64) {
    const binary = atob(b64);
    const bytes  = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }
}

window.GeminiLive = GeminiLive;
