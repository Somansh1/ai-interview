const express = require('express');
const crypto = require('crypto');

const { generateEvaluation } = require('../services/gemini');
const { buildReportHTML, generatePDF } = require('../services/reportBuilder');
const { buildEvaluatorPrompt } = require('../prompts/evaluator');

const router = express.Router();

/**
 * POST /api/generate-report
 * Receives transcript, runs evaluation, returns PDF download
 */
router.post('/generate-report', async (req, res) => {
  try {
    const { transcript, resumeText, targetRole, company, candidateName } = req.body;

    if (!transcript || !targetRole) {
      return res.status(400).json({ error: 'transcript and targetRole are required' });
    }

    // Create tamper-proof hash of transcript
    const transcriptHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(transcript))
      .digest('hex')
      .substring(0, 32);

    const evalPrompt = buildEvaluatorPrompt(
      transcript,
      resumeText || '',
      `${targetRole}${company ? ` at ${company}` : ''}`,
      candidateName
    );

    console.log('[report] Running evaluation via Gemini...');
    const evalText = await generateEvaluation(evalPrompt);

    // Extract JSON from response (in case model adds any wrapping text)
    const jsonMatch = evalText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      console.error('[report] Could not parse evaluation JSON:\n', evalText);
      throw new Error('Gemini returned invalid evaluation format');
    }

    let evaluation;
    try {
      evaluation = JSON.parse(jsonMatch[0]);
    } catch (parseErr) {
      throw new Error('Failed to parse evaluation JSON: ' + parseErr.message);
    }

    const interviewDate = new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });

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
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ZaraMock-Report-${safeName}-${safeDate}.pdf"`
    );
    res.send(pdf);
    console.log('[report] ✓ PDF sent to client');
  } catch (err) {
    console.error('[generate-report]', err);
    res.status(500).json({ error: 'Report generation failed', details: err.message });
  }
});

module.exports = router;
