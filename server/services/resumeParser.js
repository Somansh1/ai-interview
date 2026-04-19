const pdfParse = require('pdf-parse');
const mammoth = require('mammoth');

/**
 * Extract plain text from a resume file buffer
 * @param {Buffer} buffer - File buffer
 * @param {string} mimetype - MIME type of the file
 * @returns {Promise<string>} Extracted text
 */
async function parseResume(buffer, mimetype) {
  try {
    if (mimetype === 'application/pdf') {
      const data = await pdfParse(buffer);
      return data.text.trim();
    }

    if (
      mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      mimetype === 'application/msword'
    ) {
      const result = await mammoth.extractRawText({ buffer });
      return result.value.trim();
    }

    return '';
  } catch (err) {
    console.error('Resume parse error:', err.message);
    return '';
  }
}

module.exports = { parseResume };
