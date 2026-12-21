// Reads Cursor usage from the local session Cursor already stores, then asks
// Cursor's own dashboard. Only percentages and reset times leave this file.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'state', 'usage.json');
const STATE_DB = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'Cursor',
  'User',
  'globalStorage',
  'state.vscdb',
);
const LOCAL_STATE = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'Cursor',
  'Local State',
);

let cachedKey = null;

function unwrap(raw) {
  if (raw == null) return '';
  let s = typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
  s = s.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1);
  }
  return s.trim();
}

function dpapiUnprotect(buf) {
  const out = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Add-Type -AssemblyName System.Security; $in=[Convert]::FromBase64String($env:MIBLO_DPAPI); $out=[System.Security.Cryptography.ProtectedData]::Unprotect($in,$null,"CurrentUser"); [Convert]::ToBase64String($out)',
    ],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, MIBLO_DPAPI: buf.toString('base64') },
    },
  );
  return Buffer.from(out.trim(), 'base64');
}

function oscryptKey() {
  if (cachedKey) return cachedKey;
  if (!fs.existsSync(LOCAL_STATE)) return null;
  const json = JSON.parse(fs.readFileSync(LOCAL_STATE, 'utf8'));
  const enc = Buffer.from(String(json?.os_crypt?.encrypted_key || ''), 'base64');
  if (enc.length < 6 || enc.subarray(0, 5).toString() !== 'DPAPI') return null;
  const key = dpapiUnprotect(enc.subarray(5));
  if (key.length !== 32) return null;
  cachedKey = key;
  return key;
}

function decryptSafe(raw) {
  let s = unwrap(raw);
  if (!s) return '';
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s);
      s = String(o.access_token || o.accessToken || o.token || o.refresh_token || o.refreshToken || s);
    } catch {
      // keep original
    }
  }
  if (!s.startsWith('cursor-safe-storage:')) return s;
  const blob = Buffer.from(s.split(':').slice(2).join(':'), 'base64');
  if (blob.length < 32 || blob.subarray(0, 3).toString() !== 'v10') return '';
  const key = oscryptKey();
  if (!key) return '';
  const nonce = blob.subarray(3, 15);
  const tag = blob.subarray(blob.length - 16);
  const data = blob.subarray(15, blob.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8').trim();
}

function readItem(db, key) {
  try {
    const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(key);
    if (!row || row.value == null) return null;
    return decryptSafe(row.value);
  } catch {
    return null;
  }
}

function loadAuth() {
  if (!fs.existsSync(STATE_DB)) return null;
  const db = new DatabaseSync(STATE_DB, { readOnly: true });
  try {
    const access = readItem(db, 'cursorAuth/accessToken');
    const refresh = readItem(db, 'cursorAuth/refreshToken');
    let userId = readItem(db, 'cursorAuth/stripeMembershipAuthId') || '';
    if (userId.startsWith('{')) {
      try {
        userId = JSON.parse(userId).authId || '';
      } catch {
        userId = '';
      }
    }
    if ((!userId || userId.includes('{')) && access && access.split('.').length === 3) {
      try {
        const payload = JSON.parse(Buffer.from(access.split('.')[1], 'base64url').toString('utf8'));
        const sub = String(payload.sub || '');
        userId = sub.includes('|') ? sub.split('|').pop() : sub;
      } catch {
        // opaque token
      }
    }
    return { access, refresh, userId: userId || '' };
  } finally {
    db.close();
  }
}

function pct(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

function resetLabel(end) {
  if (end == null || end === '') return '';
  const ms = typeof end === 'number' ? end : Date.parse(end) || Number(end);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms > 1e12 ? ms : ms * 1000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${mi}`;
}

function fromPeriod(usage) {
  const plan = usage?.planUsage ?? {};
  const total =
    pct(plan.totalPercentUsed) ??
    (Number.isFinite(Number(plan.limit)) && Number(plan.limit) > 0 && Number.isFinite(Number(plan.includedSpend))
      ? pct((100 * Number(plan.includedSpend)) / Number(plan.limit))
      : null);
  return {
    ok: total != null || pct(plan.autoPercentUsed) != null || pct(plan.apiPercentUsed) != null,
    total,
    auto: pct(plan.autoPercentUsed),
    api: pct(plan.apiPercentUsed),
    reset: resetLabel(usage?.billingCycleEnd),
  };
}

function fromSummary(body) {
  const plan = body?.individualUsage?.plan || body?.planUsage || body?.plan || body;
  const total =
    pct(plan.totalPercentUsed) ??
    pct(body?.totalPercentUsed) ??
    (Number.isFinite(Number(plan.used)) && Number.isFinite(Number(plan.limit)) && Number(plan.limit) > 0
      ? pct((100 * Number(plan.used)) / Number(plan.limit))
      : null);
  return {
    ok: total != null || pct(plan.autoPercentUsed) != null || pct(plan.apiPercentUsed) != null,
    total,
    auto: pct(plan.autoPercentUsed),
    api: pct(plan.apiPercentUsed),
    reset: resetLabel(body?.billingCycleEnd || plan.billingCycleEnd || body?.endOfMonth),
  };
}

function dashHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    'x-cursor-client-type': 'ide',
  };
}

async function postPeriod(token) {
  const res = await fetch('https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage', {
    method: 'POST',
    headers: dashHeaders(token),
    body: '{}',
  });
  return { status: res.status, body: res.ok ? await res.json() : null };
}

async function getSummary(token, userId) {
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (userId) headers.Cookie = `WorkosCursorSessionToken=${encodeURIComponent(`${userId}::${token}`)}`;
  const res = await fetch('https://cursor.com/api/usage-summary', { headers });
  if (res.ok) return { status: res.status, body: await res.json() };
  const dash = await fetch('https://cursor.com/api/dashboard/get-current-period-usage', {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  return { status: dash.status, body: dash.ok ? await dash.json() : null };
}

async function refreshAccess(refresh) {
  if (!refresh) return { token: null, status: 0 };
  const res = await fetch('https://api2.cursor.sh/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      client_id: 'KbZUR41cY7W6zRSdpSUJ7I7mLYBKOCmB',
      refresh_token: refresh,
    }),
  });
  if (!res.ok) return { token: null, status: res.status };
  const body = await res.json();
  const token = body.access_token || body.accessToken || null;
  return { token: token || null, status: res.status, logout: !!body.shouldLogout };
}

function readDiskCache() {
  try {
    const cached = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    if (cached?.ok && (cached.total != null || cached.auto != null || cached.api != null)) return cached;
  } catch {}
  return null;
}

function writeDiskCache(usage) {
  try {
    fs.mkdirSync(path.dirname(CACHE), { recursive: true });
    fs.writeFileSync(CACHE, JSON.stringify({ ...usage, at: Date.now() }));
  } catch {}
}

async function fromToken(token, userId) {
  const period = await postPeriod(token);
  if (period.status === 200 && period.body) {
    const parsed = fromPeriod(period.body);
    if (parsed.ok) return parsed;
  }
  const summary = await getSummary(token, userId);
  if (summary.status === 200 && summary.body) {
    const parsed = fromPeriod(summary.body).ok ? fromPeriod(summary.body) : fromSummary(summary.body);
    if (parsed.ok) return parsed;
  }
  return { ok: false, status: period.status || summary.status };
}

export async function readCursorUsage() {
  const disk = readDiskCache();
  let auth = null;
  try {
    auth = loadAuth();
  } catch {
    auth = null;
  }
  if (!auth?.access) return disk || { ok: false, reason: 'sem sessão do Cursor' };

  try {
    const first = await fromToken(auth.access, auth.userId);
    if (first.ok) {
      writeDiskCache(first);
      return first;
    }
    if (auth.refresh) {
      const refreshed = await refreshAccess(auth.refresh);
      if (refreshed.token) {
        const second = await fromToken(refreshed.token, auth.userId);
        if (second.ok) {
          writeDiskCache(second);
          return second;
        }
      }
    }
  } catch {
    // keep the last good percentages
  }
  return disk || { ok: false, reason: 'limites indisponíveis' };
}
