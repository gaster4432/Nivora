/**
 * Nivora — src/preload/preload.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
// preload.js - deliberately NOT sandboxing normal webpages
// This preload is for browser-specific functionality but does not restrict Node
// Since contextIsolation: false and nodeIntegration: true, webpages already have require()
// This file exposes minimal browser helpers if needed.

const { ipcRenderer, contextBridge } = require('electron');

// Fix UMD / jQuery breakage while keeping Node available (simplest way per user: always Node, fix compat)
// With nodeIntegration:true, window.module/exports/define leak and break sites like DuckDuckGo (jQuery $ undefined)
// We delete the Node UMD globals so sites fall back to browser, but keep require as nodeRequire + require for spec
try {
  if (typeof window !== 'undefined') {
    // Preserve Node require for nivora use
    const nodeRequire = typeof require !== 'undefined' ? require : null;
    if (nodeRequire) {
      window.nodeRequire = nodeRequire;
      window.require = nodeRequire; // keep spec: require("fs") works
    }
    // Delete UMD globals that break jQuery / DuckDuckGo
    try { if (window.module) delete window.module; } catch {}
    try { if (window.exports) delete window.exports; } catch {}
    // AMD define also breaks some sites when Node require exists
    // Keep define but ensure it doesn't confuse: if define.amd with node, jQuery may use define; we keep it but ensure module is gone
    window.nivoraBrowser = {
      ipc: ipcRenderer,
      versions: process.versions,
      hasNode: typeof require !== 'undefined',
      sendToMain: (channel, data) => ipcRenderer.send(channel, data),
      onFromMain: (channel, cb) => ipcRenderer.on(channel, (e, d) => cb(d))
    };
  }
} catch (e) {}

// Also expose via ipc for UI
if (ipcRenderer) {
  // no-op
}
