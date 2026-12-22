// Keeps the companion alive. Starts watch.mjs, starts it again when it ends,
// and replaces it when its heartbeat (state/health.json) stops.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE = path.join(ROOT, 'state');
const HEALTH = path.join(STATE, 'health.json');
const LOG = path.join(STATE, 'companion.log');
const STALE = 60_000;

fs.mkdirSync(STATE, { recursive: true });
try {
  if (fs.statSync(LOG).size > 500_000) fs.renameSync(LOG, LOG + '.old');
} catch {}

const PIDFILE = path.join(STATE, 'run.pid');

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Cursor may ask to start us while we are already running.
try {
  const old = Number(fs.readFileSync(PIDFILE, 'utf8'));
  if (old && old !== process.pid && alive(old)) process.exit(0);
} catch {}
fs.writeFileSync(PIDFILE, String(process.pid));


function note(text) {
  try {
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${String(text).trimEnd()}\n`);
  } catch {}
}

let child = null;
let startedAt = 0;
let wait = 2000;

function start() {
  startedAt = Date.now();
  child = spawn(process.execPath, [path.join('src', 'watch.mjs')], {
    cwd: ROOT,
    windowsHide: true,
    env: { ...process.env, CURSORSTYH_PARENT: String(process.pid) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', note);
  child.stderr.on('data', note);
  child.on('error', (e) => note(`não abriu: ${e.message}`));
  child.on('close', (code) => {
    // Miblo may still be opening after login: try again, more slowly each time.
    wait = Date.now() - startedAt > 120_000 ? 2000 : Math.min(wait * 2, 60_000);
    note(`companion saiu (${code}), volta em ${wait / 1000}s`);
    setTimeout(start, wait);
  });
}

setInterval(() => {
  if (!child || child.exitCode !== null || Date.now() - startedAt < STALE) return;
  let beat = 0;
  try {
    beat = JSON.parse(fs.readFileSync(HEALTH, 'utf8')).t;
  } catch {}
  if (Date.now() - beat > STALE) {
    note('companion sem sinal, trocando');
    child.kill();
  }
}, 10_000);

start();
