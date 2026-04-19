const puppeteer = require('puppeteer');
const crypto = require('crypto');

function getScoreColor(score) {
  if (score >= 85) return '#10b981';
  if (score >= 70) return '#6366f1';
  if (score >= 55) return '#f59e0b';
  return '#ef4444';
}

function getGradeColor(grade) {
  if (!grade) return '#6b7280';
  if (grade.startsWith('A')) return '#10b981';
  if (grade.startsWith('B')) return '#6366f1';
  if (grade.startsWith('C')) return '#f59e0b';
  return '#ef4444';
}

function getRecColor(rec) {
  const map = {
    'Strong Hire': '#10b981',
    'Hire': '#22d3ee',
    'On the Fence': '#f59e0b',
    'No Hire': '#ef4444',
  };
  return map[rec] || '#6b7280';
}

function buildReportHTML(evaluation, candidateInfo, transcriptHash) {
  const { candidateName, targetRole, interviewDate } = candidateInfo;
  const recColor = getRecColor(evaluation.recommendation);
  const gradeColor = getGradeColor(evaluation.grade);
  const scoreColor = getScoreColor(evaluation.overallScore);
  const scoreAngle = Math.round((evaluation.overallScore / 100) * 360);

  const categoriesHTML = (evaluation.categories || []).map(cat => `
    <div class="cat">
      <div class="cat-top">
        <span class="cat-name">${cat.name}</span>
        <span class="cat-score" style="color:${getScoreColor(cat.score)}">${cat.score}/100</span>
      </div>
      <div class="bar-bg">
        <div class="bar-fill" style="width:${cat.score}%;background:${getScoreColor(cat.score)}"></div>
      </div>
      <p class="cat-fb">${cat.feedback}</p>
    </div>`).join('');

  const strengthsHTML = (evaluation.strengths || []).map(s => `<li>${s}</li>`).join('');
  const improvHTML = (evaluation.improvements || []).map(i => `<li>${i}</li>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>ZaraMock AI — Interview Report</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap');
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Inter',sans-serif;background:#07070f;color:#dde1f0;padding:32px;min-height:100vh}
.page{max-width:780px;margin:0 auto;background:#0e0e1c;border-radius:20px;overflow:hidden;border:1px solid rgba(99,102,241,0.18)}
.header{background:linear-gradient(135deg,#13132a 0%,#0e0e1e 100%);padding:28px 40px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid rgba(99,102,241,0.18)}
.logo{font-size:20px;font-weight:800;background:linear-gradient(135deg,#6366f1,#00d4ff);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
.logo-sub{font-size:11px;color:#4b5563;margin-top:2px;font-weight:400}
.report-label{font-size:10px;text-transform:uppercase;letter-spacing:2px;color:#4b5563;text-align:right}
.report-date{font-size:12px;color:#6b7280;margin-top:4px;text-align:right}
.hero{padding:32px 40px;display:flex;justify-content:space-between;align-items:center;background:linear-gradient(180deg,rgba(99,102,241,0.04) 0%,transparent 100%);border-bottom:1px solid rgba(255,255,255,0.05)}
.candidate h1{font-size:28px;font-weight:700;color:#f0f0f8;letter-spacing:-0.5px}
.candidate .role{font-size:14px;color:#818cf8;margin-top:8px;font-weight:500}
.score-wrap{display:flex;flex-direction:column;align-items:center;gap:6px;flex-shrink:0}
.score-circle{width:108px;height:108px;border-radius:50%;background:conic-gradient(${scoreColor} 0deg ${scoreAngle}deg,rgba(255,255,255,0.05) ${scoreAngle}deg);display:flex;align-items:center;justify-content:center}
.score-inner{width:84px;height:84px;border-radius:50%;background:#0e0e1c;display:flex;flex-direction:column;align-items:center;justify-content:center}
.score-num{font-size:28px;font-weight:800;color:${scoreColor};line-height:1}
.score-lbl{font-size:9px;color:#4b5563;text-transform:uppercase;letter-spacing:1px;margin-top:2px}
.badges{padding:18px 40px;display:flex;gap:10px;flex-wrap:wrap;border-bottom:1px solid rgba(255,255,255,0.05)}
.badge{padding:7px 16px;border-radius:8px;font-size:13px;font-weight:600;border:1px solid}
.badge-grade{background:${gradeColor}1a;border-color:${gradeColor}44;color:${gradeColor}}
.badge-rec{background:${recColor}1a;border-color:${recColor}44;color:${recColor};flex:1}
.rec-reason{width:100%;font-size:12px;color:#4b5563;line-height:1.5;margin-top:2px;font-style:italic}
.section{padding:26px 40px;border-bottom:1px solid rgba(255,255,255,0.05)}
.section-label{font-size:10px;text-transform:uppercase;letter-spacing:2px;color:#6366f1;font-weight:700;margin-bottom:14px}
.summary-text{font-size:14px;color:#94a3b8;line-height:1.75}
.cat{margin-bottom:20px}.cat:last-child{margin-bottom:0}
.cat-top{display:flex;justify-content:space-between;margin-bottom:6px}
.cat-name{font-size:13px;font-weight:600;color:#e2e8f0}
.cat-score{font-size:13px;font-weight:700}
.bar-bg{height:4px;background:rgba(255,255,255,0.07);border-radius:2px;margin-bottom:8px;overflow:hidden}
.bar-fill{height:100%;border-radius:2px}
.cat-fb{font-size:12px;color:#6b7280;line-height:1.65}
.two-col{display:grid;grid-template-columns:1fr 1fr;gap:0;padding:0}
.col-half{padding:26px 40px;border-bottom:1px solid rgba(255,255,255,0.05)}
.col-half:first-child{border-right:1px solid rgba(255,255,255,0.05)}
.strengths-list,.improv-list{list-style:none}
.strengths-list li,.improv-list li{font-size:13px;color:#94a3b8;padding:6px 0 6px 18px;border-bottom:1px solid rgba(255,255,255,0.03);position:relative;line-height:1.5}
.strengths-list li::before{content:'✓';position:absolute;left:0;color:#10b981;font-size:11px;top:8px}
.improv-list li::before{content:'→';position:absolute;left:0;color:#f59e0b;font-size:11px;top:8px}
.note-box{background:rgba(99,102,241,0.06);border:1px solid rgba(99,102,241,0.18);border-radius:10px;padding:18px 22px}
.note-auth{font-size:12px;color:#818cf8;font-weight:600;margin-bottom:8px}
.note-text{font-size:13px;color:#94a3b8;line-height:1.75;font-style:italic}
.footer{padding:18px 40px;display:flex;justify-content:space-between;align-items:center;background:rgba(0,0,0,0.3)}
.footer-brand{font-size:11px;color:#374151;font-weight:500}
.footer-hash{font-size:9px;color:#374151;font-family:monospace}
</style>
</head>
<body>
<div class="page">
  <div class="header">
    <div>
      <div class="logo">ZaraMock AI</div>
      <div class="logo-sub">AI Mock Interview Platform</div>
    </div>
    <div>
      <div class="report-label">Confidential Report</div>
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
    <span class="badge badge-grade">Grade: ${evaluation.grade}</span>
    <span class="badge badge-rec">● ${evaluation.recommendation}</span>
    <span class="rec-reason">${evaluation.recommendationReason || ''}</span>
  </div>

  <div class="section">
    <div class="section-label">Executive Summary</div>
    <p class="summary-text">${evaluation.summary}</p>
  </div>

  <div class="section">
    <div class="section-label">Performance Breakdown</div>
    ${categoriesHTML}
  </div>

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
    <div class="section-label">Interviewer's Note</div>
    <div class="note-box">
      <div class="note-auth">✦ Aaliya — AI Senior Interviewer, ZaraMock</div>
      <p class="note-text">${evaluation.interviewerNote}</p>
    </div>
  </div>

  <div class="footer">
    <span class="footer-brand">ZaraMock AI • Generated ${interviewDate} • Confidential</span>
    <span class="footer-hash">sha256: ${transcriptHash}</span>
  </div>
</div>
</body>
</html>`;
}

async function generatePDF(html) {
  let browser;
  try {
    browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 30000 });
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '0px', right: '0px', bottom: '0px', left: '0px' },
    });
    return pdf;
  } finally {
    if (browser) await browser.close();
  }
}

module.exports = { buildReportHTML, generatePDF };
