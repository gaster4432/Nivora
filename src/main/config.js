/**
 * Nivora — src/main/config.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '../../config/config.json');
const EXAMPLE_PATH = path.join(__dirname, '../../config/config.example.json');

// Default search provider: Google.
const DEFAULT_SEARCH_ENGINE = 'https://www.google.com/search?q=%s';

const DEFAULT_CONFIG = {
  // Assistant: OpenCode SDK. Provider is always `opencode`. No API key, no
  // provider choice, no manual temperature — best effort. Model is a Model.Ref.
  assistant: {
    model: { providerID: 'opencode', id: 'seaglass-alpha-free' }
  },
  // Legacy `ai` kept for backward-compat merging; the SDK path ignores it.
  ai: {},
  // `mcp` retained for backward-compat; no MCP server is started anymore.
  mcp: { url: 'http://localhost:49152', transport: 'sse', timeout: 10000 },
  browser: {
    startupPage: 'nivora://new-tab',
    newTabPage: 'nivora://new-tab',
    homepage: 'nivora://new-tab',
    searchEngine: DEFAULT_SEARCH_ENGINE,
    downloadsPath: ''
  },
  devtools: { autoOpen: false }
};

function resolveFileUrl(p) {
  if (!p) return '';
  if (p.startsWith('file://')) return p;
  if (p.startsWith('http://') || p.startsWith('https://')) return p;
  return 'file://' + path.resolve(p);
}

function ensureConfigDir() {
  try { fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true }); } catch {}
}

function readJsonIfExists(p) {
  try { if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch (e) { console.warn('[config] failed to parse', p, e.message); }
  return null;
}

function loadConfig() {
  let cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));

  const fileCfg = readJsonIfExists(CONFIG_PATH) || readJsonIfExists(EXAMPLE_PATH);
  if (fileCfg) cfg = deepMerge(cfg, fileCfg);

  const b = cfg.browser || (cfg.browser = {});
  const fixNivora = (val, fallback) => {
    if (!val || (typeof val === 'string' && (val.includes('__dirname') || val.startsWith('file://')))) return fallback;
    return val;
  };
  b.startupPage = fixNivora(b.startupPage, 'nivora://new-tab');
  b.newTabPage = fixNivora(b.newTabPage, 'nivora://new-tab');
  b.homepage = fixNivora(b.homepage, 'nivora://new-tab');
  if (!b.searchEngine) b.searchEngine = DEFAULT_SEARCH_ENGINE;
  if (typeof b.startupPage === 'string') b.startupPage = b.startupPage.replace('__dirname', __dirname);
  if (typeof b.newTabPage === 'string') b.newTabPage = b.newTabPage.replace('__dirname', __dirname);

  // normalize assistant model
  if (!cfg.assistant || typeof cfg.assistant !== 'object') cfg.assistant = {};
  if (!cfg.assistant.model) cfg.assistant.model = { providerID: 'opencode', id: 'seaglass-alpha-free' };

  return cfg;
}

function deepMerge(target, source) {
  for (const k of Object.keys(source || {})) {
    const sv = source[k];
    if (sv && typeof sv === 'object' && !Array.isArray(sv)) {
      if (!target[k] || typeof target[k] !== 'object' || Array.isArray(target[k])) target[k] = {};
      deepMerge(target[k], sv);
    } else {
      target[k] = sv;
    }
  }
  return target;
}

/**
 * Save config. MERGES with defaults + any existing file instead of clobbering
 * unspecified keys. (Previously a partial save wiped apiKey, devtools,
 * downloadsPath, mcp.*, etc.)
 */
function saveConfig(cfg) {
  try {
    ensureConfigDir();
    let base = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    const existing = readJsonIfExists(CONFIG_PATH);
    if (existing) base = deepMerge(base, existing);
    const merged = deepMerge(base, cfg || {});
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), 'utf-8');
    return true;
  } catch (e) {
    console.error('[config] save failed', e);
    return false;
  }
}

module.exports = { loadConfig, saveConfig, deepMerge, CONFIG_PATH, DEFAULT_CONFIG, DEFAULT_SEARCH_ENGINE, resolveFileUrl };
