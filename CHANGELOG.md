# Changelog

All notable changes to Nivora will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- **OpenCode SDK**: Assistant uses `@opencode/sdk` (V2) in-process; no raw openai-compatible endpoint; no API key/provider/baseURL; no manual temperature
- **Provider `opencode` only**; model dropdown from `model.list`, filtered `opencode/*`; **default `opencode/seaglass-alpha-free`**; dynamic per-model settings + reasoning-effort variants; user-added `opencode/*` models
- **No MCP server**: 22 browser tools dispatched in-process; removed `express`/`cors`; `src/mcp` -> `src/assistant/tools.js`
- **Default search provider: Google** (`https://www.google.com/search?q=%s`)
- Settings save merges instead of clobbering; removed locked provider/model/temperature UI

### Added
- **Import `cookies.txt`** (Netscape) into the Electron session; persisted; `#HttpOnly_`; restore sign-ins
- Real **bookmarks import** (JSON); per-tab undo correctness; `scripts/fix-electron.js` robust Electron install repair (`postinstall`)
- `node:test` suite (`npm test`); real `npm run lint`; `npm test` replaces broken `test:mcp`

### Fixed
- `query_selector` in-page code injection via `limit`; undo for `remove_element`/`insert_element`; `add_class`/`remove_class` over-undo; per-tab undo `tid`
- `will-download` `removeAllListeners` cross-tab wipe; `will-download` once per session
- favicon/`data-id` XSS; `api.invoke` `tab:stop`; `ELECTRON_DISABLE_SECURITY_WARNINGS` timing; `normalizeUrl` `localhost:port`; `bookmarks.add` id override; `tab:duplicate`/`tab:close` returns; history filtering; stale About/model/port text

### Removed
- `express`, `cors`; `src/mcp/server.js`; raw `opencode.ai/.../chat/completions`; `laguna-s-2.1-free`/`ling-3.0-flash-fin-free`/`big-pickle` hardcodes; locked provider/model/MCP-URL UI; `npm run test:mcp` (missing file)

## [0.1.0] - 2026-08-29

### Added
- Initial release by **Gaster 4432**
- Experimental Electron browser with `nodeIntegration: true`, `contextIsolation: false`
- Chrome-like tabs (WebContentsView), nivora:// new-tab, history, bookmarks, downloads, context menu
- MCP server (Express) on `127.0.0.1` with 20+ browser tools + SSE
- Nivora Assistant DevTools panel — direct HTTPS to `https://opencode.ai/inference/openai/v1` (model `laguna-s-2.1-free` / `ling-3.0-flash-fin-free`)
- Config via `config/config.json`, nivora:// protocol, electron-builder NSIS target

### Legal
- Licensed under MIT — Copyright (c) 2026 Gaster 4432

[0.1.0]: https://github.com/gaster4432/Nivora/releases/tag/v0.1.0
