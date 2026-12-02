/**
 * Runtime config: the Gemini API key lives here, read at request time.
 * Electron injects an encrypted store via init(); plain Node falls back to env only.
 */
const fs = require('fs');

let key = '';
let apiToken = '';
let store = null; // { file, encrypt(str)->Buffer, decrypt(Buffer)->str, available }

function init(s) {
  store = s;
  try {
    if (s.available && fs.existsSync(s.file)) key = s.decrypt(fs.readFileSync(s.file));
  } catch (err) {
    console.warn('[config] Could not read saved key:', err.message);
  }
}

const getKey = () => key || process.env.GEMINI_API_KEY || '';

/** Saves (or clears, with '') the key. Returns whether it was persisted to disk. */
function setKey(k) {
  if (store && store.available) {
    // Persist first; only update the in-memory key once the write succeeded
    if (k) fs.writeFileSync(store.file, store.encrypt(k));
    else fs.rmSync(store.file, { force: true });
    key = k;
    return true;
  }
  key = k;
  return false;
}

// Per-launch secret that /api and the live WebSocket require (set by Electron main)
const setApiToken = (t) => { apiToken = t; };
const getApiToken = () => apiToken;

const mask = (k) => (k ? '•'.repeat(8) + k.slice(-4) : '');

module.exports = { init, getKey, setKey, mask, setApiToken, getApiToken };
