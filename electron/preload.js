// Exposes only the per-launch API secret to the page (contextIsolation stays on)
const { contextBridge } = require('electron');
const arg = process.argv.find(a => a.startsWith('--aaliya-token='));
contextBridge.exposeInMainWorld('aaliya', { token: arg ? arg.slice('--aaliya-token='.length) : '' });
