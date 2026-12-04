/**
 * Nivora — src/devtools/panel.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 *
 * Nivora Assistant (DevTools panel).
 *
 * Architecture: panel -> Electron main (IPC) -> in-process OpenCode SDK
 * (@opencode/sdk, no HTTP listener) + 22 in-process browser tools. No MCP
 * server, no localhost, no raw openai-compatible endpoint, no API key, no
 * provider choice, no manual temperature. Model dropdown is populated live
 * from the SDK, filtered to provider `opencode`, default
 * `opencode/seaglass-alpha-free`, with per-model settings + reasoning-effort
 * variants. Streams events back over `assistant:event`.
 */

// ---------- IPC bridge ----------
let ipcRenderer = null;
try {
  // DevTools panels in Electron run with Node available; fall back gracefully.
  ipcRenderer = (window.require && window.require('electron') && window.require('electron').ipcRenderer) || null;
} catch { ipcRenderer = null; }

// `chrome.devtools.inspectedWindow.eval` bridge through the inspected page,
// which runs with nodeIntegration + contextIsolation:false, so it can reach
// `require('electron').ipcRenderer`. Used when the panel itself has no Node.
function inspectedEvalInvoke(channel, payload) {
  return new Promise((resolve, reject) => {
    const code = `(async()=>{ try{ const {ipcRenderer}=require('electron'); const v=await ipcRenderer.invoke(${JSON.stringify(channel)}, ${JSON.stringify(payload ?? null)}); return {__ok:true, value:v}; }catch(e){ return {__ok:false, error: e && e.message ? e.message : String(e)}; } })()`;
    try {
      chrome.devtools.inspectedWindow.eval(code, (result, isException) => {
        if (isException) return reject(new Error((isException && isException.value) || 'inspectedWindow.eval exception'));
        if (result && result.__ok === false) return reject(new Error(result.error || 'ipc error'));
        resolve(result ? result.value : undefined);
      });
    } catch (e) { reject(e); }
  });
}

const api = {
  async invoke(channel, payload) {
    if (ipcRenderer) { try { return await ipcRenderer.invoke(channel, payload); } catch (e) { /* fall through to bridge */ } }
    return inspectedEvalInvoke(channel, payload);   // inspected page has nodeIntegration + ipcRenderer
  },
  on(channel, cb) {
    if (ipcRenderer) ipcRenderer.on(channel, (_e, d) => cb(d));
    // when bridged via inspected page, events go to that page; `nivora.done` still returns via invoke
  }
};

// ---------- State ----------
const DEFAULT_MODEL = { providerID: 'opencode', id: 'seaglass-alpha-free' };
let messages = [];            // {role, content, reasoning?, error?, tool_calls?}
let isStreaming = false;
let sessionID = null;
let models = [];
let selectedModel = { ...DEFAULT_MODEL };   // Model.Ref {providerID,id,variant?}
let modelOptions = {};        // per-model overrides (reasoning effort + any settings)

const SYSTEM_NOTE = 'You are Assistant in Nivora DevTools. You help inspect and modify the current webpage via in-process browser tools. Modifications are temporary DevTools-style; reload makes them disappear. Use tools to inspect then modify. Webpages run with Node.js integration. Be concise.';

// ---------- UI refs ----------
const $ = (id) => document.getElementById(id);
const messagesEl = $('messages');
const inputEl = $('input');
const sendBtn = $('send-btn');
const stopBtn = $('stop-btn');
const clearBtn = $('clear-btn');
const undoBtn = $('undo-btn');
const statusEl = $('status');
const mcpStatus = $('mcp-status');
const toolCountEl = $('tool-count');
const ctxUrl = $('ctx-url');
const ctxTitle = $('ctx-title');
const ctxSel = $('ctx-sel');
const ctxAi = $('ctx-ai');
const ctxMcp = $('ctx-mcp');

// ---------- Model dropdown (dynamic) ----------
let modelSelect = null;
let modelSettingsEl = null;

function ensureModelControls() {
  if (modelSelect) return;
  const headerActions = document.querySelector('.header-actions');
  // model dropdown
  const wrap = document.createElement('label');
  wrap.style.cssText = 'font-size:11px;color:var(--muted);display:flex;gap:4px;align-items:center';
  wrap.appendChild(document.createTextNode('Model '));
  modelSelect = document.createElement('select');
  modelSelect.id = 'model-select';
  modelSelect.style.cssText = 'background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:4px 6px;font-size:11px;max-width:160px';
  modelSelect.addEventListener('change', onModelChange);
  wrap.appendChild(modelSelect);
  headerActions.insertBefore(wrap, headerActions.firstChild);
  // dynamic per-model settings container
  modelSettingsEl = document.createElement('div');
  modelSettingsEl.id = 'model-settings';
  modelSettingsEl.style.cssText = 'padding:6px 14px;border-bottom:1px solid var(--border);background:#1e3a5f;display:flex;flex-wrap:wrap;gap:8px;font-size:11px;color:#d2e3fc';
  document.getElementById('context').after(modelSettingsEl);
}

async function loadModels() {
  ensureModelControls();
  try {
    const res = await api.invoke('assistant:models');
    models = (res && res.models) || [];
    // honor saved model
    try {
      const saved = JSON.parse(localStorage.getItem('nivora-assistant-model') || 'null');
      if (saved && saved.providerID === 'opencode' && saved.id && models.some(m => m.id === saved.id)) selectedModel = saved;
    } catch {}
    if (!models.length && res && res.defaultModel) { /* keep default */ }
    // ensure default present
    if (!models.some(m => m.id === selectedModel.id)) {
      if (models.length) selectedModel = { providerID: 'opencode', id: models[0].id };
      else selectedModel = { ...DEFAULT_MODEL };
    }
    renderModelSelect();
    renderModelSettings();
    mcpStatus.textContent = models.length ? `opencode · ${models.length} models` : 'opencode · no models';
    mcpStatus.style.background = models.length ? '#137333' : '#e37400';
  } catch (e) {
    mcpStatus.textContent = 'opencode · SDK error';
    mcpStatus.style.background = '#a50e0e';
    statusEl.textContent = 'Model list failed: ' + (e.message || e);
  }
}

function renderModelSelect() {
  if (!modelSelect) return;
  modelSelect.innerHTML = '';
  if (!models.length) {
    const o = document.createElement('option');
    o.value = DEFAULT_MODEL.id; o.textContent = 'opencode/' + DEFAULT_MODEL.id + ' (default)';
    modelSelect.appendChild(o);
    return;
  }
  for (const m of models) {
    const o = document.createElement('option');
    o.value = m.id;
    o.textContent = m.id + (m.id === DEFAULT_MODEL.id ? ' (default)' : '');
    modelSelect.appendChild(o);
  }
  modelSelect.value = selectedModel.id;
}

function onModelChange() {
  selectedModel = { providerID: 'opencode', id: modelSelect.value };
  persistModel();
  renderModelSettings();          // rebuild dynamic controls for this model
  statusEl.textContent = 'Model: opencode/' + selectedModel.id;
}

function persistModel() {
  try { localStorage.setItem('nivora-assistant-model', JSON.stringify(selectedModel)); } catch {}
}

function currentModel() { return models.find(m => m.id === selectedModel.id) || null; }

function keyFor(m) { return 'opencode/' + m.id; }

// Render *all* supported per-model settings generically + reasoning effort.
function renderModelSettings() {
  if (!modelSettingsEl) return;
  modelSettingsEl.innerHTML = '';
  const m = currentModel();
  if (!m) { modelSettingsEl.style.display = 'none'; return; }
  modelSettingsEl.style.display = 'flex';
  const k = keyFor(m);
  modelOptions[k] = modelOptions[k] || {};
  const caps = m.capabilities || {};
  const saved = (() => { try { return JSON.parse(localStorage.getItem('nivora-model-options') || '{}'); } catch { return {}; } })();
  Object.assign(modelOptions[k], saved[k] || {});

  // --- Reasoning effort / variant ---
  const variants = Array.isArray(m.variants) ? m.variants : [];
  const effortish = variants.length || caps.reasoning || (m.settings && Object.keys(m.settings).some(x => /reason|think/i.test(x)));
  if (effortish) {
    const lbl = document.createElement('label'); lbl.textContent = 'Reasoning effort ';
    const sel = document.createElement('select');
    sel.style.cssText = 'background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:2px 4px';
    const none = document.createElement('option'); none.value = ''; none.textContent = '(default)'; sel.appendChild(none);
    for (const v of variants) { const o = document.createElement('option'); o.value = v.id; o.textContent = v.id; sel.appendChild(o); }
    // common effort names if model advertises reasoning but no variants
    if (!variants.length) for (const e of ['low', 'medium', 'high', 'minimal', 'none']) { const o = document.createElement('option'); o.value = e; o.textContent = e; sel.appendChild(o); }
    sel.value = selectedModel.variant || modelOptions[k].variant || modelOptions[k].reasoningEffort || '';
    sel.addEventListener('change', () => { setModelOption(k, 'variant', sel.value || undefined); selectedModel.variant = sel.value || undefined; persistModel(); });
    lbl.appendChild(sel); modelSettingsEl.appendChild(lbl);
  }

  // --- Temperature (only if model supports it; best effort, unset = default) ---
  if (caps.temperature !== false) {
    const lbl = document.createElement('label'); lbl.textContent = 'Temperature ';
    const inp = document.createElement('input'); inp.type = 'number'; inp.step = '0.05'; inp.min = '0'; inp.max = '2'; inp.placeholder = 'default';
    inp.style.cssText = 'width:70px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:2px 4px';
    inp.value = modelOptions[k].temperature ?? '';
    inp.addEventListener('change', () => setModelOption(k, 'temperature', inp.value === '' ? undefined : Number(inp.value)));
    lbl.appendChild(inp); modelSettingsEl.appendChild(lbl);
  }

  // --- Max output tokens (bounded by limit.output) ---
  {
    const lbl = document.createElement('label'); lbl.textContent = 'Max tokens ';
    const inp = document.createElement('input'); inp.type = 'number'; inp.min = '1'; inp.placeholder = 'default';
    if (m.limit && m.limit.output) inp.max = String(m.limit.output);
    inp.style.cssText = 'width:80px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:2px 4px';
    inp.value = modelOptions[k].maxTokens ?? '';
    inp.addEventListener('change', () => setModelOption(k, 'maxTokens', inp.value === '' ? undefined : Number(inp.value)));
    lbl.appendChild(inp); modelSettingsEl.appendChild(lbl);
  }

  // --- Raw JSON advanced: every other model setting, best effort ---
  {
    const lbl = document.createElement('label'); lbl.textContent = 'Advanced (JSON) ';
    const inp = document.createElement('input'); inp.type = 'text'; inp.placeholder = '{"reasoningEffort":"high", …}';
    inp.style.cssText = 'min-width:150px;flex:1;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:2px 4px';
    inp.value = JSON.stringify(modelOptions[k].extra || {});
    inp.addEventListener('change', () => { try { setModelOption(k, 'extra', JSON.parse(inp.value || '{}')); inp.style.borderColor = 'var(--border)'; } catch { inp.style.borderColor = 'var(--red)'; } });
    lbl.appendChild(inp); modelSettingsEl.appendChild(lbl);
  }

  // context info
  if (m.limit && (m.limit.context || m.limit.output)) {
    const info = document.createElement('span');
    info.style.opacity = '0.7';
    info.textContent = `ctx ${m.limit.context || '?'} · out ${m.limit.output || '?'}`;
    modelSettingsEl.appendChild(info);
  }
}

function setModelOption(k, key, val) {
  modelOptions[k] = modelOptions[k] || {};
  if (val === undefined) delete modelOptions[k][key]; else modelOptions[k][key] = val;
  try {
    const all = JSON.parse(localStorage.getItem('nivora-model-options') || '{}');
    all[k] = modelOptions[k];
    localStorage.setItem('nivora-model-options', JSON.stringify(all));
  } catch {}
}

function modelRef() {
  const k = 'opencode/' + selectedModel.id;
  const opts = modelOptions[k] || {};
  const ref = { providerID: 'opencode', id: selectedModel.id };
  if (selectedModel.variant || opts.variant) ref.variant = selectedModel.variant || opts.variant;
  return ref;
}

function modelOptionsPayload() {
  const k = 'opencode/' + selectedModel.id;
  return modelOptions[k] || {};
}

// ---------- Context ($0) ----------
function inspectedEval(code) {
  return new Promise((resolve) => {
    try {
      chrome.devtools.inspectedWindow.eval(code, (result, isException) => resolve(isException ? null : result));
    } catch { resolve(null); }
  });
}

async function refreshContext() {
  const ctx = await inspectedEval(`(function(){ try { const sel=(()=>{try{return $0?{html:($0.outerHTML||'').slice(0,1200),tag:$0.tagName.toLowerCase(),id:$0.id,className:(typeof $0.className==='string'?$0.className:''),text:($0.innerText||'').slice(0,200)}:null;}catch(e){return null;}})(); return {url:location.href,title:document.title,domain:location.hostname,selected:sel}; } catch(e){ return {url:location.href,title:document.title,selected:null}; } })()`) || {};
  ctxUrl.textContent = ctx.url || '—'; ctxUrl.title = ctx.url || '';
  ctxTitle.textContent = ctx.title || '—'; ctxTitle.title = ctx.title || '';
  if (ctx.selected && ctx.selected.html) ctxSel.textContent = `<${ctx.selected.tag}> ${ctx.selected.text ? '"' + ctx.selected.text.slice(0, 60) + '"' : ''}`.trim();
  else ctxSel.textContent = '— (select in Elements panel, $0)';
  return ctx;
}

// ---------- Rendering ----------
function scrollToBottom() { messagesEl.scrollTop = messagesEl.scrollHeight; }

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c])); }

function formatContent(text) {
  if (!text) return '';
  let html = escapeHtml(text);
  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (m, lang, code) => `<pre><code>${code}</code></pre>`);
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\n/g, '<br>');
  return html;
}

function render() {
  messagesEl.innerHTML = '';
  for (const m of messages) {
    const div = document.createElement('div');
    div.className = 'msg ' + escapeHtml(m.role || 'assistant') + (m.error ? ' error' : '') + (m.isStreaming ? ' streaming' : '');
    let inner = `<div class="role">${escapeHtml(m.role || 'assistant')}</div>`;
    if (m.reasoning) inner += `<details class="reasoning" open><summary>▾ Reasoning</summary><div class="body">${escapeHtml(m.reasoning)}</div></details>`;
    if (m.content) inner += `<div class="content">${formatContent(m.content)}</div>`;
    if (m.tool_calls && m.tool_calls.length) {
      for (const tc of m.tool_calls) {
        inner += `<div class="tool-call"><div class="header"><span class="name">🔧 ${escapeHtml(tc.name || '')}</span><span class="status done">done</span></div></div>`;
      }
    }
    if (m.error) inner += `<div style="margin-top:6px;color:var(--red);font-size:12px">⚠ ${escapeHtml(m.error)}</div>`;
    div.innerHTML = inner;
    messagesEl.appendChild(div);
  }
  scrollToBottom();
}

// ---------- Event stream from main ----------
function wireEvents() {
  api.on('assistant:event', (ev) => { try { handleEvent(ev); } catch {} });
}

function handleEvent(ev) {
  if (!ev || !ev.type) return;
  const t = ev.type;
  // Nivora-level events
  if (t === 'nivora.done') { finishStreaming(ev.reply); return; }
  if (t === 'nivora.error') { failStreaming(ev.error); return; }
  // OpenCode events: stream reasoning + text when recognizable; otherwise ignore.
  const delta = ev.delta || ev.part || (ev.data && (ev.data.delta || ev.data.part)) || null;
  const cur = currentAssistant();
  if (delta && cur) {
    if (typeof delta.text === 'string') cur.content += delta.text;
    if (typeof delta.reasoning === 'string') cur.reasoning = (cur.reasoning || '') + delta.reasoning;
    if (typeof delta.reasoningContent === 'string') cur.reasoning = (cur.reasoning || '') + delta.reasoningContent;
    render();
  }
  if (t.includes('tool') && cur) render();
}

function currentAssistant() { for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'assistant' && messages[i].isStreaming) return messages[i]; return null; }
function finishStreaming(reply) { const cur = currentAssistant(); if (cur) { if (reply && !cur.content) cur.content = reply; cur.isStreaming = false; } isStreaming = false; sendBtn.disabled = false; stopBtn.disabled = true; statusEl.textContent = 'Ready'; render(); }
function failStreaming(err) { const cur = currentAssistant(); if (cur) { cur.isStreaming = false; cur.error = err; } isStreaming = false; sendBtn.disabled = false; stopBtn.disabled = true; statusEl.textContent = 'Error'; render(); }

// ---------- Send ----------
async function sendUserMessage(text) {
  if (!text.trim() || isStreaming) return;
  const ctx = await refreshContext();
  messages.push({ role: 'user', content: text.trim() });
  const assistantMsg = { role: 'assistant', content: '', reasoning: '', isStreaming: true };
  messages.push(assistantMsg);
  render(); inputEl.value = '';
  isStreaming = true; sendBtn.disabled = true; stopBtn.disabled = false; statusEl.textContent = 'Working…';

  const contextPrefix = `Context:\n- URL: ${ctx.url || '?'}\n- Title: ${ctx.title || '?'}\n- Selected element ($0): ${ctx.selected ? JSON.stringify(ctx.selected).slice(0, 1500) : 'none'}\n\nUser request: `;
  const payload = {
    text: contextPrefix + text.trim(),
    model: modelRef(),
    sessionID,
    options: modelOptionsPayload(),
    directory: undefined
  };

  try {
    const res = await api.invoke('assistant:send', payload);
    if (res && res.sessionID) sessionID = res.sessionID;
    if (!res || !res.ok) { failStreaming((res && res.error) || 'assistant error'); return; }
    // `nivora.done` event usually finishes; ensure we settle here too.
    finishStreaming(res.reply || '');
  } catch (e) { failStreaming(e.message || String(e)); }
}

// ---------- Wiring ----------
sendBtn.addEventListener('click', () => sendUserMessage(inputEl.value));
stopBtn.addEventListener('click', () => { try { api.invoke('assistant:stop'); } catch {} finishStreaming(''); });
inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendUserMessage(inputEl.value); } });
clearBtn.addEventListener('click', () => { if (confirm('Clear conversation?')) { messages = []; sessionID = null; render(); statusEl.textContent = 'Cleared'; } });
undoBtn.addEventListener('click', async () => {
  statusEl.textContent = 'Undoing…';
  try { const res = await api.invoke('assistant:tool', { name: 'undo_ai_changes', args: {} }); const r = res && res.result; messages.push({ role: 'assistant', content: '↩ ' + (typeof r === 'string' ? r : JSON.stringify(r)) }); render(); statusEl.textContent = 'Undo'; }
  catch (e) { messages.push({ role: 'assistant', content: '', error: 'Undo failed: ' + e.message }); render(); }
});
$('ctx-refresh').addEventListener('click', refreshContext);

// init
(async () => {
  ctxAi.textContent = 'OpenCode SDK · provider opencode';
  ctxMcp.textContent = 'in-process (no MCP server)';
  try { const t = await api.invoke('assistant:tools'); if (Array.isArray(t)) toolCountEl.textContent = t.length; } catch { toolCountEl.textContent = '22'; }
  wireEvents();
  try { await api.invoke('assistant:subscribe'); } catch {}
  await loadModels();
  refreshContext();
  setInterval(refreshContext, 1500);
  messages.push({ role: 'assistant', content: '**Nivora Assistant** ready. Provider **opencode**, default **opencode/seaglass-alpha-free**, choose any `opencode/*` model. 22 browser tools dispatched **in-process** (no MCP server). Reasoning-effort + model settings below. Modifications are temporary — reload to undo.' });
  render();
})();

window._assistant = { send: sendUserMessage, refreshContext, loadModels, callTool: (name, args) => api.invoke('assistant:tool', { name, args }) };
