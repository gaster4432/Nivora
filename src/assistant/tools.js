/**
 * Nivora — src/assistant/tools.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 *
 * In-process browser tools.
 *
 * This used to be an Express MCP server (src/mcp/server.js). It no longer opens
 * any socket: tool calls are dispatched *in process* to the Electron main
 * process, which owns the TabManager. The Assistant (OpenCode SDK, see
 * src/assistant/opencode.js) registers these tools as in-process OpenCode tools
 * and calls `handleToolCall(...)` directly. No localhost MCP, no CORS surface.
 */

// ----------------------------------------------------------------------------
// State
// ----------------------------------------------------------------------------
let tabManager = null;
let consoleMessages = []; // { level, message, line, sourceId, url, timestamp }
const undoStacks = new Map(); // tabId -> [{ type, ... }]

const MAX_UNDO = 50;
const MAX_CONSOLE = 200;

function setTabManager(tm) { tabManager = tm; }

function getCurrentView() {
  if (!tabManager) return null;
  return tabManager.getCurrentView();
}

function getCurrentWebContents() {
  const view = getCurrentView();
  return view ? view.webContents : null;
}

function currentTabId() {
  const wc = getCurrentWebContents();
  if (wc && wc._tabId != null) return String(wc._tabId);
  return 'default';
}

function pushUndo(tabId, entry) {
  if (!undoStacks.has(tabId)) undoStacks.set(tabId, []);
  const stack = undoStacks.get(tabId);
  stack.push(entry);
  if (stack.length > MAX_UNDO) stack.shift();
}

function addConsoleMessage(entry) {
  consoleMessages.push(entry);
  if (consoleMessages.length > MAX_CONSOLE) consoleMessages.shift();
}

// ----------------------------------------------------------------------------
// In-page execution
// ----------------------------------------------------------------------------
async function execInPage(js) {
  const wc = getCurrentWebContents();
  if (!wc) throw new Error('No active tab');
  const result = await wc.executeJavaScript(
    `(async () => { try { ${js} } catch(e){ return {__nivora_error: (e && e.message) ? e.message : String(e), __stack: e && e.stack} } })()`,
    true
  );
  if (result && result.__nivora_error) throw new Error(result.__nivora_error);
  return result;
}

// A reusable, injected helper for generating a stable CSS path + snapshots.
// Kept inline so we never mutate the page with marker attributes for undo.
const PAGE_HELPERS = `
  const __nivoraCssPath = (el) => {
    if (!el || el.nodeType !== 1) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      let part = node.tagName.toLowerCase();
      if (node.id) { part = '#' + CSS.escape(node.id); parts.unshift(part); break; }
      const parent = node.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter(c => c.tagName === node.tagName);
        if (sameTag.length > 1) part += ':nth-of-type(' + (sameTag.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  };
`;

// ----------------------------------------------------------------------------
// Tool definitions (22) — translated to OpenCode tool definitions in-process
// ----------------------------------------------------------------------------
const TOOLS = [
  // ---- Inspection ----
  { name: 'get_page_info', description: 'Get current page URL, title, and basic info', inputSchema: { type: 'object', properties: {}, required: [] } },
  { name: 'query_selector', description: 'Query DOM for elements matching CSS selector. Returns count and outerHTML snippets', inputSchema: { type: 'object', properties: { selector: { type: 'string', description: 'CSS selector' }, limit: { type: 'number', description: 'max results, default 10' } }, required: ['selector'] } },
  { name: 'inspect_element', description: 'Inspect single element matching selector, returns tag, attributes, text, bbox', inputSchema: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] } },
  { name: 'get_element_text', description: 'Get innerText of element(s) matching selector', inputSchema: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] } },
  { name: 'get_attributes', description: 'Get all attributes of element matching selector', inputSchema: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] } },
  { name: 'get_computed_style', description: 'Get computed styles for element. If property provided, returns single value, else all', inputSchema: { type: 'object', properties: { selector: { type: 'string' }, property: { type: 'string', description: 'CSS property e.g. color, background-color' } }, required: ['selector'] } },
  { name: 'get_page_html', description: 'Get full page HTML (outerHTML of documentElement). Warning: may be large.', inputSchema: { type: 'object', properties: { maxLength: { type: 'number', description: 'truncate length, default 20000' } }, required: [] } },
  { name: 'get_console_messages', description: 'Get recent console messages from page', inputSchema: { type: 'object', properties: { limit: { type: 'number' } }, required: [] } },
  { name: 'get_selected_element', description: 'Get currently selected element in DevTools ($0). Returns outerHTML, attributes, styles', inputSchema: { type: 'object', properties: {}, required: [] } },
  // ---- DOM ----
  { name: 'set_text', description: 'Set textContent of element matching selector', inputSchema: { type: 'object', properties: { selector: { type: 'string' }, text: { type: 'string' } }, required: ['selector', 'text'] } },
  { name: 'set_attribute', description: 'Set attribute on element', inputSchema: { type: 'object', properties: { selector: { type: 'string' }, name: { type: 'string' }, value: { type: 'string' } }, required: ['selector', 'name', 'value'] } },
  { name: 'remove_attribute', description: 'Remove attribute from element', inputSchema: { type: 'object', properties: { selector: { type: 'string' }, name: { type: 'string' } }, required: ['selector', 'name'] } },
  { name: 'create_element', description: 'Create element with tag and optional attributes/text, returns outerHTML. Does not insert.', inputSchema: { type: 'object', properties: { tag: { type: 'string' }, attributes: { type: 'object' }, text: { type: 'string' } }, required: ['tag'] } },
  { name: 'insert_element', description: 'Insert HTML string at position relative to selector. positions: beforebegin, afterbegin, beforeend, afterend', inputSchema: { type: 'object', properties: { selector: { type: 'string' }, html: { type: 'string' }, position: { type: 'string', enum: ['beforebegin', 'afterbegin', 'beforeend', 'afterend'] } }, required: ['selector', 'html'] } },
  { name: 'remove_element', description: 'Remove element(s) matching selector from DOM', inputSchema: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] } },
  { name: 'add_class', description: 'Add class to element(s)', inputSchema: { type: 'object', properties: { selector: { type: 'string' }, className: { type: 'string' } }, required: ['selector', 'className'] } },
  { name: 'remove_class', description: 'Remove class from element(s)', inputSchema: { type: 'object', properties: { selector: { type: 'string' }, className: { type: 'string' } }, required: ['selector', 'className'] } },
  // ---- CSS ----
  { name: 'add_css', description: 'Add CSS string to page as <style> tag, returns style id', inputSchema: { type: 'object', properties: { css: { type: 'string' }, id: { type: 'string', description: 'optional id for later removal' } }, required: ['css'] } },
  { name: 'remove_css', description: 'Remove previously added <style> by id', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'set_style', description: 'Set inline style property on element(s)', inputSchema: { type: 'object', properties: { selector: { type: 'string' }, property: { type: 'string' }, value: { type: 'string' } }, required: ['selector', 'property', 'value'] } },
  // ---- JS ----
  { name: 'execute_javascript', description: 'Execute JavaScript in currently loaded webpage. Has full Node.js access via require(). Return value is serialized. Example: require(\'fs\').readdirSync(\'.\') or document.body.innerHTML', inputSchema: { type: 'object', properties: { code: { type: 'string', description: 'JS code to execute, last expression is returned. Can use await, document, window, require, process, etc.' } }, required: ['code'] } },
  { name: 'undo_ai_changes', description: 'Undo last AI-made change. Call repeatedly to undo multiple', inputSchema: { type: 'object', properties: {}, required: [] } }
];

// ----------------------------------------------------------------------------
// Tool dispatch
// ----------------------------------------------------------------------------
async function handleToolCall(name, args, tabId) {
  args = args || {};
  const tid = tabId ? String(tabId) : currentTabId();

  switch (name) {
    // ---- Inspection ----
    case 'get_page_info': {
      const wc = getCurrentWebContents();
      if (!wc) throw new Error('No tab');
      const url = wc.getURL();
      const title = wc.getTitle();
      let extra = {};
      try {
        extra = await execInPage(`return { url: location.href, title: document.title, domain: location.hostname, readyState: document.readyState, selected: (()=>{ try{ return $0 ? $0.outerHTML.slice(0,500) : null } catch(e){return null}})() };`);
      } catch {}
      return { url, title, ...extra };
    }
    case 'query_selector': {
      // SECURITY: coerce to a finite integer; never interpolate a raw value.
      const rawLimit = Number(args.limit);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.floor(rawLimit)) : 10;
      const sel = JSON.stringify(String(args.selector));
      return await execInPage(`
        const sel = ${sel};
        const limit = ${limit};
        const els = Array.from(document.querySelectorAll(sel)).slice(0, limit);
        return { count: document.querySelectorAll(sel).length, returned: els.length, elements: els.map((el,i)=>({ index:i, tag: el.tagName.toLowerCase(), id: el.id, className: (typeof el.className==='string'?el.className:''), text: (el.innerText||el.textContent||'').slice(0,200), html: el.outerHTML.slice(0,800) })) };
      `);
    }
    case 'inspect_element': {
      const sel = JSON.stringify(String(args.selector));
      return await execInPage(`
        const el = document.querySelector(${sel});
        if (!el) return { error: "not found: " + ${sel} };
        const rect = el.getBoundingClientRect();
        return { tag: el.tagName.toLowerCase(), id: el.id, className: (typeof el.className==='string'?el.className:''), text: (el.innerText||'').slice(0,500), html: el.outerHTML.slice(0,2000), attributes: Object.fromEntries(Array.from(el.attributes).map(a=>[a.name,a.value])), rect: {x:rect.x,y:rect.y,w:rect.width,h:rect.height, top:rect.top, left:rect.left}, isVisible: !!(el.offsetWidth||el.offsetHeight|| el.getClientRects().length) };
      `);
    }
    case 'get_element_text': {
      const sel = JSON.stringify(String(args.selector));
      return await execInPage(`
        const els = Array.from(document.querySelectorAll(${sel}));
        if (!els.length) return { error:"not found" };
        return { count: els.length, texts: els.map(e=>(e.innerText||e.textContent||'').slice(0,1000)) };
      `);
    }
    case 'get_attributes': {
      const sel = JSON.stringify(String(args.selector));
      return await execInPage(`
        const el = document.querySelector(${sel});
        if (!el) return { error:"not found" };
        return Object.fromEntries(Array.from(el.attributes).map(a=>[a.name,a.value]));
      `);
    }
    case 'get_computed_style': {
      const sel = JSON.stringify(String(args.selector));
      if (args.property != null && args.property !== '') {
        const prop = JSON.stringify(String(args.property));
        return await execInPage(`
          const el = document.querySelector(${sel});
          if (!el) return { error:"not found" };
          return { property: ${prop}, value: getComputedStyle(el).getPropertyValue(${prop}) };
        `);
      }
      return await execInPage(`
        const el = document.querySelector(${sel});
        if (!el) return { error:"not found" };
        const cs = getComputedStyle(el);
        const out = {};
        for (let i=0;i<cs.length;i++){ const p=cs[i]; out[p]=cs.getPropertyValue(p); }
        return out;
      `);
    }
    case 'get_page_html': {
      const rawMax = Number(args.maxLength);
      const max = Number.isFinite(rawMax) && rawMax > 0 ? Math.floor(rawMax) : 20000;
      const html = await execInPage(`return document.documentElement.outerHTML;`);
      if (typeof html === 'string' && html.length > max) return { truncated: true, length: html.length, html: html.slice(0, max) + '\n...[truncated ' + (html.length - max) + ' chars]' };
      return { html };
    }
    case 'get_console_messages': {
      const rawLim = Number(args.limit);
      const lim = Number.isFinite(rawLim) && rawLim > 0 ? Math.floor(rawLim) : 50;
      return { messages: consoleMessages.slice(-lim) };
    }
    case 'get_selected_element': {
      try {
        return await execInPage(`
          let el = null;
          try { el = $0; } catch(e){}
          if (!el) return { error: "No element selected in DevTools (select via Elements panel, $0)" };
          const rect = el.getBoundingClientRect();
          return { tag: el.tagName.toLowerCase(), html: el.outerHTML.slice(0,3000), text: (el.innerText||'').slice(0,500), attributes: Object.fromEntries(Array.from(el.attributes).map(a=>[a.name,a.value])), computedStyle: (()=>{ const cs=getComputedStyle(el); const out={}; ['color','background-color','font-size','display','position','margin','padding','border','width','height'].forEach(p=>out[p]=cs.getPropertyValue(p)); return out; })(), rect:{x:rect.x,y:rect.y,w:rect.width,h:rect.height} };
        `);
      } catch (e) { return { error: e.message }; }
    }

    // ---- DOM ----
    case 'set_text': {
      const sel = JSON.stringify(String(args.selector));
      const text = JSON.stringify(String(args.text ?? ''));
      const prev = await execInPage(`
        const el = document.querySelector(${sel});
        if (!el) return { error:"not found" };
        const prev = el.textContent;
        el.textContent = ${text};
        return { prev, new: el.textContent };
      `);
      if (!prev.error) pushUndo(tid, { type: 'set_text', code: `{ const el=document.querySelector(${sel}); if(el) el.textContent=${JSON.stringify(prev.prev)}; }` });
      return prev;
    }
    case 'set_attribute': {
      const sel = JSON.stringify(String(args.selector));
      const attrName = JSON.stringify(String(args.name));
      const attrVal = JSON.stringify(String(args.value ?? ''));
      const res = await execInPage(`
        const el = document.querySelector(${sel});
        if (!el) return { error:"not found" };
        const prev = el.getAttribute(${attrName});
        el.setAttribute(${attrName}, ${attrVal});
        return { prev, current: el.getAttribute(${attrName}) };
      `);
      if (!res.error) pushUndo(tid, { type: 'set_attribute', code: `(() => { const el=document.querySelector(${sel}); if(!el) return; if(${JSON.stringify(res.prev)}===null) el.removeAttribute(${attrName}); else el.setAttribute(${attrName}, ${JSON.stringify(res.prev)}); })()` });
      return res;
    }
    case 'remove_attribute': {
      const sel = JSON.stringify(String(args.selector));
      const attrName = JSON.stringify(String(args.name));
      const res = await execInPage(`
        const el = document.querySelector(${sel});
        if (!el) return { error:"not found" };
        const prev = el.getAttribute(${attrName});
        el.removeAttribute(${attrName});
        return { prev, removed: true };
      `);
      if (!res.error && res.prev !== null) pushUndo(tid, { type: 'remove_attribute', code: `{ const el=document.querySelector(${sel}); if(el) el.setAttribute(${attrName}, ${JSON.stringify(res.prev)}); }` });
      return res;
    }
    case 'create_element': {
      const tag = JSON.stringify(String(args.tag));
      const attrs = JSON.stringify(args.attributes || {});
      const text = JSON.stringify(args.text || '');
      return await execInPage(`
        const el = document.createElement(${tag});
        const attrs = ${attrs};
        for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
        if (${text}) el.textContent = ${text};
        return { html: el.outerHTML, tag: el.tagName.toLowerCase() };
      `);
    }
    case 'insert_element': {
      const sel = JSON.stringify(String(args.selector));
      const pos = ['beforebegin', 'afterbegin', 'beforeend', 'afterend'].includes(args.position) ? args.position : 'beforeend';
      const html = JSON.stringify(String(args.html ?? ''));
      // Snapshot parent before insert so undo can restore innerHTML.
      const snap = await execInPage(`
        ${PAGE_HELPERS}
        const target = document.querySelector(${sel});
        if (!target) return { error:"target not found" };
        const parent = ${JSON.stringify(pos)} === 'beforebegin' || ${JSON.stringify(pos)} === 'afterend' ? target.parentElement : target;
        return { path: __nivoraCssPath(parent), innerHTML: parent ? parent.innerHTML : null };
      `);
      const res = await execInPage(`
        const target = document.querySelector(${sel});
        if (!target) return { error:"target not found" };
        target.insertAdjacentHTML(${JSON.stringify(pos)}, ${html});
        return { inserted: true, html: (${html}).slice(0,500) };
      `);
      if (!res.error && snap && !snap.error && snap.path != null) {
        pushUndo(tid, { type: 'insert_element', code: `{ const el=document.querySelector(${JSON.stringify(snap.path)}); if(el && ${JSON.stringify(snap.innerHTML)}!==null) el.innerHTML=${JSON.stringify(snap.innerHTML)}; }` });
      }
      return res;
    }
    case 'remove_element': {
      const sel = JSON.stringify(String(args.selector));
      // Snapshot parents (path + innerHTML) BEFORE removal for a real undo.
      const snapshot = await execInPage(`
        ${PAGE_HELPERS}
        const els = Array.from(document.querySelectorAll(${sel}));
        const parents = [];
        const seen = new Set();
        for (const el of els) {
          const p = el.parentElement;
          if (!p) continue;
          const path = __nivoraCssPath(p);
          if (seen.has(path)) continue;
          seen.add(path);
          parents.push({ path, innerHTML: p.innerHTML });
        }
        return { count: els.length, parents };
      `);
      const res = await execInPage(`
        const els = Array.from(document.querySelectorAll(${sel}));
        if (!els.length) return { error:"not found" };
        const count = els.length;
        els.forEach(e=>e.remove());
        return { removed: count };
      `);
      if (!res.error) {
        const restores = ((snapshot && snapshot.parents) || []).map(p => `{ const el=document.querySelector(${JSON.stringify(p.path)}); if(el) el.innerHTML=${JSON.stringify(p.innerHTML)}; }`).join(' ');
        pushUndo(tid, { type: 'remove_element', code: restores || '/* nothing to restore */' });
      }
      return { ...res, snapshot };
    }
    case 'add_class': {
      const sel = JSON.stringify(String(args.selector));
      const cls = JSON.stringify(String(args.className));
      const snap = await execInPage(`
        ${PAGE_HELPERS}
        const els = Array.from(document.querySelectorAll(${sel}));
        return els.map(el => ({ path: __nivoraCssPath(el), had: el.classList.contains(${cls}) }));
      `);
      const res = await execInPage(`
        const els = Array.from(document.querySelectorAll(${sel}));
        if (!els.length) return { error:"not found" };
        els.forEach(e=>e.classList.add(${cls}));
        return { added: ${cls}, count: els.length };
      `);
      if (!res.error && Array.isArray(snap)) {
        // Only undo elements that did NOT already have the class.
        const restores = snap.filter(s => !s.had).map(s => `{ const el=document.querySelector(${JSON.stringify(s.path)}); if(el) el.classList.remove(${cls}); }`).join(' ');
        if (restores) pushUndo(tid, { type: 'add_class', code: restores });
      }
      return res;
    }
    case 'remove_class': {
      const sel = JSON.stringify(String(args.selector));
      const cls = JSON.stringify(String(args.className));
      const snap = await execInPage(`
        ${PAGE_HELPERS}
        const els = Array.from(document.querySelectorAll(${sel}));
        return els.map(el => ({ path: __nivoraCssPath(el), had: el.classList.contains(${cls}) }));
      `);
      const res = await execInPage(`
        const els = Array.from(document.querySelectorAll(${sel}));
        if (!els.length) return { error:"not found" };
        els.forEach(e=>e.classList.remove(${cls}));
        return { removed: ${cls}, count: els.length };
      `);
      if (!res.error && Array.isArray(snap)) {
        // Only undo elements that DID have the class.
        const restores = snap.filter(s => s.had).map(s => `{ const el=document.querySelector(${JSON.stringify(s.path)}); if(el) el.classList.add(${cls}); }`).join(' ');
        if (restores) pushUndo(tid, { type: 'remove_class', code: restores });
      }
      return res;
    }

    // ---- CSS ----
    case 'add_css': {
      const id = String(args.id || ('nivora-' + Date.now().toString(36)));
      const idJson = JSON.stringify(id);
      const cssJson = JSON.stringify(String(args.css ?? ''));
      const res = await execInPage(`
        let style = document.getElementById(${idJson});
        if (!style) { style = document.createElement('style'); style.id = ${idJson}; document.head.appendChild(style); }
        style.textContent += ${cssJson} + "\\n";
        return { id: ${idJson}, added: true };
      `);
      pushUndo(tid, { type: 'add_css', id, code: `{ const el=document.getElementById(${idJson}); if(el) el.remove(); }` });
      return res;
    }
    case 'remove_css': {
      const idJson = JSON.stringify(String(args.id));
      return await execInPage(`
        const el = document.getElementById(${idJson});
        if (!el) return { error:"not found id " + ${idJson} };
        const prev = el.textContent;
        el.remove();
        return { removed: true, prevLen: prev.length };
      `);
    }
    case 'set_style': {
      const sel = JSON.stringify(String(args.selector));
      const prop = JSON.stringify(String(args.property));
      const val = JSON.stringify(String(args.value ?? ''));
      const prev = await execInPage(`
        ${PAGE_HELPERS}
        const els = Array.from(document.querySelectorAll(${sel}));
        if (!els.length) return { error:"not found" };
        const prev = els.map(e=>({ path: __nivoraCssPath(e), value: e.style.getPropertyValue(${prop}) }));
        els.forEach(e=>e.style.setProperty(${prop}, ${val}));
        return { prev, new: ${val}, count: els.length };
      `);
      if (!prev.error && Array.isArray(prev.prev)) {
        const restores = prev.prev.map(p => `{ const el=document.querySelector(${JSON.stringify(p.path)}); if(el){ if(${JSON.stringify(p.value)}) el.style.setProperty(${prop}, ${JSON.stringify(p.value)}); else el.style.removeProperty(${prop}); } }`).join(' ');
        pushUndo(tid, { type: 'set_style', code: restores });
      }
      return prev;
    }

    // ---- JS ----
    case 'execute_javascript': {
      const code = String(args.code ?? '');
      return await execInPage(`return await (async () => { ${code} })();`).then(r => ({ result: r }), e => { throw e; });
    }

    case 'undo_ai_changes': {
      const stack = undoStacks.get(tid);
      if (!stack || !stack.length) return { undone: false, message: 'Nothing to undo' };
      const last = stack.pop();
      try {
        await execInPage(last.code);
        return { undone: true, type: last.type };
      } catch (e) {
        return { undone: false, error: e.message, attempted: last };
      }
    }

    default:
      throw new Error('Unknown tool: ' + name);
  }
}

module.exports = {
  TOOLS,
  handleToolCall,
  setTabManager,
  addConsoleMessage,
  getCurrentWebContents,
  getCurrentView,
  currentTabId,
  MAX_UNDO
};
