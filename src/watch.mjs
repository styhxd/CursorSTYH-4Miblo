// Companion for CursorSTYH 4Miblo.
// Official hooks already show working / finished. This program adds:
//   - needs you, with the yellow alert, without approving anything
//   - a Cursor page with usage, only while Cursor is open
// While Cursor is working, this page takes the App screen. When Cursor is
// quiet, the pet and Meu computador stay in the normal rotation.

import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MibloStatus, MibloError } from '@miblo/status';
import { readCursorUsage } from './usage.mjs';

if (!process.env.MIBLO_TOKEN) {
  const tokenFile = path.join(process.env.LOCALAPPDATA || '', 'Miblo', 'data', 'sdk.token');
  if (fs.existsSync(tokenFile)) process.env.MIBLO_TOKEN = fs.readFileSync(tokenFile, 'utf8').trim();
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE = path.join(ROOT, 'state');
const EVENTS = path.join(STATE, 'events.jsonl');
const HOOKS = path.join(os.homedir(), '.cursor', 'hooks.json');
const PAGE = 'src/page.html';
const TOOL = 'CursorDesk';

function hookCmd(file, marker) {
  const full = path.join(ROOT, 'hooks', file);
  return `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${full}" ${marker} --harness cursor`;
}

const HOOK_CMD = hookCmd('cursor-hook.ps1', 'hook.js');
const REPLY_CMD = hookCmd('cursor-reply.ps1', 'reply-hook.js');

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

fs.mkdirSync(STATE, { recursive: true });

function clip(s, n) {
  const t = String(s ?? '').replace(/[\r\n\t]/g, ' ').trim();
  return t.length > n ? t.slice(0, n) : t;
}

function folderName(p) {
  if (!p) return 'Cursor';
  const clean = String(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return clip(clean.split('/').pop() || 'Cursor', 22);
}

function ensureHooks() {
  let json;
  try {
    json = JSON.parse(fs.readFileSync(HOOKS, 'utf8'));
  } catch {
    json = { version: 1, hooks: {} };
  }
  if (!json.hooks || typeof json.hooks !== 'object') json.hooks = {};
  let changed = false;
  for (const ev of STATUS_EVENTS) {
    const want = [{ command: HOOK_CMD, timeout: 5 }];
    if (JSON.stringify(json.hooks[ev] ?? []) !== JSON.stringify(want)) {
      json.hooks[ev] = want;
      changed = true;
    }
  }
  const stopWant = [
    { command: HOOK_CMD, timeout: 5 },
    { command: REPLY_CMD, timeout: 5 },
  ];
  if (JSON.stringify(json.hooks.stop ?? []) !== JSON.stringify(stopWant)) {
    json.hooks.stop = stopWant;
    changed = true;
  }
  if (changed) fs.writeFileSync(HOOKS, JSON.stringify(json, null, 2) + '\n');
}

let hookWatch = 0;
try {
  fs.watch(HOOKS, () => {
    const now = Date.now();
    if (now - hookWatch < 15000) return;
    hookWatch = now;
    setTimeout(() => {
      try {
        ensureHooks();
      } catch {}
    }, 400);
  });
} catch {}

function readNewEvents(offset) {
  if (!fs.existsSync(EVENTS)) return { offset: 0, events: [] };
  const buf = fs.readFileSync(EVENTS);
  if (offset > buf.length) offset = 0;
  const chunk = buf.subarray(offset).toString('utf8');
  const events = [];
  for (const line of chunk.split(/\n/)) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {}
  }
  return { offset: buf.length, events };
}

function askApproval() {
  return new Promise((resolve) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'src', 'approval.ps1')],
      { windowsHide: true },
    );
    let out = '';
    child.stdout.on('data', (d) => {
      out += d.toString('utf8');
    });
    child.on('close', () => {
      try {
        resolve(JSON.parse(out.trim() || '{"waiting":false}'));
      } catch {
        resolve({ waiting: false, reason: '' });
      }
    });
    child.on('error', () => resolve({ waiting: false, reason: '' }));
    setTimeout(() => {
      try {
        child.kill();
      } catch {}
    }, 2500);
  });
}

function cursorOpen() {
  return new Promise((resolve) => {
    execFile('tasklist.exe', ['/FI', 'IMAGENAME eq Cursor.exe', '/NH'], { windowsHide: true }, (err, stdout) => {
      resolve(!err && /Cursor\.exe/i.test(String(stdout || '')));
    });
  });
}

const live = {
  folder: 'Cursor',
  state: 'idle',
  detail: 'à espera',
  tool: '',
  file: '',
  pendingAsk: false,
  lastEventAt: 0,
  doneUntil: 0,
  cursorOn: true,
  usage: { ok: false },
  lastGoodUsage: null,
};

function applyEvent(ev) {
  live.lastEventAt = Date.now();
  if (ev.folder) live.folder = folderName(ev.folder);
  if (ev.file) live.file = clip(ev.file, 22);
  const name = ev.event;
  if (name === 'sessionStart' || name === 'beforeSubmitPrompt') {
    live.state = 'working';
    live.detail = 'começou';
    live.pendingAsk = false;
    live.doneUntil = 0;
  } else if (name === 'preToolUse') {
    live.tool = ev.tool || live.tool;
    if (/^AskQuestion$/i.test(ev.tool || '')) {
      live.pendingAsk = true;
      live.state = 'needs_you';
      live.detail = 'pergunta no Cursor';
    } else {
      live.state = 'working';
      live.detail = clip(ev.file ? `${ev.tool || 'trabalhando'} · ${ev.file}` : ev.tool || 'trabalhando', 28);
    }
  } else if (
    name === 'postToolUse' ||
    name === 'postToolUseFailure' ||
    name === 'afterShellExecution' ||
    name === 'afterMCPExecution' ||
    name === 'afterFileEdit'
  ) {
    live.pendingAsk = false;
    live.tool = ev.tool || live.tool;
    live.state = 'working';
    live.detail = clip(ev.file || live.file ? `${ev.tool || live.tool || 'trabalhando'} · ${ev.file || live.file}` : ev.tool || live.tool || 'trabalhando', 28);
  } else if (name === 'afterAgentResponse') {
    if (live.state !== 'needs_you') live.detail = 'respondendo';
  } else if (name === 'stop') {
    live.pendingAsk = false;
    live.state = 'done';
    live.detail = 'terminou';
    live.doneUntil = Date.now() + 45000;
  } else if (name === 'sessionEnd') {
    live.pendingAsk = false;
    live.state = 'idle';
    live.detail = 'à espera';
  }
}

function pageData() {
  const u = live.usage?.ok ? live.usage : live.lastGoodUsage;
  return {
    state: live.state,
    folder: live.folder,
    file: live.file,
    detail: live.detail,
    total: u?.ok ? u.total : null,
    auto: u?.ok ? u.auto : null,
    api: u?.ok ? u.api : null,
    reset: u?.ok ? u.reset : '',
    limitsOk: !!u?.ok,
  };
}

async function safe(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof MibloError && (e.code === 'rate_limited' || e.code === 'busy' || e.code === 'no_card')) return null;
    throw e;
  }
}

async function main() {
  ensureHooks();
  const miblo = new MibloStatus();
  const hello = await miblo.hello();
  console.log(`Miblo ${hello.version}, API ${hello.api}`);

  const screen = miblo.screen({ tool: TOOL });
  await safe(() => screen.release());
  await safe(() => screen.clear());

  let pageOn = false;
  let job = null;
  let offset = 0;
  if (fs.existsSync(EVENTS)) {
    const prior = readNewEvents(0);
    offset = prior.offset;
    for (const ev of prior.events.slice(-40)) {
      if (ev.conversation === 'hook-smoke') continue;
      applyEvent(ev);
    }
  }
  let lastUsage = 0;
  let lastUi = 0;
  let lastHooks = 0;
  let lastProc = 0;
  let lastSent = '';
  let lastSession = '';
  let lastHold = '';
  let pageStamp = 0;
  let pinned = false;
  let lastPinAt = 0;
  let lastLimitsOff = 0;

  function holdDesk(on) {
    const args = on ? ['apps', 'pin', 'cursor-desk', 'always'] : ['apps', 'unpin'];
    execFile('cmd.exe', ['/c', 'miblo', ...args], { windowsHide: true }, () => {});
  }

  async function setPin(on) {
    if (pinned === on) return;
    const now = Date.now();
    if (now - lastPinAt < 11000) return;
    lastPinAt = now;
    holdDesk(on);
    try {
      await screen.show(on);
      pinned = on;
    } catch (e) {
      if (e instanceof MibloError && (e.code === 'rate_limited' || e.code === 'busy' || e.code === 'no_card')) {
        pinned = on;
        return;
      }
      console.error('pin:', e.code || e.message);
    }
  }

  async function ensurePage(data) {
    const stamp = fs.existsSync(path.join(ROOT, PAGE)) ? fs.statSync(path.join(ROOT, PAGE)).mtimeMs : 0;
    if (pageOn && stamp !== pageStamp) {
      await safe(() => screen.clear());
      pageOn = false;
      pinned = false;
      lastSent = '';
    }
    if (!pageOn) {
      await screen.page(PAGE, { data, quality: 'high', max: 'ultra', render: 'realtime' });
      pageOn = true;
      pageStamp = stamp;
      console.log(`página nova no Desk: ${PAGE}`);
    }
  }

  async function dropPage() {
    if (!pageOn) return;
    await safe(() => screen.release());
    await safe(() => screen.show(false));
    await safe(() => screen.clear());
    pageOn = false;
    pinned = false;
    lastSent = '';
  }

  const tick = async () => {
    const now = Date.now();
    if (now - lastHooks > 8000) {
      lastHooks = now;
      try {
        ensureHooks();
      } catch (e) {
        console.error('hooks:', e.message);
      }
    }

    if (now - lastProc > 4000) {
      lastProc = now;
      live.cursorOn = await cursorOpen();
    }

    const batch = readNewEvents(offset);
    offset = batch.offset;
    for (const ev of batch.events) {
      if (ev.conversation === 'hook-smoke') continue;
      applyEvent(ev);
    }

    if (now - lastUi > 1500) {
      lastUi = now;
      const ui = await askApproval();
      if (ui.waiting) {
        live.state = 'needs_you';
        live.detail = clip(ui.reason || 'aprove no Cursor', 40);
      } else if (live.pendingAsk) {
        live.state = 'needs_you';
        live.detail = 'pergunta no Cursor';
      } else if (live.state === 'needs_you') {
        live.state = live.lastEventAt && now - live.lastEventAt < 120000 ? 'working' : 'idle';
        live.detail = live.state === 'working' ? clip(live.tool || 'trabalhando', 28) : 'à espera';
      }
    }

    if (live.state === 'working' && live.lastEventAt && now - live.lastEventAt > 120000) {
      live.state = 'idle';
      live.detail = 'à espera';
    }
    if (live.state === 'done' && live.doneUntil && now > live.doneUntil) {
      live.state = 'idle';
      live.detail = 'à espera';
      live.doneUntil = 0;
    }

    if (now - lastUsage > 60000 || lastUsage === 0) {
      lastUsage = now;
      live.usage = await readCursorUsage();
      if (live.usage.ok) {
        live.lastGoodUsage = live.usage;
        console.log(
          `limites Cursor: ciclo ${live.usage.total ?? '–'}% auto ${live.usage.auto ?? '–'}% api ${live.usage.api ?? '–'}%`,
        );
      } else {
        console.log(`limites Cursor: ${live.usage.reason || 'indisponíveis'}`);
      }
    }

    if (now - lastLimitsOff > 60000 || lastLimitsOff === 0) {
      lastLimitsOff = now;
      execFile('cmd.exe', ['/c', 'miblo', 'rotate', 'off'], { windowsHide: true }, () => {});
    }

    if (!live.cursorOn) {
      live.state = 'idle';
      await setPin(false);
      await dropPage();
      if (job) {
        try {
          await job.end();
        } catch {}
        job = null;
        lastSession = '';
      }
      return;
    }

    const data = pageData();
    await ensurePage(data);
    const packed = JSON.stringify(data);
    if (packed !== lastSent) {
      lastSent = packed;
      try {
        await screen.data(data);
      } catch (e) {
        if (e instanceof MibloError && e.code === 'no_page') {
          pageOn = false;
          await ensurePage(data);
        } else if (!(e instanceof MibloError && e.code === 'rate_limited')) {
          console.error('tela:', e.code || e.message);
        }
      }
    }

    const hold = live.state === 'needs_you' ? 'needs' : live.state === 'done' ? 'done' : live.state === 'working' ? 'working' : '';
    if (hold) await setPin(true);
    else {
      if (pinned) await safe(() => screen.release());
      await setPin(false);
    }
    if (hold && hold !== lastHold) {
      lastHold = hold;
      if (hold !== 'working') await safe(() => screen.request({ seconds: hold === 'needs' ? 90 : 20 }));
    } else if (!hold && lastHold) {
      lastHold = '';
    }

    if (!job) {
      job = await miblo.session({
        tool: TOOL,
        title: 'CursorSTYH 4Miblo',
        cwd: ROOT,
        state: live.state === 'needs_you' ? 'needs_you' : 'idle',
        detail: live.state === 'needs_you' ? clip(live.detail, 64) : 'à espera',
      });
    }

    const sess = `${live.state}|${live.detail}`;
    if (sess !== lastSession) {
      lastSession = sess;
      try {
        if (live.state === 'needs_you') await job.needsYou(clip(live.detail, 64));
        else if (live.state === 'done') await job.done('terminou');
        else await job.idle('à espera');
      } catch (e) {
        if (e instanceof MibloError && e.code === 'unknown_session') {
          job = null;
        } else if (!(e instanceof MibloError && e.code === 'rate_limited')) {
          console.error('sessão:', e.code || e.message);
        }
      }
    }
  };

  await tick();
  setInterval(() => {
    tick().catch((e) => console.error(e.code || e.message || e));
  }, 700);
}

main().catch((e) => {
  console.error(e.code || e.message || e);
  process.exit(1);
});
