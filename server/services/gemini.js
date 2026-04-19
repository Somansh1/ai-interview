const { GoogleGenerativeAI } = require('@google/generative-ai');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// In-memory session store: sessionId → { chat, history, systemPrompt }
const sessions = new Map();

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

// ─── Session management ───────────────────────────────────────────────────────

/**
 * Start a new interview session and get the opening message from Aaliya
 */
async function startSession(sessionId, systemPrompt, openingContext) {
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    systemInstruction: systemPrompt,
  });

  const chat = model.startChat({ history: [] });

  const result = await withRetry(() => chat.sendMessage(openingContext));
  const response = result.response.text();

  sessions.set(sessionId, {
    chat,
    systemPrompt,
    history: [
      { role: 'user', parts: [{ text: openingContext }] },
      { role: 'model', parts: [{ text: response }] },
    ],
  });

  return response;
}

/**
 * Continue an existing session with a user message
 */
async function sendMessage(sessionId, userMessage) {
  const session = sessions.get(sessionId);
  if (!session) throw new Error(`Session ${sessionId} not found`);

  const result = await withRetry(() => session.chat.sendMessage(userMessage));
  const response = result.response.text();

  session.history.push(
    { role: 'user', parts: [{ text: userMessage }] },
    { role: 'model', parts: [{ text: response }] }
  );

  return response;
}

/**
 * One-shot generation for evaluation (no session needed).
 * Uses a higher retry count because report generation is a one-time
 * expensive operation the user really doesn't want to repeat manually.
 */
async function generateEvaluation(prompt) {
  const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
  const result = await withRetry(() => model.generateContent(prompt), 5);
  return result.response.text();
}

function deleteSession(sessionId) {
  sessions.delete(sessionId);
}

/**
 * Retrieve the system prompt stored for a session (used by live token route)
 */
function getSystemPrompt(sessionId) {
  return sessions.get(sessionId)?.systemPrompt ?? null;
}

module.exports = { startSession, sendMessage, generateEvaluation, deleteSession, getSystemPrompt };
