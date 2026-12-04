/**
 * Nivora — src/assistant/index.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
// Assistant core. See:
//   src/assistant/opencode.js  — OpenCode SDK (V2), in-process, provider `opencode`
//   src/assistant/tools.js     — 22 in-process browser tools (no MCP server)
// Panel UI: src/devtools/panel.js (talks to Electron main over IPC).

const opencode = require('./opencode');
const tools = require('./tools');

module.exports = { ...opencode, tools };
