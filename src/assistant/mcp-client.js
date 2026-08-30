/**
 * Nivora — src/assistant/mcp-client.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
// mcp-client.js — translates MCP tools (localhost:3030) to OpenAI function definitions
// Exactly one MCP server, locally, configurable, supports SSE where possible

class McpClient {
  constructor(url = "http://localhost:3030", transport = "sse") {
    this.url = url.replace(/\/$/, '');
    this.transport = transport;
    this.tools = [];
    this.openAiTools = [];
  }

  async discover() {
    try {
      // Try GET /tools
      let res = await fetch(this.url + '/tools');
      if (!res.ok) res = await fetch(this.url + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
      const data = await res.json();
      let raw = data.tools || data.result?.tools || [];
      this.tools = raw;
      this.openAiTools = raw.map(t => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description || '',
          parameters: t.inputSchema || t.input_schema || { type: 'object', properties: {}, required: [] }
        }
      }));
      return this.openAiTools;
    } catch (e) {
      this.tools = [];
      this.openAiTools = [];
      throw e;
    }
  }

  async call(toolName, args) {
    // Prefer POST /call
    let res = await fetch(this.url + '/call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tool: toolName, arguments: args }) });
    if (!res.ok) {
      // fallback JSON-RPC
      res = await fetch(this.url + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name: toolName, arguments: args } }) });
      const data = await res.json();
      if (data.result?.content?.[0]?.text) {
        try { return JSON.parse(data.result.content[0].text); } catch { return data.result.content[0].text; }
      }
      return data.result;
    }
    const data = await res.json();
    return data.success ? data.result : data;
  }
}

module.exports = McpClient;
