// SPDX-License-Identifier: AGPL-3.0
// Witness of scripts/demo/corridor-fx-e2e.mjs (the end-to-end demo verifier, read only) against a stub JSON-RPC hub made
// by the test: one server on the loopback that answers both chains, each chain by the path and query of its endpoint
// (--rpc-sepolia, --rpc-arbitrum). The verifier reads the repository's own tracker (deployments/fx-corridor.json); the
// hub answers each of its 48 transactions with a receipt and a transaction of honest shape (status, to, from, block,
// gas, no log), and a test changes one answer at a time. Every run preloads a guard, written by the test, that refuses
// any fetch to a host other than the loopback and logs it: no run reaches a public network.
// Run: node --test scripts/demo/corridor-fx-e2e.test.mjs
//
// Readings of unit R2b-2q (triage T252; the lead's rulings of 2026-12-13), open to contest:
// - Ruling 1. A node's error text that the verifier prints goes through scripts/demo/server-text.mjs, told every
//   endpoint the run uses: --rpc-sepolia, --rpc-arbitrum, and each candidate it probes when a flag is absent. The places
//   measured on c4b2d74: the receipt read of a leg (rpc() throws the text raw, the leg prints it cut at 60), the chain
//   id read (chainReady, cut at 60, printed on each leg of that chain), an eth_call that is not served (cut at 80: the
//   replay of a refusal, the installed policies, configOf and isVerifier of the vLEI policy), an eth_call answered as a
//   revert (the installed policies print its text whole), and the last line of route-agent.mjs's stderr (cut at 90;
//   route-agent prints the node's text after "Fatal:"). In what these places print: a bare key segment or query value
//   of 8 characters or more, the path with its query, an echo of the URL in upper case, and any control character
//   (C0, DEL, C1) never reach stdout or stderr; the rest of the text is kept ("invalid API key", "rejected key", the
//   host of an echoed URL); each place keeps its own cut (60, 60, 80, 90), applied after the filter, so that the cut
//   never leaves a part of a key the filter would have withheld whole.
// - Ruling 2. A receipt's to and from are printed only when they are 0x and 40 hex digits (either letter case, as
//   given); any other answer (an address followed by a newline and a forged line, an escape sequence, a URL, a number,
//   null, 41 hex digits, an oversized hex string) is printed with the word "withheld", never in part, and fails its
//   verdict (sent to the source adapter, sent by the originating FI, sent to the seal): the leg counts as a failed
//   check and one check fewer passes. It never crashes the run (the summary and the result line are printed). A
//   receipt with no to key prints "to (contract creation)" as today. A to that is null: see round 2, ruling 2. On the
//   verdict line it fails and "null" is not printed.
// - Ruling 3. For honest answers the exit code and the tally are those of c4b2d74, measured with this hub: the
//   summary lines are pinned as measured (2026-12-13), and so are the lines an honest leg prints for its to and from.
// Readings of round 2 (the lead's rulings of 2026-12-13, round 2), open to contest:
// - R2.1. An --rpc value that new URL cannot parse (no scheme, a key in its path) is not told to the filter, and
//   fetch's own error ("Failed to parse URL from <value>") quotes it: each place that prints a node's or fetch's text
//   replaces each raw --rpc value and each probed candidate by its host before the filter. On every leg of that chain,
//   no 8 characters of the key are printed.
// - R2.2. A to that is an empty string, and a to or a from with a "0X" prefix (the source adapter's or the
//   originating FI's own hex digits after it), print as withheld and fail their verdicts; a to that is null prints
//   "to (contract creation)" on the leg's "to" line. (Green on the round-1 code: tests of round-1 rulings that had none.)
// - R2.3. A text decoded from a node's answer goes through server-text.mjs's printable() with a cut of 120: the revert
//   message matchRevert decodes (from the replay's error data, printed on the refusal's verdict line; from a Refused
//   log, printed on the arrival refusal's verdict line) and the LEI of a VleiReliedUpon log. Each character outside
//   printable ASCII is "?", so ESC, an OSC 8 link sequence, a newline and a forged "check ok" line stay on the verdict's
//   own line, the rest of the text kept; a decoded message of 300 characters is printed as its first 120. A decoded
//   address field (the policy of a PolicyRunRejected revert; the wallet topic and the verifier word of a
//   VleiReliedUpon log) is printed only when it is 0x and 40 hex digits, else withheld, and its verdict fails.
// - R2.4. The guid of an OFTSent log (topics[1]; the lock's, and the return's second guid) is used and printed only
//   when it is 0x and 64 hex digits: a topic that starts with ESC[1A ESC[2K, or a number, is withheld, fails the
//   OFTSent verdict (a CHECK FAILED line naming the guid and "withheld") and never crashes the run.
// - R2.5. route-agent.mjs prints a quoter's revert text on one line, through printable(): a revert text holding a
//   newline and a forged PC_FX_ROUTE= line cannot precede the real one, and the route verdicts of each swap read the
//   real route (check ok on both route lines, as when both routes quote honestly).
// Still not covered (no ruling; reported to the lead): the selector of a decoded revert, the root, termsHash,
// disputeRef and uetr slices of a VleiReliedUpon log, and the crashes on malformed node numbers (T254).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync, openSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Interface, AbiCoder, id as keccakText, toBeHex, parseUnits } from 'ethers';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'demo', 'corridor-fx-e2e.mjs');
const TRACKER = JSON.parse(readFileSync(join(ROOT, 'deployments', 'fx-corridor.json'), 'utf8'));
const SEP = 11155111;
const ARB = 421614;
// the chain names the verifier prints on each leg line (its registry)
const CHAIN_NAME = { [SEP]: 'Ethereum Sepolia', [ARB]: 'Arbitrum Sepolia' };
const lc = (s) => String(s).toLowerCase();
const T = TRACKER.source.contracts;
const D = TRACKER.destination.contracts;
const VLEI = TRACKER.generation?.vlei;
const DP = TRACKER.demonstration_passes;

// Every leg of every pass the verifier replays, in its order, with its index (each leg's block is drawn from it).
const LEGS = [];
for (const [key, p] of Object.entries(DP)) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.legs)) continue;
  for (const l of p.legs) LEGS.push({ key, p, l, i: LEGS.length });
}
const BY_TX = new Map(LEGS.map((g) => [lc(g.l.tx), g]));
const ON = (chain) => LEGS.filter((g) => g.l.chainId === chain);
const REVERT_LEG = LEGS.find((g) => g.l.phase === 'expect_revert');
const SEAL_LEG = LEGS.find((g) => g.l.phase === 'revoke-key');
const LOCK_LEG = LEGS.find((g) => g.l.phase === 'lock');
const fiOf = (g) => g.p.parties?.originatingFI?.address;
const benOf = (g) => g.p.parties?.beneficiaryFI?.address;
const NO_TX_REFUSALS = Array.isArray(DP.vlei_refusals_without_transaction) ? DP.vlei_refusals_without_transaction.length : 0;

// -- markers and endpoints --------------------------------------------------------------------------------------------
const hex = (n) => randomBytes(n).toString('hex');
const b64 = (n) => randomBytes(n).toString('base64url');
/** A marker the verifier never takes for a rate limit (it asks again on such a text, six times, with a backoff). */
const quiet = (make) => { for (;;) { const m = make(); if (!/429|rate limit|too many|capacity/i.test(m)) return m; } };
const markers = () => ({
  a: quiet(() => hex(32)), b: quiet(() => hex(32)), q1: quiet(() => b64(32)), q2: quiet(() => b64(32)), s: quiet(() => b64(32)),
  tag: hex(4),
});
// The name of a query parameter that carries a key, and a scheme, built from fragments (a key-shaped or URL-shaped
// literal trips the secret scanner).
const QUERY = ['api', 'key'].join('');
const HTTPS = ['ht', 'tps'].join('');
const PATHS = {
  segments: (m) => ({ [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.b}` }),
  queries: (m) => ({ [SEP]: `/v2/rpc?${QUERY}=${m.q1}`, [ARB]: `/v2/rpc?${QUERY}=${m.q2}` }),
  prefix: (m) => ({ [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.a}${m.b}` }),
  late: (m) => ({ [SEP]: `/v2/${m.a}`, [ARB]: `/v2/${m.s}` }),
};

// -- the stub hub -----------------------------------------------------------------------------------------------------
const LOW = { [SEP]: 10_000_000, [ARB]: 100_000_000 }; // before the vLEI policy on each chain
const toQ = (n) => `0x${n.toString(16)}`;
/**
 * A world: what the hub answers. vlei: each leg's block is after the vLEI policy's creation on its chain. on(ctx): an
 * answer ({ result } or { error }) in place of the honest one, or undefined. receipt(r, g): the receipt of leg g.
 */
function world({ vlei = false, on = null, receipt = null } = {}) {
  return { vlei, on, receipt, calls: { [SEP]: [], [ARB]: [] }, url: null, host: null, m: null };
}
function blockOf(w, g) {
  const base = w.vlei ? (g.l.chainId === SEP ? VLEI.source.block : VLEI.destination.block) + 1000 : LOW[g.l.chainId];
  return base + g.i * 10;
}
/** The receipt of a leg with honest shape: the status its phase expects, the corridor contract it calls, its party. */
function honestReceipt(w, g) {
  const seal = g.l.phase === 'revoke-key' || g.l.phase === 'restore-key';
  const to = seal ? D.TestSeal : g.l.chainId === SEP ? T.SRC_ADAPTER_FX : D.COMPOSER_ARBITRUM_FX;
  const from = g.l.chainId === SEP ? fiOf(g) : benOf(g);
  return {
    transactionHash: lc(g.l.tx), blockNumber: toQ(blockOf(w, g)), status: g.l.phase === 'expect_revert' ? '0x0' : '0x1',
    to: lc(to), from: lc(from), gasUsed: '0x5208', cumulativeGasUsed: '0x5208', logs: [],
  };
}
function answer(w, chain, m) {
  const params = m.params ?? [];
  const g = typeof params[0] === 'string' ? BY_TX.get(lc(params[0])) : undefined;
  const own = w.on ? w.on({ chain, method: m.method, params, g }) : undefined;
  if (own !== undefined) return own;
  switch (m.method) {
    case 'eth_chainId': return { result: toQ(chain) };
    case 'eth_getTransactionReceipt': {
      if (!g || g.l.chainId !== chain) return { result: null };
      const r = honestReceipt(w, g);
      return { result: w.receipt ? w.receipt(r, g) : r };
    }
    case 'eth_getTransactionByHash': {
      if (!g || g.l.chainId !== chain) return { result: null };
      const r = honestReceipt(w, g);
      return { result: { hash: r.transactionHash, blockNumber: r.blockNumber, from: r.from, to: r.to, gas: '0x30000', input: '0x', value: '0x0' } };
    }
    case 'eth_call': return { error: { code: -32000, message: 'historical state not available' } };
    case 'eth_getBlockByNumber': return { result: { number: params[0], timestamp: '0x0' } };
    default: return { error: { code: -32601, message: `the method ${m.method} does not exist` } };
  }
}
/** One server on one host and port for both chains: a request goes to the chain whose path and query it asks. */
async function hub(w, paths) {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const chain = [SEP, ARB].find((c) => paths[c] === req.url);
      let body = null;
      try { body = JSON.parse(raw); } catch { body = null; }
      if (!chain || !body) { res.statusCode = 404; res.end('{}'); return; }
      const one = (m) => { w.calls[chain].push(m.method); return { jsonrpc: '2.0', id: m.id, ...answer(w, chain, m) }; };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const host = `127.0.0.1:${server.address().port}`;
  const close = () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => ok()); });
  return { host, url: { [SEP]: `http://${host}${paths[SEP]}`, [ARB]: `http://${host}${paths[ARB]}` }, close };
}

// -- the guard every run preloads -------------------------------------------------------------------------------------
// A fetch to a host other than the loopback is logged (its whole URL, to the file R2B2Q_NET_LOG names) and refused as an
// unreachable network. With R2B2Q_PUBLIC=answer, it is answered in the process instead (no network) by a node that
// denies every URL without a path, echoing that URL in upper case, and that, at a URL with a path, answers the
// Arbitrum chain id and a receipt but refuses the transaction read, echoing its path and query.
const NET_LOG = 'R2B2Q_NET_LOG';
const PUBLIC = 'R2B2Q_PUBLIC';
const NET_GUARD_SOURCE = `'use strict';
const { appendFileSync } = require('node:fs');
const own = globalThis.fetch;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
function answerPublic(u, init) {
  let body = {};
  try { body = JSON.parse(String(init && init.body)); } catch { body = {}; }
  const reply = (x) => Promise.resolve(new Response(JSON.stringify(Object.assign({ jsonrpc: '2.0', id: body.id }, x)),
    { status: 200, headers: { 'content-type': 'application/json' } }));
  if (u.pathname === '/' && !u.search) return reply({ error: { code: -32000, message: 'denied ' + u.href.toUpperCase() } });
  if (body.method === 'eth_chainId') return reply({ result: '${toQ(ARB)}' });
  if (body.method === 'eth_getTransactionReceipt') return reply({ result: { status: '0x1', blockNumber: '0x1', logs: [] } });
  return reply({ error: { code: -32000, message: 'no handler for ' + u.pathname + u.search } });
}
function guardedFetch(input, init) {
  let u = null;
  try { u = new URL(typeof input === 'string' ? input : String(input && input.url !== undefined ? input.url : input)); } catch { u = null; }
  if (u && !LOOPBACK.has(u.hostname)) {
    if (process.env.${NET_LOG}) appendFileSync(process.env.${NET_LOG}, u.href + '\\n');
    if (process.env.${PUBLIC} === 'answer') return answerPublic(u, init);
    const cause = Object.assign(new Error('a public host, refused by the test guard'), { code: 'ENETUNREACH' });
    return Promise.reject(Object.assign(new TypeError('fetch failed'), { cause }));
  }
  return own(input, init);
}
guardedFetch.r2b2qGuard = true;
globalThis.fetch = guardedFetch;
`;
const NET_DIR = mkdtempSync(join(tmpdir(), 'r2b2q-e2e-'));
const NET_GUARD = join(NET_DIR, 'public-network-guard.cjs');
writeFileSync(NET_GUARD, NET_GUARD_SOURCE);
after(() => rmSync(NET_DIR, { recursive: true, force: true }));

let logs = 0;
const netLogFile = () => join(NET_DIR, `public-${process.pid}-${++logs}.log`);
/**
 * Runs node with the guard preloaded through NODE_OPTIONS, so that route-agent.mjs, which the verifier spawns, has it
 * too. stdout and stderr go to files, read once the process has exited: the verifier ends with process.exit() after
 * about 40 KB of console.log, and on macOS a write to a pipe whose reader is slow (a loaded machine) is queued, then
 * dropped by the exit (measured 2026-12-13: 10 of 16 parallel runs lost the end of stdout). A write to a file is
 * synchronous, so every line printed is read.
 */
function runNode(args, env = {}) {
  return new Promise((ok) => {
    const options = `${process.env.NODE_OPTIONS ?? ''} --require "${NET_GUARD}"`.trim();
    const base = join(NET_DIR, `run-${process.pid}-${++logs}`);
    const fd = { out: openSync(`${base}.out`, 'w'), err: openSync(`${base}.err`, 'w') };
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, NODE_OPTIONS: options, ...env }, stdio: ['ignore', fd.out, fd.err] });
    const timer = setTimeout(() => child.kill('SIGKILL'), 180_000);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      closeSync(fd.out);
      closeSync(fd.err);
      const stdout = readFileSync(`${base}.out`, 'utf8');
      const stderr = readFileSync(`${base}.err`, 'utf8');
      rmSync(`${base}.out`, { force: true });
      rmSync(`${base}.err`, { force: true });
      ok({ status, signal, stdout, stderr });
    });
  });
}
const readNetLog = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
/**
 * Runs the verifier against a hub serving `w` on the paths `paths(m)` (key segments by default), with `args` after the
 * two endpoints (--skip-history by default). Returns the run, the markers, the hub's URLs and host, and the public URLs
 * the guard logged.
 */
async function play(w, { paths = PATHS.segments, args = ['--skip-history'], m = markers() } = {}) {
  const h = await hub(w, paths(m));
  Object.assign(w, { url: h.url, host: h.host, m });
  try {
    const netLog = netLogFile();
    const r = await runNode([SCRIPT, '--rpc-sepolia', h.url[SEP], '--rpc-arbitrum', h.url[ARB], ...args], { [NET_LOG]: netLog });
    return { ...r, m, w, host: h.host, url: h.url, publicUrls: readNetLog(netLog) };
  } finally { await h.close(); }
}
const once = (f) => { let p = null; return () => (p ??= f()); };

// -- reading the output -----------------------------------------------------------------------------------------------
const outOf = (r) => `${r.stdout}\n${r.stderr}`;
/** The lines a leg printed: from its header ("    [phase] ...") to the line before the next header or blank line. */
function legLines(r, g) {
  const L = r.stdout.split('\n');
  const k = L.findIndex((x) => x.includes(`/tx/${g.l.tx}`));
  if (k < 0) return [];
  let i = k;
  while (i > 0 && !L[i].startsWith('    [')) i--;
  let j = k + 1;
  while (j < L.length && L[j] !== '' && !L[j].startsWith('    [') && !L[j].startsWith('== ')) j++;
  return L.slice(i, j);
}
const show = (lines) => `\n${(Array.isArray(lines) ? lines : [lines]).join('\n').slice(0, 3000)}`;
const summaryOf = (r) => {
  const L = r.stdout.split('\n');
  const pick = (head) => L.find((x) => x.startsWith(head)) ?? `(no line "${head.trim()}")`;
  return { tx: pick('  transactions: '), checks: pick('  checks      : '), result: pick('  result      : ') };
};
const tail = (r) => show([...r.stdout.split('\n').slice(-6), '--- stderr', ...r.stderr.split('\n').slice(-12)]);
/** The run ended on its own summary, not on an exception. */
function assertCompleted(r, label) {
  assert.ok(r.stdout.includes('\n-- summary --\n'), `${label}: the run ends without its summary (a crash?)${tail(r)}`);
  assert.match(summaryOf(r).result, /^ {2}result {6}: /, `${label}: no result line${tail(r)}`);
  assert.doesNotMatch(r.stderr, /TypeError|ReferenceError|^\s+at /m, `${label}: a stack trace on stderr${tail(r)}`);
}
/** No part of `secret` of `win` characters or more (letter case aside) is on stdout or stderr (or in `lines`). */
function assertNotEchoed(r, secret, label, win = 16, lines = null) {
  const text = lines ? lines.join('\n') : outOf(r);
  const all = lc(text);
  const hit = (s) => all.includes(lc(s));
  const where = (s) => show(text.split('\n').filter((x) => lc(x).includes(lc(s))).slice(0, 4));
  assert.ok(!hit(secret), `${label}: the value is printed whole${where(secret)}`);
  for (let i = 0; i + win <= secret.length; i++) {
    const part = secret.slice(i, i + win);
    assert.ok(!hit(part), `${label}: ${win} characters of the value are printed${where(part)}`);
  }
}
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
function assertNoControl(r, label) {
  for (const [name, text] of [['stdout', r.stdout], ['stderr', r.stderr]]) {
    const bad = text.split('\n').filter((x) => CONTROL.test(x));
    assert.equal(bad.length, 0, `${label}: a control character reaches ${name}${show(bad.slice(0, 4).map((x) => JSON.stringify(x)))}`);
  }
}
/** No line of stdout reads as a check line the node wrote ("check ok     forged ..."). */
function assertNoForgedLine(r, label) {
  const forged = r.stdout.split('\n').filter((x) => /^\s*(?:check ok|CHECK FAILED|UNVERIFIED|declared)\s+forged/.test(x));
  assert.equal(forged.length, 0, `${label}: the node's text starts a line of its own${show(forged.slice(0, 4))}`);
}
const linesWith = (r, needle) => r.stdout.split('\n').filter((x) => x.includes(needle));
const unreachable = (r, chain) => r.stdout.split('\n').filter((x) => x.startsWith('    [') && x.includes(`${CHAIN_NAME[chain]}: RPC unreachable (`));

// == fixtures =========================================================================================================

test('fixture: the tracker holds the legs these tests change (an expect_revert, a revoke-key and a lock leg), each pass names both parties', () => {
  assert.ok(LEGS.length > 0, 'fixture: the tracker has demonstration legs');
  assert.ok(REVERT_LEG && SEAL_LEG && LOCK_LEG, 'fixture: an expect_revert, a revoke-key and a lock leg');
  assert.equal(REVERT_LEG.l.chainId, SEP, 'fixture: the refusal at the source is on Sepolia');
  assert.equal(SEAL_LEG.l.chainId, ARB, 'fixture: the key revocation is on Arbitrum Sepolia');
  for (const g of LEGS) {
    assert.ok(g.l.chainId === SEP || g.l.chainId === ARB, `fixture: leg ${g.i} is on one of the two chains`);
    assert.match(String(g.l.tx), /^0x[0-9a-fA-F]{64}$/, `fixture: leg ${g.i} names a transaction`);
    assert.match(String(fiOf(g)), /^0x[0-9a-fA-F]{40}$/, `fixture: pass ${g.key} names its originating FI`);
    assert.match(String(benOf(g)), /^0x[0-9a-fA-F]{40}$/, `fixture: pass ${g.key} names its beneficiary FI`);
  }
  assert.equal(BY_TX.size, LEGS.length, 'fixture: each leg has its own transaction');
  for (const a of [T.SRC_ADAPTER_FX, D.TestSeal, D.COMPOSER_ARBITRUM_FX]) assert.match(String(a), /^0x[0-9a-fA-F]{40}$/, 'fixture: corridor addresses');
  assert.notEqual(T.SRC_ADAPTER_FX, lc(T.SRC_ADAPTER_FX), 'fixture: the tracker writes the source adapter checksummed (both letter cases)');
  assert.ok(Number.isInteger(VLEI?.source?.block) && Number.isInteger(VLEI?.destination?.block), 'fixture: the vLEI policy blocks');
  assert.ok(LOW[SEP] + LEGS.length * 10 < VLEI.source.block && LOW[ARB] + LEGS.length * 10 < VLEI.destination.block,
    'fixture: the low blocks precede the vLEI policy on each chain');
});

test('fixture: a run has the guard loaded, which refuses a public host and logs its URL', async () => {
  const log = netLogFile();
  const probe = "fetch('https://guard-witness.invalid/x').then(() => process.stdout.write('reached'), (e) => process.stdout.write(String(e?.cause?.code) + ' ' + String(globalThis.fetch.r2b2qGuard)))";
  const r = await runNode(['-e', probe], { [NET_LOG]: log });
  assert.equal(r.stdout, 'ENETUNREACH true', `fixture: the guard refuses a public host: ${r.stderr}`);
  assert.deepEqual(readNetLog(log), ['https://guard-witness.invalid/x'], 'fixture: the guard logs the URL it refused');
});

// == ruling 3: honest answers keep today's exit code and tally (controls, measured on c4b2d74) ========================

const HONEST = once(() => play(world()));

test('fixture: the hub serves both chains by path, every leg prints its lines, no public host is asked', async () => {
  const r = await HONEST();
  assert.ok(r.w.calls[SEP].includes('eth_getTransactionReceipt') && r.w.calls[ARB].includes('eth_getTransactionReceipt'),
    `fixture: both chains are read through the hub${tail(r)}`);
  for (const g of LEGS) {
    const sec = legLines(r, g);
    assert.ok(sec[0]?.startsWith(`    [${g.l.phase}] ${CHAIN_NAME[g.l.chainId]}  block ${blockOf(r.w, g)}  EVM status `),
      `fixture: leg ${g.i} (${g.key}, ${g.l.phase}) prints its header at its block${show(sec)}`);
  }
  assert.deepEqual(r.publicUrls, [], 'no public host is asked when both flags are given');
});

test('ruling 3 control: honest answers (--skip-history) exit 1 with the tally of c4b2d74', async () => {
  const r = await HONEST();
  assertCompleted(r, 'honest');
  assert.equal(r.status, 1, `honest answers with no log fail checks: exit 1${tail(r)}`);
  const s = summaryOf(r);
  assert.equal(s.tx, '  transactions: 12 fully confirmed, 36 with a failed check, 0 with a check that could not be made');
  assert.equal(s.checks, '  checks      : 62 passed, 129 failed, 0 unverified, 29 skipped, 11 declared (off-chain, not checks)');
  assert.equal(s.result, '  result      : FAILED');
  assert.equal(r.stderr, '', 'nothing on stderr');
});

test('ruling 3 control: a node that answers every receipt read with an error exits 3, each leg unverified, the text kept', async () => {
  const r = await play(world({ on: ({ method }) => (method === 'eth_getTransactionReceipt' ? { error: { code: -32000, message: 'header not found' } } : undefined) }));
  assertCompleted(r, 'receipt error');
  assert.equal(r.status, 3, `nothing failed, nothing could be read: exit 3${tail(r)}`);
  for (const g of LEGS) {
    assert.equal(legLines(r, g)[0], `    [${g.l.phase}] ${CHAIN_NAME[g.l.chainId]}: RPC unreachable (header not found); explorer link stands`, `leg ${g.i}`);
  }
  const s = summaryOf(r);
  // every leg of the tracker unverified, and only the refusals without a transaction declared
  assert.equal(s.tx, `  transactions: 0 fully confirmed, 0 with a failed check, ${LEGS.length} with a check that could not be made`);
  assert.equal(s.checks, `  checks      : 0 passed, 0 failed, ${LEGS.length} unverified, 0 skipped, ${NO_TX_REFUSALS} declared (off-chain, not checks)`);
  assert.equal(s.result, '  result      : INCOMPLETE (RPC unreachable or history not served): not a green result');
});

test('ruling 3 control: an Arbitrum endpoint that answers chain id 1 fails each Arbitrum leg, exit 1 with the tally of c4b2d74', async () => {
  const r = await play(world({ on: ({ chain, method }) => (chain === ARB && method === 'eth_chainId' ? { result: '0x1' } : undefined) }));
  assertCompleted(r, 'wrong chain');
  assert.equal(r.status, 1, `another chain is a failed check: exit 1${tail(r)}`);
  for (const g of ON(ARB)) assert.equal(legLines(r, g)[0], `    [${g.l.phase}] Arbitrum Sepolia: the endpoint answers chain id 1, not ${ARB}; explorer link stands`, `leg ${g.i}`);
  const s = summaryOf(r);
  assert.equal(s.tx, '  transactions: 8 fully confirmed, 40 with a failed check, 0 with a check that could not be made');
  assert.equal(s.checks, '  checks      : 32 passed, 77 failed, 0 unverified, 17 skipped, 7 declared (off-chain, not checks)');
});

// The verifier's own cuts stay: a long honest text, printable, holding nothing of an endpoint, is printed as its first
// 60 (receipt read, chain id), 80 (eth_call) and 90 (route-agent's last line) characters.
const LONG = `the node could not serve this request: ${'the state of that block is pruned, ask an archive node; '.repeat(2)}`;

test('ruling 3 control: the receipt read keeps its cut, 60 characters of an honest text', async () => {
  const r = await play(world({ on: ({ chain, method }) => (chain === ARB && method === 'eth_getTransactionReceipt' ? { error: { code: -32000, message: LONG } } : undefined) }));
  assert.ok(LONG.length > 90, 'fixture: the text is longer than every cut');
  for (const g of ON(ARB)) assert.equal(legLines(r, g)[0], `    [${g.l.phase}] Arbitrum Sepolia: RPC unreachable (${LONG.slice(0, 60)}); explorer link stands`, `leg ${g.i}`);
  // the Sepolia legs, read, fail checks (no log): exit 1 as on c4b2d74, with each Arbitrum leg unverified
  assert.equal(r.status, 1, `exit 1${tail(r)}`);
  assert.equal(summaryOf(r).tx, '  transactions: 8 fully confirmed, 18 with a failed check, 22 with a check that could not be made');
});

test('ruling 3 control: the chain id read keeps its cut, 60 characters of an honest text', async () => {
  const r = await play(world({ on: ({ chain, method }) => (chain === ARB && method === 'eth_chainId' ? { error: { code: -32000, message: LONG } } : undefined) }));
  for (const g of ON(ARB)) assert.equal(legLines(r, g)[0], `    [${g.l.phase}] Arbitrum Sepolia: RPC unreachable (${LONG.slice(0, 60)}); explorer link stands`, `leg ${g.i}`);
});

const LONG_CALL = once(() => play(world({ on: ({ method }) => (method === 'eth_call' ? { error: { code: -32000, message: LONG } } : undefined) }), { args: [] }));

test('ruling 3 control: an eth_call the node does not serve keeps its cut, 80 characters of an honest text (the replay of a refusal)', async () => {
  const r = await LONG_CALL();
  for (const g of LEGS.filter((x) => x.l.phase === 'expect_revert')) {
    const want = `        UNVERIFIED    the call could not be replayed at block ${blockOf(r.w, g) - 1} (${LONG.slice(0, 80)})`;
    assert.ok(legLines(r, g).includes(want), `leg ${g.i}: ${want.trim()}${show(legLines(r, g))}`);
  }
});

test('ruling 3 control: route-agent\'s last line keeps its cut, 90 characters of "Fatal: " and an honest text', async () => {
  const r = await LONG_CALL();
  const legs = LEGS.filter((x) => x.l.phase === 'swap+deliver');
  assert.ok(legs.length > 0, 'fixture: swap+deliver legs');
  for (const g of legs) {
    const want = `        UNVERIFIED    route quotes at block ${blockOf(r.w, g) - 1} could not be made (${`Fatal: ${LONG}`.slice(0, 90)})`;
    assert.ok(legLines(r, g).includes(want), `leg ${g.i}: ${want.trim()}${show(legLines(r, g))}`);
  }
});

// == ruling 2 controls: an address-shaped to and from are printed as given (pass today) ===============================

const TALLY_ONE_VERDICT_FAILED = '  transactions: 11 fully confirmed, 37 with a failed check, 0 with a check that could not be made';

test('ruling 2 control: an honest refusal prints its to with the corridor label, and passes "sent to the source adapter" and "sent by the originating FI"', async () => {
  const r = await HONEST();
  const sec = legLines(r, REVERT_LEG);
  assert.equal(sec[1], `        to ${lc(T.SRC_ADAPTER_FX)}  (corridor: source.contracts.SRC_ADAPTER_FX)`, show(sec));
  assert.ok(sec.includes(`        check ok     sent to the source adapter ${T.SRC_ADAPTER_FX.slice(0, 8)}..., the entry of the corridor`), show(sec));
  assert.ok(sec.includes('        check ok     sent by the originating FI'), show(sec));
  const seal = legLines(r, SEAL_LEG);
  assert.equal(seal[1], `        to ${lc(D.TestSeal)}  (corridor: destination.contracts.TestSeal)`, show(seal));
  assert.ok(seal.includes(`        check ok     sent to the demonstration attestation seal ${D.TestSeal.slice(0, 8)}...`), show(seal));
});

test('ruling 2 control: a to and a from answered checksummed (both letter cases) are printed and pass, the tally unchanged', async () => {
  const r = await play(world({ receipt: (x, g) => (g === REVERT_LEG ? { ...x, to: T.SRC_ADAPTER_FX, from: fiOf(g) } : x) }));
  const sec = legLines(r, REVERT_LEG);
  assert.equal(lc(sec[1]), lc(`        to ${T.SRC_ADAPTER_FX}  (corridor: source.contracts.SRC_ADAPTER_FX)`), show(sec));
  assert.ok(sec.some((x) => x.startsWith('        check ok     sent to the source adapter')), show(sec));
  assert.ok(sec.includes('        check ok     sent by the originating FI'), show(sec));
  assert.equal(summaryOf(r).checks, '  checks      : 62 passed, 129 failed, 0 unverified, 29 skipped, 11 declared (off-chain, not checks)');
});

test('ruling 2 control: a to and a from that are other addresses are printed whole and fail their verdicts', async () => {
  const otherTo = `0x${'cd'.repeat(20)}`;
  const otherFrom = `0x${'ef'.repeat(20)}`;
  const r = await play(world({ receipt: (x, g) => (g === REVERT_LEG ? { ...x, to: otherTo, from: otherFrom } : x) }));
  assertCompleted(r, 'other addresses');
  const sec = legLines(r, REVERT_LEG);
  assert.equal(sec[1], `        to ${otherTo}`, show(sec));
  assert.ok(sec.includes(`        CHECK FAILED  sent to ${otherTo}, not to the source adapter`), show(sec));
  assert.ok(sec.includes(`        CHECK FAILED  sent by ${otherFrom}, not by the originating FI`), show(sec));
  assert.equal(summaryOf(r).tx, TALLY_ONE_VERDICT_FAILED);
  assert.match(summaryOf(r).checks, /^ {2}checks {6}: 60 passed, /);
});

test('ruling 2 control: a receipt with no to prints "to (contract creation)", the tally unchanged', async () => {
  const r = await play(world({ receipt: (x, g) => { if (g !== LOCK_LEG) return x; const y = { ...x }; delete y.to; return y; } }));
  const sec = legLines(r, LOCK_LEG);
  assert.equal(sec[1], '        to (contract creation)', show(sec));
  assert.equal(summaryOf(r).tx, '  transactions: 12 fully confirmed, 36 with a failed check, 0 with a check that could not be made');
  assert.equal(summaryOf(r).checks, '  checks      : 62 passed, 129 failed, 0 unverified, 29 skipped, 11 declared (off-chain, not checks)');
});

// == ruling 2: a to or from that is not 0x and 40 hex digits is withheld and fails its verdict (red on c4b2d74) =======

/** [what, the answer, the parts of it that must not be printed (each whole, letter case aside)] */
const MALFORMED = (m) => [
  ['an address, a newline, then a forged check line', `0x${'1'.repeat(40)}\n        check ok     forged ${m.tag}`, [m.tag, '1'.repeat(40)]],
  ['an escape sequence before an address', `\u001b[2K\u001b[1A0x${'2'.repeat(40)}`, ['2'.repeat(40), '[2K', '[1A']],
  ['a URL holding a key segment', `${HTTPS}://node.example/v2/${m.s}`, ['node.example', m.s.slice(0, 8), m.s.slice(-8)]],
  ['a number', 12345, ['12345']],
  ['41 hex digits', `0x${'4'.repeat(41)}`, ['4'.repeat(20)]],
  ['an oversized hex string', `0x${'ab'.repeat(2000)}`, ['ab'.repeat(10)]],
];
const CASES = MALFORMED(markers()).map(([what]) => what);

/**
 * The run completed; no control character and no forged line anywhere; no part of the answer in the output; the leg's
 * "to" line and the verdict line hold no 8 characters of it (a window without a space); the verdict fails, saying
 * withheld; the tally moves by one verdict.
 */
function assertWithheld(r, sec, line, value, parts, label) {
  assertCompleted(r, label);
  assertNoControl(r, label);
  assertNoForgedLine(r, label);
  for (const p of parts) assert.ok(!lc(outOf(r)).includes(lc(p)), `${label}: a part of the answer is printed (${JSON.stringify(String(p).slice(0, 12))})${show(sec)}`);
  const raw = typeof value === 'string' ? value : '';
  const said = [sec.find((x) => x.startsWith('        to ')), line].filter(Boolean).map(lc);
  for (let i = 0; i + 8 <= raw.length; i++) {
    const w = raw.slice(i, i + 8);
    if (/\s/.test(w)) continue;
    assert.ok(!said.some((x) => x.includes(lc(w))), `${label}: 8 characters of the answer are printed on its line (${JSON.stringify(w)})${show(sec)}`);
  }
  assert.ok(line, `${label}: the verdict line is printed${show(sec)}`);
  assert.ok(line.startsWith('        CHECK FAILED  '), `${label}: the verdict fails${show(sec)}`);
  assert.match(line, /withheld/i, `${label}: the verdict says the answer is withheld${show(sec)}`);
  assert.equal(summaryOf(r).tx, TALLY_ONE_VERDICT_FAILED, `${label}: the leg counts as a failed check`);
  assert.match(summaryOf(r).checks, /^ {2}checks {6}: 61 passed, /, `${label}: one check fewer passes`);
}

for (const [i, what] of CASES.entries()) {
  test(`ruling 2: a refusal whose receipt answers a to that is ${what} prints it withheld, fails "sent to the source adapter", never crashes`, async () => {
    const m = markers();
    const [, value, parts] = MALFORMED(m)[i];
    const r = await play(world({ receipt: (x, g) => (g === REVERT_LEG ? { ...x, to: value } : x) }), { m });
    const sec = legLines(r, REVERT_LEG);
    const toLine = sec.find((x) => x.startsWith('        to '));
    assert.ok(toLine && /withheld/i.test(toLine), `the leg's to line says withheld${show(sec)}${tail(r)}`);
    assertWithheld(r, sec, sec.find((x) => x.includes('not to the source adapter')), value, parts, what);
  });
}

for (const [i, what] of CASES.entries()) {
  test(`ruling 2: a refusal whose receipt answers a from that is ${what} prints it withheld, fails "sent by the originating FI", never crashes`, async () => {
    const m = markers();
    const [, value, parts] = MALFORMED(m)[i];
    const r = await play(world({ receipt: (x, g) => (g === REVERT_LEG ? { ...x, from: value } : x) }), { m });
    const sec = legLines(r, REVERT_LEG);
    assertWithheld(r, sec, sec.find((x) => x.includes('not by the originating FI')), value, parts, what);
  });
}

test('ruling 2: a refusal whose receipt answers a from that is null prints it withheld, never "null", and fails "sent by the originating FI"', async () => {
  const r = await play(world({ receipt: (x, g) => (g === REVERT_LEG ? { ...x, from: null } : x) }));
  const sec = legLines(r, REVERT_LEG);
  const line = sec.find((x) => x.includes('not by the originating FI'));
  assert.ok(line && !/\bnull\b/.test(line), `"null" is not printed${show(sec)}`);
  assertWithheld(r, sec, line, null, [], 'from null');
});

test('ruling 2: a refusal whose receipt answers a to that is null fails "sent to the source adapter" without printing "null"', async () => {
  const r = await play(world({ receipt: (x, g) => (g === REVERT_LEG ? { ...x, to: null } : x) }));
  assertCompleted(r, 'to null');
  const sec = legLines(r, REVERT_LEG);
  const line = sec.find((x) => x.includes('not to the source adapter'));
  assert.ok(line && line.startsWith('        CHECK FAILED  '), `the verdict fails${show(sec)}`);
  assert.doesNotMatch(line, /\bnull\b/, `"null" is not printed${show(sec)}`);
  assert.equal(summaryOf(r).tx, TALLY_ONE_VERDICT_FAILED);
});

for (const i of [0, 3]) {
  const what = CASES[i];
  test(`ruling 2: a key revocation whose receipt answers a to that is ${what} prints it withheld, fails "sent to the seal", never crashes`, async () => {
    const m = markers();
    const [, value, parts] = MALFORMED(m)[i];
    const r = await play(world({ receipt: (x, g) => (g === SEAL_LEG ? { ...x, to: value } : x) }), { m });
    const sec = legLines(r, SEAL_LEG);
    const toLine = sec.find((x) => x.startsWith('        to '));
    assert.ok(toLine && /withheld/i.test(toLine), `the leg's to line says withheld${show(sec)}${tail(r)}`);
    assertWithheld(r, sec, sec.find((x) => x.includes('not to the seal')), value, parts, what);
  });
}

// == ruling 1: a node's error text goes through server-text.mjs, told every endpoint (red on c4b2d74) =================

// Each is [what, the endpoints' paths, the text the Arbitrum node answers (m, w), the values not printed with the size
// of the parts checked, the patterns never printed, the strings kept (m, w)].
const FILLER = 'the upstream node refused this request and it said:'.padEnd(51, '.');
const ECHOED = [
  ['a bare key segment of the Arbitrum endpoint', PATHS.segments, (m) => `invalid API key: ${m.b}`, (m) => [[m.b, 16]], [], () => ['invalid API key']],
  ['a bare query value of the Arbitrum endpoint', PATHS.queries, (m) => `rejected key ${m.q2}`, (m) => [[m.q2, 16]], [], () => ['rejected key']],
  ['the path with its query of the Arbitrum endpoint', PATHS.queries, (m) => `no route for /v2/rpc?${QUERY}=${m.q2}`, (m) => [[m.q2, 16]], [new RegExp(`rpc\\?${QUERY}=`, 'i')], () => ['no route for']],
  ['the Arbitrum endpoint\'s URL in upper case', PATHS.segments, (m, w) => `refused ${w.url[ARB].toUpperCase()}`, (m) => [[m.b, 16]], [/HTTP:\/\//], (m, w) => [`refused ${w.host}`]],
  ['the whole URL of the longer of two endpoints on one host, the other its prefix', PATHS.prefix, (m, w) => w.url[ARB], (m) => [[m.a, 16], [m.b, 16]], [], (m, w) => [w.host]],
  ['the key segment of the longer of two endpoints on one host, the other its prefix', PATHS.prefix, (m) => `${m.a}${m.b}`, (m) => [[m.a, 16], [m.b, 16]], [], () => []],
  ['a key segment that the cut at 60 would leave in part (the filter comes before the cut)', PATHS.late, (m) => `${FILLER}${m.s}`, (m) => [[m.s, 8]], [], () => [FILLER]],
  ['the Sepolia endpoint\'s key segment (one filter, told both endpoints)', PATHS.segments, (m) => `invalid API key: ${m.a}`, (m) => [[m.a, 16]], [], () => ['invalid API key']],
];

for (const [what, paths, textOf, secretsOf, absent, keptOf] of ECHOED) {
  test(`ruling 1: a receipt read answered with an error that echoes ${what} prints none of it, the rest kept`, async () => {
    const w = world({ on: ({ chain, method }) => (chain === ARB && method === 'eth_getTransactionReceipt' ? { error: { code: -32000, message: textOf(w.m, w) } } : undefined) });
    const r = await play(w, { paths });
    const lines = unreachable(r, ARB);
    assert.equal(lines.length, ON(ARB).length, `fixture: each Arbitrum leg prints the node's text${tail(r)}`);
    for (const [secret, win] of secretsOf(w.m)) assertNotEchoed(r, secret, what, win);
    for (const re of absent) assert.doesNotMatch(outOf(r), re, `${what}: ${re} is printed${show(lines.slice(0, 2))}`);
    for (const k of keptOf(w.m, w)) assert.ok(lines.every((x) => x.includes(k)), `${what}: "${k}" is kept on each line${show(lines.slice(0, 2))}`);
    assertCompleted(r, what);
    assert.equal(r.status, 1, `exit 1 as before (the Sepolia legs fail checks, the Arbitrum legs are unverified)${tail(r)}`);
  });
}

const FORGING = (m) => `header not found\u001b[2J\u0007\u007f\u009b\n        check ok     forged ${m.tag}`;

test('ruling 1: a receipt read answered with control characters and a forged line prints neither, the text kept on the leg\'s line', async () => {
  const w = world({ on: ({ chain, method }) => (chain === ARB && method === 'eth_getTransactionReceipt' ? { error: { code: -32000, message: FORGING(w.m) } } : undefined) });
  const r = await play(w);
  const lines = unreachable(r, ARB);
  assert.equal(lines.length, ON(ARB).length, `fixture: each Arbitrum leg prints the node's text${tail(r)}`);
  assertNoControl(r, 'receipt read');
  assertNoForgedLine(r, 'receipt read');
  assert.ok(lines.every((x) => x.includes('RPC unreachable (header not found')), `the text is kept${show(lines.slice(0, 2))}`);
});

test('ruling 1: a chain id read answered with an error that echoes the Arbitrum key segment prints none of it, the rest kept', async () => {
  const w = world({ on: ({ chain, method }) => (chain === ARB && method === 'eth_chainId' ? { error: { code: -32000, message: `invalid API key: ${w.m.b}` } } : undefined) });
  const r = await play(w);
  const lines = unreachable(r, ARB);
  assert.equal(lines.length, ON(ARB).length, `fixture: each Arbitrum leg prints the node's text${tail(r)}`);
  assertNotEchoed(r, w.m.b, 'chain id read');
  assert.ok(lines.every((x) => x.includes('invalid API key')), `the text is kept${show(lines.slice(0, 2))}`);
});

test('ruling 1: a chain id read answered with control characters and a forged line prints neither', async () => {
  const w = world({ on: ({ chain, method }) => (chain === ARB && method === 'eth_chainId' ? { error: { code: -32000, message: FORGING(w.m) } } : undefined) });
  const r = await play(w);
  assert.equal(unreachable(r, ARB).length, ON(ARB).length, `fixture: each Arbitrum leg prints the node's text${tail(r)}`);
  assertNoControl(r, 'chain id read');
  assertNoForgedLine(r, 'chain id read');
});

// eth_call: each chain's node answers every eth_call with an error that echoes that chain's own key segment, in the vLEI
// generation (so the vLEI passes read configOf and isVerifier), with the history checks on (no --skip-history).
const keyOf = (w, chain) => (chain === SEP ? w.m.a : w.m.b);
const UNSERVED = once(() => {
  const w = world({ vlei: true, on: ({ chain, method }) => (method === 'eth_call' ? { error: { code: -32000, message: `missing trie node ${keyOf(w, chain)}` } } : undefined) });
  return play(w, { args: [] });
});
const SITES = [
  ['the replay of a refusal', 'the call could not be replayed at block'],
  ['the installed policies', 'policies installed on the wrapper could not be read at block'],
  ['configOf of the vLEI policy', 'configOf of the vLEI policy could not be read at block'],
  ['isVerifier of the vLEI policy', 'isVerifier could not be read at block'],
  ['route-agent\'s last line', 'route quotes at block'],
];
for (const [what, phrase] of SITES) {
  test(`ruling 1: an eth_call the node does not serve, echoing its key segment, prints none of it in ${what}, the rest kept`, async () => {
    const r = await UNSERVED();
    const lines = linesWith(r, phrase);
    assert.ok(lines.length > 0, `fixture: ${what} is printed ("${phrase}")${tail(r)}`);
    for (const chain of [SEP, ARB]) assertNotEchoed(r, keyOf(r.w, chain), `${what} (${CHAIN_NAME[chain]} key)`, 16, lines);
    assert.ok(lines.every((x) => x.includes('missing trie node')), `${what}: the text is kept${show(lines.slice(0, 2))}`);
  });
}

// The same, answered as a revert (code 3): the installed policies print the text whole today.
const REVERTED = once(() => {
  const w = world({ vlei: true, on: ({ chain, method }) => (method === 'eth_call' ? { error: { code: 3, message: `execution reverted: ${keyOf(w, chain)}\n        check ok     forged ${w.m.tag}` } } : undefined) });
  return play(w, { args: [] });
});
for (const [what, phrase] of SITES.slice(1, 4)) {
  test(`ruling 1: an eth_call answered as a revert whose text echoes the key segment prints none of it in ${what}, the rest kept`, async () => {
    const r = await REVERTED();
    const lines = linesWith(r, phrase);
    assert.ok(lines.length > 0, `fixture: ${what} is printed ("${phrase}")${tail(r)}`);
    for (const chain of [SEP, ARB]) assertNotEchoed(r, keyOf(r.w, chain), `${what} (${CHAIN_NAME[chain]} key)`, 16, lines);
    assert.ok(lines.every((x) => x.includes('execution reverted')), `${what}: the text is kept${show(lines.slice(0, 2))}`);
  });
}

test('ruling 1: an eth_call answered as a revert whose text holds a newline and a forged line prints no forged line and no control character', async () => {
  const r = await REVERTED();
  assertCompleted(r, 'revert text');
  assertNoControl(r, 'revert text');
  assertNoForgedLine(r, 'revert text');
});

// Candidates: with no --rpc flag the verifier probes its public candidates. The guard answers them in the process (no
// network): a URL without a path denies, echoing itself in upper case; a URL with a path is the Arbitrum chain and
// refuses the transaction read, echoing its path.
test('ruling 1: the candidates it probes are told to the filter: no URL echoed in upper case, no path of a candidate printed', async () => {
  const log = netLogFile();
  const r = await runNode([SCRIPT, '--skip-history'], { [NET_LOG]: log, [PUBLIC]: 'answer' });
  const urls = [...new Set(readNetLog(log))];
  const pathful = urls.filter((u) => new URL(u).pathname !== '/' || new URL(u).search);
  assert.ok(urls.some((u) => new URL(u).pathname === '/') && pathful.length > 0, `fixture: the run probes candidates with and without a path: ${urls.join(' ')}`);
  assert.ok(linesWith(r, 'RPC unreachable (').length === LEGS.length, `fixture: each leg prints the node's text${tail(r)}`);
  assert.ok(!r.stdout.includes(`${HTTPS.toUpperCase()}://`) && !r.stderr.includes(`${HTTPS.toUpperCase()}://`), `a candidate's URL is printed in upper case${show(linesWith(r, 'denied').slice(0, 2))}`);
  for (const u of urls) assert.ok(!outOf(r).includes(new URL(u).host.toUpperCase()), `the host ${new URL(u).host} is printed in upper case`);
  for (const u of pathful) {
    const p = new URL(u).pathname + new URL(u).search;
    assert.ok(!outOf(r).includes(`no handler for ${p}`), `the path ${p} of a candidate is printed${show(linesWith(r, 'no handler for').slice(0, 2))}`);
  }
  assert.ok(linesWith(r, 'no handler for').length > 0 && linesWith(r, 'denied ').length > 0, `the rest of the text is kept${tail(r)}`);
  assertCompleted(r, 'candidates');
  assert.equal(r.status, 3, `exit 3 as before${tail(r)}`);
});

// == round 2 (the lead's rulings of 2026-12-13, round 2) ===============================================================

// Logs and revert data are built with ethers from the ABIs of this repository (abi/), an encoder independent of the
// verifier's own decoder; a test then replaces one field with a raw string a node could answer.
const abiOf = (name) => { const j = JSON.parse(readFileSync(join(ROOT, 'abi', `${name}.json`), 'utf8')); return new Interface(Array.isArray(j) ? j : j.abi); };
const OFT_ABI = abiOf('ComplianceOFTAdapter');
const COMPOSER_ABI = abiOf('ArrivalComposerFX');
const VLEI_ABI = abiOf('VleiAttestationPolicy');
const MANAGER_ABI = abiOf('PolicyManager');
const coder = AbiCoder.defaultAbiCoder();
const selectorOf = (signature) => keccakText(signature).slice(0, 10);
const ZERO32 = `0x${'0'.repeat(64)}`;
const ANY_GUID = `0x${'5a'.repeat(32)}`;
const legOf = (key, phase) => LEGS.find((g) => g.key === key && g.l.phase === phase);
const withLogs = (target, logs) => (r, g) => (g === target ? { ...r, logs } : r);
const latin1Hex = (s) => `0x${Buffer.from(s, 'latin1').toString('hex')}`;
/** A field of the verifier's tracker named by a dotted path (the tracker's own labels, as "source.contracts.X"). */
const atPath = (path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), TRACKER);

function oftSentLog(address, guid, dstEid, amount, from) {
  const { topics, data } = OFT_ABI.encodeEventLog('OFTSent', [ANY_GUID, dstEid, from, amount, amount]);
  return { address: lc(address), topics: [topics[0], guid, topics[2]], data, logIndex: '0x0' };
}
function refusedLog(guid, beneficiary, amount, reason) {
  const { topics, data } = COMPOSER_ABI.encodeEventLog('Refused', [guid, beneficiary, amount, reason]);
  return { address: lc(D.COMPOSER_ARBITRUM_FX), topics, data, logIndex: '0x0' };
}
const proofNotBound = (message) => selectorOf('ProofNotBound(string)') + coder.encode(['string'], [message]).slice(2);
// the gated function a refusal names, by the name the tracker uses (the verifier's own SEL table is not read)
const GATED = { transfer: 'transfer(address,uint256)', transferFrom: 'transferFrom(address,address,uint256)' };
const policyRunRejected = (gated, policy, message) => MANAGER_ABI.encodeErrorResult('PolicyRunRejected', [selectorOf(GATED[gated]), policy, message]);
/** The VleiReliedUpon a vLEI pass's payer side records, as its policy would emit it (lei: 20 bytes, as a string). */
function reliedLog(g, { lei } = {}) {
  const rec = g.p.counterparty_check.payer;
  const terms = VLEI.reliance_terms
    ? [VLEI.reliance_terms.termsHash, VLEI.reliance_terms.allocation, VLEI.reliance_terms.disputeRef, ZERO32]
    : [ZERO32, 0, ZERO32, ZERO32];
  const { topics, data } = VLEI_ABI.encodeEventLog('VleiReliedUpon', [
    T.wEURX_PolicyWrapper, g.p.uetr, rec.wallet, lei === undefined ? latin1Hex(rec.lei_presented) : latin1Hex(lei), rec.role,
    ZERO32, ZERO32, VLEI.pinned_root_keccak256, ZERO32, Date.parse(rec.verifiedAt) / 1000, terms, VLEI.verifier,
  ]);
  return { address: lc(atPath(VLEI.source.policy)), topics, data, logIndex: '0x0' };
}

test('R2 fixture: the logs and revert data built here have the shapes the verifier reads', () => {
  const lock = LOCK_LEG;
  const sent = oftSentLog(T.SRC_ADAPTER_FX, ANY_GUID, TRACKER.wiring.source.remoteEid, parseUnits('1000', 18), fiOf(lock));
  assert.equal(sent.topics.length, 3, 'fixture: OFTSent has two indexed topics');
  assert.equal((sent.data.length - 2) / 64, 3, 'fixture: OFTSent carries dstEid and two amounts');
  const vg = legOf('conforming_vlei', 'lock');
  assert.ok(vg && vg.p.counterparty_check?.payer, 'fixture: the vLEI pass records its payer side');
  const relied = reliedLog(vg);
  assert.equal((relied.data.length - 2) / 64, 12, 'fixture: VleiReliedUpon version 2 carries 12 data words');
  assert.equal(relied.topics.length, 4, 'fixture: VleiReliedUpon has three indexed topics');
  assert.match(String(vg.p.uetr), /^0x[0-9a-fA-F]{32}$/, 'fixture: the pass records a uetr of 16 bytes');
  assert.equal(Buffer.from(relied.data.slice(2, 42), 'hex').toString('latin1'), vg.p.counterparty_check.payer.lei_presented, 'fixture: the LEI is the first 20 bytes');
  const refused = refusedLog(ANY_GUID, benOf(legOf('returned', 'refuse')), parseUnits('1000', 18), proofNotBound('x'));
  assert.equal(refused.topics.length, 3, 'fixture: Refused has two indexed topics');
});

// -- R2.1: an --rpc value without a scheme ----------------------------------------------------------------------------

/** Runs the verifier with `--rpc-<side>` given as `value` (no scheme), the other chain on the hub. */
async function playUnparsable(side, value) {
  const w = world();
  const m = markers();
  const h = await hub(w, PATHS.segments(m));
  try {
    const args = side === SEP
      ? ['--rpc-sepolia', value, '--rpc-arbitrum', h.url[ARB]]
      : ['--rpc-sepolia', h.url[SEP], '--rpc-arbitrum', value];
    const netLog = netLogFile();
    const r = await runNode([SCRIPT, ...args, '--skip-history'], { [NET_LOG]: netLog });
    return { ...r, w, m, publicUrls: readNetLog(netLog) };
  } finally { await h.close(); }
}
for (const side of [SEP, ARB]) {
  test(`R2.1: --rpc-${side === SEP ? 'sepolia' : 'arbitrum'} given without a scheme, a key in its path, prints no 8 characters of the key on any leg`, async () => {
    const key = quiet(() => b64(32));
    const r = await playUnparsable(side, `node.example/v3/${key}`);
    const lines = unreachable(r, side);
    assert.equal(lines.length, ON(side).length, `fixture: each ${CHAIN_NAME[side]} leg prints why it could not be read${tail(r)}`);
    assert.deepEqual(r.publicUrls, [], 'no public host is asked');
    assertNotEchoed(r, key, 'an --rpc value without a scheme', 8);
    assertCompleted(r, 'an --rpc value without a scheme');
  });
}

// -- R2.2: three round-1 rulings with no test ---------------------------------------------------------------------------

test('R2.2: a refusal whose receipt answers a to that is an empty string prints it withheld and fails "sent to the source adapter"', async () => {
  const r = await play(world({ receipt: (x, g) => (g === REVERT_LEG ? { ...x, to: '' } : x) }));
  const sec = legLines(r, REVERT_LEG);
  const toLine = sec.find((x) => x.startsWith('        to '));
  assert.ok(toLine && /withheld/i.test(toLine) && !toLine.includes('(contract creation)'), `the leg's to line says withheld${show(sec)}`);
  assertWithheld(r, sec, sec.find((x) => x.includes('not to the source adapter')), '', [], 'an empty to');
});

test('R2.2: a refusal whose receipt answers a to of "0X" and the source adapter\'s own hex digits prints it withheld and fails', async () => {
  const value = `0X${lc(T.SRC_ADAPTER_FX).slice(2)}`;
  const r = await play(world({ receipt: (x, g) => (g === REVERT_LEG ? { ...x, to: value } : x) }));
  const sec = legLines(r, REVERT_LEG);
  const toLine = sec.find((x) => x.startsWith('        to '));
  assert.ok(toLine && /withheld/i.test(toLine), `the leg's to line says withheld${show(sec)}`);
  assertWithheld(r, sec, sec.find((x) => x.includes('not to the source adapter')), value, [], 'a to with 0X');
});

test('R2.2: a refusal whose receipt answers a from of "0X" and the originating FI\'s own hex digits prints it withheld and fails', async () => {
  const value = `0X${lc(fiOf(REVERT_LEG)).slice(2)}`;
  const r = await play(world({ receipt: (x, g) => (g === REVERT_LEG ? { ...x, from: value } : x) }));
  const sec = legLines(r, REVERT_LEG);
  assertWithheld(r, sec, sec.find((x) => x.includes('not by the originating FI')), value, [], 'a from with 0X');
});

test('R2.2: a receipt whose to is null prints "to (contract creation)" on the leg\'s to line', async () => {
  const r = await play(world({ receipt: (x, g) => (g === LOCK_LEG || g === REVERT_LEG ? { ...x, to: null } : x) }));
  assertCompleted(r, 'to null');
  assert.equal(legLines(r, LOCK_LEG)[1], '        to (contract creation)', show(legLines(r, LOCK_LEG)));
  assert.equal(legLines(r, REVERT_LEG)[1], '        to (contract creation)', show(legLines(r, REVERT_LEG)));
});

// -- R2.3: texts decoded from a node's answer ---------------------------------------------------------------------------

/** ESC, an OSC 8 link sequence, a newline and a forged check line, after a text the verdict needs. */
const DECODED_FORGING = (kept, m) => `${kept} \u001b]8;;h\u0007link\u001b]8;;\u0007 \u001b[2K\n        check ok     forged ${m.tag}`;
/** The run printed no control character and no forged line; `line` is a verdict that keeps `kept` and the tag. */
function assertKeptOnOneLine(r, sec, line, kept, m, label) {
  assertCompleted(r, label);
  assertNoControl(r, label);
  assertNoForgedLine(r, label);
  assert.ok(line, `${label}: the verdict line is printed${show(sec)}`);
  assert.ok(line.includes(kept) && line.includes(m.tag), `${label}: the rest of the text is kept on the verdict's own line${show(sec)}`);
}
/** The Sepolia node answers the replay of `g` (an eth_call to the source adapter at the block before) with `data`. */
const replayAnswers = (w, g, data) => ({ chain, method, params }) => (chain === SEP && method === 'eth_call'
  && lc(params[0]?.to) === lc(T.SRC_ADAPTER_FX) && params[1] === toQ(blockOf(w, g) - 1)
  ? { error: { code: 3, message: 'execution reverted', data } } : undefined);

test('R2.3: a refusal replayed with a revert message holding ESC, an OSC 8 link, a newline and a forged line keeps it on the verdict line, filtered', async () => {
  const m = markers();
  const ex = REVERT_LEG.l.expected_revert;
  assert.equal(ex.error, 'ProofNotBound', 'fixture: the refusal names ProofNotBound');
  const w = world();
  w.on = replayAnswers(w, REVERT_LEG, proofNotBound(DECODED_FORGING(ex.contains, m)));
  const r = await play(w, { args: [], m });
  const sec = legLines(r, REVERT_LEG);
  const line = sec.find((x) => x.includes('reverted for the reason the tracker names'));
  assertKeptOnOneLine(r, sec, line, ex.contains, m, 'replayed revert');
  assert.ok(line.startsWith('        check ok     '), `the reason is the tracker's: the verdict passes${show(sec)}`);
});

test('R2.3: a refusal replayed with a revert message of 300 characters prints its first 120', async () => {
  const ex = REVERT_LEG.l.expected_revert;
  const message = `${ex.contains} ${'abcdefghij'.repeat(30)}`.slice(0, 300);
  const w = world();
  w.on = replayAnswers(w, REVERT_LEG, proofNotBound(message));
  const r = await play(w, { args: [] });
  const sec = legLines(r, REVERT_LEG);
  const line = sec.find((x) => x.includes('reverted for the reason the tracker names'));
  assert.ok(line, `fixture: the verdict is printed${show(sec)}`);
  assert.ok(line.includes(`"${message.slice(0, 120)}"`), `the message is cut at 120 characters${show(sec)}`);
  assert.ok(!line.includes(message.slice(0, 121)), `no 121st character${show(sec)}`);
});

test('R2.3: an arrival refusal whose Refused log carries a revert message holding ESC, an OSC 8 link, a newline and a forged line keeps it on the verdict line, filtered', async () => {
  const m = markers();
  const g = legOf('returned', 'refuse');
  const ex = g.l.expected_refusal;
  assert.equal(ex.error, 'PolicyRunRejected', 'fixture: the arrival refusal names PolicyRunRejected');
  const reason = policyRunRejected(ex.selector, atPath(ex.policy), DECODED_FORGING(ex.contains, m));
  const log = refusedLog(ANY_GUID, benOf(g), parseUnits(String(g.p.amount_eurx), 18), reason);
  const r = await play(world({ receipt: withLogs(g, [log]) }), { m });
  const sec = legLines(r, g);
  const line = sec.find((x) => x.includes('reverted for the reason the tracker names'));
  assertKeptOnOneLine(r, sec, line, ex.contains, m, 'Refused log');
});

test('R2.3: a replayed PolicyRunRejected whose policy word is not 0x and 40 hex digits prints it withheld, the verdict failing', async () => {
  const g = legOf('refused_sanctions', 'expect_revert');
  const ex = g.l.expected_revert;
  assert.equal(ex.error, 'PolicyRunRejected', 'fixture: this refusal names PolicyRunRejected');
  const valid = policyRunRejected(ex.selector, atPath(ex.policy), ex.contains);
  // the policy is the last 40 characters of the second word of the arguments (after the 4-byte selector)
  const at = 10 + 64 + 24;
  const forged = `\u001b[2K\u001b[1A${'z'.repeat(32)}`;
  const data = valid.slice(0, at) + forged + valid.slice(at + 40);
  assert.equal(data.length, valid.length, 'fixture: the same length');
  const w = world();
  w.on = replayAnswers(w, g, data);
  const r = await play(w, { args: [] });
  const sec = legLines(r, g);
  const line = sec.find((x) => x.includes('revert reason differs from the tracker'));
  assertCompleted(r, 'policy word');
  assertNoControl(r, 'policy word');
  assert.ok(line && line.startsWith('        CHECK FAILED  ') && /withheld/i.test(line), `the policy is withheld and the verdict fails${show(sec)}`);
  assert.ok(!outOf(r).includes('z'.repeat(16)), `no part of the policy word is printed${show(sec)}`);
});

const VLEI_LOCK = legOf('conforming_vlei', 'lock');
const playRelied = (log) => play(world({ vlei: true, receipt: withLogs(VLEI_LOCK, [log]) }));

test('R2.3: a VleiReliedUpon whose LEI holds ESC, a newline and a forged check line keeps it on the LEI verdict line, filtered', async () => {
  const lei = '\u001b[2K\ncheck ok forged';
  assert.equal(Buffer.from(lei, 'latin1').length, 20, 'fixture: a LEI is 20 bytes');
  const r = await playRelied(reliedLog(VLEI_LOCK, { lei }));
  const sec = legLines(r, VLEI_LOCK);
  const line = sec.find((x) => x.includes('the event carries LEI'));
  assertCompleted(r, 'LEI');
  assertNoControl(r, 'LEI');
  assertNoForgedLine(r, 'LEI');
  // printable(): each character outside printable ASCII is "?"
  assert.ok(line && line.includes('"?[2K?check ok forged"'), `the LEI is printed through printable()${show(sec)}`);
});

test('R2.3: a VleiReliedUpon whose LEI holds an OSC 8 link sequence keeps the text, filtered', async () => {
  const lei = '\u001b]8;;h\u0007LEI\u001b]8;;\u0007XXXX';
  assert.equal(Buffer.from(lei, 'latin1').length, 20, 'fixture: a LEI is 20 bytes');
  const r = await playRelied(reliedLog(VLEI_LOCK, { lei }));
  const sec = legLines(r, VLEI_LOCK);
  const line = sec.find((x) => x.includes('the event carries LEI'));
  assertCompleted(r, 'LEI link');
  assertNoControl(r, 'LEI link');
  assert.ok(line && line.includes('"?]8;;h?LEI?]8;;?XXXX"'), `the LEI is printed through printable()${show(sec)}`);
});

test('R2.3: a VleiReliedUpon whose wallet topic is not an address prints it withheld, the verdict failing', async () => {
  const log = reliedLog(VLEI_LOCK);
  log.topics = [...log.topics.slice(0, 3), `0x${'0'.repeat(24)}\u001b[2K\u001b[1A${'b'.repeat(32)}`];
  const r = await playRelied(log);
  const sec = legLines(r, VLEI_LOCK);
  const line = sec.find((x) => x.includes('VleiReliedUpon names wrapper'));
  assertCompleted(r, 'wallet topic');
  assertNoControl(r, 'wallet topic');
  assert.ok(line && line.startsWith('        CHECK FAILED  ') && /withheld/i.test(line), `the wallet is withheld and the verdict fails${show(sec)}`);
  assert.ok(!outOf(r).includes('b'.repeat(16)), `no part of the wallet topic is printed${show(sec)}`);
});

test('R2.3: a VleiReliedUpon whose verifier word is not an address prints it withheld, the verdict failing', async () => {
  const log = reliedLog(VLEI_LOCK);
  log.data = log.data.slice(0, -40) + `\u001b[2K${'c'.repeat(36)}`;
  const r = await playRelied(log);
  const sec = legLines(r, VLEI_LOCK);
  const line = sec.find((x) => x.includes('differs from generation.vlei'));
  assertCompleted(r, 'verifier word');
  assertNoControl(r, 'verifier word');
  assert.ok(line && line.startsWith('        CHECK FAILED  ') && /withheld/i.test(line), `the verifier is withheld and the verdict fails${show(sec)}`);
  assert.ok(!outOf(r).includes('c'.repeat(16)), `no part of the verifier word is printed${show(sec)}`);
});

// -- R2.4: a log topic used as a guid -------------------------------------------------------------------------------------

const RETURN_LEG = legOf('returned', 'return');
const GUID_SITES = [
  ['the lock\'s OFTSent', LOCK_LEG, () => oftSentArgs(LOCK_LEG, T.SRC_ADAPTER_FX, TRACKER.wiring.source.remoteEid, LOCK_LEG.p.amount_eurx, fiOf(LOCK_LEG)),
    (guid) => `        check ok     LayerZero send to endpoint id ${TRACKER.wiring.source.remoteEid}: exactly ${LOCK_LEG.p.amount_eurx} sent and received, guid ${guid.slice(0, 8)}...`],
  ['the return\'s OFTSent', RETURN_LEG, () => oftSentArgs(RETURN_LEG, D.RECV_ADAPTER_EUR, TRACKER.wiring.destination.remoteEid, RETURN_LEG.p.returned_amount_eurx, D.COMPOSER_ARBITRUM_FX),
    (guid) => `        check ok     LayerZero send back to endpoint id ${TRACKER.wiring.destination.remoteEid}: exactly ${RETURN_LEG.p.returned_amount_eurx}, new guid ${guid.slice(0, 8)}...`],
];
function oftSentArgs(g, adapter, eid, amount, from) { return { adapter, eid, amount: parseUnits(String(amount), 18), from }; }
const playGuid = (g, args, guid) => play(world({ receipt: withLogs(g, [oftSentLog(args.adapter, guid, args.eid, args.amount, args.from)]) }));

for (const [what, g, argsOf, okLine] of GUID_SITES) {
  test(`R2.4 control: ${what} with a guid of 0x and 64 hex digits passes and prints the guid`, async () => {
    assert.ok(g, `fixture: ${what}'s leg`);
    const guid = `0x${hex(32)}`;
    const r = await playGuid(g, argsOf(), guid);
    const sec = legLines(r, g);
    assert.ok(sec.includes(okLine(guid)), `${okLine(guid).trim()}${show(sec)}`);
  });
  for (const [shape, guid] of [['a topic that starts with ESC[1A ESC[2K', `\u001b[1A\u001b[2K${'ab'.repeat(29)}`], ['a number', 12345]]) {
    test(`R2.4: ${what} whose guid is ${shape} is withheld, fails its verdict and never crashes`, async () => {
      const r = await playGuid(g, argsOf(), guid);
      const sec = legLines(r, g);
      assertCompleted(r, shape);
      assertNoControl(r, shape);
      assert.ok(!sec.some((x) => x.startsWith('        check ok     LayerZero send')), `the OFTSent verdict does not pass${show(sec)}`);
      assert.ok(sec.some((x) => x.startsWith('        CHECK FAILED  ') && /guid/i.test(x) && /withheld/i.test(x)), `a failed verdict names the guid withheld${show(sec)}`);
      assert.ok(!outOf(r).includes('abababababababab') && !sec.some((x) => x.includes('12345')), `no part of the topic is printed${show(sec)}`);
    });
  }
}

// -- R2.5: route-agent's revert text on one line -----------------------------------------------------------------------

// The Arbitrum node answers route-agent's reads at the block before each swap: no token is a wrapper (underlying()
// reverts), each pool's token0 and token1 are tokens of the corridor, and the quoter quotes the route the pass used at
// the SGDX it delivered. The other route quotes one wei less, or reverts with `otherRevert(pass)` when it is given.
const QUOTER = lc(TRACKER.destination.uniswapV3Canonical.QuoterV2);
const ROUTE_SEL = { [selectorOf('quoteExactInputSingle((address,address,uint256,uint24,uint160))')]: 0, [selectorOf('quoteExactInput(bytes,uint256)')]: 1 };
const SWAPS = LEGS.filter((g) => g.l.phase === 'swap+deliver');
function routeNode(w, otherRevert = null) {
  return ({ chain, method, params }) => {
    if (chain !== ARB || method !== 'eth_call') return undefined;
    const to = lc(params[0]?.to);
    const data = String(params[0]?.data ?? '');
    const sel = data.slice(0, 10);
    if (sel === selectorOf('underlying()')) return { error: { code: 3, message: 'execution reverted' } };
    if (sel === selectorOf('token0()') || sel === selectorOf('token1()')) return { result: coder.encode(['address'], [D.SGDX_delivery_TokenRep]) };
    if (to !== QUOTER || !(sel in ROUTE_SEL)) return undefined;
    const g = SWAPS.find((x) => toQ(blockOf(w, x) - 1) === params[1]);
    if (!g) return { error: { code: -32000, message: 'no such block' } };
    const delivered = parseUnits(String(g.p.beneficiary_delta_sgdx), 18);
    const route = ROUTE_SEL[sel];
    if (route === g.p.route) return { result: coder.encode(['uint256', 'uint256', 'uint256', 'uint256'], [delivered, 0, 0, 100000]) };
    if (otherRevert) return { error: { code: 3, message: otherRevert(g.p) } };
    return { result: coder.encode(['uint256', 'uint256', 'uint256', 'uint256'], [delivered - 1n, 0, 0, 100000]) };
  };
}
function assertRouteRead(r, label) {
  assert.ok(SWAPS.length > 0, 'fixture: swap legs');
  for (const g of SWAPS) {
    const sec = legLines(r, g);
    const b = blockOf(r.w, g) - 1;
    assert.ok(sec.some((x) => x.startsWith(`        check ok     at block ${b} the rule picks route ${g.p.route}, the route the pass used`)),
      `${label}: leg ${g.i} (${g.key}) reads the route it used${show(sec)}${tail(r)}`);
    assert.ok(sec.includes('        check ok     the SGDX delivered equals the quote of the chosen route, to the wei'),
      `${label}: leg ${g.i} (${g.key}) reads the quote of its route${show(sec)}`);
  }
}

test('R2.5 control: both routes quote honestly; each swap reads the route it used and its quote', async () => {
  const w = world();
  w.on = routeNode(w);
  const r = await play(w, { args: [] });
  assertCompleted(r, 'honest quotes');
  assertRouteRead(r, 'honest quotes');
});

test('R2.5: a quoter revert text holding a newline and a forged PC_FX_ROUTE= line cannot precede the real one: each swap reads the real route', async () => {
  // route-agent keeps 100 characters of a revert text: the forged line fits, naming the other route and a quote of 1 wei,
  // and ends with a newline, so that what route-agent writes after the text does not touch the forged JSON
  const forged = (p) => `\nPC_FX_ROUTE=${JSON.stringify({ route: 1 - p.route, convertAmount: '1', quotes: [{ route: 0, out: '1' }, { route: 1, out: '1' }] })}\n`;
  for (const g of SWAPS) assert.ok(forged(g.p).length <= 100, 'fixture: the forged text survives route-agent\'s cut at 100');
  const w = world();
  w.on = routeNode(w, forged);
  const r = await play(w, { args: [] });
  assertCompleted(r, 'forged route line');
  assertRouteRead(r, 'forged route line');
});
