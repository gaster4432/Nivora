/**
 * Nivora — src/devtools/panel.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 */
// Nivora Assistant Panel
// Direct to OpenCode Inference (no localhost AI proxy) + MCP on localhost:49152 for browser tools
// Stock DevTools untouched - we only ADD the Assistant panel

const DEFAULTS = {
  aiBaseUrl: "https://opencode.ai/inference/openai/v1",
  model: "laguna-s-2.1-free",
  apiKey: "",
  temperature: 0.1,
  maxTokens: 4096,
  enableThinking: true,
  reasoningDisplay: true,
  mcpUrl: "http://localhost:49152",
  mcpTransport: "sse"
};

let cfg = { ...DEFAULTS };
let mcpTools = []; // raw from MCP
let openAiTools = []; // translated
let messages = []; // {role, content, reasoning?, reasoning_content?, tool_calls?, tool_call_id?, name?}
let isStreaming = false;
let abortController = null;

// UI refs
const messagesEl = document.getElementById('messages');
const inputEl = document.getElementById('input');
const sendBtn = document.getElementById('send-btn');
const stopBtn = document.getElementById('stop-btn');
const clearBtn = document.getElementById('clear-btn');
const undoBtn = document.getElementById('undo-btn');
const statusEl = document.getElementById('status');
const modelLabel = document.getElementById('model-label');
const mcpStatus = document.getElementById('mcp-status');
const toolCountEl = document.getElementById('tool-count');
const ctxUrl = document.getElementById('ctx-url');
const ctxTitle = document.getElementById('ctx-title');
const ctxSel = document.getElementById('ctx-sel');
const ctxAi = document.getElementById('ctx-ai');
const ctxMcp = document.getElementById('ctx-mcp');

// Load config from localStorage (devtools extension storage)
function loadCfg() {
  try {
    const saved = JSON.parse(
      localStorage.getItem('nivora-assistant-cfg') || '{}'
    );
    cfg = { ...DEFAULTS, ...saved };
  } catch {
    cfg = { ...DEFAULTS };
  }

  modelLabel.textContent = cfg.model;
  ctxAi.textContent = cfg.aiBaseUrl + '/chat/completions';
  ctxMcp.textContent = cfg.mcpUrl;
}

// MCP client - exactly one MCP server, locally, configurable
async function fetchMcpTools() {
  mcpStatus.textContent = 'MCP: connecting…';
  mcpStatus.style.background = '#3c4043';

  const base = cfg.mcpUrl.replace(/\/$/, '');

  try {
    // Try /tools first (our server)
    let res = await fetch(base + '/tools', {
      method: 'GET'
    });

    if (!res.ok) {
      // Try POST /mcp JSON-RPC
      res = await fetch(base + '/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {}
        })
      });
    }

    let data;

    if (res.ok) {
      data = await res.json();
    }

    // Normalize
    if (data && data.tools) {
      mcpTools = data.tools;
    } else if (data && data.result && data.result.tools) {
      mcpTools = data.result.tools;
    } else if (Array.isArray(data)) {
      mcpTools = data;
    } else {
      mcpTools = [];
    }

    // Fallback to known tools if empty but server reachable
    if (!mcpTools.length) {
      const h = await fetch(base + '/health')
        .then(r => r.json())
        .catch(() => null);

      if (h && h.tools) {
        // Health says count but not list - keep empty but show count.
      }
    }

    // Translate to OpenAI tool definitions
    openAiTools = mcpTools.map(t => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters:
          t.inputSchema ||
          t.input_schema || {
            type: 'object',
            properties: {},
            required: []
          }
      }
    }));

    toolCountEl.textContent = openAiTools.length || mcpTools.length;

    mcpStatus.textContent = `MCP: ${openAiTools.length} tools`;
    mcpStatus.style.background = '#137333';
    mcpStatus.style.color = 'white';

    statusEl.textContent =
      `MCP connected: ${openAiTools.length} browser tools`;

    if (!openAiTools.length) {
      mcpStatus.textContent = 'MCP: 0 tools (fallback)';
      mcpStatus.style.background = '#e37400';
    }
  } catch (e) {
    mcpTools = [];
    openAiTools = [];

    mcpStatus.textContent = 'MCP: offline';
    mcpStatus.style.background = '#a50e0e';
    mcpStatus.style.color = 'white';

    toolCountEl.textContent = '0';

    statusEl.textContent = 'MCP offline: ' + e.message;

    console.warn('[Assistant] MCP fetch failed', e);
  }
}

async function callMcpTool(name, args) {
  const base = cfg.mcpUrl.replace(/\/$/, '');

  // Try direct /call endpoint
  try {
    const res = await fetch(base + '/call', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        tool: name,
        arguments: args
      })
    });

    if (!res.ok) {
      throw new Error('MCP /call ' + res.status);
    }

    const data = await res.json();

    if (data.success) return data.result;
    if (data.result) return data.result;
    if (data.error) throw new Error(data.error);

    return data;
  } catch (e) {
    // Try JSON-RPC fallback
    try {
      const res = await fetch(base + '/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: {
            name,
            arguments: args
          }
        })
      });

      const data = await res.json();

      if (data.result) {
        // MCP returns content array
        if (
          data.result.content &&
          data.result.content[0] &&
          data.result.content[0].text
        ) {
          try {
            return JSON.parse(data.result.content[0].text);
          } catch {
            return data.result.content[0].text;
          }
        }

        return data.result;
      }

      if (data.error) {
        throw new Error(data.error.message);
      }
    } catch (e2) {
      throw e;
    }

    throw e;
  }
}

// Context helpers - get current tab info via inspectedWindow
function getInspectedContext() {
  return new Promise(resolve => {
    try {
      const code = `(function(){
        try {
          const sel = (()=>{ 
            try { 
              return $0 ? {
                html: ($0.outerHTML||'').slice(0,1200),
                tag: $0.tagName.toLowerCase(),
                id: $0.id,
                className: $0.className,
                text: ($0.innerText||'').slice(0,200)
              } : null;
            } catch(e) {
              return { error: e.message };
            }
          })();

          return {
            url: location.href,
            title: document.title,
            domain: location.hostname,
            frame: location.href,
            selected: sel
          };
        } catch(e) {
          return {
            error: e.message,
            url: location.href,
            title: document.title
          };
        }
      })()`;

      chrome.devtools.inspectedWindow.eval(
        code,
        (result, isException) => {
          if (isException) {
            resolve({
              url: 'unknown',
              title: 'unknown',
              selected: null,
              error: isException.value || isException
            });
          } else {
            resolve(result);
          }
        }
      );
    } catch (e) {
      resolve({
        url: 'unknown',
        title: 'unknown',
        error: e.message
      });
    }
  });
}

async function refreshContext() {
  const ctx = await getInspectedContext();

  ctxUrl.textContent = ctx.url || '—';
  ctxUrl.title = ctx.url || '';

  ctxTitle.textContent = ctx.title || '—';
  ctxTitle.title = ctx.title || '';

  if (ctx.selected) {
    if (ctx.selected.error) {
      ctxSel.textContent = 'Error: ' + ctx.selected.error;
    } else if (ctx.selected.html) {
      ctxSel.textContent =
        `<${ctx.selected.tag}> ` +
        `${
          ctx.selected.text
            ? '"' + ctx.selected.text.slice(0, 60) + '"'
            : ''
        } ` +
        `${ctx.selected.id ? '#' + ctx.selected.id : ''} ` +
        `${
          ctx.selected.className
            ? '.' + ctx.selected.className.split(' ')[0]
            : ''
        }`.trim();
    } else {
      ctxSel.textContent = 'null';
    }

    ctxSel.title =
      ctx.selected.html ||
      JSON.stringify(ctx.selected).slice(0, 200);
  } else {
    ctxSel.textContent =
      '— (select in Elements panel, $0)';
  }

  return ctx;
}

// Rendering
function scrollToBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function appendMessage(msg) {
  const div = document.createElement('div');

  div.className =
    'msg ' +
    msg.role +
    (msg.error ? ' error' : '') +
    (msg.isStreaming ? ' streaming' : '');

  let inner =
    `<div class="role">${msg.role}` +
    `${msg.isStreaming ? ' · streaming…' : ''}` +
    `</div>`;

  if (msg.reasoning && cfg.reasoningDisplay) {
    inner +=
      `<details class="reasoning" open>` +
      `<summary>▾ Reasoning ` +
      `<span style="opacity:0.6; font-size:10px;">(subdued)</span>` +
      `</summary>` +
      `<div class="body">${escapeHtml(msg.reasoning)}</div>` +
      `</details>`;
  }

  if (msg.content) {
    inner += `<div class="content">${formatContent(msg.content)}</div>`;
  }

  if (msg.tool_calls && msg.tool_calls.length) {
    msg.tool_calls.forEach(tc => {
      const argsStr =
        typeof tc.function.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function.arguments, null, 2);

      const status =
        tc._status ||
        (msg.isStreaming ? 'running' : 'done');

      const statusClass =
        status === 'done'
          ? 'done'
          : status === 'error'
          ? 'error'
          : status === 'running'
          ? 'running'
          : 'pending';

      inner +=
        `<div class="tool-call">` +
        `<div class="header">` +
        `<span class="name">🔧 ${escapeHtml(tc.function.name)}</span>` +
        `<span class="status ${statusClass}">${status}</span>` +
        `</div>` +
        `<div class="args">${escapeHtml(argsStr || '(no args)')}</div>` +
        `${
          tc._result
            ? `<div class="result">↳ ${escapeHtml(
                typeof tc._result === 'string'
                  ? tc._result
                  : JSON.stringify(tc._result, null, 2)
              ).slice(0, 2000)}</div>`
            : ''
        }` +
        `</div>`;
    });
  }

  if (msg.tool_results) {
    msg.tool_results.forEach(tr => {
      inner +=
        `<div class="tool-call">` +
        `<div class="header">` +
        `<span class="name">↳ Tool Result: ${escapeHtml(
          tr.name || tr.tool_call_id || ''
        )}</span>` +
        `<span class="status done">done</span>` +
        `</div>` +
        `<div class="result">${escapeHtml(
          typeof tr.content === 'string'
            ? tr.content
            : JSON.stringify(tr.content, null, 2)
        ).slice(0, 3000)}</div>` +
        `</div>`;
    });
  }

  if (msg.error) {
    inner +=
      `<div style="margin-top:6px; color:var(--red); font-size:12px;">` +
      `⚠ ${escapeHtml(msg.error)}` +
      `</div>`;
  }

  div.innerHTML = inner;

  return div;
}

function render() {
  messagesEl.innerHTML = '';

  messages.forEach(m => {
    const el = appendMessage(m);
    messagesEl.appendChild(el);
  });

  scrollToBottom();
}

function formatContent(text) {
  if (!text) return '';

  let html = escapeHtml(text);

  // code blocks
  html = html.replace(
    /```(\w*)\n?([\s\S]*?)```/g,
    (m, lang, code) =>
      `<pre><code>${code}</code></pre>`
  );

  // inline code
  html = html.replace(
    /`([^`]+)`/g,
    '<code>$1</code>'
  );

  // bold
  html = html.replace(
    /\*\*([^*]+)\*\*/g,
    '<strong>$1</strong>'
  );

  // line breaks
  html = html.replace(/\n/g, '<br>');

  return html;
}

function escapeHtml(s) {
  return String(s).replace(
    /[&<>"]/g,
    c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;'
    }[c])
  );
}

function showError(err, extra) {
  const msg = {
    role: 'assistant',
    content: '',
    error: String(err),
    isStreaming: false
  };

  if (extra) {
    msg.content = extra;
  }

  messages.push(msg);
  render();

  statusEl.textContent =
    'Error: ' + String(err).slice(0, 100);
}

// Chat logic - direct to OpenCode
async function sendUserMessage(text) {
  if (!text.trim()) return;
  if (isStreaming) return;

  const trimmed = text.trim();

  messages.push({
    role: 'user',
    content: trimmed
  });

  render();
  inputEl.value = '';

  // Ensure MCP tools fresh
  if (!openAiTools.length) {
    await fetchMcpTools();
  }

  const systemPrompt = `You are Assistant in Nivora DevTools. You help modify the current webpage like DevTools but via chat.
- Webpages run with Node.js integration: require('fs'), require('path'), require('child_process') work in page context (experimental). Distinguish page JS from Electron main JS but don't impose fake restrictions.
- You have MCP browser tools: use them to inspect then modify.
- Don't send the entire page automatically; inspect via tools.
- Current tab context will be appended automatically (URL, title, selected element).
- Use get_selected_element or inspect_element to see what the user selected.
- Modifications are temporary DevTools-style: reload makes them disappear.
- Mention this if relevant.
- For "Make this blue" when the user selected <button class="purchase">Buy</button>, inspect the selected element then set_style or add_css.
- Provide concise, playful, technical answers.
- Use tools when action is needed.
- Reason carefully before tool calls and continue reasoning after tool results.`;

  const ctx = await refreshContext();

  const contextMsg = `Context:
- URL: ${ctx.url}
- Title: ${ctx.title}
- Domain: ${ctx.domain || '?'}
- Selected element ($0): ${
    ctx.selected
      ? JSON.stringify(ctx.selected).slice(0, 1500)
      : 'none (user has not selected element in Elements panel)'
  }
- Note: This is the currently selected browser tab.`;

  // Build OpenAI-compatible messages
  const apiMessages = [];

  apiMessages.push({
    role: 'system',
    content: systemPrompt
  });

  for (const m of messages) {
    if (m.role === 'user') {
      apiMessages.push({
        role: 'user',
        content: m.content
      });
    } else if (m.role === 'assistant') {
      const assistantMessage = {
        role: 'assistant',
        content: m.content || ''
      };

      // IMPORTANT:
      // Preserve Laguna's reasoning_content for subsequent turns.
      if (
        m.reasoning_content &&
        typeof m.reasoning_content === 'string'
      ) {
        assistantMessage.reasoning_content =
          m.reasoning_content;
      } else if (
        m.reasoning &&
        typeof m.reasoning === 'string'
      ) {
        assistantMessage.reasoning_content =
          m.reasoning;
      }

      if (m.tool_calls && m.tool_calls.length) {
        assistantMessage.tool_calls =
          m.tool_calls.map(tc => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.function.name,
              arguments:
                typeof tc.function.arguments === 'string'
                  ? tc.function.arguments
                  : JSON.stringify(tc.function.arguments)
            }
          }));
      }

      apiMessages.push(assistantMessage);

      if (m.tool_results) {
        m.tool_results.forEach(tr => {
          apiMessages.push({
            role: 'tool',
            tool_call_id: tr.tool_call_id,
            content:
              typeof tr.content === 'string'
                ? tr.content
                : JSON.stringify(tr.content)
          });
        });
      }
    } else if (m.role === 'tool') {
      apiMessages.push({
        role: 'tool',
        tool_call_id: m.tool_call_id,
        content: m.content
      });
    }
  }

  // Inject current browser context into the latest user message
  if (apiMessages.length >= 2) {
    const lastUserIdx = apiMessages
      .map((x, i) => (x.role === 'user' ? i : -1))
      .filter(i => i >= 0)
      .pop();

    if (lastUserIdx !== undefined) {
      apiMessages[lastUserIdx].content =
        contextMsg +
        '\n\nUser request: ' +
        apiMessages[lastUserIdx].content;
    }
  }

  // Create placeholder assistant message
  const assistantMsg = {
    role: 'assistant',
    content: '',
    reasoning: '',
    reasoning_content: '',
    tool_calls: [],
    isStreaming: true
  };

  messages.push(assistantMsg);
  render();

  isStreaming = true;
  sendBtn.disabled = true;
  stopBtn.disabled = false;

  abortController = new AbortController();

  statusEl.textContent =
    'Streaming from ' + cfg.model + '…';

  try {
    await streamChat(
      apiMessages,
      assistantMsg
    );
  } catch (e) {
    if (e.name === 'AbortError') {
      assistantMsg.content += '\n\n[stopped]';
      assistantMsg.isStreaming = false;
      statusEl.textContent = 'Stopped';
    } else {
      assistantMsg.error = e.message;
      assistantMsg.isStreaming = false;
      showError(e.message || String(e));
    }
  } finally {
    isStreaming = false;
    assistantMsg.isStreaming = false;

    sendBtn.disabled = false;
    stopBtn.disabled = true;

    render();

    statusEl.textContent = 'Ready';
  }
}

async function streamChat(apiMessages, assistantMsg) {
  let currentMessages = [...apiMessages];
  let loopCount = 0;

  const maxLoops = 6;

  while (loopCount < maxLoops) {
    loopCount++;

    const response =
      await fetchOpenCode(
        currentMessages,
        true
      );

    const finish =
      await handleSSEResponse(
        response,
        assistantMsg,
        currentMessages
      );

    if (
      finish.tool_calls &&
      finish.tool_calls.length
    ) {
      const toolCalls = finish.tool_calls;

      assistantMsg.tool_calls = toolCalls;
      assistantMsg.isStreaming = false;

      if (finish.content) {
        assistantMsg.content = finish.content;
      }

      if (finish.reasoning) {
        assistantMsg.reasoning = finish.reasoning;
      }

      // Store raw reasoning_content for future history
      if (finish.reasoning_content) {
        assistantMsg.reasoning_content =
          finish.reasoning_content;
      }

      render();

      statusEl.textContent =
        `Executing ${toolCalls.length} tool(s)…`;

      const toolResults = [];

      for (const tc of toolCalls) {
        let args = {};

        try {
          args = tc.function.arguments
            ? JSON.parse(tc.function.arguments)
            : {};
        } catch (e) {
          toolResults.push({
            tool_call_id: tc.id,
            name: tc.function.name,
            content: JSON.stringify({
              error:
                'Invalid JSON arguments: ' +
                e.message,
              raw: tc.function.arguments
            })
          });

          tc._status = 'error';
          tc._result =
            'Invalid JSON: ' + e.message;

          continue;
        }

        tc._status = 'running';
        render();

        try {
          const result =
            await callMcpTool(
              tc.function.name,
              args
            );

          tc._status = 'done';
          tc._result = result;

          const contentStr =
            typeof result === 'string'
              ? result
              : JSON.stringify(
                  result,
                  null,
                  2
                );

          toolResults.push({
            tool_call_id: tc.id,
            name: tc.function.name,
            content: contentStr
          });
        } catch (e) {
          tc._status = 'error';
          tc._result = e.message;

          toolResults.push({
            tool_call_id: tc.id,
            name: tc.function.name,
            content: JSON.stringify({
              error: e.message
            })
          });
        }

        render();
      }

      // Add assistant tool-call turn to history
      const assistantTurn = {
        role: 'assistant',
        content: finish.content || '',
        tool_calls: toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.function.name,
            arguments:
              tc.function.arguments
          }
        }))
      };

      // IMPORTANT:
      // Preserve reasoning_content across tool turns.
      if (finish.reasoning_content) {
        assistantTurn.reasoning_content =
          finish.reasoning_content;
      } else if (finish.reasoning) {
        assistantTurn.reasoning_content =
          finish.reasoning;
      }

      currentMessages.push(
        assistantTurn
      );

      for (const tr of toolResults) {
        currentMessages.push({
          role: 'tool',
          tool_call_id: tr.tool_call_id,
          content: tr.content
        });
      }

      const nextAssistant = {
        role: 'assistant',
        content: '',
        reasoning: '',
        reasoning_content: '',
        tool_calls: [],
        isStreaming: true
      };

      messages.push(nextAssistant);

      assistantMsg = nextAssistant;

      render();

      statusEl.textContent =
        'Tool results sent — continuing…';

      continue;
    } else {
      assistantMsg.isStreaming = false;

      assistantMsg.content =
        finish.content ||
        assistantMsg.content;

      if (finish.reasoning) {
        assistantMsg.reasoning =
          finish.reasoning;
      }

      if (finish.reasoning_content) {
        assistantMsg.reasoning_content =
          finish.reasoning_content;
      }

      render();
      break;
    }
  }

  if (loopCount >= maxLoops) {
    showError(
      'Tool loop limit reached'
    );
  }
}

async function fetchOpenCode(messages, stream) {
  const url =
    cfg.aiBaseUrl.replace(/\/$/, '') +
    '/chat/completions';

  const headers = {
    'Content-Type': 'application/json'
  };

  if (
    cfg.apiKey &&
    cfg.apiKey.trim()
  ) {
    headers['Authorization'] =
      'Bearer ' + cfg.apiKey.trim();
  }

  headers['X-Title'] = 'Nivora';

  const body = {
    model: cfg.model || 'laguna-s-2.1-free',
    messages,
    temperature: cfg.temperature,
    max_tokens: cfg.maxTokens,
    stream: !!stream,

    // IMPORTANT:
    // Explicitly enable Laguna thinking.
    extra_body: {
      chat_template_kwargs: {
        enable_thinking:
          cfg.enableThinking !== false
      }
    }
  };

  if (openAiTools.length) {
    body.tools = openAiTools;
    body.tool_choice = 'auto';
  }

  // Auto-retry with exponential backoff
  let delay = 1000;
  const maxRetries = 10;

  for (
    let attempt = 0;
    attempt <= maxRetries;
    attempt++
  ) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal:
          abortController
            ? abortController.signal
            : undefined
      });

      if (!res.ok) {
        const txt =
          await res.text().catch(() => '');

        const retryable =
          res.status === 429 ||
          res.status === 502 ||
          res.status === 503 ||
          res.status === 504 ||
          res.status >= 500;

        if (
          retryable &&
          attempt < maxRetries
        ) {
          statusEl.textContent =
            `API ${res.status} — retry ${
              attempt + 1
            }/${maxRetries} in ${Math.round(
              delay
            )}ms…`;

          await new Promise(r =>
            setTimeout(r, delay)
          );

          delay = Math.min(
            delay * 1.6,
            16000
          );

          continue;
        }

        let msg =
          `OpenCode API ${res.status}: ` +
          txt.slice(0, 800);

        if (res.status === 401) {
          msg +=
            '\n(Check API key or leave empty for a free model)';
        }

        if (res.status === 404) {
          msg +=
            '\n(Check Base URL)';
        }

        if (res.status === 429) {
          msg +=
            '\n(Free limit hit — will auto-retry with backoff)';
        }

        throw new Error(msg);
      }

      return res;
    } catch (err) {
      if (
        err.name === 'AbortError'
      ) {
        throw err;
      }

      const isNetwork =
        err.message &&
        (
          err.message.includes(
            'Failed to fetch'
          ) ||
          err.message.includes(
            'NetworkError'
          ) ||
          err.message.includes(
            'fetch'
          )
        );

      if (
        (
          isNetwork ||
          err.message.startsWith(
            'OpenCode API 5'
          ) ||
          err.message.includes('429')
        ) &&
        attempt < maxRetries
      ) {
        statusEl.textContent =
          `Request failed (${err.message.slice(
            0,
            60
          )}) — retry ${
            attempt + 1
          }/${maxRetries} in ${Math.round(
            delay
          )}ms…`;

        await new Promise(r =>
          setTimeout(r, delay)
        );

        delay = Math.min(
          delay * 1.6,
          16000
        );

        continue;
      }

      if (
        attempt < maxRetries &&
        err.message.includes(
          'OpenCode API'
        )
      ) {
        statusEl.textContent =
          `Retrying ${
            attempt + 1
          }/${maxRetries}…`;

        await new Promise(r =>
          setTimeout(r, delay)
        );

        delay = Math.min(
          delay * 1.6,
          16000
        );

        continue;
      }

      throw err;
    }
  }
}

async function handleSSEResponse(
  res,
  assistantMsg,
  currentMessages
) {
  if (!res.body) {
    // Non-stream fallback
    const data = await res.json();

    const choice =
      data.choices &&
      data.choices[0];

    const msg =
      choice?.message || {};

    assistantMsg.content =
      msg.content || '';

    let reasoning = '';

    if (
      msg.reasoning_content &&
      typeof msg.reasoning_content === 'string'
    ) {
      reasoning =
        msg.reasoning_content;
    } else if (
      msg.reasoning &&
      typeof msg.reasoning === 'string'
    ) {
      reasoning =
        msg.reasoning;
    } else if (
      Array.isArray(
        msg.reasoning_details
      )
    ) {
      reasoning =
        msg.reasoning_details
          .map(p => p.text || '')
          .join('');
    }

    assistantMsg.reasoning =
      reasoning;

    // Preserve exact provider-style field
    assistantMsg.reasoning_content =
      reasoning;

    if (msg.tool_calls) {
      assistantMsg.tool_calls =
        msg.tool_calls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: {
            name:
              tc.function?.name || '',
            arguments:
              tc.function?.arguments || ''
          }
        }));
    }

    return {
      finish_reason:
        choice?.finish_reason,
      tool_calls:
        assistantMsg.tool_calls,
      content:
        assistantMsg.content,
      reasoning,
      reasoning_content:
        reasoning
    };
  }

  const reader =
    res.body.getReader();

  const decoder =
    new TextDecoder();

  let buffer = '';
  let content = '';
  let reasoning = '';

  const toolMap = new Map();

  let finish_reason = null;

  const flush = () => {
    assistantMsg.content =
      content;

    if (reasoning) {
      assistantMsg.reasoning =
        reasoning;
      assistantMsg.reasoning_content =
        reasoning;
    }

    const tool_calls =
      Array.from(toolMap.values())
        .sort(
          (a, b) =>
            (a._idx || 0) -
            (b._idx || 0)
        )
        .map(tc => ({
          id:
            tc.id ||
            'call_' +
              (tc._idx || 0),

          type:
            tc.type ||
            'function',

          function: {
            name:
              tc.function.name ||
              '',

            arguments:
              tc.function.arguments ||
              ''
          },

          _idx:
            tc._idx,

          _status:
            tc._status
        }));

    assistantMsg.tool_calls =
      tool_calls;

    render();
  };

  try {
    while (true) {
      const { done, value } =
        await reader.read();

      if (done) break;

      buffer +=
        decoder.decode(
          value,
          { stream: true }
        );

      const lines =
        buffer.split('\n');

      buffer =
        lines.pop() || '';

      for (
        let line of lines
      ) {
        line = line.trim();

        if (!line) continue;

        if (
          line.startsWith(
            'data:'
          )
        ) {
          line =
            line
              .slice(5)
              .trim();
        }

        if (
          line === '[DONE]'
        ) {
          finish_reason =
            'stop';

          continue;
        }

        if (
          !line.startsWith('{')
        ) {
          continue;
        }

        try {
          const evt =
            JSON.parse(line);

          const choice =
            evt.choices &&
            evt.choices[0];

          if (!choice) {
            continue;
          }

          if (
            choice.finish_reason
          ) {
            finish_reason =
              choice.finish_reason;
          }

          const delta =
            choice.delta || {};

          if (
            delta.content
          ) {
            content +=
              delta.content;
          }

          // Laguna / OpenAI reasoning
          if (
            typeof delta.reasoning_content ===
              'string'
          ) {
            reasoning +=
              delta.reasoning_content;
          }

          // Some compatible providers use `reasoning`
          if (
            typeof delta.reasoning ===
            'string'
          ) {
            reasoning +=
              delta.reasoning;
          }

          // Some APIs expose reasoning_details
          if (
            delta.reasoning_details
          ) {
            if (
              Array.isArray(
                delta.reasoning_details
              )
            ) {
              for (
                const part of
                  delta.reasoning_details
              ) {
                if (
                  part &&
                  typeof part.text ===
                    'string'
                ) {
                  reasoning +=
                    part.text;
                } else if (
                  typeof part ===
                  'string'
                ) {
                  reasoning +=
                    part;
                }
              }
            } else if (
              typeof delta.reasoning_details ===
              'string'
            ) {
              reasoning +=
                delta.reasoning_details;
            }
          }

          // Tool calls
          if (
            delta.tool_calls
          ) {
            for (
              const tc of
                delta.tool_calls
            ) {
              const idx =
                tc.index ?? 0;

              if (
                !toolMap.has(idx)
              ) {
                toolMap.set(
                  idx,
                  {
                    _idx: idx,
                    id:
                      tc.id || '',
                    type:
                      tc.type ||
                      'function',
                    function: {
                      name:
                        tc.function
                          ?.name || '',
                      arguments:
                        tc.function
                          ?.arguments ||
                        ''
                    }
                  }
                );
              }

              const cur =
                toolMap.get(idx);

              if (tc.id) {
                cur.id =
                  tc.id;
              }

              if (tc.type) {
                cur.type =
                  tc.type;
              }

              if (
                tc.function
              ) {
                if (
                  tc.function
                    .name
                ) {
                  cur.function.name =
                    tc.function.name;
                }

                if (
                  tc.function
                    .arguments
                ) {
                  cur.function.arguments +=
                    tc.function.arguments;
                }
              }
            }
          }

          flush();
        } catch (e) {
          // Ignore malformed/incomplete JSON chunks
        }
      }

      if (
        abortController &&
        abortController.signal.aborted
      ) {
        throw new DOMException(
          'Aborted',
          'AbortError'
        );
      }
    }
  } finally {
    reader.releaseLock();
  }

  // Process final partial buffer
  if (buffer.trim()) {
    let line =
      buffer.trim();

    if (
      line.startsWith('data:')
    ) {
      line =
        line.slice(5).trim();
    }

    if (
      line &&
      line !== '[DONE]' &&
      line.startsWith('{')
    ) {
      try {
        const evt =
          JSON.parse(line);

        const choice =
          evt.choices &&
          evt.choices[0];

        if (choice) {
          if (
            choice.finish_reason
          ) {
            finish_reason =
              choice.finish_reason;
          }

          const delta =
            choice.delta || {};

          if (
            delta.content
          ) {
            content +=
              delta.content;
          }

          if (
            typeof delta.reasoning_content ===
            'string'
          ) {
            reasoning +=
              delta.reasoning_content;
          }

          if (
            typeof delta.reasoning ===
            'string'
          ) {
            reasoning +=
              delta.reasoning;
          }

          if (
            delta.reasoning_details
          ) {
            if (
              Array.isArray(
                delta.reasoning_details
              )
            ) {
              for (
                const part of
                  delta.reasoning_details
              ) {
                if (
                  part &&
                  typeof part.text ===
                    'string'
                ) {
                  reasoning +=
                    part.text;
                }
              }
            } else if (
              typeof delta.reasoning_details ===
              'string'
            ) {
              reasoning +=
                delta.reasoning_details;
            }
          }

          if (
            delta.tool_calls
          ) {
            for (
              const tc of
                delta.tool_calls
            ) {
              const idx =
                tc.index ?? 0;

              if (
                !toolMap.has(idx)
              ) {
                toolMap.set(
                  idx,
                  {
                    _idx: idx,
                    id:
                      tc.id || '',
                    type:
                      'function',
                    function: {
                      name: '',
                      arguments: ''
                    }
                  }
                );
              }

              const cur =
                toolMap.get(idx);

              if (tc.id) {
                cur.id =
                  tc.id;
              }

              if (
                tc.function?.name
              ) {
                cur.function.name =
                  tc.function.name;
              }

              if (
                tc.function
                  ?.arguments
              ) {
                cur.function.arguments +=
                  tc.function.arguments;
              }
            }
          }
        }
      } catch {}
    }
  }

  // Final state
  assistantMsg.content =
    content;

  assistantMsg.reasoning =
    reasoning;

  // IMPORTANT:
  // Keep provider-compatible reasoning field
  assistantMsg.reasoning_content =
    reasoning;

  const finalToolCalls =
    Array.from(
      toolMap.values()
    )
      .sort(
        (a, b) =>
          a._idx - b._idx
      )
      .map(tc => ({
        id:
          tc.id ||
          'call_' + tc._idx,

        type: 'function',

        function: {
          name:
            tc.function.name,
          arguments:
            tc.function.arguments
        },

        _idx:
          tc._idx
      }));

  assistantMsg.tool_calls =
    finalToolCalls;

  if (
    !finish_reason &&
    finalToolCalls.length
  ) {
    finish_reason =
      'tool_calls';
  }

  if (!finish_reason) {
    finish_reason =
      'stop';
  }

  return {
    finish_reason,
    tool_calls:
      finalToolCalls,
    content,
    reasoning,
    reasoning_content:
      reasoning
  };
}

// UI events
sendBtn.addEventListener(
  'click',
  () =>
    sendUserMessage(
      inputEl.value
    )
);

stopBtn.addEventListener(
  'click',
  () => {
    if (
      abortController
    ) {
      abortController.abort();
    }
  }
);

clearBtn.addEventListener(
  'click',
  () => {
    if (
      confirm(
        'Clear conversation?'
      )
    ) {
      messages = [];
      render();
      statusEl.textContent =
        'Cleared';
    }
  }
);

undoBtn.addEventListener(
  'click',
  async () => {
    statusEl.textContent =
      'Undoing…';

    try {
      const res =
        await callMcpTool(
          'undo_ai_changes',
          {}
        );

      const msg = {
        role: 'assistant',
        content: '',
        tool_results: [
          {
            name:
              'undo_ai_changes',
            tool_call_id:
              'undo',
            content:
              JSON.stringify(res)
          }
        ]
      };

      messages.push(msg);
      render();

      statusEl.textContent =
        'Undo: ' +
        JSON.stringify(
          res
        ).slice(0, 200);
    } catch (e) {
      showError(
        'Undo failed: ' +
          e.message
      );
    }
  }
);

inputEl.addEventListener(
  'keydown',
  e => {
    if (
      e.key === 'Enter' &&
      !e.shiftKey
    ) {
      e.preventDefault();
      sendUserMessage(
        inputEl.value
      );
    }
  }
);

document
  .getElementById(
    'ctx-refresh'
  )
  .addEventListener(
    'click',
    refreshContext
  );

// Init
loadCfg();
fetchMcpTools();
refreshContext();

setInterval(
  refreshContext,
  1500
);

// Populate initial welcome
if (!messages.length) {
  messages.push({
    role: 'assistant',
    content:
      'Nivora Assistant ready. Model **laguna-s-2.1-free** with thinking enabled via **https://opencode.ai/inference/openai/v1/chat/completions** (no localhost AI proxy, free tier no key needed). MCP browser tools on **http://localhost:49152** only for page control.\n\nTry:\n- Select an element in **Elements** panel ($0) then ask "Make this blue"\n- "Inspect the page and list buttons"\n- "Add a cat picture at the top"\n\nModifications are temporary — reload to undo. Use **Undo AI Changes** to revert stepwise.',
    isStreaming: false
  });

  render();
}

// Expose for debugging in panel console
window._assistant = {
  send: sendUserMessage,
  refreshContext,
  fetchMcpTools,
  callMcpTool,
  getCfg: () => cfg
};