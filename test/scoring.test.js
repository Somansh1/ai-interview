// Run: node test/scoring.test.js
const assert = require('assert');
const S = require('../server/services/scoring');

const allSix = (n) => Object.keys(S.CRITERIA).map(id => ({ id, score: n, justification: 'j' }));
const turn = (text, t = 10) => ({ text, t });

// weights: all 7s, nothing else -> 70, grade B-, Hire
let r = S.computeScore({ rubric: allSix(7) });
assert.strictEqual(r.overallScore, 70); assert.strictEqual(r.grade, 'B-'); assert.strictEqual(r.recommendation, 'Hire');
assert.strictEqual(r.deductions.length, 0);

// camera off: presence ignored even if the model returned it, and nothing penalised
r = S.computeScore({ rubric: allSix(7), presence: [{ id: 'posture', score: 1 }], hasFrames: false });
assert.strictEqual(r.overallScore, 70); assert.strictEqual(r.presenceRows.length, 0);
// camera on: presence enters at weight 0.10 -> (1.00*70 + 0.10*100) / 1.10 = 72.7 -> 73
r = S.computeScore({ rubric: allSix(7), hasFrames: true, presence: Object.keys(S.PRESENCE).map(id => ({ id, score: 10 })) });
assert.strictEqual(r.overallScore, 73);

// delivery penalties: 2 long pauses (-2), 1 slow (-1.5), a 5 s pause is not "long"? (>2 s so yes)
r = S.computeScore({ rubric: allSix(10), delivery: { pauses: [{ t: 5, ms: 2500 }, { t: 9, ms: 1900 }, { t: 70, ms: 3000 }], latencies: [{ t: 1, ms: 5200 }, { t: 2, ms: 4900 }] } });
assert.strictEqual(r.totalDeductions, 3.5); assert.strictEqual(r.overallScore, 97);

// fillers: allowance 5, 8 fillers -> 3 * 0.4 = 1.2; "like" counted, "um" boundaries respected
const c = S.countDelivery([turn('Um, so like, you know, basically I I led the the team, uh, sort of. Umbrella.')]);
assert.strictEqual(c.fillers.byWord.um, 1); assert.strictEqual(c.fillers.byWord.like, 1); assert.strictEqual(c.fillers.total, 6); assert.strictEqual(c.stutters.length, 2);
// "like" as a verb/preposition is not a filler; sentence-initial "Like," is
assert.strictEqual(S.countDelivery([turn('I like data. Teams like mine work like clockwork.')]).fillers.byWord.like, 0);
assert.strictEqual(S.countDelivery([turn('Like, I led it. It was, like, hard.')]).fillers.byWord.like, 2);
// legit repeats are not stutters
assert.strictEqual(S.countDelivery([turn('I knew that that was true and it had had a cost, which is is odd')]).stutters.length, 0);
r = S.computeScore({ rubric: allSix(10), candidateTurns: [turn('um uh erm, like, like, basically sort of'), turn("I don't know and I have no idea")] });
assert.strictEqual(r.counts.copOuts.length, 2); // "I don't know" and "no idea"
assert.ok(r.deductions.some(d => d.kind === 'filler'));

// issues: only quotes that really appear in the candidate's words are penalised
const turns = [turn('I increased revenue by 900 percent in one week alone.')];
r = S.computeScore({ rubric: allSix(10), candidateTurns: turns, issues: [
  { type: 'fabrication', quote: 'increased revenue by 900 percent', explanation: 'implausible' },
  { type: 'fabrication', quote: 'I invented a quote that was never said', explanation: 'x' },
] });
assert.strictEqual(r.deductions.filter(d => d.kind === 'fabrication').length, 1);
assert.strictEqual(r.overallScore, 94);

// duplicate issues (same type + quote) count once; duplicate rubric ids are ignored
const dupIssue = { type: 'fabrication', quote: 'increased revenue by 900 percent', explanation: 'x' };
r = S.computeScore({ rubric: [...allSix(10), { id: 'communication', score: 1 }], candidateTurns: turns, issues: [dupIssue, { ...dupIssue, quote: 'Increased revenue by 900 percent!' }] });
assert.strictEqual(r.deductions.filter(d => d.kind === 'fabrication').length, 1); assert.strictEqual(r.rubricRows.length, 6); assert.strictEqual(r.overallScore, 94);

// fewer than 4 criteria -> low confidence flag
assert.strictEqual(S.computeScore({ rubric: allSix(7).slice(0, 3) }).lowConfidence, true);
assert.strictEqual(S.computeScore({ rubric: allSix(7) }).lowConfidence, false);

// cap: 6 fabrications cannot take more than 24
const many = Array.from({ length: 6 }, (_, i) => ({ type: 'fabrication', quote: `claim number ${i} was made`, explanation: 'x' }));
r = S.computeScore({ rubric: allSix(10), candidateTurns: [turn(many.map(m => m.quote).join('. '))], issues: many });
assert.strictEqual(r.totalDeductions, 24); assert.strictEqual(r.overallScore, 76);

// clamp + determinism + empty input
assert.strictEqual(S.computeScore({ rubric: allSix(1), delivery: { pauses: Array(50).fill({ t: 1, ms: 9000 }) } }).overallScore, 4);
assert.deepStrictEqual(S.computeScore({ rubric: allSix(6) }), S.computeScore({ rubric: allSix(6) }));
assert.strictEqual(S.computeScore({}).overallScore, 0);
assert.strictEqual(S.computeScore({}).grade, 'F');

// median / issue voting across runs
assert.strictEqual(S.median([7, 3, 5]), 5); assert.strictEqual(S.median([4, 7]), 5.5);
const run = (score, issues = []) => ({ rubric: Object.keys(S.CRITERIA).map(id => ({ id, score, justification: 'j' })), issues, summary: 's' + score });
const iss = (type, quote) => ({ type, quote, explanation: 'x' });
let ag = S.aggregateRuns([run(2), run(8), run(5)]);
assert.ok(ag.rubric.every(x => x.score === 5)); assert.strictEqual(ag.summary, 's5'); assert.strictEqual(ag.lowConfidence, false);
assert.ok(S.aggregateRuns([run(3), run(6)]).rubric.every(x => x.score === 5)); // mean 4.5 -> rounded
ag = S.aggregateRuns([run(5, [iss('fabrication', 'I invented the whole idea of pricing'), iss('evasion', 'the usual ones')]), run(5, [iss('fabrication', 'invented the whole idea of pricing')]), run(5)]);
assert.strictEqual(ag.issues.length, 1); assert.strictEqual(ag.issues[0].type, 'fabrication');   // 2 of 3 runs, quotes overlap
assert.strictEqual(S.aggregateRuns([run(5, [iss('fabrication', 'only one run said this quote')]), run(5), run(5)]).issues.length, 0);
assert.strictEqual(S.aggregateRuns([run(5, [iss('fabrication', 'solo run quote kept here')])]).issues.length, 1); // single run keeps all
assert.strictEqual(S.aggregateRuns([run(5)]).lowConfidence, true);
assert.strictEqual(S.aggregateRuns([run(5, [iss('evasion', 'the usual ones')]), run(5, [iss('nonAnswer', 'the usual ones')])]).issues.length, 0); // type must match
console.log('scoring tests passed');
