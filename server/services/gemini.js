const { GoogleGenerativeAI } = require('@google/generative-ai');
const { getKey } = require('../config');

// Evaluator model chain (free-tier quotas). Pinned IDs, not -latest aliases, so scores stay
// reproducible. A median is never mixed across models: all runs go to the first model that works.
// Gemma: no responseSchema (plain JSON in the prompt), text only, runs one after another (16K TPM).
const EVAL_CHAIN = [
  { name: 'gemini-3.5-flash-lite', gemini: true },
  { name: 'gemini-3.1-flash-lite', gemini: true },
  { name: 'gemma-4-31b-it', gemini: false },
  { name: 'gemma-4-26b-a4b-it', gemini: false },
];

/** Parses model JSON that may be wrapped in fences or preceded by reasoning text (Gemma). */
function parseJsonLoose(text) {
  const t = String(text ?? '').trim();
  try { return JSON.parse(t); } catch { /* fall through */ }
  const found = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== '{') continue;
    let depth = 0, inStr = false;
    for (let j = i; j < t.length; j++) {
      const c = t[j];
      if (inStr) { if (c === String.fromCharCode(92)) j++; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try { found.push(JSON.parse(t.slice(i, j + 1))); } catch { /* not valid */ }
        i = j;
        break;
      }
    }
  }
  const best = found.reverse().find(o => Array.isArray(o?.rubric)) || found[0];
  if (!best) throw new Error('Model returned no parseable JSON');
  return best;
}

// ─── Retry helper ─────────────────────────────────────────────────────────────
/**
 * Wraps an async fn with exponential-backoff retry for transient Gemini errors.
 * Retries on:
 *   503 Service Unavailable  (model overloaded — always transient)
 *   429 Too Many Requests    (rate-limited  — wait for retryDelay hint)
 *
 * @param {() => Promise<T>} fn   Async function to call
 * @param {number} maxAttempts    Default 3
 * @returns {Promise<T>}
 */
async function withRetry(fn, maxAttempts = 3) {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      const status = err.status ?? err.statusCode;
      const retryable = status === 503 || status === 429;

      if (!retryable || attempt >= maxAttempts) throw err;

      // Honour the retryDelay hint from the API if present, else exponential backoff
      let delayMs = Math.pow(2, attempt) * 1000; // 2s, 4s, 8s …
      try {
        const details = err.errorDetails ?? [];
        const retryInfo = details.find(d => d['@type']?.includes('RetryInfo'));
        if (retryInfo?.retryDelay) {
          const seconds = parseFloat(retryInfo.retryDelay);
          if (!isNaN(seconds) && seconds > 0) delayMs = seconds * 1000;
        }
      } catch (_) { /* ignore parsing errors */ }

      // Cap wait to 30 s so the user isn't left hanging forever
      delayMs = Math.min(delayMs, 30_000);

      console.warn(
        `[gemini] ${status} on attempt ${attempt}/${maxAttempts} — ` +
        `retrying in ${(delayMs / 1000).toFixed(1)}s…`
      );
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
}

/**
 * Runs the evaluation `runs` times on ONE model (the first in the chain that returns at least
 * one parseable result). Gemini models run in parallel, Gemma sequentially.
 * @param {(o:{plainJson:boolean, frameCount:number}) => string} buildPrompt
 * @param {string[]} frames base64 JPEGs, held in memory only (ignored by Gemma)
 * @returns {{results:object[], model:string, framesUsed:boolean, requested:number}}
 */
async function generateEvaluationRuns(buildPrompt, frames = [], generationConfig = {}, runs = 3) {
  const key = getKey();
  if (!key) throw new Error('No Gemini API key set. Add one in Settings.');
  let lastErr;
  for (const m of EVAL_CHAIN) {
    const useFrames = m.gemini ? frames : [];
    const prompt = buildPrompt({ plainJson: !m.gemini, frameCount: useFrames.length });
    const { responseSchema, responseMimeType, ...plain } = generationConfig;
    const model = new GoogleGenerativeAI(key).getGenerativeModel({ model: m.name, generationConfig: m.gemini ? generationConfig : plain });
    const parts = [{ text: prompt }, ...useFrames.map(data => ({ inlineData: { mimeType: 'image/jpeg', data } }))];
    const one = () => withRetry(() => model.generateContent({ contents: [{ role: 'user', parts }] }), 3)
      .then(r => parseJsonLoose(r.response.text()));
    let settled = [];
    if (m.gemini) settled = await Promise.allSettled(Array.from({ length: runs }, one));
    else for (let i = 0; i < runs; i++) settled.push(await one().then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason })));
    const results = settled.filter(x => x.status === 'fulfilled').map(x => x.value);
    if (results.length) return { results, model: m.name, framesUsed: useFrames.length > 0, requested: runs };
    lastErr = settled[0].reason;
    if ([401, 403].includes(lastErr?.status)) throw lastErr;   // key problem: no point trying other models
    console.warn(`[gemini] ${m.name} failed (${lastErr?.status ?? lastErr?.message}), trying next model`);
  }
  throw lastErr;
}

module.exports = { generateEvaluationRuns, parseJsonLoose };
