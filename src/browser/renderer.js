/**
 * Nivora — src/browser/renderer.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
// Browser UI renderer - Chrome-like, maximum effort
const tabsEl = document.getElementById('tabs');
const newTabBtn = document.getElementById('new-tab-btn');
const backBtn = document.getElementById('back');
const fwdBtn = document.getElementById('forward');
const reloadBtn = document.getElementById('reload');
const homeBtn = document.getElementById('home');
const addressBar = document.getElementById('address-bar');
const starBtn = document.getElementById('star-btn');
const lockIcon = document.getElementById('lock-icon');
const bookmarksBar = document.getElementById('bookmarks-bar');
const downloadsBar = document.getElementById('downloads-bar');
const dlInfo = document.getElementById('dl-info');

let tabs = [];
let activeId = null;
let bookmarks = [];
let config = null;
let bookmarksVisible = true;

function updateLayoutHeight() {
  const tb = document.getElementById('tab-bar').offsetHeight;
  const toolbar = document.getElementById('toolbar').offsetHeight;
  const bmH = bookmarksVisible ? document.getElementById('bookmarks-bar').offsetHeight : 0;
  const dlH = downloadsBar.classList.contains('show') ? downloadsBar.offsetHeight : 0;
  const total = tb + toolbar + bmH + dlH;
  try {
    if (window.browserAPI && window.browserAPI.reportLayout) window.browserAPI.reportLayout(total);
  } catch {}
}

// Use exposed API
const api = window.browserAPI;

// Keep the tab view (WebContentsView child) collapsed while any HTML modal is
// open, otherwise it renders above the browser UI and clips the overlay.
let __overlayOpen = false;
function syncOverlay() {
  try {
    const v = !!document.querySelector('.modal.show');
    if (v !== __overlayOpen) { __overlayOpen = v; if (api && api.setOverlay) api.setOverlay(v); }
  } catch {}
}
setInterval(syncOverlay, 60);

async function init() {
  try {
    config = await api.getConfig();
  } catch (e) {
    console.error('[renderer] getConfig failed', e);
    // fallback to defaults so browser still usable
    config = { browser:{ homepage:'nivora://new-tab', startupPage:'nivora://new-tab', newTabPage:'nivora://new-tab', searchEngine:'https://www.google.com/search?q=%s' }, assistant:{}, ai:{}, mcp:{} };
  }
  try {
    bookmarks = await api.getBookmarks();
  } catch (e) { console.error('[renderer] getBookmarks failed', e); bookmarks = []; }
  renderBookmarksBar();
  try { await refreshTabs(); } catch(e){ console.error(e); }
  setupEvents();
  updateLockIcon();
  // observe resize
  try { new ResizeObserver(() => updateLayoutHeight()).observe(document.body); } catch {}
  setTimeout(updateLayoutHeight, 200);
  // retry layout after tabs arrive
  setTimeout(updateLayoutHeight, 600);
}

function setupEvents() {
  newTabBtn.addEventListener('click', () => api.createTab());
  backBtn.addEventListener('click', () => api.goBack(activeId));
  fwdBtn.addEventListener('click', () => api.goForward(activeId));
  reloadBtn.addEventListener('click', () => {
    if (reloadBtn.textContent === '✕') { api.stop(activeId); reloadBtn.textContent='↻'; reloadBtn.title='Reload'; }
    else api.reload(activeId);
  });
  homeBtn.addEventListener('click', () => {
    if (config) api.navigate(activeId, config.browser.homepage || config.browser.startupPage);
  });
  addressBar.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const val = addressBar.value.trim();
      if (val) api.navigate(activeId, val);
    }
  });
  addressBar.addEventListener('focus', () => addressBar.select());
  starBtn.addEventListener('click', async () => {
    const isBookmarked = starBtn.classList.contains('bookmarked');
    if (isBookmarked) {
      // remove
      const cur = tabs.find(t=>t.id===activeId);
      if (!cur) return;
      const bm = bookmarks.find(b=>b.url===cur.url);
      if (bm) await api.removeBookmark(bm.id);
    } else {
      const cur = tabs.find(t=>t.id===activeId);
      if (!cur) return;
      await api.addBookmark({ title: cur.title || cur.url, url: cur.url });
    }
  });

  // Toolbar buttons
  document.getElementById('history-btn').addEventListener('click', openHistory);
  document.getElementById('bookmarks-btn').addEventListener('click', openBookmarks);
  document.getElementById('downloads-btn').addEventListener('click', () => {
    downloadsBar.classList.toggle('show');
    updateLayoutHeight();
  });
  document.getElementById('devtools-btn').addEventListener('click', () => api.openDevTools());
  document.getElementById('menu-btn').addEventListener('click', () => toggleMenu());

  document.getElementById('dl-dismiss').addEventListener('click', () => {
    downloadsBar.classList.remove('show');
    updateLayoutHeight();
  });

  // Window controls
  document.getElementById('minimize').addEventListener('click', () => api.minimize());
  document.getElementById('maximize').addEventListener('click', () => api.maximize());
  document.getElementById('close').addEventListener('click', () => api.close());

  // Modals
  document.getElementById('history-close').addEventListener('click', () => document.getElementById('history-modal').classList.remove('show'));
  document.getElementById('history-clear').addEventListener('click', async () => { await api.clearHistory(); loadHistory(); });
  document.getElementById('history-search').addEventListener('input', (e)=> loadHistory(e.target.value));
  document.getElementById('bookmarks-close').addEventListener('click', () => document.getElementById('bookmarks-modal').classList.remove('show'));
  document.getElementById('bm-add').addEventListener('click', async () => {
    const title = document.getElementById('bm-title').value.trim();
    const url = document.getElementById('bm-url').value.trim();
    if (title && url) { await api.addBookmark({ title, url }); document.getElementById('bm-title').value=''; document.getElementById('bm-url').value=''; }
  });
  document.getElementById('settings-close').addEventListener('click', () => document.getElementById('settings-modal').classList.remove('show'));
  document.getElementById('cfg-cancel').addEventListener('click', () => document.getElementById('settings-modal').classList.remove('show'));
  document.getElementById('cfg-save').addEventListener('click', saveConfig);
  document.getElementById('menu-modal').addEventListener('click', (e)=> { if (e.target.id==='menu-modal') toggleMenu(false); });

  // Menu actions
  document.querySelectorAll('#menu-modal .list-item').forEach(el=>{
    el.addEventListener('click', async () => {
      const act = el.dataset.action;
      toggleMenu(false);
      if (act==='newtab') api.createTab();
      else if (act==='newwindow') { /* main will handle via menu? just create */ api.createTab(); }
      else if (act==='history') openHistory();
      else if (act==='bookmarks') openBookmarks();
      else if (act==='downloads') { downloadsBar.classList.add('show'); updateLayoutHeight(); }
      else if (act==='settings') openSettings();
      else if (act==='devtools') api.openDevTools();
      else if (act==='nodeTest') testNode();
      else if (act==='importCookies') { const r = await api.importCookies(); if (r && !r.canceled) alert(r.ok ? `Imported ${r.applied} cookies. Reload to apply.` : `Cookie import failed: ${r.error||''}`); }
      else if (act==='importBookmarks') { const r = await api.importBookmarks(); if (r && !r.canceled) alert(r.ok ? `Imported ${r.added} bookmarks.` : `Bookmark import failed: ${r.error||''}`); }
      else if (act==='about') alert('Nivora v0.1.0\nnodeIntegration: true, contextIsolation: false, sandbox: false\nAI -> OpenCode SDK (@opencode/sdk), provider "opencode", default opencode/seaglass-alpha-free\n22 browser tools dispatched in-process (no MCP server)\nSearch default: Google\n\nMost sites expect Chrome - we give them Chrome + Node. Try require("fs") in any page console.');
    });
  });

  // Keyboard shortcuts in UI
  window.addEventListener('keydown', (e)=>{
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='t') { e.preventDefault(); api.createTab(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='w') { e.preventDefault(); if(activeId) api.closeTab(activeId); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='r') { e.preventDefault(); api.reload(activeId); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='l') { e.preventDefault(); addressBar.focus(); addressBar.select(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='h') { e.preventDefault(); openHistory(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='d') { e.preventDefault(); starBtn.click(); }
    if (e.key==='F12') { e.preventDefault(); api.openDevTools(); }
    if (e.altKey && e.key==='ArrowLeft') { e.preventDefault(); api.goBack(activeId); }
    if (e.altKey && e.key==='ArrowRight') { e.preventDefault(); api.goForward(activeId); }
  });

  // API events
  api.onTabsUpdated((data)=> {
    tabs = data.tabs;
    activeId = data.activeId;
    renderTabs();
    updateNavButtons();
    updateAddressBar();
    updateStar();
    updateLockIcon();
  });
  api.onTabNavigated((d)=> {
    // update address bar if active
    if (d.id===activeId) { addressBar.value = d.url; updateLockIcon(); }
  });
  api.onTabTitleUpdated(()=> {});
  api.onTabLoading((d)=>{
    const t = tabs.find(x=>x.id===d.id);
    if (t) t.loading = d.loading;
    renderTabs();
    updateNavButtons();
    if (d.loading) {
      reloadBtn.textContent='✕';
      reloadBtn.title='Stop';
    } else {
      reloadBtn.textContent='↻';
      reloadBtn.title='Reload';
    }
  });
  api.onDownload((d)=>{
    downloadsBar.classList.add('show');
    updateLayoutHeight();
    if (d.state==='started') dlInfo.textContent = `Downloading ${d.filename} ...`;
    else if (d.state==='progress') dlInfo.textContent = `Downloading ${d.filename}: ${Math.round(d.received/1024)}KB / ${Math.round(d.total/1024)}KB`;
    else if (d.state==='completed') dlInfo.textContent = `Completed: ${d.filename} → ${d.savePath}`;
    else dlInfo.textContent = `${d.state}: ${d.filename}`;
  });
}

function renderTabs() {
  tabsEl.innerHTML='';
  tabs.forEach(tab=>{
    const div = document.createElement('div');
    div.className='tab' + (tab.id===activeId ? ' active':'') + (tab.loading?' loading':'');
    div.innerHTML = `
      <div class="fav">${safeFavicon(tab.favicon) ? `<img src="${safeFavicon(tab.favicon)}" style="width:16px;height:16px;border-radius:3px;object-fit:cover">` : (tab.loading?'◌':'◉')}</div>
      <div class="title">${escapeHtml(tab.title || 'New Tab')}</div>
      <div class="close" title="Close">✕</div>
    `;
    div.addEventListener('click', (e)=> {
      if (e.target.classList.contains('close')) { e.stopPropagation(); api.closeTab(tab.id); }
      else api.switchTab(tab.id);
    });
    div.addEventListener('auxclick', (e)=> { if(e.button===1) api.closeTab(tab.id); });
    tabsEl.appendChild(div);
  });
}

function updateNavButtons() {
  const cur = tabs.find(t=>t.id===activeId);
  if (!cur) { backBtn.disabled=true; fwdBtn.disabled=true; return; }
  backBtn.disabled = !cur.canGoBack;
  fwdBtn.disabled = !cur.canGoForward;
}

function updateAddressBar() {
  const cur = tabs.find(t=>t.id===activeId);
  if (!cur) return;
  // don't overwrite if focused
  if (document.activeElement !== addressBar) {
    addressBar.value = cur.url || '';
  }
}

function updateStar() {
  const cur = tabs.find(t=>t.id===activeId);
  if (!cur) return;
  const isBm = bookmarks.some(b=>b.url===cur.url);
  starBtn.textContent = isBm ? '★' : '☆';
  starBtn.classList.toggle('bookmarked', isBm);
}

function updateLockIcon() {
  const cur = tabs.find(t=>t.id===activeId);
  if (!cur || !cur.url) { lockIcon.textContent='🔍'; return; }
  if (cur.url.startsWith('https://')) lockIcon.textContent='🔒';
  else if (cur.url.startsWith('file://')) lockIcon.textContent='📄';
  else if (cur.url.startsWith('http://')) lockIcon.textContent='⚠';
  else lockIcon.textContent='🔍';
}

function renderBookmarksBar() {
  bookmarksBar.innerHTML='';
  if (!bookmarks.length) {
    const empty = document.createElement('span');
    empty.style.fontSize='11px'; empty.style.color='var(--text-2)';
    empty.textContent='No bookmarks yet — press Ctrl+D to bookmark';
    bookmarksBar.appendChild(empty);
    return;
  }
  bookmarks.forEach(bm=>{
    const btn = document.createElement('button');
    btn.className='bm-item';
    btn.innerHTML=`<span class="bm-icon">★</span> ${escapeHtml(bm.title)}`;
    btn.title = bm.url;
    btn.addEventListener('click', ()=> api.navigate(activeId, bm.url));
    btn.addEventListener('contextmenu', async (e)=> {
      e.preventDefault();
      if (confirm(`Remove bookmark "${bm.title}"?`)) await api.removeBookmark(bm.id);
    });
    bookmarksBar.appendChild(btn);
  });
  // add manage button
  const more = document.createElement('button');
  more.className='bm-item';
  more.style.marginLeft='auto';
  more.textContent='⋮ Manage';
  more.addEventListener('click', openBookmarks);
  bookmarksBar.appendChild(more);
}

async function refreshTabs() {
  const data = await api.getTabs();
  // handled via event
}

function openHistory() {
  document.getElementById('history-modal').classList.add('show');
  loadHistory();
}
async function loadHistory(q) {
  const list = await api.getHistory(q || document.getElementById('history-search').value);
  const el = document.getElementById('history-list');
  el.innerHTML='';
  if (!list.length) { el.innerHTML='<div style="padding:20px; color:var(--text-2); text-align:center">No history</div>'; return; }
  list.slice(0,200).forEach(item=>{
    const div = document.createElement('div');
    div.className='list-item';
    const d = new Date(item.timestamp);
    div.innerHTML=`<div style="width:28px; height:28px; border-radius:6px; background:var(--bg-hover); display:grid; place-items:center; font-size:12px;">🕘</div><div style="flex:1; min-width:0"><div class="item-title">${escapeHtml(item.title||item.url)}</div><div class="item-url">${escapeHtml(item.url)}</div></div><div class="item-time">${d.toLocaleString()}</div>`;
    div.addEventListener('click', ()=> { api.navigate(activeId, item.url); document.getElementById('history-modal').classList.remove('show'); });
    el.appendChild(div);
  });
}

function openBookmarks() {
  document.getElementById('bookmarks-modal').classList.add('show');
  loadBookmarksModal();
}
function loadBookmarksModal() {
  const el = document.getElementById('bookmarks-list');
  el.innerHTML='';
  if (!bookmarks.length) { el.innerHTML='<div style="padding:20px; color:var(--text-2)">No bookmarks</div>'; return; }
  bookmarks.forEach(bm=>{
    const div = document.createElement('div');
    div.className='list-item';
    div.innerHTML=`<div style="width:28px; height:28px; border-radius:6px; background:var(--bg-hover); display:grid; place-items:center">★</div><div style="flex:1"><div class="item-title">${escapeHtml(bm.title)}</div><div class="item-url">${escapeHtml(bm.url)}</div></div><button class="btn ghost" data-id="${escapeHtml(bm.id)}">Remove</button>`;
    div.addEventListener('click', (e)=> { if(e.target.tagName==='BUTTON') return; api.navigate(activeId, bm.url); document.getElementById('bookmarks-modal').classList.remove('show'); });
    div.querySelector('button').addEventListener('click', async ()=> { await api.removeBookmark(bm.id); });
    el.appendChild(div);
  });
}

async function openSettings() {
  config = await api.getConfig();
  const b = config.browser || {};
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
  set('cfg-startup', b.startupPage || '');
  set('cfg-newtab', b.newTabPage || '');
  set('cfg-home', b.homepage || '');
  set('cfg-search', b.searchEngine || 'https://www.google.com/search?q=%s');
  set('cfg-downloads', b.downloadsPath || '');
  document.getElementById('settings-modal').classList.add('show');
}
async function saveConfig() {
  // Send only what we edit; main merges (no clobbering of unspecified keys).
  const val = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const newCfg = {
    browser: {
      startupPage: val('cfg-startup') || 'nivora://new-tab',
      newTabPage: val('cfg-newtab') || 'nivora://new-tab',
      homepage: val('cfg-home') || val('cfg-startup') || (config.browser && config.browser.homepage) || 'nivora://new-tab',
      searchEngine: val('cfg-search') || 'https://www.google.com/search?q=%s',
      downloadsPath: val('cfg-downloads')
    }
  };
  await api.saveConfig(newCfg);
  document.getElementById('settings-modal').classList.remove('show');
  alert('Settings saved.');
}

// Cookie import (Netscape cookies.txt) — restores sign-ins. Bound once.
(function bindCookieImport(){
  const btn = document.getElementById('cfg-import-cookies');
  if (btn) btn.addEventListener('click', async () => {
    const r = await api.importCookies();
    if (r && r.canceled) return;
    alert(r && r.ok ? `Imported ${r.applied} cookies (${r.skipped||0} skipped, ${r.failed||0} failed). Reload pages to apply.` : `Cookie import failed: ${r && r.error ? r.error : 'unknown'}`);
  });
  const bmBtn = document.getElementById('cfg-import-bookmarks');
  if (bmBtn) bmBtn.addEventListener('click', async () => {
    const r = await api.importBookmarks();
    if (r && r.canceled) return;
    alert(r && r.ok ? `Imported ${r.added} bookmarks.` : `Bookmark import failed: ${r && r.error ? r.error : 'unknown'}`);
  });
})();

function toggleMenu(show) {
  const m = document.getElementById('menu-modal');
  if (typeof show==='boolean') {
    m.classList.toggle('show', show);
  } else {
    m.classList.toggle('show');
  }
}

async function testNode() {
  const cur = tabs.find(t=>t.id===activeId);
  if (!cur) return;
  // Use MCP execute_javascript via API? Or just inform
  alert('Node integration test: open DevTools (F12) on current tab, then in Console try:\n\nrequire("fs").readdirSync(".")\nrequire("child_process").execSync("echo nivora").toString()\nprocess.versions\nwindow.location.href\n\nBecause nodeIntegration:true + contextIsolation:false, page JS === Node.');
}

function escapeHtml(s) { return String(s).replace(/[&<>\"']/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;','\'':'&#39;' }[c])); }
function safeFavicon(u) { if (!u) return ''; return /^(https?:|data:image\/)/i.test(u) ? escapeHtml(u) : ''; }

// Listen for bookmark/history updates from main
if (window.browserAPI.onBookmarksUpdated) {
  window.browserAPI.onBookmarksUpdated((data)=> { bookmarks=data; renderBookmarksBar(); updateStar(); loadBookmarksModal(); });
}
if (window.browserAPI.onBookmarksBarVisibility) {
  window.browserAPI.onBookmarksBarVisibility((v)=> { bookmarksVisible=v; document.getElementById('bookmarks-bar').classList.toggle('hidden', !v); updateLayoutHeight(); });
}
if (window.browserAPI.onShowHistory) {
  window.browserAPI.onShowHistory(()=> openHistory());
}

// External handler for api bookmarks updated (fallback)
if (api) {
  // poll? not needed
}

init();

// Expose for debugging
window._nivora = { openSettings, openHistory, openBookmarks };
