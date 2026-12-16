// SPDX-License-Identifier: AGPL-3.0
// Witness of the corridor reads that could wait on a FIFO (unit CB, fix/corridor-book-read), written before the code.
// corridorSource() (livre.ts) reads the corridor tracker, PC_FX_TRACKER or the tracer the deploy ships, for the public
// GET /api/demo/book; lzUnavailable() reads the vLEI state (<root>/vlei/.etat/registre.json) and the pinned root
// (<root>/vlei/sorties/config-verificateur.json), and lzLockHeld() the launcher's lock, for POST /api/run (lz-pass.ts).
// Each read uses a blocking readFileSync and treats any failure as its failure value (null, the pinned-root refusal,
// false). A FIFO with no writer at one of these paths blocks the event loop in open(); a FIFO fed by a writer that keeps
// its write end open blocks until the writer closes, then is read as if it were the file, so the book adopts a tracker
// and the pass check adopts a root.
// Pinned (the owner chose "The book and lz-pass.ts", 2026-12-15 20:06 UTC): a FIFO at these paths (no writer, a writer
// holding well-formed content and its write end open, or reached through a link) reads as the reader's existing failure
// value, promptly (under PROMPT_MS), the last-resort writer never acting and nothing taken from the FIFO. What stays: a
// regular well-formed tracker is read (payer null without PC_PAYER_KEY); a missing, malformed or directory tracker is
// null; equal roots give null and different roots the refusal; a lock holding a live pid is held, a missing one is not.
// How: the readers are called directly (each route only calls them synchronously); a FIFO a read may block on is released
// by a last-resort writer on a worker thread (the form of tracker-reads.test.ts, which holds its write end a while and
// releases again each second), so the suite never hangs; that it had to act is a fact the tests expect false. Nothing
// leaves the machine (PC_RPC is a closed port on 127.0.0.1 and no call reaches it); every temporary entry is removed.
// Run: cd server && node --import tsx --test src/blocking-reads.test.ts
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs, { closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

const PROMPT_MS = 1000;
const UNBLOCK_AFTER_MS = 2000;
const RELEASE_HOLD_MS = 100;
/** The refusal lzUnavailable gives when it cannot read a root (lz-pass.ts:110). */
const NOT_PINNED = 'the vLEI keystore on this host is not on the pinned root';

const root = mkdtempSync(join(tmpdir(), 'pc-blocking-reads-'));
const A = (n: number) => `0x${String(n).padStart(40, '0')}`;
const KEY_VARIABLE = /^PC_(?:DEV_|REPO_)?KEY_/;
for (const k of Object.keys(process.env)) if (KEY_VARIABLE.test(k)) delete process.env[k];
delete process.env.PC_PAYER_KEY;
Object.assign(process.env, { PC_DATA_DIR: join(root, 'data'), PC_DEPLOYMENTS_DIR: join(root, 'deployments'), PC_CHAIN_ID: '31337', PC_DEV_KEYS: '1', PC_RPC: 'http://127.0.0.1:9' });
delete process.env.PC_NODE_URL;

const { corridorSource } = await import('./livre.js');
const { lzUnavailable, lzLockHeld } = await import('./lz-pass.js');

after(() => { delete process.env.PC_FX_TRACKER; rmSync(root, { recursive: true, force: true }); });

// ---- the file system around a call ----
const makeFifo = (p: string) => { execFileSync('mkfifo', [p], { stdio: 'ignore' }); };
const isFifo = (p: string) => lstatSync(p, { throwIfNoEntry: false })?.isFIFO() === true;
const FIFO_SKIP: string | false = (() => {
  const p = join(root, 'probe.fifo');
  try { makeFifo(p); return isFifo(p) ? false : 'mkfifo made no FIFO here'; } catch { return 'no mkfifo here: the FIFO cases cannot be arranged'; } finally { rmSync(p, { force: true }); }
})();
/** Every byte a FIFO's non-blocking read end holds, up to end of file or until nothing more is there. */
const drain = (fd: number) => {
  const parts: Buffer[] = [];
  const b = Buffer.alloc(4096);
  for (;;) {
    let n = 0;
    try { n = readSync(fd, b, 0, b.length, null); } catch (e) { if ((e as { code?: unknown }).code === 'EAGAIN') break; throw e; }
    if (n === 0) break;
    parts.push(Buffer.from(b.subarray(0, n)));
  }
  return Buffer.concat(parts).toString('utf8');
};
/** A FIFO at `p` fed with `content` by a writer that keeps its write end open; a read end is kept too, so what a reader
 *  takes can be told from what is left. */
const fedFifo = (p: string, content: string) => {
  makeFifo(p);
  const readEnd = openSync(p, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  const writeEnd = openSync(p, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
  writeSync(writeEnd, content);
  return { readEnd, writeEnd };
};

// ---- the last-resort writer (the form of tracker-reads.test.ts) ----
interface Unblocker { ready: Promise<void>; go(): void; standDown(): Promise<boolean> }
const UNBLOCKER = `
const fs = require('node:fs');
const { workerData: w, parentPort } = require('node:worker_threads');
const state = new Int32Array(w.state);
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const release = () => {
  let fd;
  try { fd = fs.openSync(w.fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK); } catch (e) { return e.code === 'ENXIO' ? 'no reader' : 'failed'; }
  nap(w.holdMs);
  fs.closeSync(fd);
  return 'released';
};
parentPort.postMessage('armed');
Atomics.wait(state, 0, 0, 600000);
if (Atomics.load(state, 0) === 1) {
  Atomics.wait(state, 0, 1, w.afterMs);
  if (Atomics.compareExchange(state, 0, 1, 3) === 1) {
    if (typeof w.writeFd === 'number') fs.closeSync(w.writeFd);
    else for (const until = Date.now() + 10000; Date.now() < until && release() === 'no reader'; nap(20));
    for (const until = Date.now() + 30000; Atomics.load(state, 0) === 3;) {
      if (Date.now() > until) {
        fs.writeSync(2, 'blocking-reads.test.ts: a read stayed blocked on a FIFO after the last-resort writer acted; the test process is ended so that the suite cannot hang\\n');
        process.kill(process.pid, 'SIGKILL');
      }
      if (Atomics.wait(state, 0, 3, 1000) === 'timed-out' && typeof w.writeFd !== 'number') release();
    }
  }
}`;
function unblocker(fifo: string, writeFd?: number): Unblocker {
  const shared = new SharedArrayBuffer(4);
  const state = new Int32Array(shared);
  const worker = new Worker(UNBLOCKER, { eval: true, execArgv: [], workerData: { fifo, writeFd, afterMs: UNBLOCK_AFTER_MS, holdMs: RELEASE_HOLD_MS, state: shared } });
  // kept referenced: nothing else holds the event loop here, and the test always stands it down and waits for its exit
  const exited = new Promise<void>((ok) => { worker.once('exit', () => ok()); });
  const ready = new Promise<void>((ok, ko) => {
    worker.once('message', () => ok());
    worker.once('error', ko);
    worker.once('exit', () => ko(new Error('the last-resort writer stopped before it was armed')));
  });
  ready.catch(() => { /* awaited by blockingCall */ });
  return {
    ready,
    go() { Atomics.store(state, 0, 1); Atomics.notify(state, 0); },
    async standDown() {
      const was = Atomics.compareExchange(state, 0, 1, 2);
      if (was === 0) Atomics.compareExchange(state, 0, 0, 2);
      if (was === 3) Atomics.store(state, 0, 4);
      Atomics.notify(state, 0);
      await exited;
      return was === 3;
    },
  };
}

/** One synchronous call that may block on the FIFO at `fifo`: its value, how long it took, whether the last-resort
 *  writer had to act, and (for a fed FIFO) whether the content is still there. */
async function blockingCall<T>(fifo: string, f: () => T, fed?: { readEnd: number; writeEnd: number; content: string }) {
  const u = unblocker(fifo, fed?.writeEnd);
  await u.ready;
  u.go();
  const t0 = performance.now();
  let value: T | undefined; let threw = false;
  try { value = f(); } catch { threw = true; }
  const ms = performance.now() - t0;
  const fired = await u.standDown();
  let nothingTaken: boolean | undefined;
  if (fed) {
    nothingTaken = drain(fed.readEnd) === fed.content;
    try { closeSync(fed.readEnd); } catch { /* closed */ }
    if (!fired) { try { closeSync(fed.writeEnd); } catch { /* closed by the writer */ } }
  }
  return { value, threw, prompt: ms < PROMPT_MS, lastResortWriterActed: fired, ...(fed ? { nothingTakenFromTheFifo: nothingTaken } : {}) };
}

const fresh = () => mkdtempSync(join(root, 'case-'));
const marker = () => `0x${randomBytes(20).toString('hex')}`;
const trackerText = () => JSON.stringify({ chainA: 11155111, chainB: 421614, marker: marker() });

// ---- spec 1: the corridor book's tracker ----
test('corridorSource() with PC_FX_TRACKER at a FIFO with no writer: null, promptly, the last-resort writer not needed', { skip: FIFO_SKIP, timeout: 120_000 }, async () => {
  const f = join(fresh(), 'fx-corridor.json');
  makeFifo(f);
  process.env.PC_FX_TRACKER = f;
  const o = await blockingCall(f, () => corridorSource());
  // a tracker that is not a regular file reads as null (livre.ts:182's failure value), at once
  assert.deepEqual(o, { value: null, threw: false, prompt: true, lastResortWriterActed: false });
});

test('corridorSource() with PC_FX_TRACKER at a FIFO fed a well-formed tracker by a writer that keeps it open: null, promptly, nothing taken', { skip: FIFO_SKIP, timeout: 120_000 }, async () => {
  const f = join(fresh(), 'fx-corridor.json');
  const content = trackerText();
  const fed = fedFifo(f, content);
  process.env.PC_FX_TRACKER = f;
  const o = await blockingCall(f, () => corridorSource(), { ...fed, content });
  // the book never adopts a tracker from a FIFO, even one fed a well-formed tracker
  assert.deepEqual(o, { value: null, threw: false, prompt: true, lastResortWriterActed: false, nothingTakenFromTheFifo: true });
});

test('corridorSource() with PC_FX_TRACKER a link to a FIFO with no writer: null, promptly', { skip: FIFO_SKIP, timeout: 120_000 }, async () => {
  const d = fresh();
  const target = join(d, 'target.fifo');
  makeFifo(target);
  const f = join(d, 'fx-corridor.json');
  symlinkSync(target, f);
  process.env.PC_FX_TRACKER = f;
  const o = await blockingCall(target, () => corridorSource());
  // a link is followed to the FIFO, which is refused as not a regular file
  assert.deepEqual(o, { value: null, threw: false, prompt: true, lastResortWriterActed: false });
});

test('corridorSource() what stays: a regular well-formed tracker is read (payer null without PC_PAYER_KEY); a missing, malformed or directory tracker is null', () => {
  const d = fresh();
  const text = trackerText();
  const regular = join(d, 'regular.json'); writeFileSync(regular, text);
  const malformed = join(d, 'malformed.json'); writeFileSync(malformed, '{ not json');
  const dir = join(d, 'dir.json'); mkdirSync(dir);
  const seen = (p: string) => { process.env.PC_FX_TRACKER = p; return corridorSource(); };
  // what stays (livre.ts:180-187): a regular tracker is read; a missing, malformed or directory tracker is null
  assert.deepEqual(
    { regular: seen(regular), missing: seen(join(d, 'missing.json')), malformed: seen(malformed), directory: seen(dir) },
    { regular: { tracer: JSON.parse(text), payer: null }, missing: null, malformed: null, directory: null },
  );
});

// ---- spec 2 and 3: the corridor pass checks ----
/** A host tree for lzUnavailable: a launcher, and the two roots as the case puts them. */
const host = () => {
  const r = fresh();
  mkdirSync(join(r, 'vlei', '.etat'), { recursive: true });
  mkdirSync(join(r, 'vlei', 'sorties'), { recursive: true });
  const launcher = join(r, 'live-pass-launcher.mjs'); writeFileSync(launcher, '');
  return { h: { root: r, launcher, lock: join(r, '.lock') }, state: join(r, 'vlei', '.etat', 'registre.json'), pinned: join(r, 'vlei', 'sorties', 'config-verificateur.json') };
};
const rootAid = () => `E${randomBytes(16).toString('hex')}`;

for (const which of ['state', 'pinned'] as const) {
  const label = which === 'state' ? 'the vLEI state (registre.json)' : 'the pinned root (config-verificateur.json)';
  test(`lzUnavailable() with ${label} at a FIFO with no writer: the pinned-root refusal, promptly`, { skip: FIFO_SKIP, timeout: 120_000 }, async () => {
    const { h, state, pinned } = host();
    const aid = rootAid();
    if (which === 'state') { makeFifo(state); writeFileSync(pinned, JSON.stringify({ rootAid: aid })); } else { writeFileSync(state, JSON.stringify({ aids: { racine: aid } })); makeFifo(pinned); }
    const o = await blockingCall(which === 'state' ? state : pinned, () => lzUnavailable(h));
    // a root at a FIFO is a root that cannot be read: lz-pass.ts:110's refusal, at once
    assert.deepEqual(o, { value: NOT_PINNED, threw: false, prompt: true, lastResortWriterActed: false });
  });
  test(`lzUnavailable() with ${label} at a FIFO fed the pinned root by a writer that keeps it open: the pinned-root refusal, promptly, nothing taken`, { skip: FIFO_SKIP, timeout: 120_000 }, async () => {
    const { h, state, pinned } = host();
    const aid = rootAid();
    const content = which === 'state' ? JSON.stringify({ aids: { racine: aid } }) : JSON.stringify({ rootAid: aid });
    let fed: { readEnd: number; writeEnd: number };
    if (which === 'state') { fed = fedFifo(state, content); writeFileSync(pinned, JSON.stringify({ rootAid: aid })); } else { writeFileSync(state, JSON.stringify({ aids: { racine: aid } })); fed = fedFifo(pinned, content); }
    const o = await blockingCall(which === 'state' ? state : pinned, () => lzUnavailable(h), { ...fed, content });
    // the pass check never adopts a root from a FIFO, even one fed the pinned root
    assert.deepEqual(o, { value: NOT_PINNED, threw: false, prompt: true, lastResortWriterActed: false, nothingTakenFromTheFifo: true });
  });
}

test('lzUnavailable() what stays: equal roots give null, different roots the pinned-root refusal', () => {
  const a = host(); const aid = rootAid();
  writeFileSync(a.state, JSON.stringify({ aids: { racine: aid } })); writeFileSync(a.pinned, JSON.stringify({ rootAid: aid }));
  const b = host();
  writeFileSync(b.state, JSON.stringify({ aids: { racine: rootAid() } })); writeFileSync(b.pinned, JSON.stringify({ rootAid: rootAid() }));
  // what stays (lz-pass.ts:104-112): equal roots pass, different roots are refused
  assert.deepEqual({ equal: lzUnavailable(a.h), different: lzUnavailable(b.h) }, { equal: null, different: NOT_PINNED });
});

test('lzLockHeld() with the lock at a FIFO with no writer: false, promptly', { skip: FIFO_SKIP, timeout: 120_000 }, async () => {
  const { h } = host();
  makeFifo(h.lock);
  const o = await blockingCall(h.lock, () => lzLockHeld(h));
  // a lock at a FIFO is not held (lz-pass.ts:115-123's failure value), at once; the launcher keeps its own lock
  assert.deepEqual(o, { value: false, threw: false, prompt: true, lastResortWriterActed: false });
});

test('lzLockHeld() what stays: a lock holding a live pid is held, a missing lock is not', () => {
  const a = host(); writeFileSync(a.h.lock, String(process.pid));
  const b = host();
  // what stays (lz-pass.ts:115-123): a lock holding a live pid is held, a missing one is not
  assert.deepEqual({ live: lzLockHeld(a.h), missing: lzLockHeld(b.h) }, { live: true, missing: false });
});
