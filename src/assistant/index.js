// Assistant entry - combines AI direct to OpenCode + MCP translation
// See panel.js for full UI implementation; this is the core logic module

const { chatCompletions } = require('./ai-client');
const McpClient = require('./mcp-client');

module.exports = { chatCompletions, McpClient };
