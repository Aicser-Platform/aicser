#!/usr/bin/env node
/**
 * Runs `next dev --turbo` and restarts it when the dev server grows past a memory ceiling.
 *
 * Why: Turbopack (Next 16) keeps the compile state of every route it has served and never
 * evicts it (`onDemandEntries` does not apply, `turbopackMemoryLimit` does not cap it). Each new
 * route adds roughly 190 MB (source maps off, see next.config.mjs), so a long session reaches 8+ GB.
 * NEXT_LOW_MEM also turns the persistent Turbopack cache off, so a restart is back at ~1.5 GB and
 * the browser reconnects by itself; pages opened before the restart compile again on first visit.
 * Measurements: .claude/scratch/plugin-optimization/minggu-03-frontend-echarts/74-*.md
 *
 * Env:
 *   DEV_WATCHDOG_MAX_MB      ceiling for the next-server footprint, default 5120. 0 disables the watchdog.
 *   DEV_WATCHDOG_INTERVAL_S  seconds between checks, default 5.
 *   DEV_WATCHDOG_HARD_FACTOR restart at once, without waiting for a second reading or the minimum
 *                            uptime, above ceiling x this factor. Default 1.15 (about 5.9 GB with
 *                            the default ceiling).
 *   DEV_WATCHDOG_MIN_UPTIME_S  no ordinary restart before the server has run this long, default 20.
 * Extra CLI args are passed to `next dev`, e.g. `npm run dev:turbo:lite -- -p 3001`.
 *
 * Footprint is what Activity Monitor shows (macOS `footprint`); elsewhere RSS is used.
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nextBin = path.join(root, 'node_modules', '.bin', 'next');
const maxMb = Number.parseInt(process.env.DEV_WATCHDOG_MAX_MB ?? '5120', 10);
const intervalMs = Math.max(2, Number.parseInt(process.env.DEV_WATCHDOG_INTERVAL_S ?? '5', 10)) * 1000;
const minUptimeMs = Number.parseInt(process.env.DEV_WATCHDOG_MIN_UPTIME_S ?? '20', 10) * 1000;
const hardMb = maxMb * Number.parseFloat(process.env.DEV_WATCHDOG_HARD_FACTOR ?? '1.15');
const args = ['dev', '--turbo', ...process.argv.slice(2)];
const tag = '[dev-watchdog]';

let child = null;
let timer = null;
let overCount = 0;
let restarting = false;
let stopping = false;
let startedAt = 0;
const restarts = [];

function descendants(pid) {
  try {
    const out = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' });
    const kids = out.split('\n').map((s) => Number.parseInt(s, 10)).filter(Boolean);
    return kids.flatMap((k) => [k, ...descendants(k)]);
  } catch {
    return [];
  }
}

function toMb(value, unit) {
  const n = Number.parseFloat(value);
  const scale = { B: 1 / 1048576, KB: 1 / 1024, MB: 1, GB: 1024, TB: 1048576 }[unit] ?? 1;
  return n * scale;
}

// Largest footprint among the dev server's processes (next-server is a child of `next dev`).
function memoryMb(pid) {
  let largest = 0;
  for (const p of [pid, ...descendants(pid)]) {
    let mb = 0;
    if (process.platform === 'darwin') {
      try {
        const out = execFileSync('footprint', ['-p', String(p)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        const m = out.match(/Footprint:\s*([\d.]+)\s*([KMGT]?B)/);
        if (m) mb = toMb(m[1], m[2]);
      } catch {
        /* fall through to RSS */
      }
    }
    if (!mb) {
      try {
        mb = Number.parseInt(execFileSync('ps', ['-o', 'rss=', '-p', String(p)], { encoding: 'utf8' }), 10) / 1024 || 0;
      } catch {
        mb = 0;
      }
    }
    largest = Math.max(largest, mb);
  }
  return largest;
}

function start() {
  overCount = 0;
  startedAt = Date.now();
  // Own process group, so a restart takes next-server down with it.
  child = spawn(nextBin, args, { cwd: root, stdio: 'inherit', env: process.env, detached: true });
  child.on('exit', (code, signal) => {
    clearInterval(timer);
    if (stopping) process.exit(code ?? 0);
    if (restarting) {
      restarting = false;
      start();
      return;
    }
    process.exit(code ?? (signal ? 1 : 0));
  });
  if (maxMb > 0) timer = setInterval(check, intervalMs);
}

function check() {
  if (!child || restarting) return;
  const mb = memoryMb(child.pid);
  // Two readings in a row, so a compile spike alone does not trigger a restart, unless the
  // server is already past the hard limit.
  overCount = mb > maxMb ? overCount + 1 : 0;
  const hard = mb > hardMb;
  if (!hard && (overCount < 2 || Date.now() - startedAt < minUptimeMs)) return;
  console.log(`\n${tag} next-server at ${(mb / 1024).toFixed(1)} GB > ${(maxMb / 1024).toFixed(1)} GB, restarting (DEV_WATCHDOG_MAX_MB)\n`);
  const now = Date.now();
  restarts.push(now);
  while (restarts.length && now - restarts[0] > 10 * 60 * 1000) restarts.shift();
  if (restarts.length >= 4) {
    console.log(`${tag} ${restarts.length} restarts in 10 minutes; consider a higher DEV_WATCHDOG_MAX_MB`);
  }
  restarting = true;
  killGroup('SIGTERM');
  setTimeout(() => restarting && killGroup('SIGKILL'), 10000).unref();
}

function killGroup(signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    /* already gone */
  }
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    stopping = true;
    if (child) killGroup(sig);
    else process.exit(0);
  });
}

if (maxMb > 0) console.log(`${tag} restarting next dev above ${(maxMb / 1024).toFixed(1)} GB (DEV_WATCHDOG_MAX_MB=0 disables)`);
start();
