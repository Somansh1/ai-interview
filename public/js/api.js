/**
 * api.js — All frontend → backend communication
 * NO API keys, NO secrets. Only calls our own server.
 */

// Per-launch secret from the Electron preload; the local server rejects /api calls without it
const authHeaders = (extra = {}) => ({ 'X-Aaliya-Token': (window.aaliya && window.aaliya.token) || '', ...extra });

const API = {
  /**
   * Start a new interview session
   * @param {FormData} formData - contains resume file + text fields
   * @returns {Promise<{resumeText}>}
   */
  async startInterview(formData) {
    const res = await fetch('/api/start-interview', {
      method: 'POST',
      headers: authHeaders(),
      body: formData, // multer handles multipart
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Failed to start interview');
    }
    return res.json();
  },

  /**
   * Generate the PDF report from transcript
   * @param {Object} data - { transcript, resumeText, targetRole, company, candidateName }
   * @returns {Promise<Blob>} PDF blob
   */
  async generateReport(data) {
    const res = await fetch('/api/generate-report', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Unknown error' }));
      throw new Error(err.error || 'Report generation failed');
    }
    return res.blob();
  },

  /** Masked key status: { hasKey, masked } */
  async getSettings() {
    return (await fetch('/api/settings', { headers: authHeaders() })).json();
  },

  async saveKey(apiKey) {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ apiKey }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not save the key');
    return data;
  },

  /** Tests the typed key, or the saved one when apiKey is empty */
  async testKey(apiKey) {
    const res = await fetch('/api/settings/test', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ apiKey }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Key test failed');
    return data;
  },
};

window.API = API;
