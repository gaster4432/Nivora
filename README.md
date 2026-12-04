# Nivora

> **Experimental Electron browser** — Chromium + unrestricted Node.js + AI DevTools Assistant.
> Built by [Gaster 4432](https://github.com/gaster4432) — Copyright © 2026 Gaster 4432 · MIT License

[![npm version](https://img.shields.io/npm/v/nivora?style=flat-square)](https://www.npmjs.com/package/nivora)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![GitHub](https://img.shields.io/badge/GitHub-gaster4432%2FNivora-black?style=flat-square&logo=github)](https://github.com/gaster4432/Nivora)
[![Electron](https://img.shields.io/badge/Electron-33-blue?style=flat-square&logo=electron)](https://electronjs.org)

Nivora deliberately combines **Chromium + Node.js** without sandbox restrictions. Pages run with `nodeIntegration: true` + `contextIsolation: false` + `sandbox: false`, so `require('fs')`, `require('child_process')`, `require('electron')`, `process.versions` all work *inside the page console*. Stock DevTools are untouched — we **add** an **Assistant** panel that uses the **OpenCode SDK** (`@opencode/sdk`, in-process) and controls the page via **22 in-process browser tools**.

```
Page console:  require('fs').readdirSync('.')         // works
               require('child_process').execSync('echo hi') // works
               process.versions.electron                  // works
Assistant:     "Make the selected button blue" → inspects $0 → set_style → done
```

---

## ✨ Features

- **Chrome-like browser** — tabs (WebContentsView), address bar, back/forward, reload, home, bookmarks bar, history, downloads, context menu, `nivora://new-tab`
- **Deliberately unrestricted** — Node available in every page; **no sandbox** (experimental; most sites still work like Chrome)
- **Nivora Assistant (DevTools panel)** — chat assistant, **OpenCode SDK in-process**, streaming, reasoning display, **22 in-process browser tools**, Undo
- **No MCP server** — browser tools are dispatched **in process**; no localhost socket, no CORS surface. (`src/assistant/tools.js`)
- **OpenCode provider only** — provider `opencode`; **no API key, no provider choice, no model-by-ID entry, no manual temperature**; best-effort settings
- **Model dropdown** — populated live from the SDK (`model.list`), filtered to `opencode/*`, **default `opencode/seaglass-alpha-free` (Seaglass Alpha)**, includes any extra `opencode/*` models you add in OpenCode; **per-model settings + reasoning-effort variants**, generated from `Model.Info`
- **`opencode models`** — `opencode models` lists models; only `opencode/*` are used. Requires OpenCode (`opencode` CLI / `@opencode/sdk`) + `opencode auth` where needed
- **Google default search** — `https://www.google.com/search?q=%s` (address bar, new tab, context menu)
- **Import `cookies.txt`** — Netscape format (Chrome/Firefox export); applied to the profile, persisted; restores sign-ins (⋮ → Import cookies.txt / Settings)
- **Import bookmarks** (JSON) · bookmarks bar · history
- **`nivora://` protocol** — dark new-tab, no flashbang
- **Installers** — `electron-builder` NSIS (Windows), AppImage/deb (Linux), DMG (macOS); robust `postinstall` Electron repair

## 📦 Install

### From npm

```bash
npx nivora
# or
npm install -g nivora && nivora
nivora --help
nivora --version
```

### From source

```bash
git clone https://github.com/gaster4432/Nivora.git
cd Nivora
npm install            # runs scripts/fix-electron.js to verify/repair Electron
npm start              # launch browser
npm run dev            # with --enable-logging
npm test               # node:test
npm run lint           # node --check
npm run build          # → dist/ installer (electron-builder)
```

Requires **Node LTS (18/20/22)**. **A supported Node + working network for the first `npm install`.** If Electron says "Electron failed to install correctly", run `npm rebuild electron` or `node scripts/fix-electron.js` (it re-extracts the cached zip + writes `path.txt`). See note on `extract-zip`. **OpenCode** must be available for the Assistant (`opencode auth`, `opencode models`, provider `opencode`).

**Windows PowerShell:** use `npm.cmd` if `npm` is blocked by execution policy.

## ⚙️ Configuration

`config/config.json` (shipped defaults; safe to commit — no API key; `config.example.json` provided):

```json
{
  "assistant": { "model": { "providerID": "opencode", "id": "seaglass-alpha-free" } },
  "browser": {
    "startupPage": "nivora://new-tab",
    "newTabPage": "nivora://new-tab",
    "homepage": "nivora://new-tab",
    "searchEngine": "https://www.google.com/search?q=%s",
    "downloadsPath": ""
  },
  "devtools": { "autoOpen": false }
}
```

Settings UI (⋮ → Settings) edits browser/search/startup/downloads + imports `cookies.txt`; **saving merges, never clobbers unspecified keys.** **Model + model settings + reasoning effort are in the Assistant panel**, not browser Settings. There is no provider/baseURL/apiKey/temperature to configure. Legacy `ai`/`mcp` keys are ignored if present.

## 🧠 Assistant — how it works

1. **User** asks in the Assistant DevTools panel (e.g. “Make this blue” with a button selected as `$0`)
2. **Panel** sends user text + current context (URL/title/`$0`) to Electron main over IPC
3. **Main** embeds OpenCode in-process via `@opencode/sdk` `OpenCode.create()`; provider `opencode`; `session.switchModel({providerID,id,variant})`; `session.prompt`; `session.wait`; `events.subscribe`
4. **22 browser tools** are registered as in-process OpenCode tools (`@opencode/plugin` `ctx.tool.transform`); `execute` calls `handleToolCall(...)` directly in the main process. No MCP, no HTTP loopback, no separate process
5. **Streaming** — OpenCode events forwarded to the panel; reasoning + answer rendered
6. **Undo** — per-tab inverse stacks (`undo_ai_changes`, max 50); `set_text`, `set_attribute`, `remove_attribute`, `insert_element`, `remove_element`, `add_class`, `remove_class`, `add_css`, `set_style` push correct inverses

### Browser tools (22)

`get_page_info`, `query_selector`, `inspect_element`, `get_element_text`, `get_attributes`, `get_computed_style`, `get_page_html`, `get_console_messages`, `get_selected_element`, `set_text`, `set_attribute`, `remove_attribute`, `create_element`, `insert_element`, `remove_element`, `add_class`, `remove_class`, `add_css`, `remove_css`, `set_style`, `execute_javascript`, `undo_ai_changes`.

**`execute_javascript` has full Node.js access.** Reload makes temporary page edits disappear.

### Models

- Provider fixed to **`opencode`**. Only models the SDK reports (`model.list`) under `opencode`, `enabled`, not `deprecated`.
- **Default `opencode/seaglass-alpha-free`.** Pick any `opencode/*` from the **model dropdown**; **user-added `opencode/*` models in OpenCode work automatically.**
- **Reasoning effort + all model settings**: `Model.Ref.variant`, `Model.Info.variants[]`, `Model.Info.capabilities`, `Model.Info.limit`, `Model.Info.settings`, per-model `options`, generated per model; raw-JSON passthrough. Best effort; unset = provider default; no forced temperature.
- See OpenCode V2 docs `/build/sdk`, `/build/client`, `/api`; `@opencode/sdk@2.4.4`, `@opencode/plugin@2.4.4`.

## 🍪 Importing cookies.txt

Netscape `cookies.txt` (Chrome/Firefox “Export Cookies” extensions). `domain TRUE/FALSE path secure TRUE/FALSE expires name value`, `#` comments, `#HttpOnly_`, `expires=0`→session. Applied to `session.defaultSession`, `cookies.flushStore()`, reload to apply. **Secrets are read from disk only, never logged or sent anywhere.** All tabs share one session. **With `nodeIntegration`, pages can read cookies** — do not use for untrusted browsing. `cookies.txt` should not be committed.

## 🔒 Security note

**Intentionally insecure by design.** `ELECTRON_DISABLE_SECURITY_WARNINGS=true`, pages can `require('fs')`, `require('child_process')`, `require('electron').ipcRenderer`, read cookies, `nodeIntegration:true`, `contextIsolation:false`, `sandbox:false`, `webviewTag:true`. **No MCP server** removes the old unauthenticated localhost tool surface, but Node-in-every-page remains. **Do not use as daily driver for untrusted browsing. Use a profile/VM.** Cookie import + no sandbox = secrets readable by pages.

## 📁 Project layout

```
Nivora/
├── assets/icon.png
├── bin/nivora.js            # npm bin — `nivora` CLI
├── scripts/fix-electron.js  # robust Electron install repair (postinstall)
├── config/{config.json,config.example.json}
├── src/
│   ├── main/{main.js,tabs.js,config.js,history.js,bookmarks.js,cookies.js}
│   ├── browser/{index.html,renderer.js,styles.css,newtab.html}
│   ├── preload/{preload.js,browser-preload.js}
│   ├── assistant/{opencode.js,tools.js,index.js}     # OpenCode SDK + 22 in-process tools (no MCP)
│   └── devtools/{manifest.json,devtools.html,devtools.js,panel.html,panel.js,panel.css,background.js}
├── test/                     # node:test
├── package.json
├── LICENSE / NOTICE / CHANGELOG.md
└── README.md
```

## 📄 License & copyright

**Copyright © 2026 Gaster 4432. All rights reserved.** MIT — see [LICENSE](LICENSE), [NOTICE](NOTICE). Keep copyright headers + LICENSE. Third-party licenses remain with authors.

## 🤝 Contributing

PRs welcome. See [CONTRIBUTING.md](.github/CONTRIBUTING.md) + [CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md). Keep unrestricted-Node experiment intact. No secrets in PRs; `cookies.txt` ignored.

---

<p align="center"><i>Built with frustration and love for the open web by <b>Gaster 4432</b></i></p>
