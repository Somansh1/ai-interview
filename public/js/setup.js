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
  const targetRoleInput = document.getElementById('target-role');

  const roleError = document.getElementById('role-error');
  const beginReason = document.getElementById('begin-reason');
  const keyBanner = document.getElementById('key-banner');
  let hasKey = false;

  // Begin stays disabled until a role is entered and a key exists; the reason is always visible
  function checkFormValidity() {
    const hasRole = targetRoleInput.value.trim() !== '';
    if (hasRole) { roleError.textContent = ''; targetRoleInput.removeAttribute('aria-invalid'); }
    btnBegin.disabled = !(hasRole && hasKey);
    beginReason.textContent = !hasKey ? 'Add your Gemini key in Settings to continue.' : !hasRole ? 'Enter a role to continue.' : '';
  }

  targetRoleInput.addEventListener('input', checkFormValidity);
  targetRoleInput.addEventListener('blur', () => {
    if (targetRoleInput.value.trim() === '') {
      targetRoleInput.setAttribute('aria-invalid', 'true');
      roleError.textContent = 'Enter the role you are interviewing for.';
    }
  });
  checkFormValidity();

  const scenarioInput = document.getElementById('scenario');
  scenarioInput.addEventListener('input', () => {
    document.getElementById('scenario-count').textContent = scenarioInput.value.length;
  });

  document.getElementById('cam-more').addEventListener('click', (e) => {
    const open = document.getElementById('cam-privacy').classList.toggle('hidden') === false;
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });

  // No key yet: stay on this page, show a banner that links to Settings
  window.API.getSettings().then(st => { hasKey = !!st.hasKey; }).catch(() => {
    document.getElementById('key-banner-text').textContent = 'Could not check your Gemini key.';
  }).finally(() => {
    keyBanner.classList.toggle('hidden', hasKey);
    checkFormValidity();
  });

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
    checkFormValidity();
  }

  function clearResume() {
    resumeFile = null;
    resumeInput.value = '';
    dropzone.classList.remove('hidden');
    resumePreview.classList.add('hidden');
    checkFormValidity();
  }

  function showError(msg) {
    errMsg.textContent = msg;
    errMsg.classList.remove('hidden');
  }

  function hideError() {
    errMsg.classList.add('hidden');
  }

  function setLoading(loading) {
    if (loading) btnBegin.disabled = true; else checkFormValidity();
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
    const level = document.getElementById('level').value;
    const interviewType = form.querySelector('input[name=interviewType]:checked').value;
    const duration = Number(form.querySelector('input[name=duration]:checked').value);
    const scenario = document.getElementById('scenario').value.trim();
    const camera = document.getElementById('use-camera').checked;

    if (!targetRole) {
      targetRoleInput.setAttribute('aria-invalid', 'true');
      roleError.textContent = 'Enter the role you are interviewing for.';
      targetRoleInput.focus();
      return;
    }

    setLoading(true);

    try {
      const formData = new FormData();
      formData.append('candidateName', candidateName);
      formData.append('targetRole', targetRole);
      formData.append('company', company);
      formData.append('jobDescription', jobDescription);
      formData.append('level', level);
      formData.append('interviewType', interviewType);
      formData.append('duration', duration);
      formData.append('scenario', scenario);
      if (resumeFile) formData.append('resume', resumeFile);

      const data = await window.API.startInterview(formData);

      // Store session data for the interview page
      sessionStorage.setItem('interviewData', JSON.stringify({
        resumeText: data.resumeText || '',
        candidateName,
        targetRole,
        company,
        jobDescription,
        level,
        interviewType,
        duration,
        scenario,
        camera,
      }));

      window.location.href = '/interview.html';
    } catch (err) {
      console.error(err);
      showError(err.message || 'Failed to start interview. Please try again.');
      setLoading(false);
    }
  });
});
