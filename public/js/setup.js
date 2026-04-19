/**
 * setup.js — Setup page logic
 * Handles resume upload, form validation, and POST to /api/start-interview
 */

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('setup-form');
  const resumeInput = document.getElementById('resume-input');
  const dropzone = document.getElementById('dropzone');
  const resumePreview = document.getElementById('resume-preview');
  const resumeName = document.getElementById('resume-name');
  const removeResume = document.getElementById('remove-resume');
  const btnBegin = document.getElementById('btn-begin');
  const btnText = document.getElementById('btn-text');
  const btnLoader = document.getElementById('btn-loader');
  const errMsg = document.getElementById('err-msg');

  let resumeFile = null;

  // --- Dropzone ---
  dropzone.addEventListener('click', () => resumeInput.click());
  dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('drag-over'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
  dropzone.addEventListener('drop', e => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file) setResume(file);
  });
  resumeInput.addEventListener('change', () => {
    if (resumeInput.files[0]) setResume(resumeInput.files[0]);
  });
  removeResume.addEventListener('click', e => {
    e.stopPropagation();
    clearResume();
  });

  function setResume(file) {
    const allowed = ['application/pdf', 'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    if (!allowed.includes(file.type)) {
      showError('Please upload a PDF or Word document (.pdf, .doc, .docx)');
      return;
    }
    resumeFile = file;
    resumeName.textContent = file.name;
    dropzone.classList.add('hidden');
    resumePreview.classList.remove('hidden');
    hideError();
  }

  function clearResume() {
    resumeFile = null;
    resumeInput.value = '';
    dropzone.classList.remove('hidden');
    resumePreview.classList.add('hidden');
  }

  function showError(msg) {
    errMsg.textContent = msg;
    errMsg.classList.remove('hidden');
  }

  function hideError() {
    errMsg.classList.add('hidden');
  }

  function setLoading(loading) {
    btnBegin.disabled = loading;
    btnText.classList.toggle('hidden', loading);
    btnLoader.classList.toggle('hidden', !loading);
  }

  // --- Form submit ---
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError();

    const candidateName = document.getElementById('candidate-name').value.trim();
    const targetRole = document.getElementById('target-role').value.trim();
    const company = document.getElementById('company').value.trim();
    const jobDescription = document.getElementById('job-description').value.trim();

    if (!targetRole) {
      showError('Please enter your target role.');
      document.getElementById('target-role').focus();
      return;
    }

    setLoading(true);

    try {
      const formData = new FormData();
      formData.append('candidateName', candidateName);
      formData.append('targetRole', targetRole);
      formData.append('company', company);
      formData.append('jobDescription', jobDescription);
      if (resumeFile) formData.append('resume', resumeFile);

      const data = await window.API.startInterview(formData);

      // Store session data for the interview page
      sessionStorage.setItem('interviewData', JSON.stringify({
        sessionId: data.sessionId,
        openingMessage: data.openingMessage,
        resumeText: data.resumeText || '',
        candidateName,
        targetRole,
        company,
      }));

      window.location.href = '/interview.html';
    } catch (err) {
      console.error(err);
      showError(err.message || 'Failed to start interview. Please try again.');
      setLoading(false);
    }
  });
});
