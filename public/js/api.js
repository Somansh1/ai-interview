/**
 * api.js — All frontend → backend communication
 * NO API keys, NO secrets. Only calls our own server.
 */

const API = {
  /**
   * Start a new interview session
   * @param {FormData} formData - contains resume file + text fields
   * @returns {Promise<{sessionId, openingMessage, resumeText}>}
   */
  async startInterview(formData) {
    const res = await fetch('/api/start-interview', {
      method: 'POST',
      body: formData, // multer handles multipart
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Failed to start interview');
    }
    return res.json();
  },

  /**
   * Send a user message and get Aaliya's next response
   * @param {string} sessionId
   * @param {string} message
   * @returns {Promise<{message, isComplete}>}
   */
  async chat(sessionId, message) {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, message }),
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Chat request failed');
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Unknown error' }));
      throw new Error(err.error || 'Report generation failed');
    }
    return res.blob();
  },

  /**
   * Provision an ephemeral Gemini Live token (API key stays server-side)
   * @param {Object} sessionData - interview setup fields
   * @returns {Promise<{ token, wsUrl, model }>}
   */
  async getLiveToken(sessionData) {
    const res = await fetch('/api/live/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sessionData),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Unknown error' }));
      throw new Error(err.error || 'Could not get live token');
    }
    return res.json();
  },
};

window.API = API;
