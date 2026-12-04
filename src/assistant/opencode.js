/**
 * Nivora — src/assistant/opencode.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 *
 * OpenCode SDK (V2) integration.
 *
 * Replaces the old raw HTTPS calls to https://opencode.ai/.../chat/completions.
 * We embed OpenCode in-process via `@opencode/sdk` (`OpenCode.create()`, no HTTP
 * listener) and register Nivora's 22 browser tools as in-process OpenCode
 * tools via `@opencode/plugin`. No provider choice, no API key, no model-by-ID
 * entry, no manual temperature — best-effort defaults; provider is always
 * `opencode`; only `opencode/*` models; default `opencode/seaglass-alpha-free`.
 */

const { TOOLS, handleToolCall } = require('./tools');

// --- Constants ---------------------------------------------------------------
const PROVIDER_ID = 'opencode';
const DEFAULT_MODEL_ID = 'seaglass-alpha-free';
const DEFAULT_MODEL = { providerID: PROVIDER_ID, id: DEFAULT_MODEL_ID };

// --- Singleton host ----------------------------------------------------------
let hostPromise = null;
let host = null;
let eventController = null;
let currentModelOptions = {};   // per-model overrides applied best-effort per request

function setCurrentModelOptions(opts) { currentModelOptions = opts || {}; }

// Best-effort apply per-model settings (reasoning effort handled via Model.Ref.variant;
// temperature/maxTokens/any extras applied per request when OpenCode supports them).
function applyOptionsToEvent(event) {
  try {
    if (!event || !event.options) return;
    const o = currentModelOptions;
    const set = (k, v) => { if (v !== undefined && v !== null && v !== '') event.options[k] = v; };
    set('temperature', o.temperature);
    set('maxTokens', o.maxTokens);
    set('reasoningEffort', o.variant || o.reasoningEffort);
    // raw advanced JSON passthrough
    if (o.extra && typeof o.extra === 'object') { for (const [k, v] of Object.entries(o.extra)) set(k, v); }
  } catch {}
}

async function makeBrowserPlugin() {
  const { Plugin } = await import('@opencode/plugin');
  return Plugin.define({
    id: 'nivora-browser',
    async setup(ctx) {
      try {
        await ctx.tool.transform((editor) => {
          for (const t of TOOLS) {
            editor.add({
              name: t.name,
              description: t.description || '',
              input: t.inputSchema || { type: 'object', properties: {}, required: [] },
              options: {},
              async execute(input) {
                const out = await handleToolCall(t.name, input || {}, null);
                return { content: typeof out === 'string' ? out : safeStringify(out) };
              }
            });
          }
        });
        // best-effort per-request model options (reasoning effort via variant + extras)
        try { await ctx.session.hook('context', (event) => applyOptionsToEvent(event)); } catch (e) { console.warn('[nivora] context hook failed:', e && e.message ? e.message : e); }
      } catch (e) {
        console.warn('[nivora] in-process tool registration failed:', e && e.message ? e.message : e);
      }
    }
  });
}

async function getHost(options = {}) {
  if (hostPromise) return hostPromise;
  hostPromise = (async () => {
    const { OpenCode } = await import('@opencode/sdk');
    const plugins = [];
    try { plugins.push(await makeBrowserPlugin()); }
    catch (e) { console.warn('[nivora] could not build browser plugin:', e && e.message ? e.message : e); }
    host = await OpenCode.create({ plugins, ...options });
    return host;
  })().catch((e) => { hostPromise = null; throw e; });
  return hostPromise;
}

async function closeHost() {
  try { if (eventController) eventController.abort(); } catch {}
  eventController = null;
  try { if (host && typeof host.close === 'function') await host.close(); } catch {}
  host = null; hostPromise = null;
}

// --- Helpers -----------------------------------------------------------------
function safeStringify(v) {
  try { return JSON.stringify(v, null, 2); } catch { return String(v); }
}

function modelListFrom(res) {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  if (Array.isArray(res.data)) return res.data;
  if (res.data && Array.isArray(res.data.data)) return res.data.data;
  if (Array.isArray(res.models)) return res.models;
  if (res.data && Array.isArray(res.data.models)) return res.data.models;
  return [];
}

function providerIdOf(m) { return m.providerID || m.providerId || m.provider || ''; }
function modelIdOf(m) { return m.id || m.modelID || m.modelId || ''; }

// --- Public API --------------------------------------------------------------

/**
 * List models exactly as the SDK reports them, filtered to provider "opencode"
 * (only models that come with OpenCode), enabled, not deprecated. Nothing is
 * hardcoded; user-added `opencode/*` models appear automatically.
 */
async function listModels() {
  let models = [];

  // 1) `@opencode/client` connected to a LOCAL OPENCODE SERVER.
  //    `Service.ensure()` discovers an existing OpenCode service or STARTS one
  //    (`opencode serve --service`) — this gives the full provider/model list
  //    incl. every free `opencode/*` model and `opencode/*` models the user
  //    added in OpenCode. No quota needed just to LIST models.
  try {
    const { OpenCode } = await import('@opencode/client');
    const { Service } = await import('@opencode/client/service');
    const ep = await Service.ensure();
    const client = OpenCode.make({ baseUrl: ep.url, headers: Service.headers(ep) });
    const res = await client.model.list({});
    models = modelListFrom(res);
  } catch {}

  // 2) embedded @opencode/sdk (in-process host)
  if (!models.length) {
    try { const oc = await getHost(); const res = await oc.model.list({}); models = modelListFrom(res); } catch {}
  }

  // 3) `opencode models` CLI (provider/model lines)
  if (!models.length) {
    try {
      const { execFileSync } = require('child_process');
      const out = execFileSync(process.platform === 'win32' ? 'opencode.cmd' : 'opencode', ['models'], { encoding: 'utf-8', windowsHide: true });
      models = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(line => {
        const [providerID, ...rest] = line.split('/');
        return { providerID, id: rest.join('/'), modelID: rest.join('/'), name: rest.join('/'), capabilities: { tools: true }, variants: [], enabled: true, status: 'active' };
      });
    } catch {}
  }

  const filtered = models.filter((m) => {
    if (providerIdOf(m) !== PROVIDER_ID) return false;        // only `opencode/*` (models that come with OpenCode)
    if (m.enabled === false) return false;
    if (m.status === 'deprecated') return false;
    return !!modelIdOf(m);
  });

  // Sort, default model first, then alphabetical.
  filtered.sort((a, b) => {
    const am = modelIdOf(a) === DEFAULT_MODEL_ID ? -1 : 0;
    const bm = modelIdOf(b) === DEFAULT_MODEL_ID ? -1 : 0;
    if (am !== bm) return am - bm;
    return (a.name || modelIdOf(a)).localeCompare(b.name || modelIdOf(b));
  });

  return filtered.map(shapeModel);
}

/** Shape a model for the UI, exposing every setting + variants (reasoning effort, etc.). */
function shapeModel(m) {
  return {
    providerID: providerIdOf(m),
    id: modelIdOf(m),
    modelID: m.modelID || m.modelId || modelIdOf(m),
    ref: { providerID: providerIdOf(m) || PROVIDER_ID, id: modelIdOf(m) },
    name: m.name || modelIdOf(m),
    family: m.family || '',
    type: m.type || 'chat',
    status: m.status || 'active',
    enabled: m.enabled !== false,
    capabilities: m.capabilities || {},
    variants: (Array.isArray(m.variants) ? m.variants : []).map(v => ({ ...v, settings: stripSecrets(v.settings || {}) })),   // reasoning-effort-style variants
    settings: stripSecrets(m.settings || {}),
    limit: m.limit || {},
    cost: m.cost || [],
    // keep raw so the UI can render *all* model settings generically, minus secrets
    raw: stripSecrets(m)
  };
}

// Never forward credentials to the renderer.
const SECRET_KEYS = /^(api[-_]?key|key|secret|token|password|auth|authorization)$/i;
function stripSecrets(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(stripSecrets);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SECRET_KEYS.test(k)) continue;
    out[k] = stripSecrets(v);
  }
  return out;
}

function getDefaultModel() { return { ...DEFAULT_MODEL }; }

async function getDefaultModelFromHost() {
  try {
    const oc = await getHost();
    const res = await oc.model.default({}).catch(() => null);
    const m = modelListFrom(res)[0] || (res && res.data ? res.data : null);
    if (m && providerIdOf(m) === PROVIDER_ID) return { providerID: PROVIDER_ID, id: modelIdOf(m) };
  } catch {}
  return { ...DEFAULT_MODEL };
}

async function getProviders() {
  try {
    const oc = await getHost();
    const res = await oc.provider.list({}).catch(() => null);
    return modelListFrom(res);
  } catch { return []; }
}

/**
 * Send a user message. Provider fixed to `opencode`. `model` is a Model.Ref
 * `{providerID, id, variant?}`; omitted → best effort / host default; falls back
 * to `opencode/seaglass-alpha-free`. `variant` carries reasoning-effort-style
 * selection. Extra model `options` are best-effort passthrough.
 */
async function sendMessage(opts = {}) {
  const { text, model, sessionID, directory, options } = opts;
  const oc = await getHost();

  let sid = sessionID || null;
  if (!sid) {
    const created = await oc.sessions.create({ location: { directory: directory || process.cwd() } });
    sid = created && (created.id || created.sessionID);
  }

  const modelRef = normalizeModelRef(model);
  if (modelRef) {
    try { await oc.session.switchModel({ sessionID: sid, model: modelRef }); }
    catch (e) { console.warn('[nivora] switchModel failed:', e && e.message ? e.message : e); }
  }

  // Best-effort extra model options (reasoning effort + any advertised settings).
  // Unset → provider default; no forced temperature.
  setCurrentModelOptions(options);

  await oc.sessions.prompt({ sessionID: sid, text: String(text ?? '') });

  // Wait for the agent to finish, then read back the last assistant message.
  try { await oc.experimental?.session?.wait?.({ sessionID: sid }); } catch {}

  let reply = '';
  try {
    const msgs = await oc.message.list({ sessionID: sid, order: 'desc', limit: 8 });   // `message` group, NOT session.message
    reply = extractAssistantText(msgs);
  } catch {}

  return { sessionID: sid, reply, model: modelRef || getDefaultModel() };
}

function normalizeModelRef(model) {
  if (!model) return null;
  if (typeof model === 'string') {
    // accept "provider/model" or bare id
    if (model.includes('/')) { const [providerID, ...rest] = model.split('/'); return { providerID, id: rest.join('/') }; }
    return { providerID: PROVIDER_ID, id: model };
  }
  const providerID = model.providerID || model.providerId || PROVIDER_ID;
  const id = model.id || model.modelID || model.modelId || DEFAULT_MODEL_ID;
  const ref = { providerID, id };
  if (model.variant) ref.variant = model.variant;             // reasoning-effort variant
  return ref;
}

function extractAssistantText(msgs) {
  const list = modelListFrom(msgs);
  // SessionMessagesResponse may be {messages:[...]} etc.
  const arr = list.length ? list : (msgs && Array.isArray(msgs.messages) ? msgs.messages : []);
  for (const m of arr) {
    const role = m.role || m.type || (m.info && m.info.role) || (m.info && m.info.type);
    if (role && !String(role).includes('assistant') && role !== 'assistant') {
      // `type:'assistant'` in V2; skip non-assistant
      if (String(role) !== 'assistant') continue;
    }
    const text = messageText(m);
    if (text) return text;
  }
  return '';
}

function messageText(m) {
  if (!m) return '';
  if (typeof m.content === 'string' && m.content.trim()) return m.content;
  if (typeof m.text === 'string' && m.text.trim()) return m.text;
  const parts = m.parts || m.content || [];
  if (Array.isArray(parts)) {
    return parts.map(p => (typeof p === 'string' ? p : (p && (p.text || p.content || '')) || '')).join('').trim();
  }
  return '';
}

/** Subscribe to the OpenCode event stream; forward every event to `forward`. */
async function subscribeEvents(forward) {
  const oc = await getHost();
  const controller = new AbortController();
  eventController = controller;
  (async () => {
    try {
      const stream = oc.events.subscribe ? oc.events.subscribe({ signal: controller.signal }) : oc.event.subscribe({ signal: controller.signal });
      for await (const ev of stream) { try { forward(ev); } catch {} }
    } catch (e) { /* stream ended / cancelled */ }
  })();
  return controller;
}

async function stopEvents() { try { if (eventController) eventController.abort(); } catch {} eventController = null; }

module.exports = {
  PROVIDER_ID,
  DEFAULT_MODEL_ID,
  DEFAULT_MODEL,
  getHost,
  closeHost,
  listModels,
  shapeModel,
  getDefaultModel,
  getDefaultModelFromHost,
  getProviders,
  sendMessage,
  setCurrentModelOptions,
  normalizeModelRef,
  subscribeEvents,
  stopEvents,
  TOOLS,
  handleToolCall
};
