/**
 * interview.js — Main interview orchestrator
 * Manages the full conversation loop via Gemini Live WebSocket.
 * Aaliya speaks → user responds → repeat (all audio, no TTS/STT hacks).
 */

// ─── State ────────────────────────────────────────────────────────────────────
let sessionData      = null;
let transcript       = []; // { speaker: 'aaliya'|'user', text: string, time: number }
let interviewStarted = false;
let interviewComplete = false;
let cameraStream     = null;
let orb              = null;
let live             = null;   // GeminiLive instance
let micMuted         = false;
let cameraOn         = true;
let listeningActive  = false;
let endedEarly       = false;  // user pressed End before the interviewer closed or time ran out
let startedAt        = 0;
let timerId          = null;
let timeUpHandled    = false;
let wrapTimer        = null;

// SVG icon strings for mic toggle (avoid emoji)
const MIC_ON_SVG  = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="21"/></svg>';
const MIC_OFF_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12"/><line x1="12" y1="19" x2="12" y2="23"/></svg>';

// ─── Delivery measurement (client-side VAD) ──────────────────────────────────
// RMS of a mic frame above this counts as speech. Calibration knob: raise it in noisy rooms,
// lower it for quiet mics.
const VAD_RMS_THRESHOLD = 0.015;
const ORB_MIC_GAIN = 8; // ponytail: calibration knob, tune to mic
const ORB_OUT_GAIN = 3; // ponytail: calibration knob, tune to speakers
let orbRaf = 0;
function stopOrbLevel() { cancelAnimationFrame(orbRaf); orbRaf = 0; orb && orb.setLevel(0); }
const PAUSE_MS = 2000;            // silence inside an answer at least this long is logged as a pause
const FRAME_SEND_MS = 1000;       // live video at ~1 fps
const SAMPLE_EVERY_MS = 15000;    // evaluator frame sample spacing (doubles when the cap thins the set)
const MAX_SAMPLES = 20;

const delivery = { latencies: [], pauses: [], speechMs: 0, silenceMs: 0 };
let aiSpeaking = false;
let awaitingAnswer = false;       // interviewer finished, candidate has not started yet
let inAnswer = false;
let turnEndedAt = 0;
let silenceRun = 0;

const relSec = () => (startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0);

/** Called per mic frame (~256 ms). Records response latency, mid-answer pauses and silence. */
function onMicFrame(rms, frameMs) {
  if (!aiSpeaking && orb) orb.setLevel(Math.min(1, rms * ORB_MIC_GAIN));
  if (aiSpeaking || interviewComplete || !startedAt) return;  // ignore echo of the interviewer
  const speaking = rms > VAD_RMS_THRESHOLD;
  if (awaitingAnswer) {
    if (!speaking) return;
    delivery.latencies.push({ t: relSec(), ms: Math.round(Date.now() - turnEndedAt) });
    awaitingAnswer = false; inAnswer = true; silenceRun = 0;
    setSteerLocked(true);
  }
  if (!inAnswer) return;
  if (speaking) {
    // Silence is only counted once speech resumes, so the wait for the interviewer's reply is excluded
    if (silenceRun >= PAUSE_MS) delivery.pauses.push({ t: relSec(), ms: Math.round(silenceRun) });
    delivery.silenceMs += silenceRun;
    delivery.speechMs += frameMs;
    silenceRun = 0;
  } else {
    silenceRun += frameMs;
  }
}

// ─── Camera frames: live video + capped in-memory samples for the evaluator ───
// Frames are never written to disk and never included in the PDF.
let frameTimer = null;
let sampleEveryMs = SAMPLE_EVERY_MS;
let lastSampleAt = 0;
const samples = [];
let cameraEverOn = false;
const frameCanvas = document.createElement('canvas');

function captureFrame() {
  const v = els['camera-video'];
  if (!cameraOn || !cameraStream || !v || !v.videoWidth) return;
  frameCanvas.width = 640;
  frameCanvas.height = Math.round(640 * v.videoHeight / v.videoWidth);
  frameCanvas.getContext('2d').drawImage(v, 0, 0, frameCanvas.width, frameCanvas.height);
  const b64 = frameCanvas.toDataURL('image/jpeg', 0.6).split(',')[1];
  live.sendVideoFrame(b64);
  const now = Date.now();
  if (now - lastSampleAt >= sampleEveryMs) {
    lastSampleAt = now;
    samples.push(b64);
    if (samples.length > MAX_SAMPLES) {          // thin to every other frame, sample half as often
      for (let i = 0; i < samples.length; i += 1) samples.splice(i + 1, 1);
      sampleEveryMs *= 2;
    }
  }
}

function startFrameLoop() {
  if (!frameTimer) frameTimer = setInterval(captureFrame, FRAME_SEND_MS);
}

// Transcript accumulators (GeminiLive gives us streaming text)
let currentUserText  = '';
let currentAIText    = '';

// ─── DOM Refs ─────────────────────────────────────────────────────────────────
const els = {};

document.addEventListener('DOMContentLoaded', async () => {
  // Gather DOM refs
  const ids = [
    'orb-canvas', 'btn-start', 'btn-end', 'btn-mic', 'btn-cam',
    'camera-video', 'cam-off-badge', 'cam-placeholder',
    'status-text', 'aaliya-msg', 'aaliya-msg-box',
    'user-transcript', 'mic-status', 'turn-count',
    'interview-phase', 'loading-overlay', 'completion-overlay',
    'btn-generate-report', 'report-loading', 'btn-mic-toggle',
    'btn-cam-toggle', 'warning-banner', 'banner-close',
    'text-input', 'btn-send', 'text-input-area',
    'timer', 'timer-live', 'steer-form', 'conn-status', 'key-link', 'btn-steer', 'steer-input', 'steer-ok',
  ];
  ids.forEach(id => { els[id] = document.getElementById(id); });

  // Load session from storage
  const raw = sessionStorage.getItem('interviewData');
  if (!raw) { window.location.href = '/setup.html'; return; }
  sessionData = JSON.parse(raw);

  // Fill in UI labels
  const roleLabel = document.getElementById('role-label');
  if (roleLabel) roleLabel.textContent =
    `${sessionData.targetRole}${sessionData.company ? ' at ' + sessionData.company : ''}`;

  const candidateChip = document.getElementById('candidate-chip');
  if (candidateChip && sessionData.candidateName) {
    candidateChip.textContent = sessionData.candidateName;
  }

  // Init orb
  const canvas = els['orb-canvas'];
  if (canvas) {
    const rect = canvas.getBoundingClientRect();
    canvas.width  = rect.width  || 320;
    canvas.height = rect.height || 320;
    orb = new ParticleOrb(canvas);
    orb.setState('idle');
    orb.onPress = toggleMic;   // pressing the orb mutes, same as the mic button
  }

  // Init Gemini Live engine
  live = new GeminiLive();

  live.onMicLevel = onMicFrame;
  live.onConnectionChange = (state) => setConn(state);

  live.onAITurnComplete = (text) => {
    transcript.push({ speaker: 'aaliya', text, time: Date.now() });
    updateTurnCount();
  };

  live.onAISpeakStart = () => {
    aiSpeaking = true; awaitingAnswer = false; inAnswer = false;
    setSteerLocked(false);
    orb && orb.setState('speaking');
    cancelAnimationFrame(orbRaf);
    const tick = () => { orb && orb.setLevel(Math.min(1, live.outputLevel() * ORB_OUT_GAIN)); orbRaf = requestAnimationFrame(tick); };
    tick();
    updateStatus('Aaliya is speaking…');
  };

  live.onAISpeakEnd = (endedAt) => {
    aiSpeaking = false;
    stopOrbLevel();
    if (interviewStarted && !interviewComplete) { awaitingAnswer = true; inAnswer = false; turnEndedAt = endedAt || Date.now(); }
    orb && orb.setState('idle');
    if (interviewStarted && !interviewComplete) {
      // After Aaliya finishes a turn, start listening for the user
      startListeningCycle();
    }
  };

  live.onUserSpeechStart = () => {
    orb && orb.setState('listening');
    updateStatus('Listening to you…');
    listeningActive = true;
  };

  live.onUserSpeechEnd = (text) => {
    listeningActive = false;
    if (!text || text.trim().length < 2) return;
    // Add user turn to transcript
    transcript.push({ speaker: 'user', text: text.trim(), time: Date.now() });
    updateTurnCount();
    if (els['user-transcript']) {
      els['user-transcript'].textContent = text;
      els['user-transcript'].parentElement?.classList.remove('hidden');
    }
    // Switch orb to "thinking" while Gemini processes
    orb && orb.setState('thinking');
    updateStatus('Aaliya is thinking…');
    showAaliyaMessage('…');
  };

  live.onUserTranscript = (text) => {
    currentUserText = text;
    if (els['user-transcript']) {
      els['user-transcript'].textContent = text;
      els['user-transcript'].parentElement?.classList.remove('hidden');
    }
  };

  live.onAITranscript = (text) => {
    // The model is responding, so the candidate's answer is over: stop counting silence
    inAnswer = false; awaitingAnswer = false;
    setSteerLocked(false);
    currentAIText = text;
    showAaliyaMessage(text);
  };

  live.onInterviewComplete = (finalText) => {
    setTimeout(endInterview, 1500);
  };

  live.onError = (msg) => {
    console.error('[interview] GeminiLive error:', msg);
    updateStatus('⚠ ' + msg);
    orb && orb.setState('idle');
  };

  // Camera is opt-in (chosen on the setup screen); otherwise show it as off
  if (sessionData.camera) await initCamera();
  else setCameraUI(false);

  // Controls
  if (els['btn-start'])  els['btn-start'].addEventListener('click', startInterview);
  if (els['btn-end'])    els['btn-end'].addEventListener('click', () => endInterview(!timeUpHandled));
  if (els['btn-mic'])    els['btn-mic'].addEventListener('click', toggleMic);
  if (els['btn-cam'])    els['btn-cam'].addEventListener('click', toggleCamera);
  if (els['btn-mic-toggle']) els['btn-mic-toggle'].addEventListener('click', toggleMic);
  if (els['btn-cam-toggle']) els['btn-cam-toggle'].addEventListener('click', toggleCamera);
  if (els['banner-close']) els['banner-close'].addEventListener('click', () => {
    els['warning-banner'] && els['warning-banner'].remove();
  });
  if (els['steer-form']) els['steer-form'].addEventListener('submit', sendSteer);
  if (els['btn-generate-report']) els['btn-generate-report'].addEventListener('click', generateReport);
});

// ─── Camera ───────────────────────────────────────────────────────────────────
async function initCamera() {
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    const video = els['camera-video'];
    if (video) {
      video.srcObject = cameraStream;
      video.classList.remove('hidden');
    }
    if (els['cam-placeholder']) els['cam-placeholder'].classList.add('hidden');
    if (els['cam-off-badge'])   els['cam-off-badge'].classList.add('hidden');
    setCameraUI(true);
  } catch (err) {
    console.warn('Camera access denied:', err.message);
    cameraStream = null;
    setCameraUI(false);
  }
}

function setCameraUI(on) {
  cameraOn = on;
  if (on) cameraEverOn = true;
  const video = els['camera-video'];
  if (video) video.classList.toggle('hidden', !on);
  if (els['cam-placeholder']) els['cam-placeholder'].classList.toggle('hidden', on);
  if (els['cam-off-badge'])   els['cam-off-badge'].classList.toggle('hidden', on);
  const camBtn = els['btn-cam'];
  if (camBtn) { camBtn.classList.toggle('off', !on); camBtn.setAttribute('aria-label', on ? 'Turn camera off' : 'Turn camera on'); }
}

// ─── Start Interview ──────────────────────────────────────────────────────────
async function startInterview() {
  if (interviewStarted) return;
  interviewStarted = true;

  // Update UI
  if (els['btn-start'])        els['btn-start'].classList.add('hidden');
  if (els['btn-end'])          els['btn-end'].classList.remove('hidden');
  if (els['interview-phase'])  els['interview-phase'].textContent = 'Connecting to Aaliya…';
  if (els['aaliya-msg-box'])   els['aaliya-msg-box'].classList.remove('hidden');

  // No key: point at Settings instead of failing later
  try {
    const st = await API.getSettings();
    if (!st.hasKey) {
      interviewStarted = false;
      if (els['btn-start']) els['btn-start'].classList.remove('hidden');
      if (els['btn-end'])   els['btn-end'].classList.add('hidden');
      if (els['interview-phase']) els['interview-phase'].textContent = 'Interview';
      els['key-link'] && els['key-link'].classList.remove('hidden');
      return updateStatus('Add your Gemini key in Settings to start.');
    }
  } catch (_) { /* fall through; connect will report the problem */ }

  updateStatus('Connecting to Gemini Live…');
  setConn('connecting');
  orb && orb.setState('idle');

  try {
    // Connect to Gemini Live (provisions ephemeral token on server, opens WS)
    await live.connect(sessionData);

    if (els['interview-phase']) els['interview-phase'].textContent = 'Interview in Progress';

    // Send the opening context as a text turn so Aaliya greets the user
    const openingCtx =
      `The mock interview is beginning. Greet the candidate (${sessionData.candidateName || 'the candidate'}) professionally by name and ask your first interview question.`;

    live.sendText(openingCtx);
    transcript.push({ speaker: 'system', text: openingCtx, time: Date.now() });

    updateStatus('Aaliya is speaking — please wait…');
    orb && orb.setState('speaking');
    startTimer();
    startFrameLoop();
    if (els['steer-form']) els['steer-form'].classList.remove('hidden');

  } catch (err) {
    console.error('startInterview error:', err);
    updateStatus('⚠ Failed to connect — ' + err.message);
    interviewStarted = false;
    if (els['btn-start']) els['btn-start'].classList.remove('hidden');
    if (els['btn-end'])   els['btn-end'].classList.add('hidden');
  }
}

// ─── Timer ────────────────────────────────────────────────────────────────────
const announced = {};
function startTimer() {
  startedAt = Date.now();
  const total = (sessionData.duration || 10) * 60;
  const el = els['timer'];
  el.classList.remove('hidden');
  const tick = () => {
    const left = Math.max(0, Math.ceil(total - (Date.now() - startedAt) / 1000));
    el.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    el.classList.toggle('low', left <= 60 && left > 0);
    // Screen-reader announcements only at the 60 s and 10 s marks
    if (left === 60 && !announced[60]) { announced[60] = true; els['timer-live'].textContent = 'One minute remaining'; }
    if (left === 10 && !announced[10]) { announced[10] = true; els['timer-live'].textContent = 'Ten seconds remaining'; }
    if (left === 0 && !timeUpHandled && !interviewComplete) onTimeUp();
  };
  tick();
  timerId = setInterval(tick, 1000);
}

// Time is up: ask the interviewer to wrap up (its closing phrase triggers endInterview);
// if it never does, end anyway after 45 s.
function onTimeUp() {
  timeUpHandled = true;
  updateStatus('Time is up — Aaliya is wrapping up…');
  if (!live.sendControl('wrapup')) return endInterview(false);
  wrapTimer = setTimeout(endInterview, 45000);
}

// ─── Steering ─────────────────────────────────────────────────────────────────
const STEER_HINT = 'Steer while the interviewer is talking';
let steerLocked = false;
function setSteerLocked(on) {
  if (on === steerLocked) return;
  steerLocked = on;
  if (els['steer-input']) els['steer-input'].disabled = on;
  if (els['btn-steer']) els['btn-steer'].disabled = on;
  const ok = els['steer-ok'];
  if (ok && (on || ok.textContent === STEER_HINT)) ok.textContent = on ? STEER_HINT : '';
}

function sendSteer(e) {
  e.preventDefault();
  const input = els['steer-input'];
  const text = input.value.trim();
  if (!text || interviewComplete || steerLocked) return;
  if (live.sendControl('steer', text)) {
    input.value = '';
    const btn = els['btn-steer'];
    btn.classList.add('sent');
    setTimeout(() => btn.classList.remove('sent'), 1800);
    els['steer-ok'].textContent = 'Noted. Aaliya will adjust from her next question.';
    setTimeout(() => { els['steer-ok'].textContent = ''; }, 4000);
  } else {
    els['steer-ok'].textContent = 'Not connected yet.';
    setTimeout(() => { els['steer-ok'].textContent = ''; }, 4000);
  }
}

// ─── Listening cycle ──────────────────────────────────────────────────────────
function startListeningCycle() {
  if (interviewComplete || micMuted) return;
  listeningActive = true;
  updateStatus('Your turn — speak your answer');
  orb && orb.setState('listening');
  live.startListening();
}

// ─── End Interview ────────────────────────────────────────────────────────────
function endInterview(early = false) {
  if (interviewComplete) return;
  endedEarly = early === true;
  interviewComplete = true;
  listeningActive   = false;
  clearInterval(timerId);
  clearInterval(frameTimer);
  clearTimeout(wrapTimer);
  live.flushTranscript();   // keep the answer in progress when End is pressed or time runs out
  stopOrbLevel();

  live.stopSpeaking();
  live.stopListening();
  live.disconnect();
  orb && orb.setState('idle');

  // Stop camera
  if (cameraStream) cameraStream.getTracks().forEach(t => t.stop());

  // Show completion overlay
  if (els['completion-overlay']) els['completion-overlay'].classList.remove('hidden');
  if (els['btn-end'])            els['btn-end'].classList.add('hidden');
}

// ─── Generate Report ──────────────────────────────────────────────────────────
async function generateReport() {
  if (els['btn-generate-report']) els['btn-generate-report'].disabled = true;
  if (els['report-loading'])      els['report-loading'].classList.remove('hidden');

  // Turns with seconds-from-start timestamps; the server formats them and scores delivery
  const turns = transcript
    .filter(t => t.speaker !== 'system')
    .map(t => ({ speaker: t.speaker, text: t.text, t: Math.max(0, Math.round((t.time - startedAt) / 1000)) }));

  try {
    const blob = await API.generateReport({
      turns,
      delivery,
      frames: cameraEverOn ? samples : [],
      resumeText: sessionData.resumeText || '',
      targetRole: sessionData.targetRole,
      company:    sessionData.company || '',
      candidateName: sessionData.candidateName || 'Candidate',
      level:         sessionData.level,
      interviewType: sessionData.interviewType,
      durationMin:   sessionData.duration,
      elapsedMin:    startedAt ? Math.round((Date.now() - startedAt) / 60000) : 0,
      endedEarly,
    });

    // Download PDF
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    const safeDate = new Date().toISOString().split('T')[0];
    const safeName = (sessionData.candidateName || 'Candidate').replace(/[^a-zA-Z0-9]/g, '-');
    a.href     = url;
    a.download = `AaliyaMock-Report-${safeName}-${safeDate}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    sessionStorage.removeItem('interviewData');

    if (els['report-loading']) els['report-loading'].classList.add('hidden');
    const btn = els['btn-generate-report'];
    if (btn) {
      btn.textContent = '✓ Report Downloaded';
      btn.style.background = 'var(--green)';
    }
  } catch (err) {
    console.error('Report error:', err);
    if (els['report-loading']) els['report-loading'].classList.add('hidden');
    if (els['btn-generate-report']) {
      els['btn-generate-report'].disabled = false;
      els['btn-generate-report'].textContent = 'Retry — Generate Report';
    }
    alert('Report generation failed: ' + err.message);
  }
}

// ─── Controls ─────────────────────────────────────────────────────────────────
function toggleMic() {
  micMuted = !micMuted;
  const icons  = document.querySelectorAll('.mic-icon');
  const labels = document.querySelectorAll('.mic-label');
  icons.forEach(ic  => ic.innerHTML      = micMuted ? MIC_OFF_SVG : MIC_ON_SVG);
  labels.forEach(lb => lb.textContent    = micMuted ? 'Unmute' : 'Mute');
  const micBtn = els['btn-mic'];
  if (micBtn) { micBtn.setAttribute('aria-pressed', micMuted); micBtn.setAttribute('aria-label', micMuted ? 'Unmute microphone' : 'Mute microphone'); }
  orb && orb.setMuted(micMuted);
  if (micMuted) {
    // Muted time must not count as latency or silence
    live.stopListening();
    listeningActive = false;
    awaitingAnswer = false; inAnswer = false; silenceRun = 0;
    setSteerLocked(false);
  } else if (interviewStarted && !interviewComplete) {
    if (!aiSpeaking) { awaitingAnswer = true; inAnswer = false; turnEndedAt = Date.now(); }
    startListeningCycle();   // restart capture right away
  }
}

async function toggleCamera() {
  if (!cameraStream) { await initCamera(); return; }   // first time on: ask for the camera now
  const on = !cameraOn;
  cameraStream.getVideoTracks().forEach(t => { t.enabled = on; });
  setCameraUI(on);
}

// Connection pill in the controls bar, driven by the live WebSocket state
function setConn(state) {
  const el = els['conn-status'];
  if (!el) return;
  el.dataset.state = state;
  el.textContent = { idle: 'Not connected', connecting: 'Connecting…', connected: 'Connected', down: 'Disconnected' }[state] || state;
}

// ─── UI Helpers ───────────────────────────────────────────────────────────────
function updateStatus(text) {
  if (els['status-text']) els['status-text'].textContent = text;
}

function showAaliyaMessage(text) {
  if (els['aaliya-msg']) els['aaliya-msg'].textContent = text;
}

function updateTurnCount() {
  const aaliyaTurns = transcript.filter(t => t.speaker === 'aaliya').length;
  if (els['turn-count']) els['turn-count'].textContent = `Question ${aaliyaTurns}`;
}
