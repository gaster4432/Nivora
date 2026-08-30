# Changelog

All notable changes to Nivora will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
