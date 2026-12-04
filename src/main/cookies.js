/**
 * Nivora — src/main/cookies.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 * https://github.com/gaster4432/Nivora
 *
 * Import a Netscape `cookies.txt` into an Electron session so you stay signed in.
 *
 * Netscape format (tab-separated), as exported by Chrome/Firefox extensions:
 *   domain  includeSubdomains(TRUE|FALSE)  path  secure(TRUE|FALSE)  expires(unix)  name  value
 * - Lines starting with `#` are comments.
 * - `#HttpOnly_` prefix on the domain marks an HttpOnly cookie.
 * - `expires == 0` (or empty) => session cookie.
 * - Secrets are read from disk only; never logged or transmitted.
 */

const fs = require('fs');
const path = require('path');
const { dialog } = require('electron');

/** Parse Netscape cookies.txt -> Electron Cookie[] */
function parseCookiesTxt(text) {
  const cookies = [];
  const lines = String(text || '').split(/\r?\n/);
  let skipped = 0;

  for (let raw of lines) {
    if (!raw) continue;
    let line = raw;

    let httpOnly = false;
    if (line.startsWith('#HttpOnly_')) { httpOnly = true; line = line.slice('#HttpOnly_'.length); }
    else if (line.startsWith('#')) continue;                 // comment
    if (!line.trim()) continue;

    // Tab-separated; tolerate runs of whitespace if no tabs present.
    let fields = line.split('\t');
    if (fields.length < 7) fields = line.trim().split(/\s+/);
    if (fields.length < 7) { skipped++; continue; }

    let domain = fields[0].trim();
    const includeSubdomains = fields[1].trim().toUpperCase() === 'TRUE';
    let cookiePath = fields[2].trim() || '/';
    const secure = fields[3].trim().toUpperCase() === 'TRUE';
    const expiresRaw = fields[4].trim();
    const name = fields[5];
    const value = fields.slice(6).join('\t');                // value may contain tabs

    if (!domain || name === '') { skipped++; continue; }

    const hostOnly = !includeSubdomains && !domain.startsWith('.');
    const bareDomain = domain.replace(/^\./, '');
    const scheme = secure ? 'https' : 'http';
    const url = `${scheme}://${bareDomain}${cookiePath.startsWith('/') ? cookiePath : '/' + cookiePath}`;

    let expirationDate;
    const exp = Number(expiresRaw);
    if (Number.isFinite(exp) && exp > 0) expirationDate = exp; // seconds since epoch

    const cookie = {
      url,
      name,
      value,
      path: cookiePath,
      secure,
      httpOnly,
      sameSite: 'unspecified'
    };
    // Only set domain when the cookie isn't host-only; Electron infers host-only otherwise.
    if (!hostOnly) cookie.domain = domain;                   // keep leading dot for subdomain matching
    if (expirationDate) cookie.expirationDate = expirationDate;

    cookies.push(cookie);
  }

  return { cookies, skipped };
}

/** Apply parsed cookies to an Electron session. Returns counts. */
async function applyCookies(ses, cookies) {
  let applied = 0; let failed = 0; const errors = [];
  for (const c of cookies) {
    try { await ses.cookies.set(c); applied++; }
    catch (e) { failed++; errors.push(`${c.name}@${c.url}: ${e && e.message ? e.message : e}`); }
  }
  try { if (typeof ses.cookies.flushStore === 'function') await ses.cookies.flushStore(); } catch {}
  return { applied, failed, errors };
}

/** Show an open dialog, parse, apply. Reloads nothing here (caller reloads tabs). */
async function importCookiesTxt(ses, win) {
  const { canceled, filePaths } = await dialog.showOpenDialog(win || undefined, {
    title: 'Import cookies.txt',
    properties: ['openFile'],
    filters: [{ name: 'cookies.txt', extensions: ['txt'] }, { name: 'All Files', extensions: ['*'] }]
  });
  if (canceled || !filePaths || !filePaths[0]) return { ok: false, canceled: true };

  const filePath = filePaths[0];
  let text;
  try { text = fs.readFileSync(filePath, 'utf-8'); }
  catch (e) { return { ok: false, error: `Could not read file: ${e.message}` }; }

  const { cookies, skipped } = parseCookiesTxt(text);
  const result = await applyCookies(ses, cookies);

  return {
    ok: true,
    file: path.basename(filePath),                           // never return secrets
    parsed: cookies.length,
    skipped,
    applied: result.applied,
    failed: result.failed,
    // errors intentionally omit cookie values
    errors: result.errors.slice(0, 20)
  };
}

module.exports = { parseCookiesTxt, applyCookies, importCookiesTxt };
