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

// SVG icon strings for mic toggle (avoid emoji)
const MIC_ON_SVG  = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="21"/></svg>';
const MIC_OFF_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12"/><line x1="12" y1="19" x2="12" y2="23"/></svg>';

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
  }

  // Init Gemini Live engine
  live = new GeminiLive();

  live.onAISpeakStart = () => {
    orb && orb.setState('speaking');
    updateStatus('Aaliya is speaking…');
  };

  live.onAISpeakEnd = () => {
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
    orb && orb.setState('idle');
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
    currentAIText = text;
    showAaliyaMessage(text);
  };

  live.onInterviewComplete = (finalText) => {
    // Add Aaliya's closing line to transcript then end
    transcript.push({ speaker: 'aaliya', text: finalText, time: Date.now() });
    setTimeout(endInterview, 1500);
  };

  live.onError = (msg) => {
    console.error('[interview] GeminiLive error:', msg);
    updateStatus('⚠ ' + msg);
    orb && orb.setState('idle');
  };

  // Setup camera
  await initCamera();

  // Controls
  if (els['btn-start'])  els['btn-start'].addEventListener('click', startInterview);
  if (els['btn-end'])    els['btn-end'].addEventListener('click', endInterview);
  if (els['btn-mic'])    els['btn-mic'].addEventListener('click', toggleMic);
  if (els['btn-cam'])    els['btn-cam'].addEventListener('click', toggleCamera);
  if (els['btn-mic-toggle']) els['btn-mic-toggle'].addEventListener('click', toggleMic);
  if (els['btn-cam-toggle']) els['btn-cam-toggle'].addEventListener('click', toggleCamera);
  if (els['banner-close']) els['banner-close'].addEventListener('click', () => {
    els['warning-banner'] && els['warning-banner'].remove();
  });
  if (els['btn-generate-report']) els['btn-generate-report'].addEventListener('click', generateReport);

  // Handle window resize for canvas
  window.addEventListener('resize', () => {
    if (canvas && orb) {
      const r = canvas.getBoundingClientRect();
      canvas.width  = r.width  || 320;
      canvas.height = r.height || 320;
    }
  });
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
    cameraOn = true;
  } catch (err) {
    console.warn('Camera access denied:', err.message);
    cameraOn = false;
    if (els['cam-off-badge']) els['cam-off-badge'].classList.remove('hidden');
  }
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

  updateStatus('Connecting to Gemini Live…');
  orb && orb.setState('idle');

  try {
    // Connect to Gemini Live (provisions ephemeral token on server, opens WS)
    await live.connect(sessionData);

    if (els['interview-phase']) els['interview-phase'].textContent = 'Interview in Progress';

    // Send the opening context as a text turn so Aaliya greets the user
    const openingCtx = sessionData.openingMessage ||
      `The mock interview is beginning. Greet the candidate (${sessionData.candidateName || 'the candidate'}) professionally by name and ask your first interview question.`;

    live.sendText(openingCtx);
    transcript.push({ speaker: 'system', text: openingCtx, time: Date.now() });

    updateStatus('Aaliya is speaking — please wait…');
    orb && orb.setState('speaking');

  } catch (err) {
    console.error('startInterview error:', err);
    updateStatus('⚠ Failed to connect — ' + err.message);
    interviewStarted = false;
    if (els['btn-start']) els['btn-start'].classList.remove('hidden');
    if (els['btn-end'])   els['btn-end'].classList.add('hidden');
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
function endInterview() {
  if (interviewComplete) return;
  interviewComplete = true;
  listeningActive   = false;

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

  // Build a formatted transcript — filter out 'system' entries
  const formattedTranscript = transcript
    .filter(t => t.speaker !== 'system')
    .map(t => `${t.speaker === 'aaliya' ? 'Interviewer (Aaliya)' : 'Candidate'}: ${t.text}`)
    .join('\n\n');

  try {
    const blob = await API.generateReport({
      transcript: formattedTranscript,
      resumeText: sessionData.resumeText || '',
      targetRole: sessionData.targetRole,
      company:    sessionData.company || '',
      candidateName: sessionData.candidateName || 'Candidate',
    });

    // Download PDF
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    const safeDate = new Date().toISOString().split('T')[0];
    const safeName = (sessionData.candidateName || 'Candidate').replace(/[^a-zA-Z0-9]/g, '-');
    a.href     = url;
    a.download = `ZaraMock-Report-${safeName}-${safeDate}.pdf`;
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
  if (micMuted && listeningActive) {
    live.stopListening();
    listeningActive = false;
  }
}

function toggleCamera() {
  cameraOn = !cameraOn;
  if (cameraStream) {
    cameraStream.getVideoTracks().forEach(t => { t.enabled = cameraOn; });
  }
  if (els['cam-off-badge']) els['cam-off-badge'].classList.toggle('hidden', cameraOn);
  const camBtns = document.querySelectorAll('.cam-label');
  camBtns.forEach(lb => lb.textContent = cameraOn ? 'Camera On' : 'Camera Off');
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
  if (els['turn-count']) els['turn-count'].textContent = `Turn ${aaliyaTurns} of ~10`;
}
