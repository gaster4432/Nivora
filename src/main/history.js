/**
 * Nivora — src/main/history.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let historyFile;
let history = [];

function init() {
  const userData = app.getPath('userData');
  historyFile = path.join(userData, 'history.json');
  try {
    if (fs.existsSync(historyFile)) {
      history = JSON.parse(fs.readFileSync(historyFile, 'utf-8'));
    }
  } catch (e) { history = []; }
}

function add(entry) {
  history.unshift({ ...entry, timestamp: Date.now(), id: Date.now() + Math.random().toString(16).slice(2) });
  // keep 500
  if (history.length > 500) history = history.slice(0, 500);
  persist();
}

function getAll() { return history; }
function clear() { history = []; persist(); }

function persist() {
  try { fs.writeFileSync(historyFile, JSON.stringify(history, null, 2)); } catch(e) {}
}

function search(query) {
  if (!query) return history;
  const q = query.toLowerCase();
  return history.filter(h => (h.url && h.url.toLowerCase().includes(q)) || (h.title && h.title.toLowerCase().includes(q)));
}

module.exports = { init, add, getAll, clear, search };
