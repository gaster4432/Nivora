// Nivora core tests (node:test). Run: npm test
const test = require('node:test');
const assert = require('node:assert');

const { deepMerge, DEFAULT_CONFIG, DEFAULT_SEARCH_ENGINE } = require('../src/main/config');
const { TOOLS } = require('../src/assistant/tools');
const { parseCookiesTxt } = require('../src/main/cookies');
const TabManager = require('../src/main/tabs');

// ---- config ----
test('default search engine is Google', () => {
  assert.strictEqual(DEFAULT_SEARCH_ENGINE, 'https://www.google.com/search?q=%s');
  assert.strictEqual(DEFAULT_CONFIG.browser.searchEngine, 'https://www.google.com/search?q=%s');
});

test('default assistant model is opencode/seaglass-alpha-free', () => {
  assert.deepStrictEqual(DEFAULT_CONFIG.assistant.model, { providerID: 'opencode', id: 'seaglass-alpha-free' });
});

test('deepMerge merges instead of clobbering', () => {
  const base = { a: { b: 1, c: 2 }, d: 3, e: [1, 2] };
  const out = deepMerge(structuredClone(base), { a: { b: 9 }, f: 4 });
  assert.strictEqual(out.a.b, 9);
  assert.strictEqual(out.a.c, 2);   // preserved
  assert.strictEqual(out.d, 3);     // preserved
  assert.strictEqual(out.f, 4);
  assert.deepStrictEqual(out.e, [1, 2]);
});

// ---- tools ----
test('22 in-process browser tools', () => {
  assert.strictEqual(TOOLS.length, 22);
  const names = TOOLS.map(t => t.name);
  for (const n of ['get_page_info', 'query_selector', 'execute_javascript', 'set_style', 'undo_ai_changes', 'get_selected_element']) {
    assert.ok(names.includes(n), 'missing ' + n);
  }
  assert.strictEqual(new Set(names).size, names.length);
});

// ---- normalizeUrl ----
function tm(searchEngine = 'https://www.google.com/search?q=%s') {
  return new TabManager(null, { browser: { searchEngine, newTabPage: 'nivora://new-tab', startupPage: 'nivora://new-tab' } });
}

test('normalizeUrl: schemes pass through', () => {
  const t = tm();
  assert.strictEqual(t.normalizeUrl('https://example.com'), 'https://example.com');
  assert.strictEqual(t.normalizeUrl('http://example.com'), 'http://example.com');
  assert.strictEqual(t.normalizeUrl('nivora://new-tab'), 'nivora://new-tab');
  assert.strictEqual(t.normalizeUrl('file:///x'), 'file:///x');
  assert.strictEqual(t.normalizeUrl('about:blank'), 'about:blank');
});

test('normalizeUrl: bare host, host:port, localhost', () => {
  const t = tm();
  assert.strictEqual(t.normalizeUrl('example.com'), 'https://example.com');
  assert.strictEqual(t.normalizeUrl('www.example.com/x'), 'https://www.example.com/x');
  assert.strictEqual(t.normalizeUrl('localhost:3000'), 'http://localhost:3000');
  assert.strictEqual(t.normalizeUrl('localhost'), 'http://localhost');
  assert.strictEqual(t.normalizeUrl('127.0.0.1:8080'), 'http://127.0.0.1:8080');
});

test('normalizeUrl: plain text -> configured search engine (Google default)', () => {
  const t = tm();
  assert.strictEqual(t.normalizeUrl('hello world'), 'https://www.google.com/search?q=hello%20world');
  assert.strictEqual(t.normalizeUrl('justaword'), 'https://www.google.com/search?q=justaword');
});

// ---- cookies.txt ----
test('parseCookiesTxt: Netscape format', () => {
  const txt = [
    '# Netscape HTTP Cookie File',
    '',
    '.example.com\tTRUE\t/\tTRUE\t1893456000\tsession\tabc123',
    'example.com\tFALSE\t/app\tFALSE\t0\ttoken\tx=y',
    '#HttpOnly_.secure.example\tTRUE\t/\tTRUE\t1893456000\tsid\tzzz',
    'garbage line',
    'notenough\tfields\there'
  ].join('\n');
  const { cookies, skipped } = parseCookiesTxt(txt);
  assert.strictEqual(cookies.length, 3);
  assert.ok(skipped >= 1);

  const c0 = cookies[0];
  assert.strictEqual(c0.name, 'session');
  assert.strictEqual(c0.value, 'abc123');
  assert.strictEqual(c0.secure, true);
  assert.strictEqual(c0.expirationDate, 1893456000);
  assert.strictEqual(c0.url, 'https://example.com/');
  assert.ok(c0.domain === '.example.com');     // subdomain matching

  const c1 = cookies[1];
  assert.strictEqual(c1.secure, false);
  assert.strictEqual(c1.expirationDate, undefined);  // session cookie
  assert.strictEqual(c1.path, '/app');
  assert.strictEqual(c1.value, 'x=y');
  assert.strictEqual(c1.url, 'http://example.com/app');
  assert.ok(!('domain' in c1) || c1.domain === 'example.com');

  const c2 = cookies[2];
  assert.strictEqual(c2.httpOnly, true);
  assert.strictEqual(c2.name, 'sid');
});

test('parseCookiesTxt: comments and #HttpOnly_ handling', () => {
  const { cookies } = parseCookiesTxt('# comment\n#HttpOnly_.x.com\tTRUE\t/\tFALSE\t0\tn\tv\n');
  assert.strictEqual(cookies.length, 1);
  assert.strictEqual(cookies[0].httpOnly, true);
  assert.strictEqual(cookies[0].name, 'n');
});
