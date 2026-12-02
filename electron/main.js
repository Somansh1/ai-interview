/**
 * Electron entry: runs the Express + WebSocket server in-process on a free
 * loopback port and opens it in a locked-down window.
 */
const { app, BrowserWindow, session, safeStorage, shell } = require('electron');
const path = require('path');
const crypto = require('crypto');

if (app.isPackaged) process.env.AALIYA_PACKAGED = '1'; // server skips .env loading

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  let origin = '';
  // Per-launch secret: the server requires it on /api and the live WebSocket
  const token = process.env.AALIYA_TOKEN || crypto.randomBytes(32).toString('hex');

  const sameOrigin = (url) => { try { return new URL(url).origin === origin; } catch { return false; } };

  function createWindow() {
    const win = new BrowserWindow({
      width: 1280, height: 860, minWidth: 900, minHeight: 640,
      backgroundColor: '#f5f3ee',
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true, nodeIntegration: false, sandbox: true,
        preload: path.join(__dirname, 'preload.js'),
        additionalArguments: [`--aaliya-token=${token}`],
      },
    });
    // External links open in the system browser, never inside the app
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) shell.openExternal(url);
      return { action: 'deny' };
    });
    const lock = (e, url) => { if (!sameOrigin(url)) e.preventDefault(); };
    win.webContents.on('will-navigate', lock);
    win.webContents.on('will-redirect', lock);
    win.loadURL(origin + '/');
  }

  app.whenReady().then(async () => {
    const config = require('../server/config');
    config.setApiToken(token);
    config.init({
      file: path.join(app.getPath('userData'), 'gemini-key.bin'),
      available: safeStorage.isEncryptionAvailable(),
      encrypt: (s) => safeStorage.encryptString(s),
      decrypt: (b) => safeStorage.decryptString(b),
    });

    const { server } = require('../server/index');
    await new Promise((resolve) => server.listen(Number(process.env.AALIYA_PORT) || 0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    console.log(`[aaliyamock] server listening on ${origin}`);

    // Microphone and camera ('media') only, only for our own local origin
    const allow = (permission, url) => permission === 'media' && sameOrigin(url);
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => cb(allow(permission, details.requestingUrl)));
    session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin) => allow(permission, requestingOrigin));

    createWindow();
    app.on('second-instance', () => {
      const [w] = BrowserWindow.getAllWindows();
      if (w) { if (w.isMinimized()) w.restore(); w.focus(); }
    });
  });

  app.on('window-all-closed', () => app.quit());
}
