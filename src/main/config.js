/**
 * Nivora — src/main/config.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '../../config/config.json');
const EXAMPLE_PATH = path.join(__dirname, '../../config/config.example.json');

const DEFAULT_CONFIG = {
  ai: {
    baseUrl: "https://opencode.ai/zen/v1",
    apiKey: "",
    model: "big-pickle",
    temperature: 0.7,
    maxTokens: 4096,
    reasoning: { enabled: true, display: true }
  },
  mcp: {
    url: "http://localhost:3030",
    transport: "sse",
    timeout: 10000
  },
  browser: {
    startupPage: "nivora://new-tab",
    newTabPage: "nivora://new-tab",
    homepage: "nivora://new-tab",
    searchEngine: "https://duckduckgo.com/?q=%s",
    downloadsPath: ""
  },
  devtools: { autoOpen: false }
};

function resolveFileUrl(p) {
  if (!p) return "";
  if (p.startsWith("file://")) return p;
  if (p.startsWith("http://") || p.startsWith("https://")) return p;
  // treat as file path relative to project
  return "file://" + path.resolve(p);
}

function ensureConfigDir() {
  try { fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true }); } catch {}
}

function loadConfig() {
  let cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
      const fileCfg = JSON.parse(raw);
      cfg = deepMerge(cfg, fileCfg);
    } else if (fs.existsSync(EXAMPLE_PATH)) {
      // fallback to example when shipped config was removed or fresh npm install without config.json
      const raw = fs.readFileSync(EXAMPLE_PATH, 'utf-8');
      const fileCfg = JSON.parse(raw);
      cfg = deepMerge(cfg, fileCfg);
    }
  } catch (e) {
    console.warn("[config] failed to load config.json", e);
  }

  // handle nivora:// protocol - keep as is, no file resolution needed
  // resolve startup/newTab defaults to nivora://new-tab if empty or legacy file://
  if (!cfg.browser.startupPage || cfg.browser.startupPage.includes('__dirname') || cfg.browser.startupPage.startsWith('file://')) {
    cfg.browser.startupPage = 'nivora://new-tab';
  }
  if (!cfg.browser.newTabPage || cfg.browser.newTabPage.includes('__dirname') || cfg.browser.newTabPage.startsWith('file://')) {
    cfg.browser.newTabPage = 'nivora://new-tab';
  }
  if (!cfg.browser.homepage || cfg.browser.homepage.includes('__dirname') || cfg.browser.homepage.startsWith('file://')) {
    cfg.browser.homepage = 'nivora://new-tab';
  }
  // also handle legacy __dirname placeholder for other fields (just in case)
  cfg.browser.startupPage = cfg.browser.startupPage.replace("__dirname", __dirname);
  cfg.browser.newTabPage = cfg.browser.newTabPage.replace("__dirname", __dirname);

  return cfg;
}

function deepMerge(target, source) {
  for (const k of Object.keys(source)) {
    if (source[k] && typeof source[k] === 'object' && !Array.isArray(source[k])) {
      if (!target[k]) target[k] = {};
      deepMerge(target[k], source[k]);
    } else {
      target[k] = source[k];
    }
  }
  return target;
}

function saveConfig(cfg) {
  try {
    ensureConfigDir();
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf-8');
    return true;
  } catch (e) {
    console.error("[config] save failed", e);
    return false;
  }
}

module.exports = { loadConfig, saveConfig, CONFIG_PATH, DEFAULT_CONFIG };
