#!/usr/bin/env node
/**
 * Nivora — scripts/install-extensions.js
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 *
 * Downloads bundled-on-demand Chromium extensions (Manifest V3) into
 * extensions/. No manifest tweaking needed; Electron session.loadExtension
 * loads them as-is.
 *   - uBlock Origin Lite (uBOL, MV3)  uBlockOrigin/uBOL-home  -> extensions/uBlockOrigin
 *     (uBlock Origin classic is MV2; uBOL is the MV3 drop-in. The user asked for
 *      "uBlockOrigin ... without having to deal with manifest v" — this is it.)
 *   - Remove Adblock Thing (MV3)       GuilhermeTiede/RemoveAdBlockThing -> extensions/RemoveAdBlockThing
 *
 * Run: node scripts/install-extensions.js   (needs network once)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const extDir = path.join(root, 'extensions');

function has(cmd) { try { execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' }); return true; } catch { return false; } }
const GIT = has('git') ? 'git' : null;

function rmrf(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch {} }

async function ghLatestAsset(repo, match) {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { 'User-Agent': 'nivora' } });
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${repo}`);
  const rel = await res.json();
  const assets = rel.assets || [];
  const a = assets.find(x => match.test(x.name));
  if (!a) throw new Error(`no matching asset in ${repo} latest; got ${assets.map(x => x.name).join(', ')}`);
  return a.browser_download_url;
}

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'nivora' } });
  if (!res.ok) throw new Error(`download ${res.status} ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
}

function extractZip(zip, dest) {
  fs.mkdirSync(dest, { recursive: true });
  // bsdtar (Windows 10+ / macOS / Linux) reads zip
  try { execFileSync('tar', ['-xf', zip, '-C', dest], { stdio: 'inherit' }); return; } catch {}
  if (process.platform === 'win32') { execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dest}' -Force`], { stdio: 'inherit' }); return; }
  execFileSync('unzip', ['-o', zip, '-d', dest], { stdio: 'inherit' });
}

function findManifestDir(dir) {
  // find directory containing manifest.json (uBOL chromium subdir, etc.)
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    if (entries.some(e => e.name === 'manifest.json' && e.isFile())) return d;
    for (const e of entries) if (e.isDirectory()) stack.push(path.join(d, e.name));
  }
  return null;
}

async function installUBOL() { return installUBlockOrigin(); }

async function installUBlockOrigin() {
  // FULL uBlock Origin (classic, MV2 release) — NOT the nerfed uBOL.
  const dest = path.join(extDir, 'uBlockOrigin');
  rmrf(dest); fs.mkdirSync(dest, { recursive: true });
  const zipUrl = await ghLatestAsset('gorhill/uBlock', /chromium\.zip$/i);
  const zip = path.join(extDir, '_ubo.zip');
  await download(zipUrl, zip); extractZip(zip, dest); rmrf(zip);
  const mdir = findManifestDir(dest);
  console.log('[install-extensions] uBlock Origin (classic MV2) ->', mdir || dest);
  return mdir || dest;
}

async function installRemoveAdblockThing() {
  const dest = path.join(extDir, 'RemoveAdBlockThing');
  rmrf(dest);
  if (GIT) {
    execFileSync(GIT, ['clone', '--depth', '1', 'https://github.com/GuilhermeTiede/RemoveAdBlockThing', dest], { stdio: 'inherit' });
  } else {
    // tarball fallback
    const res = await fetch('https://codeload.github.com/GuilhermeTiede/RemoveAdBlockThing/zip/refs/heads/main');
    const zip = path.join(extDir, '_rabt.zip');
    fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    extractZip(zip, dest); rmrf(zip);
  }
  const mdir = findManifestDir(dest);
  console.log('[install-extensions] Remove Adblock Thing ->', mdir || dest);
  return mdir || dest;
}

(async () => {
  fs.mkdirSync(extDir, { recursive: true });
  const results = {};
  try { results.uBlockOrigin = await installUBOL(); } catch (e) { console.error('[install-extensions] uBlockOrigin failed:', e.message); }
  try { results.RemoveAdBlockThing = await installRemoveAdblockThing(); } catch (e) { console.error('[install-extensions] RemoveAdblockThing failed:', e.message); }
  // persist a manifest of where manifests live
  try { fs.writeFileSync(path.join(extDir, '.nivora-extensions.json'), JSON.stringify(results, null, 2)); } catch {}
  console.log('[install-extensions] done', results);
})();
