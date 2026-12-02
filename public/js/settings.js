/**
 * settings.js — API key screen. The full key is never read back from the server (masked only).
 */
document.addEventListener('DOMContentLoaded', () => {
  const $ = (id) => document.getElementById(id);
  const input = $('api-key'), state = $('key-state'), status = $('status');
  const btnTest = $('btn-test'), btnSave = $('btn-save'), btnClear = $('btn-clear');

  const say = (msg, kind) => { status.textContent = msg; status.className = 'status-line ' + (kind || ''); };
  const render = (st) => {
    state.textContent = st.hasKey ? `Key saved ${st.masked}` : 'No key set';
    state.classList.toggle('set', st.hasKey);
    btnClear.classList.toggle('hidden', !st.hasKey);
  };

  API.getSettings().then(render).catch(() => say('Could not load settings.', 'bad'));

  btnTest.addEventListener('click', async () => {
    btnTest.disabled = true;
    say('Testing…');
    try {
      await API.testKey(input.value.trim());
      say('Key works.', 'ok');
    } catch (err) {
      say(err.message, 'bad');
    }
    btnTest.disabled = false;
  });

  $('key-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = input.value.trim();
    if (!key) return say('Paste a key to save.', 'bad');
    btnSave.disabled = true;
    try {
      const st = await API.saveKey(key);
      input.value = '';
      render(st);
      say(st.persisted ? 'Saved.' : 'Saved for this session only (secure storage unavailable).', 'ok');
      const next = new URLSearchParams(location.search).get('next');
      if (next === 'setup') setTimeout(() => { location.href = '/setup.html'; }, 700);
    } catch (err) {
      say(err.message, 'bad');
    }
    btnSave.disabled = false;
  });

  btnClear.addEventListener('click', async () => {
    try { render(await API.saveKey('')); say('Key removed.', 'ok'); } catch (err) { say(err.message, 'bad'); }
  });
});
