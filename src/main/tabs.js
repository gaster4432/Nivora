/**
 * Nivora — src/main/tabs.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
const { WebContentsView, BrowserView, Menu, clipboard } = require('electron');
const path = require('path');
const history = require('./history');
const mcpServer = require('../assistant/tools');

class TabManager {
  constructor(win, config) {
    this.win = win;
    this.config = config;
    this.tabs = [];
    this.activeId = null;
    this.nextId = 1;
    this.headerHeight = 110;
    this.bookmarksVisible = true;
    this.overlayVisible = false; // modal/menu open — collapse tab view so HTML overlays aren't clipped
  }

  isViewSupported() {
    try { return !!WebContentsView; } catch { return false; }
  }

  createView(url) {
    const preloadPath = path.join(__dirname, '../preload/preload.js');
    const webPrefs = {
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false,
      webviewTag: true,
      preload: preloadPath,
      allowRunningInsecureContent: false
    };
    let view;
    if (this.isViewSupported()) {
      view = new WebContentsView({ webPreferences: webPrefs });
    } else {
      view = new BrowserView({ webPreferences: webPrefs });
    }
    const wc = view.webContents;
    const canGoBack = () => {
      try { return wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack(); } catch { return false; }
    };
    const canGoForward = () => {
      try { return wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward(); } catch { return false; }
    };

    wc.on('did-start-loading', () => {
      this.updateTab(wc._tabId, { loading: true });
      this.notifyTabs();
      this.win.webContents.send('tab:loading', { id: wc._tabId, loading: true });
    });
    wc.on('did-stop-loading', () => {
      this.updateTab(wc._tabId, { loading: false, canGoBack: canGoBack(), canGoForward: canGoForward(), title: wc.getTitle(), url: wc.getURL() });
      this.notifyTabs();
      this.win.webContents.send('tab:loading', { id: wc._tabId, loading: false });
      const u = wc.getURL();
      const t = wc.getTitle();
      // Only record real, user-facing pages; skip internal/blank/data/view-source.
      if (u && /^(https?|file|nivora):/i.test(u) && !u.startsWith('chrome-devtools://') && !u.startsWith('devtools:')) {
        // skip the internal new-tab page
        if (u.startsWith('nivora://new-tab')) return;
        history.add({ url: u, title: t || u });
      }
    });
    wc.on('did-navigate', (e, url) => {
      this.updateTab(wc._tabId, { url, canGoBack: canGoBack(), canGoForward: canGoForward() });
      this.notifyTabs();
      this.win.webContents.send('tab:navigated', { id: wc._tabId, url });
    });
    wc.on('did-navigate-in-page', (e, url, isMainFrame) => {
      if (isMainFrame) {
        this.updateTab(wc._tabId, { url, canGoBack: canGoBack(), canGoForward: canGoForward() });
        this.notifyTabs();
      }
    });
    wc.on('page-title-updated', (e, title) => {
      this.updateTab(wc._tabId, { title });
      this.notifyTabs();
      this.win.webContents.send('tab:title', { id: wc._tabId, title });
    });
    wc.on('page-favicon-updated', (e, favicons) => {
      this.updateTab(wc._tabId, { favicon: favicons[0] });
      this.notifyTabs();
    });
    wc.on('console-message', (e, level, message, line, sourceId) => {
      mcpServer.addConsoleMessage({ level, message, line, sourceId, url: wc.getURL(), timestamp: Date.now() });
      try { this.win.webContents.send('page:console', { level, message, line, sourceId, tabId: wc._tabId }); } catch (err) {}
    });
    wc.on('context-menu', (event, params) => {
      const menuTemplate = [];
      if (params.selectionText) {
        const se = (this.config && this.config.browser && this.config.browser.searchEngine) || 'https://www.google.com/search?q=%s';
        menuTemplate.push({ label: `Search for "${params.selectionText.slice(0,20)}"`, click: () => {
          const q = encodeURIComponent(params.selectionText);
          wc.loadURL(se.replace('%s', q));
        }});
        menuTemplate.push({ type: 'separator' });
        menuTemplate.push({ role: 'copy' });
      }
      if (params.mediaType === 'image') {
        menuTemplate.push({ label: 'Copy Image Address', click: () => clipboard.writeText(params.srcURL) });
        menuTemplate.push({ label: 'Open Image in New Tab', click: () => this.createTab(params.srcURL) });
      }
      if (params.linkURL) {
        menuTemplate.push({ label: 'Open Link in New Tab', click: () => this.createTab(params.linkURL) });
        menuTemplate.push({ label: 'Copy Link Address', click: () => clipboard.writeText(params.linkURL) });
      }
      menuTemplate.push({ role: 'cut', enabled: params.editFlags.canCut });
      menuTemplate.push({ role: 'copy', enabled: params.editFlags.canCopy });
      menuTemplate.push({ role: 'paste', enabled: params.editFlags.canPaste });
      menuTemplate.push({ type: 'separator' });
      menuTemplate.push({ role: 'selectAll' });
      menuTemplate.push({ type: 'separator' });
      menuTemplate.push({ label: 'Back', enabled: canGoBack(), click: () => { if (canGoBack()) { if (wc.navigationHistory) wc.navigationHistory.goBack(); else wc.goBack(); } } });
      menuTemplate.push({ label: 'Forward', enabled: canGoForward(), click: () => { if (canGoForward()) { if (wc.navigationHistory) wc.navigationHistory.goForward(); else wc.goForward(); } } });
      menuTemplate.push({ label: 'Reload', click: () => wc.reload() });
      menuTemplate.push({ type: 'separator' });
      menuTemplate.push({ label: 'Inspect Element', click: () => {
        try {
          wc.inspectElement(params.x, params.y);
          if (!wc.isDevToolsOpened()) wc.openDevTools({ mode: 'detach' });
        } catch (err) {
          try { wc.openDevTools({ mode: 'detach' }); } catch (err2) {}
        }
      }});
      menuTemplate.push({ label: 'View Source', click: () => wc.loadURL(`view-source:${params.pageURL || wc.getURL()}`) });
      menuTemplate.push({ type: 'separator' });
      menuTemplate.push({ label: 'Open DevTools', click: () => {
        try { wc.openDevTools({ mode: 'detach' }); } catch (err) { try { wc.openDevTools(); } catch (err2) {} }
      }});
      menuTemplate.push({ type: 'separator' });
      menuTemplate.push({ label: 'Nivora: require("fs") test', click: async () => {
        try {
          const res = await wc.executeJavaScript(`(() => { try { const fs=require('fs'); return fs.readdirSync('.').slice(0,20).join(', '); } catch(e){ return 'fs error: '+e.message } })()`, true);
          const { dialog } = require('electron');
          dialog.showMessageBox(this.win, { message: `fs.readdirSync('.') => ${res}`, title: 'Node integration is ON' });
        } catch (err) {}
      }});
      const menu = Menu.buildFromTemplate(menuTemplate);
      menu.popup({ window: this.win });
    });
    wc.setWindowOpenHandler(({ url }) => {
      this.createTab(url);
      return { action: 'deny' };
    });
    wc.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
      if (isMainFrame && code !== -3) {
        console.warn(`[tabs] fail ${code} ${desc} ${url}`);
      }
    });
    return view;
  }

  createTab(url) {
    const id = String(this.nextId++);
    let target = url || this.config.browser.newTabPage || this.config.browser.startupPage || 'nivora://new-tab';
    if (!target) target = 'nivora://new-tab';
    const view = this.createView(target);
    view.webContents._tabId = id;
    const entry = { id, view, url: target, title: 'New Tab', loading: true, canGoBack: false, canGoForward: false };
    this.tabs.push(entry);
    const ses = view.webContents.session;
    // Attach a SINGLE will-download listener per session (tabs share defaultSession).
    // (Previously removeAllListeners wiped other tabs' listeners.)
    if (!ses.__nivoraWillDownload) {
      ses.__nivoraWillDownload = true;
      ses.on('will-download', (e, item, webContents) => {
        const fileName = item.getFilename();
        const { app } = require('electron');
        const fs = require('fs');
        let savePath = this.config.browser.downloadsPath;
        if (!savePath) savePath = app.getPath('downloads');
        try { if (!fs.existsSync(savePath)) fs.mkdirSync(savePath, { recursive:true }); } catch (err) {}
        const full = path.join(savePath, fileName);
        item.setSavePath(full);
        const tabId = webContents && webContents._tabId != null ? webContents._tabId : null;
        this.win.webContents.send('download:update', { state:'started', filename:fileName, url: item.getURL(), savePath: full, tabId });
        item.on('updated', (evt, state) => {
          if (state === 'progressing') {
            if (!item.isPaused()) this.win.webContents.send('download:update', { state:'progress', filename:fileName, received:item.getReceivedBytes(), total:item.getTotalBytes() });
          } else if (state === 'interrupted') this.win.webContents.send('download:update', { state:'interrupted', filename:fileName });
        });
        item.once('done', (evt, state) => this.win.webContents.send('download:update', { state, filename:fileName, savePath: full }));
      });
    }
    const finalUrl = this.normalizeUrl(target);
    view.webContents.loadURL(finalUrl).catch(()=>{});
    this.switchTo(id);
    this.notifyTabs();
    return id;
  }

  normalizeUrl(input) {
    if (!input) return this.config.browser.newTabPage || 'nivora://new-tab';
    input = input.trim();
    if (input.startsWith('nivora://')) return input;
    if (input.startsWith('file://') || input.startsWith('view-source:') || input.startsWith('chrome') || input.startsWith('devtools')) return input;
    if (input.startsWith('http://') || input.startsWith('https://') || input.startsWith('ftp://')) return input;
    if (input.startsWith('about:')) return input;
    // bare host, optional :port and /path (incl. `localhost`, IPv4), no spaces, no scheme
    if (!input.includes(' ') && !input.includes('://')) {
      const m = input.match(/^([a-z0-9.-]+)(:\d+)?(\/.*)?$/i);
      if (m) {
        const host = m[1];
        const looksHost = host.includes('.') || host.toLowerCase() === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host);
        if (looksHost) {
          // use http for localhost / IPv4 / :port targets, https otherwise
          const scheme = (host.toLowerCase() === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || m[2]) ? 'http' : 'https';
          return scheme + '://' + input;
        }
      }
    }
    const se = this.config.browser.searchEngine || 'https://www.google.com/search?q=%s';
    return se.replace('%s', encodeURIComponent(input));
  }

  getTab(id) { return this.tabs.find(t=>t.id===id); }
  updateTab(id, patch) {
    const t = this.getTab(id);
    if (!t) return;
    Object.assign(t, patch);
  }
  getCurrentView() {
    const t = this.getTab(this.activeId);
    return t ? t.view : null;
  }
  getCurrentTab() {
    return this.getTab(this.activeId);
  }
  switchTo(id) {
    const tab = this.getTab(id);
    if (!tab) return;
    this.tabs.forEach(t => {
      try {
        if (this.isViewSupported()) {
          if (this.win.contentView) {
            const cv = this.win.contentView;
            const children = cv.children || [];
            if (children.includes(t.view)) cv.removeChildView(t.view);
          }
        } else {
          if (this.win.getBrowserView() === t.view) this.win.setBrowserView(null);
        }
      } catch (err) {}
    });
    this.activeId = id;
    try {
      if (this.isViewSupported()) {
        this.win.contentView.addChildView(tab.view);
        this.layout();
        tab.view.webContents.focus();
      } else {
        this.win.setBrowserView(tab.view);
        this.layout();
      }
    } catch (err) { console.error("switchTo failed", err); }
    this.notifyTabs();
    this.win.webContents.send('tab:switched', { id, url: tab.url });
  }
  setOverlayVisible(v) {
    const next = !!v;
    if (this.overlayVisible === next) return;
    this.overlayVisible = next;
    this.layout();
  }
  layout() {
    const view = this.getCurrentView();
    if (!view) return;
    const bounds = this.win.getContentBounds();
    const top = this.headerHeight || 110;
    // WebContentsView children render ABOVE the browser UI web contents, so
    // any HTML overlay extending below the header gets clipped. Collapse the
    // view while a modal/menu is open, then restore it on close.
    const rect = this.overlayVisible
      ? { x: 0, y: top, width: bounds.width, height: 0 }
      : { x: 0, y: top, width: bounds.width, height: Math.max(0, bounds.height - top) };
    try {
      view.setBounds(rect);
      if (view.setAutoResize) view.setAutoResize({ width:true, height:true });
    } catch (err) { console.error('[tabs] layout failed', err); }
  }
  setBookmarksVisible(v) {
    this.bookmarksVisible = v;
    this.layout();
  }
  setHeaderHeight(h) {
    if (typeof h === 'number' && h > 20 && h < 300) {
      this.headerHeight = h;
    }
    this.layout();
  }
  closeTab(id) {
    const idx = this.tabs.findIndex(t=>t.id===id);
    if (idx===-1) return false;
    const tab = this.tabs[idx];
    try {
      if (this.isViewSupported()) {
        if (this.win.contentView.children.includes(tab.view)) this.win.contentView.removeChildView(tab.view);
      } else {
        if (this.win.getBrowserView()===tab.view) this.win.setBrowserView(null);
      }
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    } catch (err) {}
    this.tabs.splice(idx,1);
    if (this.activeId===id) {
      if (this.tabs.length) {
        const newActive = this.tabs[Math.max(0, idx-1)] || this.tabs[0];
        this.switchTo(newActive.id);
      } else {
        this.activeId=null;
        this.createTab(this.config.browser.newTabPage);
      }
    }
    this.notifyTabs();
    return true;
  }
  navigate(id, url) {
    const tab = this.getTab(id || this.activeId);
    if (!tab) return;
    const final = this.normalizeUrl(url);
    tab.url = final;
    tab.view.webContents.loadURL(final).catch(()=>{});
    this.notifyTabs();
  }
  goBack(id) {
    const tab = this.getTab(id || this.activeId);
    if (!tab) return;
    const wc = tab.view.webContents;
    const can = wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack();
    if (can) { if (wc.navigationHistory) wc.navigationHistory.goBack(); else wc.goBack(); }
  }
  goForward(id) {
    const tab = this.getTab(id || this.activeId);
    if (!tab) return;
    const wc = tab.view.webContents;
    const can = wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward();
    if (can) { if (wc.navigationHistory) wc.navigationHistory.goForward(); else wc.goForward(); }
  }
  reload(id) {
    const tab = this.getTab(id || this.activeId);
    if (tab) tab.view.webContents.reload();
  }
  stop(id) {
    const tab = this.getTab(id || this.activeId);
    if (tab) tab.view.webContents.stop();
  }
  duplicate(id) {
    const tab = this.getTab(id || this.activeId);
    if (!tab) return null;
    return this.createTab(tab.view.webContents.getURL());
  }
  notifyTabs() {
    const tryCan = (wc, fn) => { try { return wc.navigationHistory ? wc.navigationHistory[fn]() : wc[fn](); } catch (err) { return false; } };
    const payload = this.tabs.map(t=>{
      const wc = t.view.webContents;
      let canBack=false, canFwd=false;
      try { canBack = tryCan(wc,'canGoBack'); canFwd = tryCan(wc,'canGoForward'); } catch (err) {}
      return { id:t.id, title:t.title||'New Tab', url:t.url||wc.getURL(), loading:t.loading, favicon:t.favicon, canGoBack:canBack, canGoForward:canFwd };
    });
    try { this.win.webContents.send('tabs:updated', { tabs: payload, activeId: this.activeId }); } catch (err) {}
  }
  listTabs() {
    return this.tabs.map(t=>({ id:t.id, title:t.title, url:t.view.webContents.getURL(), loading:t.loading }));
  }
  handleResize() { this.layout(); }
}
module.exports = TabManager;
