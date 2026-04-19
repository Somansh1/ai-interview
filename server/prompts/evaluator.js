/**
 * SERVER-SIDE ONLY — Never sent to client
 * Builds the evaluation prompt that generates the structured interview report JSON
 */
function buildEvaluatorPrompt(transcript, resumeText, targetRole, candidateName) {
  return `You are a senior talent assessment expert and technical evaluator at a top-tier firm. 
Analyze the following mock interview transcript with precision and honesty. Provide zero fluff — only actionable, evidence-based feedback.

CANDIDATE: ${candidateName || 'The Candidate'}
TARGET ROLE: ${targetRole}
${resumeText ? `\nRESUME:\n${resumeText}\n` : ''}

FULL INTERVIEW TRANSCRIPT:
${transcript}

Provide a strict, honest evaluation. Respond with ONLY a single valid JSON object — no markdown fences, no extra text:

{
  "overallScore": <integer 0-100, be strict — 70+ means genuinely impressive>,
  "grade": "<one of: A+, A, A-, B+, B, B-, C+, C, D, F>",
  "summary": "<2-3 sentence executive summary of overall performance — be specific, not generic>",
  "recommendation": "<one of: Strong Hire, Hire, On the Fence, No Hire>",
  "recommendationReason": "<1-2 sentence specific reason for the recommendation>",
  "categories": [
    {
      "name": "Technical Knowledge",
      "score": <0-100>,
      "feedback": "<specific, honest feedback referencing actual answers from the transcript>"
    },
    {
      "name": "Communication Skills",
      "score": <0-100>,
      "feedback": "<specific feedback on clarity, articulation, structure>"
    },
    {
      "name": "Problem-Solving Ability",
      "score": <0-100>,
      "feedback": "<specific feedback on analytical approach and depth>"
    },
    {
      "name": "Culture Fit & Professionalism",
      "score": <0-100>,
      "feedback": "<specific feedback on attitude, maturity, and cultural alignment>"
    },
    {
      "name": "Resume Alignment",
      "score": <0-100>,
      "feedback": "<how well the interview performance matched the claims on the resume>"
    }
  ],
  "strengths": [
    "<specific strength 1 with evidence from interview>",
    "<specific strength 2>",
    "<specific strength 3>"
  ],
  "improvements": [
    "<specific actionable improvement 1>",
    "<specific actionable improvement 2>",
    "<specific actionable improvement 3>"
  ],
  "interviewerNote": "<A candid, professional note from Aaliya — 3-4 sentences, honest assessment, specific to this candidate's actual performance. Do not be kind for the sake of it.>"
}`;
}

module.exports = { buildEvaluatorPrompt };
