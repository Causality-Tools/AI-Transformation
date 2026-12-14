'use strict';

// Runs suite.js inside the installed VS Code, as an extension development host, on a made-up workspace in a fresh
// temporary folder. It uses its own user data and extensions folders, so personal settings and extensions are never
// touched. Set VSCODE_BIN to the editor's executable when it is not in the usual place.
//
//   npm run test:host

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { makeTree, prefixed } = require('../tree');
const { WORKSPACE } = require('./fixture');

const REPO = path.resolve(__dirname, '..', '..');
const TIMEOUT_MS = 120_000;

function editor() {
  if (process.env.VSCODE_BIN) return process.env.VSCODE_BIN;
  switch (process.platform) {
    case 'darwin':
      return '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
    case 'win32':
      return path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe');
    default:
      return '/usr/share/code/code';
  }
}

function main() {
  const bin = editor();
  if (!fs.existsSync(bin)) {
    console.error(`VS Code was not found at ${bin}. Set VSCODE_BIN to its executable.`);
    return Promise.resolve(1);
  }

  // One temporary folder holds the workspace, the editor's own data and the suite's result.json.
  const scratch = fs.realpathSync(makeTree(prefixed('workspace', WORKSPACE)));
  const workspace = path.join(scratch, 'workspace');
  const args = [
    `--extensionDevelopmentPath=${REPO}`,
    `--extensionTestsPath=${path.join(__dirname, 'suite.js')}`,
    `--user-data-dir=${path.join(scratch, 'user-data')}`,
    `--extensions-dir=${path.join(scratch, 'extensions')}`,
    '--disable-extensions',
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
    '--disable-telemetry',
    '--new-window',
    workspace,
  ];
  // Started from a VS Code terminal, this variable would make the editor run as plain Node.
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  return new Promise((resolve) => {
    const child = spawn(bin, args, { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.on('error', (err) => {
      clearTimeout(timer);
      console.error(`Could not start VS Code: ${err.message}`);
      resolve(1);
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      const resultFile = path.join(scratch, 'result.json');
      if (!fs.existsSync(resultFile)) {
        console.error(`The suite wrote no result (exit ${code}${signal ? `, ${signal}` : ''}).`);
        console.error(stderr.split('\n').slice(-20).join('\n'));
        return resolve(1);
      }
      const { checks } = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
      for (const c of checks) console.log(`${c.ok ? '✔' : '✖'} ${c.name}${c.ok ? '' : `\n    ${c.error}`}`);
      const failed = checks.filter((c) => !c.ok).length;
      console.log(`host checks: ${checks.length - failed} passed, ${failed} failed`);
      fs.rmSync(scratch, { recursive: true, force: true });
      resolve(failed || code ? 1 : 0);
    });
  });
}

main().then((code) => process.exit(code));
