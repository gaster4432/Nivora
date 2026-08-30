# Nivora

> **Experimental Electron browser** — Chromium + unrestricted Node.js + AI DevTools Assistant.
> Built by [Gaster 4432](https://github.com/gaster4432) — Copyright © 2026 Gaster 4432 · MIT License

[![npm version](https://img.shields.io/npm/v/nivora?style=flat-square)](https://www.npmjs.com/package/nivora)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![GitHub](https://img.shields.io/badge/GitHub-gaster4432%2FNivora-black?style=flat-square&logo=github)](https://github.com/gaster4432/Nivora)
[![Electron](https://img.shields.io/badge/Electron-33-blue?style=flat-square&logo=electron)](https://electronjs.org)

Nivora deliberately combines **Chromium + Node.js** without sandbox restrictions. Pages run with `nodeIntegration: true` + `contextIsolation: false`, so `require('fs')`, `require('child_process')`, `process.versions` all work *inside the page console*. Stock DevTools are untouched — we **add** an **Assistant** panel that talks directly to OpenCode Zen and controls the page via a local MCP server.

```
Page console:  require('fs').readdirSync('.')         // works
               require('child_process').execSync('echo hi') // works
               process.versions.electron                  // works
Assistant:     "Make the selected button blue" → inspects $0 → set_style → done
```

---

## ✨ Features

- **Chrome-like browser** — tabs (WebContentsView), address bar, back/forward, reload, home, bookmarks bar, history, downloads, context menu, `nivora://new-tab`
- **Deliberately unrestricted** — Node available in every page (experimental; most sites still work like Chrome)
- **Nivora Assistant (DevTools panel)** — chat assistant with SSE streaming, reasoning display, tool-call loop (6 turns), Undo
- **MCP server** — 21 browser tools on `http://127.0.0.1:<port>` (default 49152 / 3030) over Express + CORS + SSE (`/tools`, `/call`, `/mcp`, `/sse`)
- **Direct AI** — Assistant does HTTPS straight to `https://opencode.ai/inference/openai/v1/chat/completions` (model `laguna-s-2.1-free` / `ling-3.0-flash-fin-free`), free tier no key needed — MCP stays local for page control only
- **nivora:// protocol** — dark new-tab page without flashbang, handled via `protocol.handle`
- **Installers** — `electron-builder` NSIS (Windows), AppImage/deb (Linux), DMG (macOS)

## 📦 Install

### From npm (ready for registry)

```bash
# run instantly without cloning
npx nivora
# or install globally
npm install -g nivora
nivora
nivora --help
nivora --version
```

### From source

```bash
git clone https://github.com/gaster4432/Nivora.git
cd Nivora
npm install
npm start          # launch browser
npm run dev        # with --enable-logging
npm run build      # → dist/ installer (electron-builder)
npm run pack       # unpacked dir
```

Requires **Node ≥18**. Tested on Windows x64 (primary), Linux, macOS.

## ⚙️ Configuration

`config/config.json` (shipped with working defaults — no API key needed; safe to commit since `apiKey` is empty by default):

```json
{
  "ai": {
    "baseUrl": "https://opencode.ai/inference/openai/v1",
    "model": "laguna-s-2.1-free",
    "apiKey": "",
    "temperature": 0.1,
    "maxTokens": 4096,
    "reasoning": { "enabled": true, "display": true }
  },
  "mcp": {
    "url": "http://localhost:49152",
    "transport": "sse",
    "timeout": 10000
  },
  "browser": {
    "startupPage": "nivora://new-tab",
    "newTabPage": "nivora://new-tab",
    "homepage": "nivora://new-tab",
    "searchEngine": "https://duckduckgo.com/?q=%s",
    "downloadsPath": ""
  },
  "devtools": { "autoOpen": false }
}
```

Settings UI (⋮ → Settings) edits this file and persists via `src/main/config.js`. MCP port is derived from `mcp.url` (default `49152`), AI is always direct HTTPS.

## 🧠 Assistant — how it works

1. **User** asks in the Assistant DevTools panel (e.g. “Make this blue” with a button selected as `$0` in Elements)
2. **Assistant** (panel.js) builds OpenAI-compatible messages + system prompt + live tab context (URL/title/$0 HTML) → `POST https://opencode.ai/inference/openai/v1/chat/completions` with `stream:true`, `tools: <MCP translated>` + `extra_body.chat_template_kwargs.enable_thinking`
3. **Model** streams back `content` + `reasoning_content` + `tool_calls` (accumulated by index)
4. **Panel** executes each tool via `POST http://localhost:49152/call` (or `/mcp` JSON-RPC fallback), appends `role: tool` results, and loops (max 6 turns)
5. **Undo** pops `undoStacks` per tab (`set_text`, `set_style`, `add_css`, etc. push inverse JS)

MCP tools (21): `get_page_info`, `query_selector`, `inspect_element`, `get_element_text`, `get_attributes`, `get_computed_style`, `get_page_html`, `get_console_messages`, `get_selected_element`, `set_text`, `set_attribute`, `remove_attribute`, `create_element`, `insert_element`, `remove_element`, `add_class`, `remove_class`, `add_css`, `remove_css`, `set_style`, `execute_javascript` (full Node!), `undo_ai_changes`.

Reload → all AI changes disappear (temporary DevTools-style).

## 🔒 Security note

This browser is **intentionally insecure by design** for experimentation. `ELECTRON_DISABLE_SECURITY_WARNINGS=true`, pages can `require('fs')` and `child_process`. Do **not** use as daily driver for untrusted browsing. Use a profile/VM if you test arbitrary sites.

## 📁 Project layout

```
Nivora/
├── assets/icon.png
├── bin/nivora.js            # npm bin — `nivora` CLI
├── config/config.json       # shipped defaults (apiKey "" — safe to publish)
├── src/
│   ├── main/{main.js,tabs.js,config.js,history.js,bookmarks.js}
│   ├── browser/{index.html,renderer.js,styles.css,newtab.html}
│   ├── preload/{preload.js,browser-preload.js}
│   ├── assistant/{ai-client.js,mcp-client.js,index.js}
│   ├── devtools/{manifest.json,devtools.html,devtools.js,panel.html,panel.js,panel.css,background.js}
│   └── mcp/server.js        # Express MCP server
├── package.json             # by Gaster 4432 — npm publish ready
├── LICENSE                  # MIT © 2026 Gaster 4432
├── NOTICE
├── CHANGELOG.md
└── README.md
```

## 🚀 Publishing to npm (for maintainer Gaster 4432)

```bash
npm login
npm run build   # optional — verify electron-builder
npm pack --dry-run   # inspect tarball (respects `files`)
npm publish --access public   # `name: nivora` is available (2026-08-29 checked: 404)
# bump version after: npm version patch && npm publish
```

`package.json` includes `repository`, `homepage`, `bugs`, `keywords`, `engines`, `os`, `files`, `publishConfig.access=public`, `bin.nivora`, `author: Gaster 4432`, `build.copyright: © 2026 Gaster 4432`. `files` whitelists `src/`, `config/`, `assets/`, `bin/`, `README.md`, `LICENSE`, `NOTICE`, `CHANGELOG.md` — so `node_modules`/`dist`/logs never publish. GitHub detects the MIT license via `LICENSE` at repo root.

## 📄 License & copyright

**Copyright © 2026 Gaster 4432. All rights reserved.**

Licensed under the **MIT License** — see [LICENSE](LICENSE) and [NOTICE](NOTICE). Every source file carries a `Copyright (c) 2026 Gaster 4432` header for GitHub/registry attribution. Ownership is **Gaster 4432** (`gaster4432` / `archlinuxkid99@gmail.com`). Third-party licenses (Electron, Express, etc.) remain with their authors — see NOTICE.

If you fork or redistribute, keep the copyright headers and LICENSE.

## 🤝 Contributing

PRs welcome! See [CONTRIBUTING.md](.github/CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md). Please keep the unrestricted-Node experiment intact or discuss first.

---

<p align="center"><i>Built with frustration and love for the open web by <b>Gaster 4432</b></i></p>
