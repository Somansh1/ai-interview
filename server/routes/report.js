const express = require('express');
const crypto = require('crypto');

const { generateEvaluationRuns } = require('../services/gemini');
const { buildReportHTML, generatePDF } = require('../services/reportBuilder');
const { buildEvaluatorPrompt, RESPONSE_SCHEMA, EVAL_GENERATION_CONFIG } = require('../prompts/evaluator');
const { computeScore, aggregateRuns, mmss } = require('../services/scoring');

const router = express.Router();

const MAX_FRAMES = 20;
const num = (v, max) => (Number.isFinite(+v) ? Math.max(0, Math.min(max, +v)) : 0);
const events = (a) => (Array.isArray(a) ? a : []).slice(0, 500).map(e => ({ t: num(e?.t, 86400), ms: num(e?.ms, 3600000) }));

/**
 * POST /api/generate-report
 * Body: turns [{speaker:'aaliya'|'user', text, t}], delivery {latencies, pauses, speechMs, silenceMs},
 * frames (base64 JPEGs, in memory only; never stored or put in the PDF), plus setup fields.
 */
router.post('/generate-report', async (req, res) => {
  try {
    const { turns, resumeText, targetRole, company, candidateName, level, interviewType, durationMin, elapsedMin, endedEarly } = req.body;

    if (!Array.isArray(turns) || !turns.length || !targetRole) {
      return res.status(400).json({ error: 'turns and targetRole are required' });
    }
    const cleanTurns = turns.slice(0, 500).map(x => ({ speaker: x?.speaker === 'aaliya' ? 'aaliya' : 'user', text: String(x?.text ?? '').slice(0, 4000), t: num(x?.t, 86400) }));
    const candidateTurns = cleanTurns.filter(x => x.speaker === 'user');
    const transcript = cleanTurns
      .map(x => `[${mmss(x.t)}] ${x.speaker === 'aaliya' ? 'Interviewer (Aaliya)' : 'Candidate'}: ${x.text}`)
      .join('\n\n');

    const frames = (Array.isArray(req.body.frames) ? req.body.frames : [])
      .filter(f => typeof f === 'string' && f.length < 400000 && /^[A-Za-z0-9+/=]+$/.test(f))
      .slice(0, MAX_FRAMES);
    const d = req.body.delivery || {};
    const delivery = { latencies: events(d.latencies), pauses: events(d.pauses), speechMs: num(d.speechMs, 1e8), silenceMs: num(d.silenceMs, 1e8) };

    // Tamper-evident hash of the transcript
    const transcriptHash = crypto.createHash('sha256').update(transcript).digest('hex').substring(0, 32);

    const buildPrompt = ({ plainJson, frameCount }) => buildEvaluatorPrompt({
      transcript,
      resumeText: resumeText || '',
      targetRole: `${targetRole}${company ? ` at ${company}` : ''}`,
      candidateName,
      ctx: { level, interviewType, durationMin, elapsedMin, endedEarly: endedEarly === true },
      frameCount,
      plainJson,
    });

    // Three runs on one model; scores are the per-criterion median and issues need 2 of 3 votes
    console.log('[report] Running evaluation via Gemini...');
    const { results, model, framesUsed, requested } = await generateEvaluationRuns(
      buildPrompt, frames, { ...EVAL_GENERATION_CONFIG, responseSchema: RESPONSE_SCHEMA }, 3);
    const llm = aggregateRuns(results);
    console.log(`[report] ${results.length}/${requested} runs on ${model}`);

    const arr = (a) => (Array.isArray(a) ? a : []);
    const result = computeScore({
      rubric: arr(llm.rubric), presence: arr(llm.presence), issues: arr(llm.issues),
      hasFrames: framesUsed, delivery, candidateTurns,
    });

    console.log(`[report] overallScore=${result.overallScore} base=${result.base} deductions=${result.totalDeductions} median=[${llm.rubric.map(x => x.score)}] runs=${results.map(r => '[' + (Array.isArray(r.rubric) ? r.rubric.map(x => x.score) : '?') + ']').join(' ')}`);

    const evaluation = {
      ...llm,
      overallScore: result.overallScore,
      grade: result.grade,
      recommendation: result.recommendation,
      recommendationReason: `Base score ${Math.round(result.base)} minus ${result.totalDeductions} in deductions.`,
      rubric: result.rubricRows,
      baseScore: result.base,
      lowConfidence: result.lowConfidence || llm.lowConfidence,
      model, runsUsed: results.length, runsRequested: requested,
      deductions: result.deductions,
      presence: result.presenceRows,
      cameraUsed: framesUsed,
      cameraFallback: frames.length > 0 && !framesUsed,
      delivery: { ...delivery, counts: result.counts },
    };

    const interviewDate = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    const html = buildReportHTML(
      evaluation,
      { candidateName, targetRole: `${targetRole}${company ? ` at ${company}` : ''}`, interviewDate },
      transcriptHash
    );

    console.log('[report] Generating PDF...');
    const pdf = await generatePDF(html);

    const safeDate = new Date().toISOString().split('T')[0];
    const safeName = (candidateName || 'Candidate').replace(/[^a-zA-Z0-9]/g, '-');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="AaliyaMock-Report-${safeName}-${safeDate}.pdf"`);
    res.send(pdf);
    console.log('[report] PDF sent to client');
  } catch (err) {
    console.error('[generate-report]', err.message);
    res.status(500).json({ error: 'Report generation failed', details: err.message });
  }
});

module.exports = router;
