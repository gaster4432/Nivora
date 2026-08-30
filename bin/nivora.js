#!/usr/bin/env node
/**
 * Nivora CLI — Gaster 4432
 * Copyright (c) 2026 Gaster 4432. Licensed under MIT.
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const projectRoot = path.join(__dirname, '..');
const electronBin = path.join(projectRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron');

function run() {
  const args = process.argv.slice(2);
  // Help
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Nivora v${require('../package.json').version} — by Gaster 4432
Copyright (c) 2026 Gaster 4432 — MIT License
https://github.com/gaster4432/Nivora

Usage:
  nivora              Launch Nivora browser
  nivora --help       Show this help
  nivora --version    Show version

Or via npm scripts:
  npm start           Launch via electron .
  npm run dev         Launch with logging
  npm run build       Build installer via electron-builder

Docs: https://github.com/gaster4432/Nivora#readme
`);
    process.exit(0);
  }
  if (args.includes('--version') || args.includes('-v')) {
    console.log(require('../package.json').version);
    process.exit(0);
  }

  // Prefer local electron
  let cmd = electronBin;
  let cmdArgs = [projectRoot, ...args];
  if (!fs.existsSync(electronBin) && !fs.existsSync(electronBin.replace('.cmd',''))) {
    // Fallback to npx electron
    cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    cmdArgs = ['electron', projectRoot, ...args];
  }
  const child = spawn(cmd, cmdArgs, { stdio: 'inherit', shell: process.platform === 'win32' });
  child.on('exit', (code) => process.exit(code ?? 0));
}

run();
