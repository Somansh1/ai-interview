
const { mmss } = require('./scoring');

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Brand tones, all >= 4.5:1 on white
const GREEN = '#3a7d5c', TERRACOTTA = '#c44d2b', AMBER = '#8a5a00', RED = '#b33a3a', MUTED = '#555555';

function getScoreColor(score) {
  if (score >= 85) return GREEN;
  if (score >= 70) return '#1a1a1a';
  if (score >= 55) return AMBER;
  return RED;
}

function getGradeColor(grade) {
  if (!grade) return MUTED;
  if (grade.startsWith('A')) return GREEN;
  if (grade.startsWith('B')) return '#1a1a1a';
  if (grade.startsWith('C')) return AMBER;
  return RED;
}

function getRecColor(rec) {
  const map = { 'Strong Hire': GREEN, 'Hire': GREEN, 'On the Fence': AMBER, 'No Hire': RED };
  return map[rec] || MUTED;
}

function buildReportHTML(evaluation, candidateInfo, transcriptHash) {
  evaluation.overallScore = Math.max(0, Math.min(100, Math.round(Number(evaluation.overallScore) || 0)));
  const { candidateName: rawName, targetRole: rawRole, interviewDate } = candidateInfo;
  const candidateName = esc(rawName);
  const targetRole = esc(rawRole);
  const recColor = getRecColor(evaluation.recommendation);
  const gradeColor = getGradeColor(evaluation.grade);
  const scoreColor = getScoreColor(evaluation.overallScore);
  const scoreAngle = Math.round((evaluation.overallScore / 100) * 360);

  const list = (a) => (Array.isArray(a) ? a : []).filter(x => x && typeof x === 'object');
  const scoreRows = (items) => list(items).map(c => {
    const sc = Math.max(0, Math.min(10, Number(c.score) || 0));
    const color = getScoreColor(sc * 10);
    return `
    <div class="cat">
      <div class="cat-top">
        <span class="cat-name">${esc(c.name)}</span>
        <span class="cat-score" style="color:${color}">${sc}/10</span>
      </div>
      <div class="bar-bg">
        <div class="bar-fill" style="width:${sc * 10}%;background:${color}"></div>
      </div>
      <p class="cat-fb">${esc(c.justification)}</p>
    </div>`;
  }).join('');
  const categoriesHTML = scoreRows(evaluation.rubric);
  const competenciesHTML = scoreRows(evaluation.roleCompetencies);
  const presenceHTML = scoreRows(list(evaluation.presence).map(p => ({ ...p, justification: p.note })));

  const dv = evaluation.delivery || {};
  const lat = list(dv.latencies).map(l => l.ms);
  const counts = dv.counts || { fillers: { total: 0, byWord: {} }, stutters: [], copOuts: [], words: 0 };
  const speechTotal = (dv.speechMs || 0) + (dv.silenceMs || 0);
  const stat = (v, l) => `<div class="stat"><div class="stat-v">${esc(v)}</div><div class="stat-l">${esc(l)}</div></div>`;
  const deliveryHTML = [
    stat(lat.length ? (lat.reduce((a, b) => a + b, 0) / lat.length / 1000).toFixed(1) + ' s' : 'n/a', 'Avg response latency'),
    stat(lat.filter(ms => ms > 5000).length, 'Slow responses (>5 s)'),
    stat(list(dv.pauses).filter(p => p.ms > 2000).length, 'Long pauses (>2 s)'),
    stat(speechTotal ? Math.round((dv.silenceMs / speechTotal) * 100) + '%' : 'n/a', 'Silence while answering'),
    stat(counts.fillers.total, 'Filler words'),
    stat(list(counts.stutters).length, 'Repeated-word stutters'),
    stat(list(counts.copOuts).length, 'Cop-outs'),
    stat(counts.words, 'Words spoken'),
  ].join('');
  const fillerBreak = Object.entries(counts.fillers.byWord || {}).filter(([, n]) => n).map(([w, n]) => `${esc(w)} x${n}`).join(', ');
  const deductions = list(evaluation.deductions);
  const deductionsHTML = deductions.map(d => `
    <div class="ded"><span class="ded-pts">${d.points ? '-' + esc(d.points) : '0'}</span>
      <div><div class="cat-name">${esc(d.label)}</div><p class="cat-fb">${esc(d.detail)}</p></div></div>`).join('');
  const questionsHTML = list(evaluation.questionFeedback).map(q => `
    <div class="cat">
      <div class="cat-name">${esc(q.question)}</div>
      <p class="cat-fb">${esc(q.feedback)}</p>
    </div>`).join('');

  const strengthsHTML = (Array.isArray(evaluation.strengths) ? evaluation.strengths : []).map(s => `<li>${esc(s)}</li>`).join('');
  const improvHTML = (Array.isArray(evaluation.improvements) ? evaluation.improvements : []).map(i => `<li>${esc(i)}</li>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>AaliyaMock AI — Interview Report</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700;9..144,800&family=Work+Sans:wght@400;500;600;700&display=swap');
*{margin:0;padding:0;box-sizing:border-box}
:root{--bg:#f5f3ee;--card:#ffffff;--surface:#faf8f4;--ink:#1a1a1a;--ink2:#444444;--ink3:#555555;--line:rgba(26,26,26,0.12);--accent:#c44d2b;--display:'Fraunces',Georgia,serif;--body:'Work Sans','Segoe UI',system-ui,sans-serif}
body{font-family:var(--body);font-size:14px;background:var(--bg);color:var(--ink);padding:32px;min-height:100vh;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{max-width:780px;margin:0 auto;background:var(--card);border-radius:16px;overflow:hidden;border:1px solid var(--line)}
.header{padding:24px 40px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--line);background:var(--surface)}
.logo{font-family:var(--display);font-size:22px;font-weight:700;color:var(--ink);letter-spacing:-0.3px}
.logo-sub{font-size:13px;color:var(--ink3);margin-top:2px}
.report-label{font-size:12px;text-transform:uppercase;letter-spacing:1.5px;color:var(--accent);font-weight:600;text-align:right}
.report-date{font-size:13px;color:var(--ink3);margin-top:4px;text-align:right}
.hero{padding:32px 40px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--line)}
.candidate h1{font-family:var(--display);font-size:32px;font-weight:700;color:var(--ink);letter-spacing:-0.6px;line-height:1.1}
.candidate .role{font-size:15px;color:var(--ink2);margin-top:8px;font-weight:500}
.score-wrap{display:flex;flex-direction:column;align-items:center;gap:6px;flex-shrink:0}
.score-circle{width:108px;height:108px;border-radius:50%;background:conic-gradient(${scoreColor} 0deg ${scoreAngle}deg,#e6e2d9 ${scoreAngle}deg);display:flex;align-items:center;justify-content:center}
.score-inner{width:84px;height:84px;border-radius:50%;background:var(--card);display:flex;flex-direction:column;align-items:center;justify-content:center}
.score-num{font-family:var(--display);font-size:30px;font-weight:800;color:${scoreColor};line-height:1}
.score-lbl{font-size:12px;color:var(--ink3);text-transform:uppercase;letter-spacing:1px;margin-top:2px}
.badges{padding:16px 40px;display:flex;gap:10px;flex-wrap:wrap;border-bottom:1px solid var(--line)}
.badge{padding:8px 16px;border-radius:8px;font-size:14px;font-weight:600;border:1px solid}
.badge-grade{background:${gradeColor}14;border-color:${gradeColor}55;color:${gradeColor}}
.badge-rec{background:${recColor}14;border-color:${recColor}55;color:${recColor};flex:1}
.rec-reason{width:100%;font-size:13px;color:var(--ink3);line-height:1.5;margin-top:2px}
.section{padding:24px 40px;border-bottom:1px solid var(--line)}
.section-label{font-family:var(--display);font-size:18px;font-weight:700;color:var(--ink);margin-bottom:14px;letter-spacing:-0.2px}
.summary-text{font-size:14px;color:var(--ink2);line-height:1.7}
.cat{margin-bottom:20px}.cat:last-child{margin-bottom:0}
.cat-top{display:flex;justify-content:space-between;margin-bottom:6px}
.cat-name{font-size:14px;font-weight:600;color:var(--ink)}
.cat-score{font-size:14px;font-weight:700}
.bar-bg{height:6px;background:#e6e2d9;border-radius:3px;margin-bottom:8px;overflow:hidden}
.bar-fill{height:100%;border-radius:3px}
.cat-fb{font-size:13px;color:var(--ink2);line-height:1.6}
.two-col{display:grid;grid-template-columns:1fr 1fr;gap:0;padding:0}
.col-half{padding:24px 40px;border-bottom:1px solid var(--line)}
.col-half:first-child{border-right:1px solid var(--line)}
.strengths-list,.improv-list{list-style:none}
.strengths-list li,.improv-list li{font-size:14px;color:var(--ink2);padding:6px 0 6px 20px;position:relative;line-height:1.5}
.strengths-list li::before{content:'✓';position:absolute;left:0;color:#3a7d5c;font-size:13px;top:7px;font-weight:700}
.improv-list li::before{content:'→';position:absolute;left:0;color:#c44d2b;font-size:13px;top:7px;font-weight:700}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.stat{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.stat-v{font-family:var(--display);font-size:20px;font-weight:700;color:var(--ink)}
.stat-l{font-size:12px;color:var(--ink3);margin-top:3px}
.ded{display:flex;gap:14px;margin-bottom:14px}
.ded-pts{min-width:44px;font-size:15px;font-weight:700;color:#b33a3a}
.note-box{background:var(--surface);border-left:3px solid var(--accent);border-radius:4px 10px 10px 4px;padding:16px 20px}
.note-auth{font-size:13px;color:var(--accent);font-weight:600;margin-bottom:8px}
.note-text{font-size:14px;color:var(--ink2);line-height:1.7;font-style:italic}
.footer{padding:16px 40px;display:flex;justify-content:space-between;align-items:center;background:var(--surface)}
.footer-brand{font-size:12px;color:var(--ink3);font-weight:500}
.footer-hash{font-size:11px;color:var(--ink3);font-family:Consolas,monospace}
</style>
</head>
<body>
<div class="page">
  <div class="header">
    <div>
      <div class="logo">AaliyaMock AI</div>
      <div class="logo-sub">AI mock interview practice</div>
    </div>
    <div>
      <div class="report-label">Interview report</div>
      <div class="report-date">${interviewDate}</div>
    </div>
  </div>

  <div class="hero">
    <div class="candidate">
      <h1>${candidateName || 'Candidate'}</h1>
      <div class="role">${targetRole}</div>
    </div>
    <div class="score-wrap">
      <div class="score-circle">
        <div class="score-inner">
          <span class="score-num">${evaluation.overallScore}</span>
          <span class="score-lbl">Score</span>
        </div>
      </div>
    </div>
  </div>

  <div class="badges">
    <span class="badge badge-grade">Grade: ${esc(evaluation.grade)}</span>
    <span class="badge badge-rec">● ${esc(evaluation.recommendation)}</span>
    <span class="rec-reason">${esc(evaluation.recommendationReason)}</span>
  </div>

  <div class="section">
    <div class="section-label">Executive Summary</div>
    <p class="summary-text">${esc(evaluation.summary)}</p>
  </div>

  <div class="section">
    <div class="section-label">Performance Breakdown</div>
    ${evaluation.lowConfidence ? '<p class="cat-fb" style="margin-bottom:12px"><strong>Low confidence:</strong> fewer than 4 of the 6 criteria were scored, or only one evaluation run succeeded, so treat this result with caution.</p>' : ''}
    ${categoriesHTML}
  </div>

  ${competenciesHTML ? `<div class="section">
    <div class="section-label">Role-Specific Competencies</div>
    ${competenciesHTML}
  </div>` : ''}

  <div class="two-col">
    <div class="col-half">
      <div class="section-label">Key Strengths</div>
      <ul class="strengths-list">${strengthsHTML}</ul>
    </div>
    <div class="col-half">
      <div class="section-label">Areas to Improve</div>
      <ul class="improv-list">${improvHTML}</ul>
    </div>
  </div>

  <div class="section">
    <div class="section-label">Presence (camera)</div>
    ${evaluation.cameraUsed && presenceHTML ? presenceHTML : `<p class="cat-fb">${evaluation.cameraFallback ? 'Not assessed (fallback model): it cannot read camera frames.' : 'Not assessed: the camera was off.'} Visual criteria are not scored and do not affect the result.</p>`}
  </div>

  <div class="section">
    <div class="section-label">Delivery Metrics</div>
    <div class="stats">${deliveryHTML}</div>
    <p class="cat-fb" style="margin-top:12px">Measured from the microphone and transcript, not by the AI.${fillerBreak ? ` Fillers: ${fillerBreak}.` : ''} Live transcription may drop some disfluencies, so filler counts are a lower bound.</p>
  </div>

  <div class="section">
    <div class="section-label">Deductions</div>
    ${deductionsHTML || '<p class="cat-fb">No deductions.</p>'}
    ${deductions.length ? `<p class="cat-fb" style="margin-top:8px">Score = base ${esc(Math.round(evaluation.baseScore ?? 0))} minus deductions, clamped to 0-100.</p>` : ''}
  </div>

  ${questionsHTML ? `<div class="section">
    <div class="section-label">Question-by-Question Feedback</div>
    ${questionsHTML}
  </div>` : ''}

  <div class="section">
    <div class="section-label">Interviewer's Note</div>
    <div class="note-box">
      <div class="note-auth">✦ Aaliya, AI Interviewer</div>
      <p class="note-text">${esc(evaluation.interviewerNote)}</p>
    </div>
  </div>

  <div class="footer">
    <span class="footer-brand">AaliyaMock AI • Generated ${interviewDate} • Confidential</span>
    <span class="footer-hash">${evaluation.model ? esc(evaluation.model) + ' · median of ' + esc(evaluation.runsUsed) + '/' + esc(evaluation.runsRequested) + ' runs · ' : ''}sha256: ${transcriptHash}</span>
  </div>
</div>
</body>
</html>`;
}

// Renders the report HTML to PDF with Electron's built-in Chromium (no extra browser bundled)
async function generatePDF(html) {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    return await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { marginType: 'none' } });
  } finally {
    win.destroy();
  }
}

module.exports = { buildReportHTML, generatePDF };
