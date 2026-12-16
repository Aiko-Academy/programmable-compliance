// SPDX-License-Identifier: AGPL-3.0
// Witness of the journal error header of GET /api/records (unit XH, fix/journal-error-header), written before the code.
// Without an id, the route reads the chain journal (recordsDuJournal, journal.ts) and, when that read fails, copies the
// error's message into the x-journal-error response header. Node refuses a header value holding a line feed, a carriage
// return or a character above U+00FF (ERR_INVALID_CHAR); that throw happens inside the catch of an async Express 4
// handler, so the request never answers and, with no unhandledRejection handler, the service process exits. A pack
// tracker whose file name holds such a character makes the journal fail with a message naming it (the tracker reads name
// a tracker by its base name), and an RPC error's message says what the RPC said.
// Pinned (the owner chose "Fixed text, detail to log", 2026-12-15 19:35 UTC): when the journal read fails, the route
// answers 200 with the service's own records (JSON, and CSV with ?format=csv), its x-journal-error header is exactly
// FIXED_TEXT whatever the error says, no part of the message reaches any header, no rejection is left unhandled, and a
// console line carries the message's text (the service log). What stays: no x-journal-error header when the journal
// reads, nor when ?id is given (the journal is not read).
// How: the modules run against a stub JSON-RPC server on 127.0.0.1 (nothing leaves the machine) on a dev chain, with the
// pack deployment under a temporary PC_DEPLOYMENTS_DIR; the journal fails either through a malformed wrapper tracker
// whose file name holds the character under test, or through a JSON-RPC error on eth_blockNumber carrying a marker made
// at run time. Unhandled rejections are collected by a listener for the whole file (which also keeps the process alive
// at red, so each case fails on its assertion); each request is bounded by a timeout, since a handler that throws never
// answers.
// Run: cd server && node --import tsx --test src/journal-error-header.test.ts
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import type { AddressInfo } from 'node:net';
import express from 'express';

/** The header's only text when the journal cannot be read, whatever the error says (the detail goes to the log). */
const FIXED_TEXT = 'the chain journal could not be read (the detail is in the service log)';
/** A request that does not answer within this bound never will: the handler threw. */
const ANSWER_MS = 4000;

const root = mkdtempSync(join(tmpdir(), 'pc-journal-header-'));
const DATA = join(root, 'data');
const DEPLOYMENTS = join(root, 'deployments');
const CHAIN = 31337;
const A = (n: number) => `0x${String(n).padStart(40, '0')}`;
const KEY_VARIABLE = /^PC_(?:DEV_|REPO_)?KEY_/;

for (const k of Object.keys(process.env)) if (KEY_VARIABLE.test(k)) delete process.env[k];
Object.assign(process.env, { PC_DATA_DIR: DATA, PC_DEPLOYMENTS_DIR: DEPLOYMENTS, PC_CHAIN_ID: String(CHAIN), PC_DEV_KEYS: '1' });
delete process.env.PC_NODE_URL;
mkdirSync(DEPLOYMENTS, { recursive: true });
// the pack deployment of the dev chain: the journal reads the Policy Manager's logs from its block
writeFileSync(join(DEPLOYMENTS, `${CHAIN}.json`), JSON.stringify({ chainId: CHAIN, block: 1, owner: A(40), PolicyManager: A(50), InstitutionSignatureVerifier: A(51) }));

// ---- the stub chain: the chain id, the head, empty logs; or a JSON-RPC error on the head carrying a marker ----
let headError: string | null = null;
type Call = { id?: unknown; method?: string };
const rpc: Server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let msg: unknown = null;
    try { msg = JSON.parse(body); } catch { /* answered as an unknown call */ }
    const one = (m: Call | null) => {
      if (m?.method === 'eth_chainId') return { jsonrpc: '2.0', id: m.id, result: `0x${CHAIN.toString(16)}` };
      if (m?.method === 'net_version') return { jsonrpc: '2.0', id: m.id, result: String(CHAIN) };
      if (m?.method === 'eth_blockNumber') return headError === null ? { jsonrpc: '2.0', id: m.id, result: '0x10' } : { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: headError } };
      if (m?.method === 'eth_getLogs') return { jsonrpc: '2.0', id: m.id, result: [] };
      return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32601, message: 'stub: no such call here' } };
    };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(Array.isArray(msg) ? msg.map(one) : one(msg as Call | null)));
  });
});

const rejections: unknown[] = [];
const onRejection = (r: unknown) => { rejections.push(r); };
let base = '';
let app: Server;

before(async () => {
  process.on('unhandledRejection', onRejection);
  await new Promise<void>((ok) => { rpc.listen(0, '127.0.0.1', () => ok()); });
  process.env.PC_RPC = `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`;
  const policyManager = await import('./policy-manager.js');
  const e = express();
  e.use(express.json());
  e.use('/', policyManager.routeur);
  await new Promise<void>((ok) => { app = e.listen(0, '127.0.0.1', () => ok()); });
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

after(async () => {
  for (const s of [app, rpc]) { s?.closeAllConnections?.(); await new Promise<void>((ok) => (s ? s.close(() => ok()) : ok())); }
  process.off('unhandledRejection', onRejection);
  rmSync(root, { recursive: true, force: true });
});

/** One GET with its console lines and the rejections it left: status, headers and body, or that it did not answer. */
async function call(path: string) {
  const c = console as unknown as Record<string, (...a: unknown[]) => void>;
  const saved = Object.fromEntries(['log', 'error', 'warn', 'info', 'debug'].map((k) => [k, c[k]]));
  const logs: string[] = [];
  for (const k of Object.keys(saved)) c[k] = (...a: unknown[]) => { logs.push(a.map((x) => (typeof x === 'string' ? x : inspect(x, { depth: 8 }))).join(' ')); };
  const before = rejections.length;
  try {
    const r = await fetch(base + path, { signal: AbortSignal.timeout(ANSWER_MS) });
    const text = await r.text();
    // a rejection is reported on a later turn of the event loop than the throw
    await new Promise((ok) => setTimeout(ok, 50));
    return { answered: true, status: r.status, headers: [...r.headers.entries()], journalError: r.headers.get('x-journal-error'), text, logs, rejected: rejections.length - before };
  } catch {
    await new Promise((ok) => setTimeout(ok, 50));
    return { answered: false, status: undefined, headers: [] as [string, string][], journalError: null, text: '', logs, rejected: rejections.length - before };
  } finally {
    Object.assign(c, saved);
  }
}

/** True when any header value holds a run of `n` or more characters of `secret`. */
const headersHoldRunOf = (headers: [string, string][], secret: string, n = 8) => {
  const hay = headers.map(([k, v]) => `${k}: ${v}`).join('\n');
  for (let i = 0; i + n <= secret.length; i++) if (hay.includes(secret.slice(i, i + n))) return true;
  return false;
};
const isArrayBody = (text: string) => { try { return Array.isArray(JSON.parse(text)); } catch { return false; } };

/** The ways the journal read fails: a malformed wrapper tracker named with the character under test, or an RPC error. */
interface Failure { label: string; arrange: () => { marker: string; undo: () => void }; logPinned: boolean }
const trackerNamed = (label: string, part: string, logPinned: boolean): Failure => ({
  label, logPinned,
  arrange: () => {
    const name = `${CHAIN}-w${part}.json`;
    const f = join(DEPLOYMENTS, name);
    writeFileSync(f, '{ not json');
    return { marker: name, undo: () => rmSync(f, { force: true }) };
  },
});
const FAILURES: Failure[] = [
  trackerNamed('a malformed wrapper tracker whose file name holds a line feed', 'Line\nFeed', false),
  trackerNamed('a malformed wrapper tracker whose file name holds a carriage return', 'Carriage\rReturn', false),
  trackerNamed('a malformed wrapper tracker whose file name holds a character above U+00FF (U+0100)', 'WideĀName', true),
  trackerNamed('a malformed wrapper tracker whose file name holds a character outside the BMP', 'Astral\u{1F512}Name', true),
  trackerNamed('a malformed wrapper tracker whose file name is Latin-1 only (accepted by Node in a header)', 'LatinéName', true),
  {
    label: 'a JSON-RPC error on the chain head carrying a marker (plain ASCII)', logPinned: true,
    arrange: () => { const marker = `unit-xh-${randomBytes(8).toString('hex')}`; headError = `stub refusal ${marker}`; return { marker, undo: () => { headError = null; } }; },
  },
];

for (const s of FAILURES) {
  for (const format of ['json', 'csv'] as const) {
    test(`GET /api/records${format === 'csv' ? '?format=csv' : ''}, the journal failing on ${s.label}: answers 200 with the service's records, x-journal-error is exactly the fixed text, no part of the message in a header, no unhandled rejection${s.logPinned ? ', the message in a console line' : ''}`, async () => {
      const w = s.arrange();
      let o: Awaited<ReturnType<typeof call>>;
      try { o = await call(`/api/records${format === 'csv' ? '?format=csv' : ''}`); } finally { w.undo(); }
      assert.deepEqual(
        {
          answered: o.answered, status: o.status,
          bodyIsTheRecords: format === 'json' ? isArrayBody(o.text) : o.text.startsWith('"id","actionType"') || o.text.startsWith('id,actionType'),
          journalError: o.journalError,
          markerInAHeader: headersHoldRunOf(o.headers, w.marker),
          unhandledRejections: o.rejected,
          ...(s.logPinned ? { markerInAConsoleLine: o.logs.some((l) => l.includes(w.marker)) } : {}),
        },
        {
          answered: true, status: 200, // the route always answers, with the service's own records
          bodyIsTheRecords: true, // policy-manager.ts:39-46 (kept: JSON array, or CSV with its header line)
          journalError: FIXED_TEXT, // the header is the fixed text, whatever the error says
          markerInAHeader: false, // no part of the message in any header
          unhandledRejections: 0, // no unhandled rejection
          ...(s.logPinned ? { markerInAConsoleLine: true } : {}), // the detail reaches the service log
        },
      );
    });
  }
}

test('GET /api/records with the journal reading: answers 200 with no x-journal-error header', async () => {
  const o = await call('/api/records');
  // what stays (policy-manager.ts:38: the header is set only in the catch): a journal that reads sets none
  assert.deepEqual({ answered: o.answered, status: o.status, journalError: o.journalError, unhandledRejections: o.rejected }, { answered: true, status: 200, journalError: null, unhandledRejections: 0 });
});

test('GET /api/records?id=... with a malformed tracker named with a line feed: the journal is not read, 200 with no x-journal-error header', async () => {
  const w = FAILURES[0].arrange();
  let o: Awaited<ReturnType<typeof call>>;
  try { o = await call('/api/records?id=GMRA-UNIT-XH-0001'); } finally { w.undo(); }
  // what stays (policy-manager.ts:38: `if (!id)`): with an id the journal is not read, so no header
  assert.deepEqual({ answered: o.answered, status: o.status, journalError: o.journalError, unhandledRejections: o.rejected }, { answered: true, status: 200, journalError: null, unhandledRejections: 0 });
});

test('GET /api/records, the journal failing with a URL whose path and query carry run-time canaries: the service log keeps the origin or the error words and code, never the canary nor the URL path, and the header stays the fixed text', async () => {
  const canary = randomBytes(12).toString('hex');
  const queryCanary = randomBytes(12).toString('hex');
  headError = `stub refusal https://rpc.example.invalid/v2/${canary}?token=${queryCanary} extra words`;
  let o: Awaited<ReturnType<typeof call>>;
  try { o = await call('/api/records'); } finally { headError = null; }
  const logged = o.logs.join('\n');
  assert.deepEqual(
    {
      answered: o.answered, status: o.status, bodyIsTheRecords: isArrayBody(o.text),
      journalError: o.journalError, unhandledRejections: o.rejected,
      canaryInTheLog: logged.includes(canary),
      urlPathInTheLog: logged.includes('/v2/'),
      queryCanaryInTheLog: logged.includes(queryCanary),
      originOrWordsAndCodeInTheLog: logged.includes('rpc.example.invalid') || (logged.includes('stub refusal') && logged.includes('32000')),
    },
    {
      // contract: "the log line carries the origin (rpc.example.invalid) or at least the error's domain words and code,
      // and NEVER the canary or the URL path segment"; the header stays FIXED_TEXT and the status 200 (existing property,
      // policy-manager.ts:39, 45-47, pinned by the cases above)
      answered: true, status: 200, bodyIsTheRecords: true,
      journalError: FIXED_TEXT, unhandledRejections: 0,
      canaryInTheLog: false, urlPathInTheLog: false, queryCanaryInTheLog: false,
      originOrWordsAndCodeInTheLog: true,
    },
  );
});
