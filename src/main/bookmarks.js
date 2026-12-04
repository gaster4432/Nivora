/**
 * Nivora — src/main/bookmarks.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let bookmarksFile;
let bookmarks = [];

function init() {
  const userData = app.getPath('userData');
  bookmarksFile = path.join(userData, 'bookmarks.json');
  try {
    if (fs.existsSync(bookmarksFile)) {
      bookmarks = JSON.parse(fs.readFileSync(bookmarksFile, 'utf-8'));
    } else {
      bookmarks = [
        { id: "1", title: "Example", url: "https://example.com" },
        { id: "2", title: "Google", url: "https://www.google.com" }
      ];
      persist();
    }
  } catch (e) { bookmarks = []; }
}

function getAll() { return bookmarks; }

function add(bm) {
  const id = Date.now().toString(36) + Math.random().toString(16).slice(2);
  const { id: _ignored, ...rest } = bm || {};   // never let caller override generated id
  bookmarks.push({ ...rest, id });
  persist();
  return id;
}

function remove(id) {
  bookmarks = bookmarks.filter(b => b.id !== id);
  persist();
}

function update(id, data) {
  const idx = bookmarks.findIndex(b => b.id === id);
  if (idx >=0) { bookmarks[idx] = { ...bookmarks[idx], ...data }; persist(); }
}

function persist() {
  try { fs.writeFileSync(bookmarksFile, JSON.stringify(bookmarks, null, 2)); } catch(e) {}
}

module.exports = { init, getAll, add, remove, update };
