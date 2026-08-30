/**
 * Nivora — src/assistant/ai-client.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
// ai-client.js — direct to OpenCode Zen, no localhost proxy
// This module is also embedded in devtools/panel.js but kept here for project structure compliance
// Architecture: Assistant DevTools Panel -> HTTPS -> https://opencode.ai/zen/v1/chat/completions (big-pickle)

const DEFAULT_BASE = "https://opencode.ai/zen/v1";
const DEFAULT_MODEL = "big-pickle";

async function chatCompletions({ baseUrl = DEFAULT_BASE, model = DEFAULT_MODEL, apiKey = "", messages, tools, temperature = 0.7, maxTokens = 4096, stream = true, signal }) {
  if (baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1')) {
    throw new Error('AI Base URL must be https://opencode.ai/zen/v1 (no localhost proxy). MCP stays on localhost.');
  }
  const url = baseUrl.replace(/\/$/, '') + '/chat/completions';
  const headers = { 'Content-Type': 'application/json', 'X-Title': 'Nivora' };
  if (apiKey && apiKey.trim()) headers['Authorization'] = 'Bearer ' + apiKey.trim();
  const body = { model, messages, temperature, max_tokens: maxTokens, stream: !!stream };
  if (tools && tools.length) { body.tools = tools; body.tool_choice = 'auto'; }
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`OpenCode ${res.status}: ${txt.slice(0,800)}`);
  }
  return res;
}

// SSE streaming helper with tool-call accumulation
async function streamWithToolAccumulation(res, onDelta, onToolDelta) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let reasoning = '';
  const toolMap = new Map();
  const flush = () => {
    if (onDelta) onDelta({ content, reasoning, toolMap });
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (let line of lines) {
      line = line.trim();
      if (!line) continue;
      if (line.startsWith('data:')) line = line.slice(5).trim();
      if (line === '[DONE]') continue;
      if (!line.startsWith('{')) continue;
      try {
        const evt = JSON.parse(line);
        const delta = evt.choices?.[0]?.delta;
        if (!delta) continue;
        if (delta.content) content += delta.content;
        if (delta.reasoning_details) {
          if (Array.isArray(delta.reasoning_details)) {
            for (const part of delta.reasoning_details) {
              if (part && typeof part.text === 'string') reasoning += part.text;
            }
          } else if (typeof delta.reasoning_details === 'string') reasoning += delta.reasoning_details;
        } else {
          if (delta.reasoning && typeof delta.reasoning === 'string') reasoning += delta.reasoning;
          if (delta.reasoning_content && typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
        }
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            if (!toolMap.has(idx)) toolMap.set(idx, { id: tc.id || '', function: { name: '', arguments: '' } });
            const cur = toolMap.get(idx);
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.function.name = tc.function.name;
            if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
          }
          if (onToolDelta) onToolDelta(toolMap);
        }
        flush();
      } catch {}
    }
  }
  return { content, reasoning, toolMap };
}

module.exports = { chatCompletions, streamWithToolAccumulation, DEFAULT_BASE, DEFAULT_MODEL };
