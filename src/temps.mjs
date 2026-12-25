// Temperatures for the secondary Desk page. SSD and GPU are read as the
// signed-in user. CPU comes from state/cpu.json, written by the elevated Dell
// reader, and only while that file is fresh.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'src', 'temps.ps1');

export function readTemps() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT],
      { windowsHide: true, timeout: 8000 },
      (err, stdout) => {
        if (err) return resolve(null);
        try {
          const data = JSON.parse(String(stdout || '').trim());
          resolve({
            cpu: Number.isFinite(data.cpu) ? data.cpu : null,
            gpu: Number.isFinite(data.gpu) ? data.gpu : null,
            disks: Array.isArray(data.disks)
              ? data.disks.slice(0, 2).map((d) => ({
                  name: String(d.name || 'SSD').slice(0, 8),
                  c: Number.isFinite(d.c) ? d.c : null,
                }))
              : [],
          });
        } catch {
          resolve(null);
        }
      },
    );
  });
}

export function cpuReaderFresh() {
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(ROOT, 'state', 'cpu.json'), 'utf8'));
    return Date.now() - Number(saved.t) < 20_000;
  } catch {
    return false;
  }
}
