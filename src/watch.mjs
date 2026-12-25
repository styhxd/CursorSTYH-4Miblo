// Companion for CursorSTYH 4Miblo.
// Official hooks already show working / finished. This program adds:
//   - needs you, with the yellow alert, without approving anything
//   - a Cursor page with usage and the command of the moment
// While Cursor works, this page has the Desk and Meu computador gets a short
// turn. When Cursor is quiet, Meu computador stays: the pet's own screen always
// carries "limites indisponíveis" here and Miblo has no setting to hide it.
//
// "Needs you" has three layers, so one blind spot does not silence it:
//   1. the scanner sees Run/Approve next to Skip/Reject in Cursor
//   2. the scanner is down or sees nothing, and a tool has been stuck a while
//   3. a command is past its own time limit and Cursor never got it back

import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MibloStatus, MibloError } from '@miblo/status';
import { readCursorUsage } from './usage.mjs';
import { readTemps } from './temps.mjs';

const MIBLO_DATA = path.join(process.env.LOCALAPPDATA || '', 'Miblo', 'data');

function loadToken() {
  const tokenFile = path.join(MIBLO_DATA, 'sdk.token');
  try {
    if (fs.existsSync(tokenFile)) process.env.MIBLO_TOKEN = fs.readFileSync(tokenFile, 'utf8').trim();
  } catch {}
}
loadToken();

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE = path.join(ROOT, 'state');
const EVENTS = path.join(STATE, 'events.jsonl');
const HEALTH = path.join(STATE, 'health.json');
const PIN_MARK = path.join(STATE, 'pin.txt');
const HOOKS = path.join(os.homedir(), '.cursor', 'hooks.json');
const PAGE = 'src/page.html';
const TOOL = 'CursorDesk';
const APP = 'cursor-desk';
const COMPUTER = 'computador';
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const CURSOR_TURN = 72_000;
const TEMPS_TURN = 8_000;
const COMPUTER_TURN = 8_000;
const QUIET_TEMPS_EVERY = 80_000;
const WARM_HOLD = 16_000;
const WARM_GAP = 48_000;
const QUIET_AFTER = 120_000;
const SCAN_STALE = 12_000;
const STUCK_WHEN_BLIND = 15_000;
const LIMIT_GRACE = 8_000;
const DEFAULT_LIMIT = 30_000;
const PENDING_MAX = 30 * 60_000;

fs.mkdirSync(STATE, { recursive: true });

// ---------------------------------------------------------------- helpers

function clip(s, n) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) : t;
}

function folderName(p) {
  if (!p) return 'Cursor';
  const clean = String(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return clip(clean.split('/').pop() || 'Cursor', 22);
}

const soft = (e) => e instanceof MibloError && ['rate_limited', 'busy', 'no_card'].includes(e.code);
const away = (e) => e instanceof MibloError && ['bridge_unavailable', 'timeout', 'sdk_off', 'not_authorised', 'no_token'].includes(e.code);
const took = (r) => !r || r.delivered == null || r.delivered > 0;

async function safe(fn) {
  try {
    return await fn();
  } catch (e) {
    if (soft(e)) return null;
    throw e;
  }
}

function mibloCmd(args) {
  return new Promise((resolve) => {
    execFile('cmd.exe', ['/c', 'miblo', ...args], { windowsHide: true, timeout: 20_000 }, (err) => resolve(!err));
  });
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ hooks

function hookCmd(file, marker) {
  const full = path.join(ROOT, 'hooks', file);
  return `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${full}" ${marker} --harness cursor`;
}

const HOOK_CMD = hookCmd('cursor-hook.ps1', 'hook.js');
const REPLY_CMD = hookCmd('cursor-reply.ps1', 'reply-hook.js');
const WAKE_CMD = `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${path.join(ROOT, 'hooks', 'wake.ps1')}"`;

const STATUS_EVENTS = [
  'sessionStart',
  'sessionEnd',
  'beforeSubmitPrompt',
  'preToolUse',
  'postToolUse',
  'postToolUseFailure',
  'afterShellExecution',
  'afterMCPExecution',
  'afterFileEdit',
  'afterAgentResponse',
  'stop',
  'preCompact',
];

function ensureHooks() {
  const json = readJson(HOOKS) || { version: 1, hooks: {} };
  if (!json.hooks || typeof json.hooks !== 'object') json.hooks = {};
  let changed = false;
  for (const ev of STATUS_EVENTS) {
    const want = [{ command: HOOK_CMD, timeout: 5 }];
    if (ev === 'stop') want.push({ command: REPLY_CMD, timeout: 5 });
    if (JSON.stringify(json.hooks[ev] ?? []) !== JSON.stringify(want)) {
      json.hooks[ev] = want;
      changed = true;
    }
  }
  // Fires when Cursor opens a folder, before any chat. Starts us if we are down.
  const wake = [{ command: WAKE_CMD, timeout: 5 }];
  if (JSON.stringify(json.hooks.workspaceOpen ?? []) !== JSON.stringify(wake)) {
    json.hooks.workspaceOpen = wake;
    changed = true;
  }
  if (changed) fs.writeFileSync(HOOKS, JSON.stringify(json, null, 2) + '\n');
}

// ----------------------------------------------------------------- events

function trimEvents() {
  try {
    if (fs.statSync(EVENTS).size < 2_000_000) return;
    const lines = fs.readFileSync(EVENTS, 'utf8').trimEnd().split('\n').slice(-200);
    fs.writeFileSync(EVENTS, lines.join('\n') + '\n');
  } catch {}
}

function readNewEvents(offset) {
  let fd;
  try {
    fd = fs.openSync(EVENTS, 'r');
  } catch {
    return { offset: 0, events: [] };
  }
  try {
    const size = fs.fstatSync(fd).size;
    if (offset > size) offset = 0;
    if (size === offset) return { offset, events: [] };
    const buf = Buffer.alloc(size - offset);
    const n = fs.readSync(fd, buf, 0, buf.length, offset);
    // A line still being written waits for the next read.
    const end = buf.subarray(0, n).lastIndexOf(10) + 1;
    const events = [];
    for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {}
    }
    return { offset: offset + end, events };
  } finally {
    fs.closeSync(fd);
  }
}

// ------------------------------------------------------------------ state

const live = {
  folder: 'Cursor',
  base: 'idle',
  tool: '',
  file: '',
  since: 0,
  until: 0,
  asking: false,
  lastEventAt: 0,
  doneUntil: 0,
  cursorOn: true,
  usage: null,
  usageWhy: '',
  temps: null,
  pending: new Map(),
  term: [],
};

// Kinds the page knows how to name, in its own language.
function kind(tool) {
  const t = String(tool || '');
  if (/^shell$/i.test(t)) return 'sh';
  if (/^MCP/i.test(t)) return 'mcp';
  if (/^(write|edit|strreplace|multiedit)/i.test(t)) return 'edit';
  if (/^(grep|glob|search|semanticsearch|list)/i.test(t)) return 'find';
  if (/^read/i.test(t)) return 'read';
  if (/^web/i.test(t)) return 'web';
  if (/^delete/i.test(t)) return 'del';
  if (/^task/i.test(t)) return 'task';
  if (/^askquestion/i.test(t)) return 'ask';
  return '';
}

function log(ev) {
  const shell = /^shell$/i.test(ev.tool || '');
  const text = shell ? ev.cmd || '' : ev.file || String(ev.tool || '').replace(/^MCP:?\s*/i, '');
  live.term.push({ id: ev.id || '', k: kind(ev.tool), t: clip(text, 64), s: 'run' });
  if (live.term.length > 6) live.term.shift();
}

function settle(id, s) {
  const line = id && live.term.find((x) => x.id === id);
  if (line) line.s = s;
}

function dropConversation(conv) {
  for (const [id, p] of live.pending) if (p.conv === conv) live.pending.delete(id);
  for (const l of live.term) if (l.s === 'run') l.s = 'ok';
}

function applyEvent(ev) {
  const at = Number(ev.t) || Date.now();
  live.lastEventAt = Math.max(live.lastEventAt, at);
  if (ev.folder) live.folder = folderName(ev.folder);
  const conv = ev.conversation || '';
  switch (ev.event) {
    case 'sessionStart':
      break;
    case 'beforeSubmitPrompt':
      dropConversation(conv);
      Object.assign(live, { base: 'working', since: at, until: 0, tool: '', file: '', asking: false });
      break;
    case 'preToolUse':
      Object.assign(live, { base: 'working', tool: ev.tool || '', file: ev.file || '' });
      live.asking = /^AskQuestion$/i.test(ev.tool || '');
      if (ev.id) live.pending.set(ev.id, { tool: ev.tool || '', at, limit: ev.limit, conv });
      log(ev);
      break;
    case 'afterShellExecution':
    case 'afterMCPExecution':
    case 'postToolUse':
    case 'postToolUseFailure':
      if (ev.id) live.pending.delete(ev.id);
      settle(ev.id, ev.event === 'postToolUseFailure' ? 'fail' : 'ok');
      if (/^AskQuestion$/i.test(ev.tool || '')) live.asking = false;
      live.base = 'working';
      break;
    case 'afterFileEdit':
      live.base = 'working';
      break;
    case 'afterAgentResponse':
      Object.assign(live, { tool: '', file: '' });
      break;
    case 'stop':
      dropConversation(conv);
      live.asking = false;
      live.base = 'done';
      live.until = at;
      live.doneUntil = at + 45_000;
      break;
    case 'sessionEnd':
      dropConversation(conv);
      live.asking = false;
      live.base = 'idle';
      break;
  }
}

function settleBase(now) {
  for (const [id, p] of live.pending) if (now - p.at > PENDING_MAX) live.pending.delete(id);
  if (live.base === 'done' && now > live.doneUntil) live.base = 'idle';
  if (live.base === 'working' && !live.pending.size && now - live.lastEventAt > QUIET_AFTER) live.base = 'idle';
}

// ---------------------------------------------------------------- scanner

const scan = { child: null, last: null, at: 0, startedAt: 0, waiting: false, misses: 0, restarts: 0 };

function startScanner() {
  scan.startedAt = Date.now();
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'src', 'approval.ps1'), '-Loop', '-ParentPid', String(process.pid)],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  scan.child = child;
  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      try {
        onScan(JSON.parse(line));
      } catch {}
    }
  });
  const gone = () => {
    if (scan.child === child) scan.child = null;
  };
  child.on('close', gone);
  child.on('error', gone);
}

function onScan(r) {
  scan.last = r;
  scan.at = Date.now();
  if (r.ok && r.waiting) {
    if (!scan.waiting) console.log(`precisa de você: ${r.kind} (${r.labels.join(' / ')}) em ${r.ms} ms`);
    scan.waiting = true;
    scan.misses = 0;
  } else if (scan.waiting && ++scan.misses >= 2) {
    // Two clean looks in a row: a card being redrawn does not end the alert.
    scan.waiting = false;
    console.log('precisa de você: resolvido');
  }
}

function watchScanner(now) {
  if (scan.child && now - Math.max(scan.at, scan.startedAt) > SCAN_STALE) {
    console.error('scanner parado, reiniciando');
    scan.waiting = false;
    try {
      scan.child.kill();
    } catch {}
    scan.child = null;
  }
  if (!scan.child && now - scan.startedAt > 3000) {
    if (scan.startedAt) scan.restarts++;
    startScanner();
  }
}

const BOOT = Date.now();
// Before the first look there is nothing to distrust yet.
const scannerSees = (now) => (!scan.last && now - BOOT < SCAN_STALE) || (!!scan.last?.ok && !scan.last.blind && now - scan.at < SCAN_STALE);

function limitMs(limit) {
  const n = Number(limit);
  if (limit == null || !Number.isFinite(n) || n < 0) return DEFAULT_LIMIT;
  return Math.max(n, 10_000);
}

// Returns why Cursor needs the person, or null.
function needsYou(now) {
  if (scan.waiting) {
    const word = { run: 'clique em Run no Cursor', ask: 'responda no Cursor' }[scan.last?.kind] || 'aprove no Cursor';
    return { layer: 'botões', word };
  }
  if (live.asking) return { layer: 'pergunta', word: 'responda no Cursor' };
  const sees = scannerSees(now);
  for (const p of live.pending.values()) {
    const age = now - p.at;
    const shell = /^shell$/i.test(p.tool);
    if (!sees && age > STUCK_WHEN_BLIND && (shell || /^(MCP|Delete|WebFetch)/i.test(p.tool))) {
      return { layer: 'scanner cego', word: 'confira o Cursor' };
    }
    if (shell && age > limitMs(p.limit) + LIMIT_GRACE) return { layer: 'relógio', word: 'confira o Cursor' };
  }
  return null;
}

// ------------------------------------------------------------------- page

function pageData(state, need, view) {
  const u = live.usage;
  const shell = /^shell$/i.test(live.tool);
  return {
    state,
    view: view === 'temps' ? 'temps' : 'cursor',
    folder: live.folder,
    file: shell ? '' : clip(live.file, 28),
    note: need ? need.word : '',
    since: live.since,
    until: live.until,
    term: live.term.map(({ k, t, s }) => ({ k, t, s })),
    auto: u ? u.auto : null,
    api: u ? u.api : null,
    reset: u ? u.reset : '',
    limitsOk: !!u,
    temps: live.temps,
  };
}

// -------------------------------------------------------------------- pin

const pin = { busy: false, checkedAt: 0, want: null, fails: 0 };

function heatBand(kind, c) {
  if (c == null || !Number.isFinite(Number(c))) return 'miss';
  const n = Number(c);
  const t = kind === 'cpu' ? [85, 92, 97] : kind === 'gpu' ? [75, 83, 87] : [65, 75, 82];
  if (n >= t[2]) return 'hot';
  if (n >= t[1]) return 'warm';
  if (n >= t[0]) return 'mild';
  return 'ok';
}

function heatWorst() {
  const t = live.temps;
  if (!t) return 'miss';
  const rank = { miss: 0, ok: 1, mild: 2, warm: 3, hot: 4 };
  return [heatBand('cpu', t.cpu), heatBand('gpu', t.gpu), ...(t.disks || []).map((d) => heatBand('disk', d.c))]
    .reduce((w, lv) => (rank[lv] > rank[w] ? lv : w), 'ok');
}

function heatHold(now) {
  const lv = heatWorst();
  // Yellow is common on these NVMe drives. It stays in the short glance, not on the Desk.
  if (lv === 'hot') return true;
  if (lv === 'warm') return now % (WARM_HOLD + WARM_GAP) < WARM_HOLD;
  return false;
}

function wantedDesk(state, now, codingSince) {
  if (state === 'needs_you' || state === 'done') return { pin: APP, view: 'cursor' };
  // Orange gets a short hold. Red keeps the Desk until it cools.
  if (heatHold(now)) return { pin: APP, view: 'temps' };
  const computer = readJson(path.join(MIBLO_DATA, 'apps.json'))?.enabled?.includes(COMPUTER);
  // Quiet: never back to the pet, whose screen always says "limites indisponíveis".
  if (state !== 'working') {
    if (live.cursorOn && now % QUIET_TEMPS_EVERY < TEMPS_TURN) return { pin: APP, view: 'temps' };
    return { pin: computer ? COMPUTER : live.cursorOn ? APP : '', view: 'cursor' };
  }
  const cycle = CURSOR_TURN + TEMPS_TURN + (computer ? COMPUTER_TURN : 0);
  const t = (now - codingSince) % cycle;
  if (t < CURSOR_TURN) return { pin: APP, view: 'cursor' };
  if (t < CURSOR_TURN + TEMPS_TURN) return { pin: APP, view: 'temps' };
  return { pin: computer ? COMPUTER : APP, view: 'cursor' };
}

// Compares with what Miblo really holds, so a command that failed is retried.
async function syncPin(want, screen, now, quiet = false) {
  if (pin.busy || (want === pin.want && now - pin.checkedAt < 5000)) return;
  pin.busy = true;
  pin.want = want;
  pin.checkedAt = now;
  try {
    const held = readJson(path.join(MIBLO_DATA, 'apps.json'))?.pin?.id || '';
    if (held === want) {
      pin.fails = 0;
      return;
    }
    const mine = held === APP || (fs.existsSync(PIN_MARK) && fs.readFileSync(PIN_MARK, 'utf8') === held);
    // While quiet, a pin the person placed stays.
    if (quiet && held && !mine) return;
    if (!want) {
      // Only take off a pin this program placed.
      if (mine) {
        console.log('Desk: rodízio normal');
        await mibloCmd(['apps', 'unpin']);
      }
      return;
    }
    fs.writeFileSync(PIN_MARK, want);
    const ok = await mibloCmd(['apps', 'pin', want, 'always']);
    console.log(`Desk: ${want}${ok ? '' : ' (falhou, tenta de novo)'}`);
    if (!ok && ++pin.fails >= 2 && want === APP) await safe(() => screen.show(true));
  } finally {
    pin.busy = false;
  }
}

// ------------------------------------------------------------------- main

function cursorOpen() {
  return new Promise((resolve) => {
    execFile('tasklist.exe', ['/FI', 'IMAGENAME eq Cursor.exe', '/NH'], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      // A failed check keeps the last answer instead of closing the page.
      resolve(err ? live.cursorOn : /Cursor\.exe/i.test(String(stdout || '')));
    });
  });
}

let tempsBusy = false;
async function refreshTemps() {
  if (tempsBusy) return;
  tempsBusy = true;
  try {
    const next = await readTemps();
    if (next) live.temps = next;
  } finally {
    tempsBusy = false;
  }
}

function wakeCpuReader() {
  execFile('schtasks.exe', ['/Run', '/TN', 'CursorSTYH-CPU'], { windowsHide: true, timeout: 8000 }, () => {});
}

async function refreshUsage() {
  const u = await readCursorUsage();
  if (u.ok) {
    live.usage = u;
    live.usageWhy = '';
    console.log(`limites Cursor: ciclo ${u.total ?? '–'}% auto ${u.auto ?? '–'}% api ${u.api ?? '–'}%`);
  } else {
    live.usageWhy = u.reason || 'indisponíveis';
    console.log(`limites Cursor: ${live.usageWhy}`);
  }
}

async function main() {
  ensureHooks();
  trimEvents();
  wakeCpuReader();
  refreshTemps().catch(() => {});

  const prior = readNewEvents(0);
  let offset = prior.offset;
  // The task may have started long before the last events.
  live.since = Number(prior.events.findLast((ev) => ev.event === 'beforeSubmitPrompt')?.t) || 0;
  for (const ev of prior.events.slice(-60)) if (ev.conversation !== 'hook-smoke') applyEvent(ev);

  let miblo = null;
  let screen = null;
  let linked = false;
  let awayLogged = false;
  let deskAway = false;
  let job = null;
  let pageOn = false;
  let pageStamp = 0;
  let lastSent = '';
  let lastSession = '';
  let codingSince = 0;
  let layer = '';
  const last = { hooks: 0, proc: 0, usage: 0, temps: 0, cpu: 0, limits: 0, health: 0, hello: 0 };
  const due = (key, ms, now) => (now - last[key] >= ms ? ((last[key] = now), true) : false);

  async function connect() {
    loadToken();
    try {
      if (linked && miblo) {
        await miblo.hello();
        return true;
      }
      const next = new MibloStatus();
      const hello = await next.hello();
      miblo = next;
      screen = miblo.screen({ tool: TOOL });
      console.log(awayLogged ? 'Miblo de volta' : `CursorSTYH 4Miblo ${VERSION}, Miblo ${hello.version}, API ${hello.api}`);
      linked = true;
      awayLogged = false;
      pageOn = false;
      job = null;
      lastSession = '';
      await safe(() => screen.release());
      await safe(() => screen.clear());
      return true;
    } catch (e) {
      if (!awayLogged) console.error('Miblo fora:', e.code || e.message || e);
      linked = false;
      awayLogged = true;
      pageOn = false;
      job = null;
      lastSession = '';
      if (e instanceof MibloError && (e.code === 'not_authorised' || e.code === 'no_token')) delete process.env.MIBLO_TOKEN;
      return false;
    }
  }

  async function ensurePage(data) {
    const stamp = fs.statSync(path.join(ROOT, PAGE)).mtimeMs;
    if (pageOn && stamp !== pageStamp) {
      // The Hub keeps the old HTML while the file name is the same.
      await safe(() => screen.clear());
      pageOn = false;
    }
    if (pageOn) return;
    const sent = await screen.page(PAGE, { data, quality: 'high', max: 'ultra', render: 'realtime' });
    if (!took(sent)) {
      pageOn = false;
      if (!deskAway) console.log('Miblo Desk desligado');
      deskAway = true;
      return;
    }
    if (deskAway) console.log('Miblo Desk de volta');
    deskAway = false;
    pageOn = true;
    pageStamp = stamp;
    lastSent = JSON.stringify(data);
    console.log(`página nova no Desk: ${PAGE}`);
  }

  async function sendPage(data) {
    await ensurePage(data);
    if (!pageOn) return;
    const packed = JSON.stringify(data);
    if (packed === lastSent) return;
    try {
      const sent = await screen.data(data);
      if (!took(sent)) {
        pageOn = false;
        return;
      }
      lastSent = packed;
    } catch (e) {
      if (e instanceof MibloError && e.code === 'no_page') pageOn = false;
      else if (!soft(e)) throw e;
    }
  }

  async function sendSession(state, need) {
    const sess = `${state}|${need?.word || ''}`;
    if (job && sess === lastSession) return;
    try {
      job ??= await miblo.session({ tool: TOOL, title: 'CursorSTYH 4Miblo', cwd: ROOT, state: 'idle', detail: 'à espera' });
      if (state === 'needs_you') await job.needsYou(need.word);
      else if (state === 'done') await job.done('terminou');
      else await job.idle('à espera');
      // Only now: an alert refused by the rate limit is sent again.
      lastSession = sess;
    } catch (e) {
      if (e instanceof MibloError && e.code === 'unknown_session') job = null;
      else if (!soft(e)) throw e;
    }
  }

  async function closeAll() {
    if (pageOn) {
      await safe(() => screen.release());
      await safe(() => screen.clear());
      pageOn = false;
      lastSent = '';
    }
    if (job) {
      await job.end().catch(() => {});
      job = null;
      lastSession = '';
    }
  }

  const tick = async () => {
    const now = Date.now();
    if (process.env.CURSORSTYH_PARENT) {
      try {
        process.kill(Number(process.env.CURSORSTYH_PARENT), 0);
      } catch {
        process.exit(0);
      }
    }
    if (due('hooks', 15_000, now)) {
      try {
        ensureHooks();
      } catch (e) {
        console.error('hooks:', e.message);
      }
    }
    if (due('proc', 4000, now)) live.cursorOn = await cursorOpen();
    if (due('usage', 60_000, now)) refreshUsage().catch((e) => console.error('limites:', e.message));
    if (due('temps', 4000, now)) refreshTemps().catch(() => {});
    if (due('cpu', 30_000, now)) wakeCpuReader();
    if (!linked || due('hello', 8000, now)) await connect();
    if (linked && due('limits', 60_000, now)) mibloCmd(['rotate', 'off']);

    const batch = readNewEvents(offset);
    offset = batch.offset;
    for (const ev of batch.events) if (ev.conversation !== 'hook-smoke') applyEvent(ev);
    settleBase(now);
    if (live.cursorOn) watchScanner(now);

    const need = live.cursorOn ? needsYou(now) : null;
    const state = !live.cursorOn ? 'idle' : need ? 'needs_you' : live.base;
    if ((need?.layer || '') !== layer) {
      layer = need?.layer || '';
      if (layer) console.log(`alerta pela camada: ${layer}`);
    }
    if (state === 'working') codingSince ||= now;
    else if (state === 'idle') codingSince = 0;

    if (due('health', 3000, now)) {
      fs.writeFileSync(
        HEALTH,
        JSON.stringify({
          t: now,
          version: VERSION,
          pid: process.pid,
          state,
          layer,
          pending: [...live.pending.values()].map((p) => ({ tool: p.tool, s: Math.round((now - p.at) / 1000), limit: p.limit ?? null })),
          scan: scan.last && { ...scan.last, ageMs: now - scan.at, restarts: scan.restarts },
          pin: pin.want,
          view: live.view || 'cursor',
          temps: live.temps,
          usage: live.usage ? 'ok' : live.usageWhy,
        }),
      );
    }

    // Miblo or the Desk can be off. Waiting is not a crash.
    if (!linked) return true;

    // The alert goes first: a page or pin problem must not hold it back.
    const desk = wantedDesk(live.cursorOn ? state : 'idle', now, codingSince);
    live.view = desk.view;
    const hold = desk.view === 'temps';
    const steps = live.cursorOn || hold
      ? [
          ...(live.cursorOn ? [['sessão', () => sendSession(state, need)]] : []),
          ['tela', () => sendPage(pageData(state, need, desk.view))],
          ['pin', () => syncPin(desk.pin, screen, now, state === 'idle' && !hold)],
        ]
      : [
          ['pin', () => syncPin(desk.pin, screen, now, true)],
          ['fechar', closeAll],
        ];
    let failed = 0;
    for (const [name, step] of steps) {
      try {
        await step();
      } catch (e) {
        if (away(e)) {
          linked = false;
          pageOn = false;
          job = null;
          return true;
        }
        failed++;
        console.error(`${name}:`, e.code || e.message || e);
      }
    }
    return failed < steps.length;
  };

  // One tick at a time. After a minute of nothing but errors, leave: run.mjs
  // starts a clean copy. Miblo being off does not count.
  let lastGood = Date.now();
  for (;;) {
    try {
      if (await tick()) lastGood = Date.now();
    } catch (e) {
      console.error(e.code || e.message || e);
    }
    if (Date.now() - lastGood > 60_000) process.exit(1);
    await new Promise((r) => setTimeout(r, 600));
  }
}

main().catch((e) => {
  console.error(e.code || e.message || e);
  process.exit(1);
});
