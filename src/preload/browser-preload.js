/**
 * Nivora — src/preload/browser-preload.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
const { ipcRenderer, contextBridge } = require('electron');

// Browser UI preload - exposed to chrome UI (index.html)
contextBridge.exposeInMainWorld('browserAPI', {
  // Tabs
  createTab: (url) => ipcRenderer.invoke('tab:create', url),
  closeTab: (id) => ipcRenderer.invoke('tab:close', id),
  switchTab: (id) => ipcRenderer.invoke('tab:switch', id),
  navigate: (id, url) => ipcRenderer.invoke('tab:navigate', { id, url }),
  goBack: (id) => ipcRenderer.invoke('tab:back', id),
  goForward: (id) => ipcRenderer.invoke('tab:forward', id),
  reload: (id) => ipcRenderer.invoke('tab:reload', id),
  stop: (id) => ipcRenderer.invoke('tab:stop', id),
  duplicateTab: (id) => ipcRenderer.invoke('tab:duplicate', id),
  getTabs: () => ipcRenderer.invoke('tab:list'),
  getCurrentTab: () => ipcRenderer.invoke('tab:current'),

  // Window
  openDevTools: () => ipcRenderer.invoke('window:devtools'),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),

  // Data
  getHistory: (q) => ipcRenderer.invoke('history:get', q),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  getBookmarks: () => ipcRenderer.invoke('bookmarks:get'),
  addBookmark: (bm) => ipcRenderer.invoke('bookmarks:add', bm),
  removeBookmark: (id) => ipcRenderer.invoke('bookmarks:remove', id),

  // Config
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (cfg) => ipcRenderer.invoke('config:save', cfg),

  // Undo
  undo: () => ipcRenderer.invoke('page:undo'),

  // Cookies
  importCookies: () => ipcRenderer.invoke('cookies:import'),
  clearCookies: () => ipcRenderer.invoke('cookies:clear'),

  // Bookmarks import
  importBookmarks: () => ipcRenderer.invoke('bookmarks:import'),

  // Assistant (OpenCode SDK, in-process)
  assistantModels: () => ipcRenderer.invoke('assistant:models'),
  assistantDefaultModel: () => ipcRenderer.invoke('assistant:defaultModel'),
  assistantSend: (payload) => ipcRenderer.invoke('assistant:send', payload),
  assistantSubscribe: () => ipcRenderer.invoke('assistant:subscribe'),
  assistantStop: () => ipcRenderer.invoke('assistant:stop'),
  assistantTool: (name, args) => ipcRenderer.invoke('assistant:tool', { name, args }),
  assistantTools: () => ipcRenderer.invoke('assistant:tools'),
  onAssistantEvent: (cb) => ipcRenderer.on('assistant:event', (e, d) => cb(d)),

  // Layout
  reportLayout: (h) => ipcRenderer.send('ui:layout', { topHeight: h }),
  setBookmarksVisibility: (v) => ipcRenderer.send('ui:bookmarksVisibility', v),
  setOverlay: (v) => ipcRenderer.send('ui:modal', !!v),

  // Events from main
  onTabsUpdated: (cb) => ipcRenderer.on('tabs:updated', (e, d) => cb(d)),
  onTabNavigated: (cb) => ipcRenderer.on('tab:navigated', (e, d) => cb(d)),
  onTabTitleUpdated: (cb) => ipcRenderer.on('tab:title', (e, d) => cb(d)),
  onTabLoading: (cb) => ipcRenderer.on('tab:loading', (e, d) => cb(d)),
  onDownload: (cb) => ipcRenderer.on('download:update', (e, d) => cb(d)),
  onConsoleMessage: (cb) => ipcRenderer.on('page:console', (e, d) => cb(d)),
  onBookmarksUpdated: (cb) => ipcRenderer.on('bookmarks:updated', (e, d) => cb(d)),
  onBookmarksBarVisibility: (cb) => ipcRenderer.on('bookmarks:barVisibility', (e, v) => cb(v)),
  onShowHistory: (cb) => ipcRenderer.on('ui:showHistory', (e) => cb()),
  onTabSwitched: (cb) => ipcRenderer.on('tab:switched', (e, d) => cb(d)),
});
