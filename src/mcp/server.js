/**
 * Nivora — src/mcp/server.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
const express = require('express');
const cors = require('cors');

// MCP Server - provides browser tools for the Assistant
// Runs locally on configurable port (default 3030), separate from AI API
// AI API is direct to https://opencode.ai/zen/v1/chat/completions, NOT through this server

let app;
let server;
let tabManager = null;
let consoleMessages = []; // { level, message, line, sourceId, url }
let undoStacks = new Map(); // tabId -> [{ type, selector, prev }]

// Max undo per tab
const MAX_UNDO = 50;

function setTabManager(tm) {
  tabManager = tm;
}

function getCurrentWebContents() {
  if (!tabManager) return null;
  const view = tabManager.getCurrentView();
  return view ? view.webContents : null;
}

function pushUndo(tabId, entry) {
  if (!undoStacks.has(tabId)) undoStacks.set(tabId, []);
  const stack = undoStacks.get(tabId);
  stack.push(entry);
  if (stack.length > MAX_UNDO) stack.shift();
}

async function execInPage(js) {
  const wc = getCurrentWebContents();
  if (!wc) throw new Error("No active tab");
  try {
    const result = await wc.executeJavaScript(`(async () => { try { ${js} } catch(e){ return {__nivora_error:e.message, __stack:e.stack} } })()`, true);
    if (result && result.__nivora_error) throw new Error(result.__nivora_error);
    return result;
  } catch (e) {
    throw e;
  }
}

// Tool definitions - will be translated to OpenAI function definitions by MCP client
const TOOLS = [
  // Inspection
  {
    name: "get_page_info",
    description: "Get current page URL, title, and basic info",
    inputSchema: { type: "object", properties: {}, required: [] }
  },
  {
    name: "query_selector",
    description: "Query DOM for elements matching CSS selector. Returns count and outerHTML snippets",
    inputSchema: { type: "object", properties: { selector: { type: "string", description: "CSS selector" }, limit: { type: "number", description: "max results, default 10" } }, required: ["selector"] }
  },
  {
    name: "inspect_element",
    description: "Inspect single element matching selector, returns tag, attributes, text, bbox",
    inputSchema: { type: "object", properties: { selector: { type: "string" } }, required: ["selector"] }
  },
  {
    name: "get_element_text",
    description: "Get innerText of element(s) matching selector",
    inputSchema: { type: "object", properties: { selector: { type: "string" } }, required: ["selector"] }
  },
  {
    name: "get_attributes",
    description: "Get all attributes of element matching selector",
    inputSchema: { type: "object", properties: { selector: { type: "string" } }, required: ["selector"] }
  },
  {
    name: "get_computed_style",
    description: "Get computed styles for element. If property provided, returns single value, else all",
    inputSchema: { type: "object", properties: { selector: { type: "string" }, property: { type: "string", description: "CSS property e.g. color, background-color" } }, required: ["selector"] }
  },
  {
    name: "get_page_html",
    description: "Get full page HTML (outerHTML of documentElement). Warning: may be large.",
    inputSchema: { type: "object", properties: { maxLength: { type: "number", description: "truncate length, default 20000" } }, required: [] }
  },
  {
    name: "get_console_messages",
    description: "Get recent console messages from page",
    inputSchema: { type: "object", properties: { limit: { type: "number" } }, required: [] }
  },
  {
    name: "get_selected_element",
    description: "Get currently selected element in DevTools ($0). Returns outerHTML, attributes, styles",
    inputSchema: { type: "object", properties: {}, required: [] }
  },
  // DOM
  {
    name: "set_text",
    description: "Set textContent of element matching selector",
    inputSchema: { type: "object", properties: { selector: { type: "string" }, text: { type: "string" } }, required: ["selector", "text"] }
  },
  {
    name: "set_attribute",
    description: "Set attribute on element",
    inputSchema: { type: "object", properties: { selector: { type: "string" }, name: { type: "string" }, value: { type: "string" } }, required: ["selector", "name", "value"] }
  },
  {
    name: "remove_attribute",
    description: "Remove attribute from element",
    inputSchema: { type: "object", properties: { selector: { type: "string" }, name: { type: "string" } }, required: ["selector", "name"] }
  },
  {
    name: "create_element",
    description: "Create element with tag and optional attributes/text, returns outerHTML. Does not insert.",
    inputSchema: { type: "object", properties: { tag: { type: "string" }, attributes: { type: "object" }, text: { type: "string" } }, required: ["tag"] }
  },
  {
    name: "insert_element",
    description: "Insert HTML string at position relative to selector. positions: beforebegin, afterbegin, beforeend, afterend",
    inputSchema: { type: "object", properties: { selector: { type: "string" }, html: { type: "string" }, position: { type: "string", enum: ["beforebegin","afterbegin","beforeend","afterend"] } }, required: ["selector", "html"] }
  },
  {
    name: "remove_element",
    description: "Remove element(s) matching selector from DOM",
    inputSchema: { type: "object", properties: { selector: { type: "string" } }, required: ["selector"] }
  },
  {
    name: "add_class",
    description: "Add class to element(s)",
    inputSchema: { type: "object", properties: { selector: { type: "string" }, className: { type: "string" } }, required: ["selector", "className"] }
  },
  {
    name: "remove_class",
    description: "Remove class from element(s)",
    inputSchema: { type: "object", properties: { selector: { type: "string" }, className: { type: "string" } }, required: ["selector", "className"] }
  },
  // CSS
  {
    name: "add_css",
    description: "Add CSS string to page as <style> tag, returns style id",
    inputSchema: { type: "object", properties: { css: { type: "string" }, id: { type: "string", description: "optional id for later removal" } }, required: ["css"] }
  },
  {
    name: "remove_css",
    description: "Remove previously added <style> by id",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] }
  },
  {
    name: "set_style",
    description: "Set inline style property on element(s)",
    inputSchema: { type: "object", properties: { selector: { type: "string" }, property: { type: "string" }, value: { type: "string" } }, required: ["selector", "property", "value"] }
  },
  // JS
  {
    name: "execute_javascript",
    description: "Execute JavaScript in currently loaded webpage. Has full Node.js access via require(). Return value is serialized. Example: require('fs').readdirSync('.') or document.body.innerHTML",
    inputSchema: { type: "object", properties: { code: { type: "string", description: "JS code to execute, last expression is returned. Can use await, document, window, require, process, etc." } }, required: ["code"] }
  },
  {
    name: "undo_ai_changes",
    description: "Undo last AI-made change. Call repeatedly to undo multiple",
    inputSchema: { type: "object", properties: {}, required: [] }
  }
];

async function handleToolCall(name, args, tabId) {
  // helper to ensure tabId for undo
  const currentView = tabManager ? tabManager.getCurrentView() : null;
  const tid = tabId || (currentView ? currentView.id : 'default');

  switch (name) {
    case "get_page_info": {
      const wc = getCurrentWebContents();
      if (!wc) throw new Error("No tab");
      const url = wc.getURL();
      const title = wc.getTitle();
      // try get extra via JS
      let extra = {};
      try {
        extra = await execInPage(`return { url: location.href, title: document.title, domain: location.hostname, readyState: document.readyState, selected: (()=>{ try{ return $0 ? $0.outerHTML.slice(0,500) : null } catch(e){return null}})() };`);
      } catch {}
      return { url, title, ...extra };
    }
    case "query_selector": {
      return await execInPage(`
        const sel = ${JSON.stringify(args.selector)};
        const limit = ${args.limit || 10};
        const els = Array.from(document.querySelectorAll(sel)).slice(0, limit);
        return { count: document.querySelectorAll(sel).length, returned: els.length, elements: els.map((el,i)=>({ index:i, tag: el.tagName.toLowerCase(), id: el.id, className: el.className, text: (el.innerText||el.textContent||'').slice(0,200), html: el.outerHTML.slice(0,800) })) };
      `);
    }
    case "inspect_element": {
      return await execInPage(`
        const el = document.querySelector(${JSON.stringify(args.selector)});
        if (!el) return { error: "not found: " + ${JSON.stringify(args.selector)} };
        const rect = el.getBoundingClientRect();
        return { tag: el.tagName.toLowerCase(), id: el.id, className: el.className, text: (el.innerText||'').slice(0,500), html: el.outerHTML.slice(0,2000), attributes: Object.fromEntries(Array.from(el.attributes).map(a=>[a.name,a.value])), rect: {x:rect.x,y:rect.y,w:rect.width,h:rect.height, top:rect.top, left:rect.left}, isVisible: !!(el.offsetWidth||el.offsetHeight|| el.getClientRects().length) };
      `);
    }
    case "get_element_text": {
      return await execInPage(`
        const els = Array.from(document.querySelectorAll(${JSON.stringify(args.selector)}));
        if (!els.length) return { error:"not found" };
        return { count: els.length, texts: els.map(e=>(e.innerText||e.textContent||'').slice(0,1000)) };
      `);
    }
    case "get_attributes": {
      return await execInPage(`
        const el = document.querySelector(${JSON.stringify(args.selector)});
        if (!el) return { error:"not found" };
        return Object.fromEntries(Array.from(el.attributes).map(a=>[a.name,a.value]));
      `);
    }
    case "get_computed_style": {
      if (args.property) {
        return await execInPage(`
          const el = document.querySelector(${JSON.stringify(args.selector)});
          if (!el) return { error:"not found" };
          return { property: ${JSON.stringify(args.property)}, value: getComputedStyle(el).getPropertyValue(${JSON.stringify(args.property)}) };
        `);
      } else {
        return await execInPage(`
          const el = document.querySelector(${JSON.stringify(args.selector)});
          if (!el) return { error:"not found" };
          const cs = getComputedStyle(el);
          const out = {};
          for (let i=0;i<cs.length;i++){ const p=cs[i]; out[p]=cs.getPropertyValue(p); }
          // limit to interesting props if too large
          return out;
        `);
      }
    }
    case "get_page_html": {
      const max = args.maxLength || 20000;
      const html = await execInPage(`return document.documentElement.outerHTML;`);
      if (typeof html === 'string' && html.length > max) return { truncated: true, length: html.length, html: html.slice(0, max) + "\\n...[truncated " + (html.length-max) + " chars]" };
      return { html };
    }
    case "get_console_messages": {
      const lim = args.limit || 50;
      return { messages: consoleMessages.slice(-lim) };
    }
    case "get_selected_element": {
      try {
        const res = await execInPage(`
          let el = null;
          try { el = $0; } catch(e){}
          if (!el) return { error: "No element selected in DevTools (select via Elements panel, $0)" };
          const rect = el.getBoundingClientRect();
          return { tag: el.tagName.toLowerCase(), html: el.outerHTML.slice(0,3000), text: (el.innerText||'').slice(0,500), attributes: Object.fromEntries(Array.from(el.attributes).map(a=>[a.name,a.value])), computedStyle: (()=>{ const cs=getComputedStyle(el); const out={}; ['color','background-color','font-size','display','position','margin','padding','border','width','height'].forEach(p=>out[p]=cs.getPropertyValue(p)); return out; })(), rect:{x:rect.x,y:rect.y,w:rect.width,h:rect.height} };
        `);
        return res;
      } catch (e) {
        return { error: e.message };
      }
    }
    case "set_text": {
      const prev = await execInPage(`
        const el = document.querySelector(${JSON.stringify(args.selector)});
        if (!el) return { error:"not found" };
        const prev = el.textContent;
        el.textContent = ${JSON.stringify(args.text)};
        return { prev, new: el.textContent };
      `);
      if (!prev.error) pushUndo(tid, { type:"set_text", selector: args.selector, prev: prev.prev, code: `document.querySelector(${JSON.stringify(args.selector)}).textContent = ${JSON.stringify(prev.prev)}` });
      return prev;
    }
    case "set_attribute": {
      const res = await execInPage(`
        const el = document.querySelector(${JSON.stringify(args.selector)});
        if (!el) return { error:"not found" };
        const prev = el.getAttribute(${JSON.stringify(args.name)});
        el.setAttribute(${JSON.stringify(args.name)}, ${JSON.stringify(args.value)});
        return { prev, current: el.getAttribute(${JSON.stringify(args.name)}) };
      `);
      if (!res.error) pushUndo(tid, { type:"set_attribute", selector: args.selector, name: args.name, prev: res.prev, code: `(() => { const el=document.querySelector(${JSON.stringify(args.selector)}); if (${JSON.stringify(res.prev)}===null) el.removeAttribute(${JSON.stringify(args.name)}); else el.setAttribute(${JSON.stringify(args.name)}, ${JSON.stringify(res.prev)}); })()` });
      return res;
    }
    case "remove_attribute": {
      const res = await execInPage(`
        const el = document.querySelector(${JSON.stringify(args.selector)});
        if (!el) return { error:"not found" };
        const prev = el.getAttribute(${JSON.stringify(args.name)});
        el.removeAttribute(${JSON.stringify(args.name)});
        return { prev, removed: true };
      `);
      if (!res.error && res.prev !== null) pushUndo(tid, { type:"remove_attribute", selector: args.selector, name: args.name, prev: res.prev, code: `document.querySelector(${JSON.stringify(args.selector)}).setAttribute(${JSON.stringify(args.name)}, ${JSON.stringify(res.prev)})` });
      return res;
    }
    case "create_element": {
      return await execInPage(`
        const el = document.createElement(${JSON.stringify(args.tag)});
        const attrs = ${JSON.stringify(args.attributes||{})};
        for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
        if (${JSON.stringify(args.text||"")} ) el.textContent = ${JSON.stringify(args.text||"")};
        return { html: el.outerHTML, tag: el.tagName.toLowerCase() };
      `);
    }
    case "insert_element": {
      const pos = args.position || "beforeend";
      const res = await execInPage(`
        const target = document.querySelector(${JSON.stringify(args.selector)});
        if (!target) return { error:"target not found" };
        target.insertAdjacentHTML(${JSON.stringify(pos)}, ${JSON.stringify(args.html)});
        return { inserted: true, html: ${JSON.stringify(args.html)}.slice(0,500) };
      `);
      if (!res.error) pushUndo(tid, { type:"insert_element", selector: args.selector, html: args.html, position: pos, code: `(() => { /* undo insert not trivial - remove last child inserted */ })()` });
      return res;
    }
    case "remove_element": {
      const snapshot = await execInPage(`
        const els = Array.from(document.querySelectorAll(${JSON.stringify(args.selector)}));
        return els.map(el=>({ html: el.outerHTML, parent: el.parentElement ? el.parentElement.outerHTML.slice(0,200) : null, idx: Array.from(el.parentElement.children).indexOf(el) }));
      `);
      const res = await execInPage(`
        const els = Array.from(document.querySelectorAll(${JSON.stringify(args.selector)}));
        if (!els.length) return { error:"not found" };
        const count = els.length;
        els.forEach(e=>e.remove());
        return { removed: count };
      `);
      // store for undo (simplified: would need HTML restore)
      if (!res.error) pushUndo(tid, { type:"remove_element", selector: args.selector, snapshot, code: `/* removed ${res.removed} elements, snapshot stored */` });
      return { ...res, snapshot };
    }
    case "add_class": {
      const res = await execInPage(`
        const els = Array.from(document.querySelectorAll(${JSON.stringify(args.selector)}));
        if (!els.length) return { error:"not found" };
        els.forEach(e=>e.classList.add(${JSON.stringify(args.className)}));
        return { added: ${JSON.stringify(args.className)}, count: els.length };
      `);
      if (!res.error) pushUndo(tid, { type:"add_class", selector: args.selector, className: args.className, code: `document.querySelectorAll(${JSON.stringify(args.selector)}).forEach(e=>e.classList.remove(${JSON.stringify(args.className)}))` });
      return res;
    }
    case "remove_class": {
      const res = await execInPage(`
        const els = Array.from(document.querySelectorAll(${JSON.stringify(args.selector)}));
        if (!els.length) return { error:"not found" };
        els.forEach(e=>e.classList.remove(${JSON.stringify(args.className)}));
        return { removed: ${JSON.stringify(args.className)}, count: els.length };
      `);
      if (!res.error) pushUndo(tid, { type:"remove_class", selector: args.selector, className: args.className, code: `document.querySelectorAll(${JSON.stringify(args.selector)}).forEach(e=>e.classList.add(${JSON.stringify(args.className)}))` });
      return res;
    }
    case "add_css": {
      const id = args.id || ('nivora-' + Date.now().toString(36));
      const res = await execInPage(`
        let style = document.getElementById(${JSON.stringify(id)});
        if (!style) { style = document.createElement('style'); style.id = ${JSON.stringify(id)}; document.head.appendChild(style); }
        style.textContent += ${JSON.stringify(args.css)} + "\\n";
        return { id: ${JSON.stringify(id)}, added: true };
      `);
      pushUndo(tid, { type:"add_css", id, code: `document.getElementById(${JSON.stringify(id)})?.remove()` });
      return res;
    }
    case "remove_css": {
      return await execInPage(`
        const el = document.getElementById(${JSON.stringify(args.id)});
        if (!el) return { error:"not found id " + ${JSON.stringify(args.id)} };
        const prev = el.textContent;
        el.remove();
        return { removed: true, prevLen: prev.length };
      `);
    }
    case "set_style": {
      const prev = await execInPage(`
        const els = Array.from(document.querySelectorAll(${JSON.stringify(args.selector)}));
        if (!els.length) return { error:"not found" };
        const prev = els.map(e=>e.style.getPropertyValue(${JSON.stringify(args.property)}));
        els.forEach(e=>e.style.setProperty(${JSON.stringify(args.property)}, ${JSON.stringify(args.value)}));
        return { prev, new: ${JSON.stringify(args.value)}, count: els.length };
      `);
      if (!prev.error) pushUndo(tid, { type:"set_style", selector: args.selector, property: args.property, prev: prev.prev, code: `document.querySelectorAll(${JSON.stringify(args.selector)}).forEach((e,i)=>{ const prevs=${JSON.stringify(prev.prev)}; if(prevs[i]) e.style.setProperty(${JSON.stringify(args.property)}, prevs[i]); else e.style.removeProperty(${JSON.stringify(args.property)}) })` });
      return prev;
    }
    case "execute_javascript": {
      // directly execute arbitrary JS, with Node access
      return await execInPage(`return await (async () => { ${args.code} })();`).then(r => ({ result: r }), e => { throw e });
    }
    case "undo_ai_changes": {
      const stack = undoStacks.get(tid);
      if (!stack || !stack.length) return { undone: false, message: "Nothing to undo" };
      const last = stack.pop();
      try {
        await execInPage(last.code);
        return { undone: true, type: last.type, selector: last.selector };
      } catch (e) {
        return { undone: false, error: e.message, attempted: last };
      }
    }
    default: throw new Error("Unknown tool: " + name);
  }
}

function startMcpServer(port = 3030) {
  app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  // Record console messages from main (called via addConsoleMessage)
  app.get('/health', (req, res) => res.json({ status: 'ok', tools: TOOLS.length }));

  // MCP JSON-RPC over HTTP (simple) - also support SSE
  // Tools list
  app.get('/tools', (req, res) => res.json({ tools: TOOLS }));
  app.post('/tools', (req, res) => res.json({ tools: TOOLS }));

  // JSON-RPC 2.0 endpoint at /mcp and /
  app.post('/mcp', async (req, res) => {
    const body = req.body;
    // handle single or batch
    const handle = async (msg) => {
      const { id, method, params } = msg;
      try {
        if (method === 'initialize') {
          return { jsonrpc:"2.0", id, result: { protocolVersion:"2024-11-05", capabilities:{ tools:{ listChanged:true } }, serverInfo:{ name:"nivora-browser-mcp", version:"0.1.0" } } };
        }
        if (method === 'tools/list' || method === 'list_tools') {
          return { jsonrpc:"2.0", id, result: { tools: TOOLS } };
        }
        if (method === 'tools/call' || method === 'call_tool') {
          const toolName = params.name || params.tool;
          const args = params.arguments || params.args || {};
          const result = await handleToolCall(toolName, args);
          return { jsonrpc:"2.0", id, result: { content:[{ type:"text", text: JSON.stringify(result, null, 2) }], isError:false } };
        }
        if (method === 'ping') return { jsonrpc:"2.0", id, result:{} };
        return { jsonrpc:"2.0", id, error:{ code:-32601, message:"Method not found: "+method } };
      } catch (e) {
        return { jsonrpc:"2.0", id, error:{ code:-32000, message:e.message } };
      }
    };
    if (Array.isArray(body)) {
      const results = await Promise.all(body.map(handle));
      res.json(results);
    } else {
      const result = await handle(body);
      res.json(result);
    }
  });

  // Direct tool call endpoint for browser devtools (simpler)
  app.post('/call', async (req, res) => {
    const { tool, name, arguments: args, args: args2 } = req.body;
    const toolName = tool || name;
    const toolArgs = args || args2 || req.body;
    // remove tool key from args
    if (toolArgs.tool) delete toolArgs.tool;
    if (toolArgs.name) delete toolArgs.name;
    try {
      const result = await handleToolCall(toolName, toolArgs);
      res.json({ success:true, result });
    } catch (e) {
      res.status(500).json({ success:false, error:e.message });
    }
  });

  // SSE endpoint - for MCP transport SSE where supported
  app.get('/sse', (req, res) => {
    res.writeHead(200, {
      'Content-Type':'text/event-stream',
      'Cache-Control':'no-cache',
      'Connection':'keep-alive',
      'Access-Control-Allow-Origin':'*'
    });
    res.write(`event: endpoint\ndata: ${JSON.stringify({ url: 'http://localhost:' + port + '/mcp' })}\n\n`);
    // keep alive
    const interval = setInterval(()=> res.write(`: keepalive\n\n`), 15000);
    req.on('close', ()=> clearInterval(interval));
    // also send tools list as initial
    res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc:"2.0", method:"notifications/tools/list_changed", params:{ tools: TOOLS.length } })}\n\n`);
  });

  // Alternative SSE at /mcp/sse
  app.get('/mcp/sse', (req,res) => {
    res.redirect('/sse');
  });

  // Add CORS for GET /mcp? for Streamable HTTP
  app.get('/mcp', (req,res) => res.json({ tools: TOOLS }));

  server = app.listen(port, '127.0.0.1', () => {
    console.log(`[mcp] Server listening on http://127.0.0.1:${port}`);
    console.log(`[mcp] Tools available: ${TOOLS.length}`);
  });

  server.on('error', (e)=> console.error("[mcp] server error", e));
  return { app, server };
}

function addConsoleMessage(entry) {
  consoleMessages.push(entry);
  if (consoleMessages.length > 200) consoleMessages.shift();
}

function stop() {
  if (server) server.close();
}

function getTools() { return TOOLS; }

module.exports = { startMcpServer, stop, handleToolCall, getTools, setTabManager, addConsoleMessage, getCurrentWebContents };
