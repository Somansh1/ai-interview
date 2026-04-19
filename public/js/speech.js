/**
 * speech.js — Web Speech API wrapper for voice interview
 * Handles STT (user → text) and TTS (text → Aaliya's voice)
 */

class SpeechEngine {
  constructor() {
    this.recognition = null;
    this.synthesis = window.speechSynthesis;
    this.preferredVoice = null;
    this.isListening = false;
    this.isSpeaking = false;
    this.finalTranscript = '';
    this.supported = false;

    // Callbacks
    this.onUserSpeechStart = null;
    this.onUserSpeechEnd = null;   // (finalText: string) => void
    this.onUserTranscript = null;  // (text: string, isFinal: bool) => void
    this.onAISpeakStart = null;
    this.onAISpeakEnd = null;
    this.onError = null;

    this._initSTT();
    this._loadVoices();
  }

  _initSTT() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      console.warn('[speech] Speech Recognition not supported in this browser');
      return;
    }
    this.supported = true;
    this.recognition = new SR();
    this.recognition.continuous = false;
    this.recognition.interimResults = true;
    this.recognition.lang = 'en-US';
    this.recognition.maxAlternatives = 1;

    this.recognition.onstart = () => {
      this.isListening = true;
      this.finalTranscript = '';
      if (this.onUserSpeechStart) this.onUserSpeechStart();
    };

    this.recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript;
        if (event.results[i].isFinal) this.finalTranscript += t;
        else interim += t;
      }
      const display = this.finalTranscript + interim;
      if (this.onUserTranscript) this.onUserTranscript(display, false);
    };

    this.recognition.onend = () => {
      this.isListening = false;
      const text = this.finalTranscript.trim();
      if (this.onUserSpeechEnd) this.onUserSpeechEnd(text);
      this.finalTranscript = '';
    };

    this.recognition.onerror = (e) => {
      this.isListening = false;
      console.error('[speech] STT error:', e.error);
      if (e.error !== 'no-speech' && this.onError) this.onError(e.error);
      if (this.onUserSpeechEnd) this.onUserSpeechEnd('');
    };
  }

  _loadVoices() {
    const setVoice = () => {
      const voices = this.synthesis.getVoices();
      if (!voices.length) return; // not ready yet

      // Explicit scored priority list — higher score wins.
      // Covers Chrome/Chromium Google voices, Edge neural voices, and macOS.
      const PRIORITY = [
        // ── Chrome Google neural female (best quality) ─────────────────────
        { score: 100, match: v => v.name === 'Google UK English Female' },
        { score:  99, match: v => v.name === 'Google US English Female' },
        { score:  98, match: v => /google.*female/i.test(v.name) && v.lang.startsWith('en') },
        // ── Microsoft Edge neural en-AU / en-NZ / en-GB female ─────────────
        { score:  95, match: v => /Microsoft Natasha/i.test(v.name) },
        { score:  94, match: v => /Microsoft Aria/i.test(v.name) },
        { score:  93, match: v => /Microsoft Jenny/i.test(v.name) },
        { score:  92, match: v => /Microsoft Libby/i.test(v.name) },
        { score:  91, match: v => /Microsoft Sonia/i.test(v.name) },
        { score:  90, match: v => /Microsoft Emma/i.test(v.name) },
        { score:  89, match: v => /Microsoft Hazel/i.test(v.name) },
        { score:  88, match: v => /Microsoft Susan/i.test(v.name) },
        { score:  87, match: v => /Microsoft Zira/i.test(v.name) },
        // ── macOS / iOS built-in ───────────────────────────────────────────
        { score:  85, match: v => v.name === 'Samantha' },
        { score:  84, match: v => v.name === 'Karen' },
        { score:  83, match: v => v.name === 'Moira' },
        { score:  82, match: v => v.name === 'Fiona' },
        { score:  81, match: v => v.name === 'Veena' },
        { score:  80, match: v => v.name === 'Tessa' },
        // ── Generic female keyword fallbacks ──────────────────────────────
        { score:  70, match: v => /female/i.test(v.name) && /en[-_](GB|AU|NZ)/i.test(v.lang) },
        { score:  60, match: v => /female/i.test(v.name) && v.lang.startsWith('en') },
        // ── Last resort: en-GB likely sounds female on most systems ────────
        { score:  30, match: v => /en[-_]GB/i.test(v.lang) },
      ];

      let best = null;
      let bestScore = -1;

      for (const voice of voices) {
        for (const rule of PRIORITY) {
          if (rule.score > bestScore && rule.match(voice)) {
            best = voice;
            bestScore = rule.score;
            break;
          }
        }
      }

      this.preferredVoice = best;
      if (best) {
        console.info(`[speech] Aaliya voice → "${best.name}" (${best.lang}) score=${bestScore}`);
      } else {
        console.warn('[speech] No preferred female voice found — browser default will be used');
      }
    };

    setVoice();
    if (this.synthesis.onvoiceschanged !== undefined) {
      this.synthesis.onvoiceschanged = setVoice;
    }
  }

  listen() {
    if (!this.recognition || this.isListening) return;
    try {
      this.recognition.start();
    } catch (e) {
      console.warn('[speech] Could not start recognition:', e);
    }
  }

  stopListening() {
    if (this.recognition && this.isListening) {
      try { this.recognition.stop(); } catch (e) { /* ignore */ }
    }
  }

  /**
   * Speak text with Aaliya's voice
   * @returns {Promise<void>} resolves when speech ends
   */
  speak(text) {
    return new Promise((resolve) => {
      this.synthesis.cancel();

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = this.preferredVoice;
      utterance.rate  = 0.95;  // slightly slower — natural interview pace
      utterance.pitch = 1.15;  // higher pitch → warmer, clearly female
      utterance.volume = 1.0;

      utterance.onstart = () => {
        this.isSpeaking = true;
        if (this.onAISpeakStart) this.onAISpeakStart();
      };

      utterance.onend = () => {
        this.isSpeaking = false;
        if (this.onAISpeakEnd) this.onAISpeakEnd();
        resolve();
      };

      utterance.onerror = (e) => {
        console.error('[speech] TTS error:', e);
        this.isSpeaking = false;
        if (this.onAISpeakEnd) this.onAISpeakEnd();
        resolve();
      };

      this.synthesis.speak(utterance);

      // Chrome bug: synthesis sometimes hangs, resume it
      const resumeTimer = setInterval(() => {
        if (!this.synthesis.speaking) {
          clearInterval(resumeTimer);
        } else if (this.synthesis.paused) {
          this.synthesis.resume();
        }
      }, 500);
    });
  }

  stopSpeaking() {
    this.synthesis.cancel();
    this.isSpeaking = false;
    if (this.onAISpeakEnd) this.onAISpeakEnd();
  }
}

window.SpeechEngine = SpeechEngine;
