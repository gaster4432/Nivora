/**
 * Nivora — src/main/main.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
const { app, BrowserWindow, ipcMain, session, Menu, shell, dialog, globalShortcut, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

// Register nivora:// as privileged standard scheme BEFORE app ready (required for fetch, cors, etc)
protocol.registerSchemesAsPrivileged([{
  scheme: 'nivora',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, allowServiceWorkers: true, stream: true }
}]);

const { loadConfig, saveConfig } = require('./config');
const history = require('./history');
const bookmarks = require('./bookmarks');
const TabManager = require('./tabs');
const mcp = require('../mcp/server');

let win;
let tabManager;
let config;

// Single instance
if (!app.requestSingleInstanceLock()) app.quit();

// Helper for deprecated session.loadExtension -> session.extensions.loadExtension (Electron 44+)
async function loadExtensionCompat(ses, extPath) {
  if (ses.extensions && typeof ses.extensions.loadExtension === 'function') {
    return ses.extensions.loadExtension(extPath);
  }
  return ses.loadExtension(extPath);
}
function getAllExtensionsCompat(ses) {
  if (ses.extensions && typeof ses.extensions.getAllExtensions === 'function') {
    return ses.extensions.getAllExtensions();
  }
  return ses.getAllExtensions();
}

// Get DevTools extension path - works in dev (src/devtools) and prod (resources/nivora-assistant)
function getDevToolsPath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'nivora-assistant');
  }
  return path.join(__dirname, '../devtools');
}

// ---- Register IPC handlers BEFORE window creation so renderer never gets "No handler registered" ----
// These handlers lazily use win/tabManager/config (may be null at first invoke -> return safe defaults)
ipcMain.handle('tab:create', (e, url) => {
  if (!tabManager) return null;
  return tabManager.createTab(url);
});
ipcMain.handle('tab:close', (e, id) => {
  if (!tabManager) return false;
  return tabManager.closeTab(id);
});
ipcMain.handle('tab:switch', (e, id) => {
  if (!tabManager) return false;
  return tabManager.switchTo(id);
});
ipcMain.handle('tab:list', () => {
  if (!tabManager) return [];
  return tabManager.listTabs();
});
ipcMain.handle('tab:current', () => {
  if (!tabManager) return null;
  const cur = tabManager.getCurrentTab();
  if (!cur) return null;
  return { id: cur.id, url: cur.view.webContents.getURL(), title: cur.view.webContents.getTitle() };
});
ipcMain.handle('tab:navigate', (e, payload) => {
  if (!tabManager) return false;
  // payload may be {id, url} or string url (when renderer passes wrong)
  if (typeof payload === 'string') return tabManager.navigate(null, payload);
  return tabManager.navigate(payload.id, payload.url);
});
ipcMain.handle('tab:back', (e, id) => { if (!tabManager) return false; return tabManager.goBack(id); });
ipcMain.handle('tab:forward', (e, id) => { if (!tabManager) return false; return tabManager.goForward(id); });
ipcMain.handle('tab:reload', (e, id) => { if (!tabManager) return false; return tabManager.reload(id); });
ipcMain.handle('tab:stop', (e, id) => { if (!tabManager) return false; return tabManager.stop(id); });
ipcMain.handle('tab:duplicate', (e, id) => { if (!tabManager) return null; return tabManager.duplicate(id); });

ipcMain.handle('window:devtools', () => {
  if (tabManager && tabManager.getCurrentView()) tabManager.getCurrentView().webContents.toggleDevTools();
  else if (win) win.webContents.toggleDevTools();
});
ipcMain.handle('window:minimize', () => { if (win) win.minimize(); });
ipcMain.handle('window:maximize', () => { if (!win) return; win.isMaximized() ? win.unmaximize() : win.maximize(); });
ipcMain.handle('window:close', () => { if (win) win.close(); });
ipcMain.handle('window:isMaximized', () => win ? win.isMaximized() : false);

ipcMain.handle('bookmarks:get', () => { try { return bookmarks.getAll(); } catch { return []; } });
ipcMain.handle('bookmarks:add', (e, bm) => {
  const id = bookmarks.add(bm);
  if (win) win.webContents.send('bookmarks:updated', bookmarks.getAll());
  return id;
});
ipcMain.handle('bookmarks:remove', (e, id) => {
  bookmarks.remove(id);
  if (win) win.webContents.send('bookmarks:updated', bookmarks.getAll());
});
ipcMain.handle('bookmarks:import', () => { try { return bookmarks.getAll(); } catch { return []; } });

ipcMain.handle('history:get', (e, q) => {
  try { return q ? history.search(q) : history.getAll(); } catch { return []; }
});
ipcMain.handle('history:clear', () => { try { history.clear(); } catch {} return true; });
ipcMain.handle('history:search', (e, q) => { try { return history.search(q); } catch { return []; } });

ipcMain.handle('config:get', () => {
  try { return loadConfig(); } catch { return config || loadConfig(); }
});
ipcMain.handle('config:save', (e, newCfg) => {
  const ok = saveConfig(newCfg);
  if (ok) config = loadConfig();
  if (tabManager) tabManager.config = config;
  return ok;
});
ipcMain.handle('mcp:url', () => (config ? config.mcp.url : 'http://localhost:3030'));
ipcMain.handle('page:undo', async () => {
  try { const res = await mcp.handleToolCall('undo_ai_changes', {}); return res; } catch (err) { return { error: err.message }; }
});

ipcMain.on('ui:layout', (e, data) => {
  if (tabManager && data && typeof data.topHeight === 'number') {
    tabManager.setHeaderHeight(data.topHeight);
  } else if (tabManager) {
    tabManager.handleResize();
  }
});
ipcMain.on('ui:bookmarksVisibility', (e, visible) => {
  if (tabManager) tabManager.setBookmarksVisible(visible);
});

async function createWindow() {
  config = loadConfig();
  history.init();
  bookmarks.init();

  // 1. Initialize Electron (app.whenReady already)
  // 2. Configure browser environment - done via config
  // 3. Register/load Assistant DevTools extension BEFORE creating window so panel is immediate
  try {
    const devtoolsPath = getDevToolsPath();
    if (fs.existsSync(path.join(devtoolsPath, 'manifest.json'))) {
      await loadExtensionCompat(session.defaultSession, devtoolsPath);
      console.log('[main] Assistant DevTools extension loaded (pre-window) from', devtoolsPath);
    }
  } catch (e) {
    console.warn('[main] DevTools extension pre-load failed', e.message);
  }

  const preloadBrowser = path.join(__dirname, '../preload/browser-preload.js');

  // Main browser window - Chrome-like
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: "Nivora",
    backgroundColor: "#202124",
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: "#202124", symbolColor: "#e8eaed", height: 36 },
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false, // browser UI runs with contextIsolation true via preload
      contextIsolation: true,
      preload: preloadBrowser,
      sandbox: false,
      webviewTag: false,
      devTools: true,
    }
  });

  // Top menu hidden, but provide shortcuts via Menu
  const menuTemplate = [
    { role: 'fileMenu', submenu: [
      { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => tabManager.createTab() },
      { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => { if(tabManager.activeId) tabManager.closeTab(tabManager.activeId); } },
      { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T', enabled:false },
      { type:'separator' },
      { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => createWindow() },
      { type:'separator' },
      { role:'quit' }
    ]},
    { role: 'editMenu' },
    { role: 'viewMenu', submenu: [
      { role:'reload', accelerator:'CmdOrCtrl+R', click: ()=> tabManager.reload() },
      { role:'forceReload', accelerator:'CmdOrCtrl+Shift+R', click: ()=> { const v=tabManager.getCurrentView(); if(v) v.webContents.reloadIgnoringCache(); } },
      { type:'separator' },
      { label:'Toggle DevTools (Browser UI)', accelerator:'CmdOrCtrl+Shift+I', click: ()=> win.webContents.toggleDevTools() },
      { label:'Toggle DevTools (Current Tab)', accelerator:'F12', click: ()=> { const v=tabManager.getCurrentView(); if(v) v.webContents.toggleDevTools(); } },
      { type:'separator' },
      { role:'zoomIn', accelerator:'CmdOrCtrl+Plus' },
      { role:'zoomOut', accelerator:'CmdOrCtrl+-' },
      { role:'resetZoom' },
      { type:'separator' },
      { role:'togglefullscreen' }
    ]},
    { label:'History', submenu: [
      { label:'Show History (Ctrl+H)', click: ()=> win.webContents.send('ui:showHistory') },
      { type:'separator' },
      { label:'Back', accelerator:'Alt+Left', click: ()=> tabManager.goBack() },
      { label:'Forward', accelerator:'Alt+Right', click: ()=> tabManager.goForward() }
    ]},
    { label:'Bookmarks', submenu: [
      { label:'Bookmark This Page', accelerator:'CmdOrCtrl+D', click: async ()=> {
        const cur = tabManager.getCurrentTab();
        if(!cur) return;
        const url = cur.view.webContents.getURL();
        const title = cur.view.webContents.getTitle() || url;
        bookmarks.add({ title, url });
        win.webContents.send('bookmarks:updated', bookmarks.getAll());
      }},
      { type:'separator' },
      { label:'Show Bookmarks Bar', type:'checkbox', checked:true, click: (mi)=> { tabManager.setBookmarksVisible(mi.checked); win.webContents.send('bookmarks:barVisibility', mi.checked); } }
    ]},
    { role:'windowMenu' },
    { label:'Nivora', submenu: [
      { label:'Test Node Integration', click: async ()=> {
        const v=tabManager.getCurrentView();
        if(!v) return;
        const res = await v.webContents.executeJavaScript(`(async()=>{ try{ const fs=require('fs'); const path=require('path'); const proc=require('child_process'); return { cwd: process.cwd(), files: fs.readdirSync('.').slice(0,8), node: process.version, hasDocument: !!document, hasWindow: !!window }; } catch(e){ return {error:e.message}} })()`, true);
        dialog.showMessageBox(win, { title:'Nivora Node Check', message: JSON.stringify(res,null,2), width:500 });
      }},
      { label:'Execute JS in Page (prompt)', click: async ()=> {
        const v=tabManager.getCurrentView();
        if(!v) return;
        const { response } = await dialog.showMessageBox(win, { message:'Will prompt via devtools console', buttons:['OK'] });
      }},
      { label:'Clear Undo Stack', click: ()=> win.webContents.send('page:clearUndo') },
      { type:'separator' },
      { label:'About Nivora', click: ()=> dialog.showMessageBox(win, { title:'Nivora', message:'Nivora v0.1.0\nExperimental Electron browser\nNodeIntegration: true | contextIsolation: false\nAI: https://opencode.ai/zen/v1/chat/completions (big-pickle)\nMCP: http://127.0.0.1:3030\n\nThis browser deliberately combines Chromium + Node.js.\nWebpages can do require(\"fs\") etc.\n\nUse Assistant devtools panel for AI help.' }) }
    ]}
  ];
  const menu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(menu);

  // Load browser UI
  const browserHtml = path.join(__dirname, '../browser/index.html');
  await win.loadFile(browserHtml);

  // Tab manager after window ready
  tabManager = new TabManager(win, config);
  mcp.setTabManager(tabManager);

  // Handle resize - relayout tabs
  win.on('resize', () => tabManager.handleResize());
  // When content bounds changed
  win.on('maximize', ()=> tabManager.handleResize());
  win.on('unmaximize', ()=> tabManager.handleResize());

  // Start MCP server (separate from AI - AI goes direct to opencode.ai)
  // MCP stays on localhost for browser tools only - AI is direct HTTPS to opencode.ai
  const mcpPort = (() => {
    try { const u = new URL(config.mcp.url); return parseInt(u.port) || 3030; } catch { return 3030; }
  })();
  try { mcp.startMcpServer(mcpPort); } catch (e) { console.warn('[main] MCP start retry', e); }

  // Fallback: ensure extension loaded if pre-load missed (for reloads)
  try {
    const all = getAllExtensionsCompat(session.defaultSession);
    if (!all.some(ex => ex.name === 'Nivora Assistant')) {
      const devtoolsPath = getDevToolsPath();
      if (fs.existsSync(path.join(devtoolsPath, 'manifest.json'))) {
        await loadExtensionCompat(session.defaultSession, devtoolsPath);
        console.log('[main] Assistant extension fallback loaded');
      }
    }
  } catch (e) {
    console.warn('[main] Fallback extension check failed', e.message);
  }

  // Create initial tab - must happen after tabManager init, not waiting for did-finish-load (already fired after await loadFile)
  setTimeout(() => {
    try {
      tabManager.createTab(config.browser.startupPage);
      tabManager.notifyTabs();
    } catch (e) { console.error('[main] initial tab failed', e); }
  }, 150);
  // Also keep did-finish-load listener for reloads
  win.webContents.on('did-finish-load', () => {
    // ensure layout after UI reload
    setTimeout(() => { if (tabManager) tabManager.handleResize(); }, 100);
  });

  // External links from browser UI should stay internal? Already handled.

  // Global shortcuts fallback (also via menu)
  // Before input handling for tab navigation etc is done via webContents before-input-event per tab

  // Handle window close - clean MCP
  win.on('closed', () => {
    win = null;
  });

  // (IPC handlers already registered at top-level before window creation)

  // Handle tab keyboard shortcuts forwarded from browser UI or tab webContents before-input-event
  // Also set before-input for each tab's webContents to handle Ctrl+T etc even when page focused
  // We'll monkey-patch createView to also add before-input, but also add global handler via win

  // Prevent leaving with beforeunload? not needed.

  // Security: allow navigation to any origin (experimental unrestricted)
  // Already default.

  // After window shows, layout
  win.once('ready-to-show', () => { win.show(); tabManager.handleResize(); });
  // Ensure layout after UI reports height
  setTimeout(()=> tabManager.handleResize(), 500);
}

app.whenReady().then(async () => {
  // Register nivora:// protocol to serve new-tab and internal pages (dark, no flashbang)
  try {
    protocol.handle('nivora', async (request) => {
      const u = new URL(request.url);
      const host = u.hostname || u.host; // nivora://new-tab -> hostname 'new-tab'
      const pathname = u.pathname;
      // nivora://new-tab and nivora://new-tab/ both map to newtab.html
      if (host === 'new-tab' || pathname === '/new-tab' || request.url === 'nivora://new-tab') {
        const filePath = path.join(__dirname, '../browser/newtab.html');
        return net.fetch(pathToFileURL(filePath).toString());
      }
      if (host === 'settings' || pathname === '/settings') {
        const filePath = path.join(__dirname, '../browser/newtab.html');
        return net.fetch(pathToFileURL(filePath).toString());
      }
      // fallback to newtab
      const filePath = path.join(__dirname, '../browser/newtab.html');
      return net.fetch(pathToFileURL(filePath).toString());
    });
    console.log('[main] nivora:// protocol registered');
  } catch (e) {
    console.warn('[main] nivora protocol failed', e.message);
  }
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  // On macOS keep app, but for Nivora browser just quit
  if (process.platform !== 'darwin') {
    try { mcp.stop(); } catch {}
    app.quit();
  }
});

app.on('before-quit', () => {
  try { mcp.stop(); } catch {}
});

// Handle second instance: focus window
app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

// Protocol handling? Not needed.

// Ensure nodeIntegration warnings suppressed (we want it)
process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true';
