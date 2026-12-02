/**
 * Deterministic scoring. The LLM only supplies per-criterion scores and quoted issues;
 * everything numeric below (delivery metrics, penalties, overall score, grade,
 * recommendation) is computed here from fixed tables, so the same inputs always give
 * the same result. Tune the numbers in the tables, nowhere else.
 */

// Criterion weights (renormalised over the criteria that were actually assessed)
const WEIGHTS = {
  communication: 0.20,
  structure: 0.15,
  roleKnowledge: 0.20,
  problemSolving: 0.20,
  evidence: 0.15,
  professionalism: 0.10,
  presence: 0.10, // only counts when the camera was on and frames were assessed
};

const CRITERIA = {
  communication: 'Communication & clarity',
  structure: 'Structure',
  roleKnowledge: 'Role knowledge',
  problemSolving: 'Problem solving & reasoning',
  evidence: 'Evidence & examples',
  professionalism: 'Professionalism & presence',
};
const PRESENCE = { posture: 'Posture', eyeContact: 'Eye contact', composure: 'Composure', confidence: 'Visible confidence' };

const LONG_PAUSE_MS = 2000;     // silence mid-answer longer than this is a long pause
const SLOW_RESPONSE_MS = 5000;  // interviewer audio end -> candidate speech start

// Points deducted from the 0-100 score; `cap` is the most a category can take off in total
const PENALTIES = {
  longPause:     { label: 'Long pause (>2 s mid-answer)',  points: 1,    cap: 6 },
  slowResponse:  { label: 'Slow response (>5 s)',          points: 1.5,  cap: 9 },
  filler:        { label: 'Filler words',                  points: 0.4,  cap: 8, allowance: 5 },
  stutter:       { label: 'Repeated-word stutter',         points: 0.25, cap: 3 },
  copOut:        { label: 'Cop-out answer',                points: 2.5,  cap: 10 },
  fabrication:   { label: 'Fabricated or unverifiable claim', points: 6, cap: 24 },
  contradiction: { label: 'Internally inconsistent claim', points: 5,    cap: 15 },
  nonAnswer:     { label: 'Non-answer',                    points: 3,    cap: 12 },
  evasion:       { label: 'Evasion',                       points: 3,    cap: 9 },
  factualError:  { label: 'Factual error for the role',    points: 4,    cap: 12 },
};

// [min score, grade], first match wins
const GRADES = [[93, 'A+'], [87, 'A'], [82, 'A-'], [77, 'B+'], [72, 'B'], [67, 'B-'], [62, 'C+'], [55, 'C'], [45, 'D'], [0, 'F']];
const RECOMMENDATIONS = [[80, 'Strong Hire'], [65, 'Hire'], [50, 'On the Fence'], [0, 'No Hire']];

const FILLERS = ['um', 'uh', 'erm', 'you know', 'basically', 'sort of'];
// "like" counts as a filler only when followed by a comma ("so like, I", ", like,", "Like, I"), not "I like it"
const LIKE_FILLER = /\blike\s*,/g;
// Legitimate immediate repeats that are not stutters
const LEGIT_REPEATS = new Set(['had', 'that', 'is']);
const MIN_CRITERIA = 4; // fewer scored criteria than this marks the report low-confidence
const COP_OUTS = ["i don't know", 'i do not know', 'not sure', 'no idea'];

const norm = (s) => String(s ?? '').toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const pick = (table, score) => table.find(([min]) => score >= min)[1];
const mmss = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/**
 * Counts fillers, stutters and cop-outs in the candidate's turns.
 * NOTE: Live transcription may drop some disfluencies (um/uh), so filler counts are a lower bound.
 * @param {{text:string, t:number}[]} turns candidate turns only
 */
function countDelivery(turns) {
  const byWord = Object.fromEntries([...FILLERS, 'like'].map(w => [w, 0]));
  const stutters = [], copOuts = [];
  let words = 0;
  for (const { text, t } of turns) {
    const n = ` ${norm(text)} `;
    words += n.trim() ? n.trim().split(' ').length : 0;
    byWord.like += (String(text).toLowerCase().match(LIKE_FILLER) || []).length;
    for (const f of FILLERS) byWord[f] += (n.match(new RegExp(` ${f} `, 'g')) || []).length;
    // a space-padded regex consumes the separators, so overlapping matches need a second pass
    for (const m of n.matchAll(/ ([a-z']+) (?=\1 )/g)) if (!LEGIT_REPEATS.has(m[1])) stutters.push({ t, word: m[1] });
    for (const c of COP_OUTS) if (n.includes(` ${c} `) || n.includes(` ${c.replace(/'/g, '')} `)) copOuts.push({ t, quote: String(text).slice(0, 160) });
  }
  return { words, fillers: { total: Object.values(byWord).reduce((a, b) => a + b, 0), byWord }, stutters, copOuts };
}

/** True when the quote really appears in the candidate's words (stops the LLM penalising invented quotes). */
function quoteInTranscript(quote, candidateText) {
  const q = norm(quote);
  return q.length >= 8 && norm(candidateText).includes(q);
}

/**
 * @param {object} i
 * @param {{id:string,score:number}[]} i.rubric        LLM criterion scores 1-10
 * @param {{id:string,score:number}[]} i.presence      LLM visual scores 1-10 (ignored unless hasFrames)
 * @param {{type:string,quote:string,explanation:string}[]} i.issues LLM flagged issues
 * @param {boolean} i.hasFrames
 * @param {{latencies:{t:number,ms:number}[], pauses:{t:number,ms:number}[], speechMs:number, silenceMs:number}} i.delivery client VAD metrics
 * @param {{text:string,t:number}[]} i.candidateTurns
 */
function computeScore({ rubric = [], presence = [], issues = [], hasFrames = false, delivery = {}, candidateTurns = [] }) {
  const scores = {};
  // First entry per id wins (the model may repeat a criterion)
  for (const r of rubric) if (WEIGHTS[r?.id] && r.id !== 'presence' && !(r.id in scores) && Number.isFinite(+r.score)) scores[r.id] = clamp(+r.score, 1, 10);
  const lowConfidence = Object.keys(scores).length < MIN_CRITERIA;
  const presenceRows = hasFrames
    ? presence.filter(p => PRESENCE[p?.id] && Number.isFinite(+p.score)).map(p => ({ id: p.id, name: PRESENCE[p.id], score: clamp(+p.score, 1, 10), note: String(p.note ?? '') }))
    : [];
  if (presenceRows.length) scores.presence = presenceRows.reduce((a, p) => a + p.score, 0) / presenceRows.length;

  let wSum = 0, acc = 0;
  for (const [id, s] of Object.entries(scores)) { wSum += WEIGHTS[id]; acc += WEIGHTS[id] * s * 10; }
  const base = wSum ? acc / wSum : 0;

  const deductions = [];
  const add = (kind, items) => {   // items: [{detail, points?}]; applies the category cap
    const P = PENALTIES[kind];
    let left = P.cap, over = 0;
    for (const it of items) {
      const pts = Math.min(it.points ?? P.points, left);
      if (pts <= 0) { over++; continue; }
      left -= pts;
      deductions.push({ kind, label: P.label, points: round2(pts), detail: it.detail });
    }
    if (over) deductions.push({ kind, label: P.label, points: 0, detail: `${over} more not penalised (cap of ${P.cap} reached)` });
  };

  const pauses = (delivery.pauses || []).filter(p => p.ms > LONG_PAUSE_MS);
  const slow = (delivery.latencies || []).filter(l => l.ms > SLOW_RESPONSE_MS);
  add('longPause', pauses.map(p => ({ detail: `${(p.ms / 1000).toFixed(1)} s pause at ${mmss(p.t)}` })));
  add('slowResponse', slow.map(l => ({ detail: `${(l.ms / 1000).toFixed(1)} s to start answering at ${mmss(l.t)}` })));

  const counts = countDelivery(candidateTurns);
  const extra = Math.max(0, counts.fillers.total - PENALTIES.filler.allowance);
  if (extra) add('filler', [{ points: extra * PENALTIES.filler.points, detail: `${counts.fillers.total} fillers, ${PENALTIES.filler.allowance} allowed (${Object.entries(counts.fillers.byWord).filter(([, n]) => n).map(([w, n]) => `${w} x${n}`).join(', ')})` }]);
  add('stutter', counts.stutters.map(s => ({ detail: `"${s.word} ${s.word}" at ${mmss(s.t)}` })));
  add('copOut', counts.copOuts.map(c => ({ detail: `"${c.quote}" at ${mmss(c.t)}` })));

  const text = candidateTurns.map(t => t.text).join('\n');
  const seen = new Set();
  const unique = issues.filter(x => { const k = `${x?.type}|${norm(x?.quote)}`; if (seen.has(k)) return false; seen.add(k); return true; });
  const verified = unique.filter(x => PENALTIES[x?.type] && ['fabrication', 'contradiction', 'nonAnswer', 'evasion', 'factualError'].includes(x.type) && quoteInTranscript(x.quote, text));
  for (const kind of ['fabrication', 'contradiction', 'nonAnswer', 'evasion', 'factualError']) {
    add(kind, verified.filter(x => x.type === kind).map(x => ({ detail: `"${String(x.quote).slice(0, 160)}": ${String(x.explanation ?? '').slice(0, 200)}` })));
  }

  const total = round2(deductions.reduce((a, d) => a + d.points, 0));
  const overallScore = Math.round(clamp(base - total, 0, 100));
  return {
    overallScore, base: round2(base), totalDeductions: total, deductions,
    grade: pick(GRADES, overallScore), recommendation: pick(RECOMMENDATIONS, overallScore),
    lowConfidence,
    rubricRows: rubric.filter((r, i) => CRITERIA[r?.id] && rubric.findIndex(q => q?.id === r.id) === i).map(r => ({ name: CRITERIA[r.id], score: clamp(+r.score || 1, 1, 10), justification: String(r.justification ?? '') })),
    presenceRows, counts,
  };
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/**
 * Merges 1-3 evaluator runs (all from the same model) into one result.
 * Scores: per-id median (two runs: their mean, rounded). Issues: kept only when flagged in at least
 * 2 runs (same type, quotes equal or one contained in the other); with a single run all are kept.
 * Text fields come from the run closest to the median scores. One run sets lowConfidence.
 */
function aggregateRuns(runs) {
  const arr = (a) => (Array.isArray(a) ? a : []);
  const med = (key, ids) => {
    const out = [];
    for (const id of ids) {
      const vals = runs.map(r => arr(r[key]).find(x => x?.id === id)).filter(x => x && Number.isFinite(+x.score));
      if (vals.length) {
        const score = Math.round(median(vals.map(x => +x.score)));
        const near = vals.reduce((b, x) => (Math.abs(+x.score - score) < Math.abs(+b.score - score) ? x : b));
        out.push({ ...near, id, score });
      }
    }
    return out;
  };
  const rubric = med('rubric', Object.keys(CRITERIA));
  const presence = med('presence', Object.keys(PRESENCE));
  // Run closest to the median rubric supplies the free text
  const dist = (r) => rubric.reduce((a, m) => a + Math.abs((arr(r.rubric).find(x => x?.id === m.id)?.score ?? m.score) - m.score), 0);
  const base = runs.reduce((b, r) => (dist(r) < dist(b) ? r : b), runs[0]);

  const need = runs.length >= 2 ? 2 : 1;
  const clusters = [];
  runs.forEach((r, ri) => {
    for (const x of arr(r.issues)) {
      const q = norm(x?.quote);
      if (!x || !q) continue;
      const c = clusters.find(c => c.type === x.type && (c.quote.includes(q) || q.includes(c.quote)));
      if (c) { c.runs.add(ri); if (q.length < c.quote.length) { c.quote = q; c.issue = x; } }
      else clusters.push({ type: x.type, quote: q, issue: x, runs: new Set([ri]) });
    }
  });
  const issues = clusters.filter(c => c.runs.size >= need).map(c => c.issue);
  return { ...base, rubric, presence, issues, lowConfidence: runs.length < 2 };
}

const round2 = (n) => Math.round(n * 100) / 100;

module.exports = { WEIGHTS, CRITERIA, PRESENCE, PENALTIES, GRADES, RECOMMENDATIONS, LONG_PAUSE_MS, SLOW_RESPONSE_MS, countDelivery, quoteInTranscript, computeScore, aggregateRuns, median, mmss };
