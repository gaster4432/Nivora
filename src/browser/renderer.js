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

async function init() {
  try {
    config = await api.getConfig();
  } catch (e) {
    console.error('[renderer] getConfig failed', e);
    // fallback to defaults so browser still usable
    config = { browser:{ homepage:'https://example.com', startupPage:'', searchEngine:'https://duckduckgo.com/?q=%s' }, ai:{}, mcp:{ url:'http://localhost:3030' } };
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
    if (reloadBtn.textContent === '✕') api.invoke?.('tab:stop') || api.getTabs().then(()=> window.browserAPI && api.reload(activeId));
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
    el.addEventListener('click', () => {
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
      else if (act==='about') alert('Nivora v0.1.0\nNodeIntegration: true, contextIsolation: false\nAI -> https://opencode.ai/zen/v1/chat/completions (big-pickle)\nMCP -> http://127.0.0.1:3030 (browser tools only)\n\nMost sites expect Chrome — we give them Chrome + Node. Try require("fs") in any page console.');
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
      <div class="fav">${tab.favicon ? `<img src="${tab.favicon}" style="width:16px;height:16px;border-radius:3px;object-fit:cover">` : (tab.loading?'◌':'◉')}</div>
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
    div.innerHTML=`<div style="width:28px; height:28px; border-radius:6px; background:var(--bg-hover); display:grid; place-items:center">★</div><div style="flex:1"><div class="item-title">${escapeHtml(bm.title)}</div><div class="item-url">${escapeHtml(bm.url)}</div></div><button class="btn ghost" data-id="${bm.id}">Remove</button>`;
    div.addEventListener('click', (e)=> { if(e.target.tagName==='BUTTON') return; api.navigate(activeId, bm.url); document.getElementById('bookmarks-modal').classList.remove('show'); });
    div.querySelector('button').addEventListener('click', async ()=> { await api.removeBookmark(bm.id); });
    el.appendChild(div);
  });
}

async function openSettings() {
  config = await api.getConfig();
  document.getElementById('cfg-baseUrl').value = 'https://opencode.ai/inference/openai/v1';
  document.getElementById('cfg-model').value = 'ling-3.0-flash-fin-free';
  document.getElementById('cfg-temp').value = config.ai.temperature ?? 0.7;
  document.getElementById('cfg-maxTokens').value = config.ai.maxTokens ?? 4096;
  document.getElementById('cfg-reasoning').value = String(!!config.ai.reasoning.display);
  document.getElementById('cfg-mcpUrl').value = 'http://localhost:49152';
  document.getElementById('cfg-startup').value = config.browser.startupPage || '';
  document.getElementById('cfg-newtab').value = config.browser.newTabPage || '';
  document.getElementById('cfg-search').value = config.browser.searchEngine || '';
  document.getElementById('settings-modal').classList.add('show');
}
async function saveConfig() {
  const newCfg = {
    ai: {
      baseUrl: 'https://opencode.ai/inference/openai/v1',
      model: 'ling-3.0-flash-fin-free',
      apiKey: '',
      temperature: parseFloat(document.getElementById('cfg-temp').value) || 0.7,
      maxTokens: parseInt(document.getElementById('cfg-maxTokens').value) || 4096,
      reasoning: { enabled: true, display: document.getElementById('cfg-reasoning').value==='true' }
    },
    mcp: {
      url: 'http://localhost:49152',
      transport: 'sse',
      timeout: 10000
    },
    browser: {
      startupPage: document.getElementById('cfg-startup').value.trim(),
      newTabPage: document.getElementById('cfg-newtab').value.trim(),
      searchEngine: document.getElementById('cfg-search').value.trim() || 'https://duckduckgo.com/?q=%s',
      homepage: document.getElementById('cfg-startup').value.trim() || config.browser.homepage
    }
  };
  await api.saveConfig(newCfg);
  document.getElementById('settings-modal').classList.remove('show');
  alert('Settings saved. Restart tab or browser to apply search/startup changes.');
}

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

function escapeHtml(s) { return String(s).replace(/[&<>\"]/g, c=>({ '&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;' }[c])); }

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
