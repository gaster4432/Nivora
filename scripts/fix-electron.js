#!/usr/bin/env node
/**
 * Nivora — scripts/fix-electron.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 *
 * Robust Electron install check. The Electron npm package downloads a zip and
 * extracts it with `extract-zip`. On some Node versions (e.g. very new ones)
 * `extract-zip@2.0.1` silently never settles, leaving `node_modules/electron`
 * with an empty `dist/`, no `path.txt`, and no `electron(.exe)`, producing:
 *   "Electron failed to install correctly, please delete node_modules/electron…"
 *
 * This script verifies the install and, if broken, re-extracts the (already
 * cached) Electron zip and writes `path.txt`. Safe to run any time:
 *   node scripts/fix-electron.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const electronDir = path.join(root, 'node_modules', 'electron');

function platformPath() {
  switch (process.platform) {
    case 'darwin': return 'Electron.app/Contents/MacOS/Electron';
    case 'win32': return 'electron.exe';
    default: return 'electron';
  }
}

function electronVersion() {
  try { return require(path.join(electronDir, 'package.json')).version; } catch { return null; }
}

function isInstalled() {
  try {
    const pp = platformPath();
    const distBin = path.join(electronDir, 'dist', pp);
    const pathTxt = path.join(electronDir, 'path.txt');
    if (!fs.existsSync(distBin)) return false;
    if (!fs.existsSync(pathTxt)) return false;
    if (fs.readFileSync(pathTxt, 'utf-8').trim() !== pp) return false;
    const verFile = path.join(electronDir, 'dist', 'version');
    const ver = electronVersion();
    if (fs.existsSync(verFile) && ver) {
      if (fs.readFileSync(verFile, 'utf-8').replace(/^v/, '').trim() !== ver) return false;
    }
    return true;
  } catch { return false; }
}

function findCachedZip(version) {
  const candidates = [];
  const envCache = process.env.electron_config_cache || process.env.ELECTRON_CACHE;
  if (envCache) candidates.push(envCache);
  if (process.env.LOCALAPPDATA) candidates.push(path.join(process.env.LOCALAPPDATA, 'electron', 'Cache'));
  if (process.env.HOME) { candidates.push(path.join(process.env.HOME, '.cache', 'electron')); candidates.push(path.join(process.env.HOME, '.electron')); }
  const plat = process.platform === 'win32' ? 'win32' : process.platform;
  const arch = process.arch;
  const zipName = `electron-v${version}-${plat}-${arch}.zip`;
  for (const base of candidates) {
    if (!base || !fs.existsSync(base)) continue;
    // direct file?
    if (base.endsWith('.zip') && fs.existsSync(base)) return base;
    // search one or two levels
    const stack = [base];
    while (stack.length) {
      const dir = stack.pop();
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(full);
        else if (e.name === zipName) return full;
      }
    }
  }
  return null;
}

function extractZip(zip, dest) {
  fs.mkdirSync(dest, { recursive: true });
  // Prefer `tar` (bsdtar ships with Windows 10+, macOS, Linux) — it reads zip.
  try { execFileSync('tar', ['-xf', zip, '-C', dest], { stdio: 'inherit' }); return; } catch {}
  // Fall back to PowerShell on Windows.
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dest}' -Force`], { stdio: 'inherit' });
    return;
  }
  // Fall back to `unzip`.
  execFileSync('unzip', ['-o', zip, '-d', dest], { stdio: 'inherit' });
}

async function main() {
  if (!fs.existsSync(electronDir)) { console.warn('[fix-electron] node_modules/electron not present; skipping.'); return; }
  if (isInstalled()) { console.log('[fix-electron] Electron install OK.'); return; }

  console.warn('[fix-electron] Electron binary missing/incomplete; attempting repair…');

  // 1) Re-run Electron's own installer (it resolves/caches the artifact).
  try { execFileSync(process.execPath, [path.join(electronDir, 'install.js')], { stdio: 'inherit', env: { ...process.env, force_no_cache: process.env.force_no_cache || 'false' } }); } catch (e) { console.warn('[fix-electron] electron/install.js failed:', e.message); }
  if (isInstalled()) { console.log('[fix-electron] Repaired via electron/install.js.'); return; }

  // 2) Manually extract a cached zip.
  const version = electronVersion();
  const zip = version ? findCachedZip(version) : null;
  if (zip) {
    const dist = path.join(electronDir, 'dist');
    try { extractZip(zip, dist); } catch (e) { console.error('[fix-electron] extraction failed:', e.message); }
    try { fs.writeFileSync(path.join(electronDir, 'path.txt'), platformPath()); } catch {}
    // move up electron.d.ts if present inside dist
    try { const src = path.join(dist, 'electron.d.ts'); if (fs.existsSync(src)) fs.renameSync(src, path.join(electronDir, 'electron.d.ts')); } catch {}
    if (isInstalled()) { console.log('[fix-electron] Repaired by manual extraction of cached zip.'); return; }
  }

  console.error('[fix-electron] Could not repair Electron automatically.');
  console.error('  Try: use a supported Node LTS (18/20/22), then `npm rebuild electron`, or delete node_modules and `npm install`.');
  console.error('  Offline? point ELECTRON_MIRROR / electron_config_cache at a local cache containing electron-v' + (version || 'X') + '-' + process.platform + '-' + process.arch + '.zip');
  // Do not fail `npm install` hard on flaky networks; just warn.
}

main().catch(e => { console.error('[fix-electron]', e && e.message ? e.message : e); });
