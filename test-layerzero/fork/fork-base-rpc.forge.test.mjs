// SPDX-License-Identifier: AGPL-3.0
// Witness, with the real tools, of what ForkBase (test-layerzero/fork/ForkBase.sol) does with the RPC value of
// PC_RPC_<chainId> before and while it forks (R2b-5c, items 2, 4 and 6). A fork test cannot read what forge prints,
// nor start an RPC that answers HTTP 429; this test runs forge against values and a local stub RPC of its own.
//
// 1. The form of the value, checked in plain Solidity before vm.rpc or vm.createFork sees it: a value that starts
//    neither with "https://" nor with a loopback "http://127.0.0.1", "http://localhost" or "http://[::1]" is refused,
//    naming the variable. forge redacts the URL argument of vm.rpc and vm.createFork only when it starts with "http"
//    or "ws" in lower case, and prints the whole value in its "invalid rpc url" error (measured on forge 1.8.5: a
//    value in capitals and a bare value are each printed twice at -vvvv). Each value carries a made-up 64-hex marker
//    (the keccak256 of a sentence, computed when the test runs, never a key); nothing forge prints may carry it. A
//    loopback http value and an https one are accepted and asked: forge prints only their origin when they fail.
// 2. A rate limit (HTTP 429) is named as a rate limit on every RPC call of ForkBase: eth_chainId, the fork itself
//    (vm.createFork), and eth_getCode at the pinned manager; never as an RPC that is unreachable, that refused or
//    failed the fork, or that serves a pruned state. The stub answers HTTP 429 with a body that says nothing of a rate
//    limit, so the status alone tells it. Controls: an RPC that answers eth_getCode with no code is refused for the
//    missing code, and a port nothing listens on is refused as unreachable, neither as a rate limit.
// 3. The doc comments of ForkBase.sol and ReplaceIdentity.s.sol hold no "envOr", a literal scan of both files.
//
// R2b-5d adds, measured on forge 1.8.5 before that unit (2026-12-12):
// 4. The authority of an https value is parsed as the http one is: a host of letters, digits, dots and hyphens, or a
//    bracketed literal; an optional port of 1 to 5 digits up to 65535; no "@", no space, no "$"; a loopback http port
//    bounded the same. Each such value passed the form check before and was asked eth_chainId (forge printed none of
//    them: the marker was counted 0 times); it is now refused by its form before any request, its marker still
//    printed 0 times. forge replaces "${NAME}" in an http value with another variable's value before the request
//    (measured: the stub's request path held it): a value with "$" is refused, and the stub is asked nothing.
// 5. A failed eth_getCode that is not a rate limit (HTTP 500, a JSON-RPC error, a dropped connection) was named "pruned
//    state, no code" (measured); it is named a failed read of eth_getCode, never a pruned state or a missing code.
// 6. A value that is not valid UTF-8 (the marker and a byte 0xff, written by /bin/sh's printf: node hands a child only
//    valid UTF-8) is refused as a required variable, its marker printed 0 times (passed before: vm.envExists first).
//
// R2b-5e adds, measured on forge 1.8.5 before that unit (2026-12-12); both pass today and are proved by a mutant of
// ForkBase.sol on a scratch copy:
// 7. A connection the RPC drops on eth_getCode, run at -vvvv with the marker in the value's path, then in its query:
//    refused as a failed read of eth_getCode, naming the variable, and the marker printed 0 times (measured: 0 times
//    each; the trace shows vm.rpc's URL argument as "<rpc url>").
// 8. The two checks of a bracketed literal that no test held (R2b-5d review, finding 3): a character that is not a hex
//    digit, a colon or a dot inside the brackets (a letter, "@", a space), and empty brackets, each refused by its form,
//    naming the variable, before any request.
//
// forge runs one test of test-layerzero/fork/ReplaceIdentity.t.sol whose setUp forks Ethereum Sepolia first, from
// PC_RPC_11155111: the refusal is setUp's failure line. No network: every value names 127.0.0.1, 0.0.0.0, localhost
// or [::1], on a port nothing listens on, or the stub, which listens on 127.0.0.1 only, on a port found free, and is
// stopped by the test. It needs forge and the corridor's dependencies (node scripts/fetch-corridor-deps.mjs). A
// missing tool fails the test and says so; it never skips.
// Run: node --test test-layerzero/fork/fork-base-rpc.forge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createTcpServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { accessSync, statSync, readFileSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keccak256, toUtf8Bytes } from 'ethers';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEST_FILE = 'test-layerzero/fork/ReplaceIdentity.t.sol';
const TEST_NAME = 'test_Sepolia_Before_TheWalletIsUnderAnotherCcid_WithAValidKybCredential';
const VARIABLE = 'PC_RPC_11155111';
const SEPOLIA_HEX = '0xaa36a7'; // 11155111

// The marker: 0x and 64 hex digits.
const MARKER = keccak256(toUtf8Bytes('r2b5c fork base witness: a made-up marker, never a key'));
const MARKER_DIGITS = MARKER.slice(2).toLowerCase();
const PART = 8;
const MARKER_PARTS = Array.from({ length: MARKER_DIGITS.length - PART + 1 }, (_, i) => MARKER_DIGITS.slice(i, i + PART));
// The value of another variable a "${NAME}" placeholder would pull into the request: 0x and 64 hex digits, made up.
const OTHER = keccak256(toUtf8Bytes('r2b5d fork base witness: the value of another variable, never a key'));
const OTHER_DIGITS = OTHER.slice(2).toLowerCase();

/** A tool on PATH, or in Foundry's own folder; null when absent. */
function tool(name) {
  for (const d of [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.foundry', 'bin')]) {
    if (!d) continue;
    const p = join(d, name);
    try { accessSync(p, constants.X_OK); if (statSync(p).isFile()) return p; } catch { /* next folder */ }
  }
  return null;
}

/** A port on 127.0.0.1 that a listener could take just now. */
function freePort() {
  return new Promise((ok, ko) => {
    const s = createTcpServer();
    s.on('error', ko);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

/** Whether a listener can take `port` on 127.0.0.1 now: false while another listener holds it. */
function portIsFree(port) {
  return new Promise((ok) => {
    const s = createTcpServer();
    s.once('error', () => ok(false));
    s.listen(port, '127.0.0.1', () => s.close(() => ok(true)));
  });
}

/** Runs a command and returns its exit status and everything it printed, stdout and stderr together. */
function run(cmd, args, { cwd, env, timeout = 300000 }) {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { out += c; });
    p.on('error', (e) => { clearTimeout(timer); ok({ status: 127, out: out + e.message }); });
    p.on('close', (status) => { clearTimeout(timer); ok({ status, out }); });
  });
}

/**
 * One forge run of the fork test, PC_RPC_11155111 at `value`; the other chain's variable at a port nothing uses.
 * `extra`: more variables for forge's environment. `byteFF`: /bin/sh appends one byte 0xff to the value.
 */
function forgeWith(forge, value, closedPort, verbose, { extra = {}, byteFF = false } = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(PC_|ETH_|FOUNDRY_|DAPP_|R2B5D_)/.test(k)) delete env[k];
  Object.assign(env, { FOUNDRY_PROFILE: 'lz', [VARIABLE]: value, PC_RPC_421614: `http://127.0.0.1:${closedPort}/` }, extra);
  const args = ['test', '--threads', '1', '--match-path', TEST_FILE, '--match-test', TEST_NAME];
  if (verbose) args.push('-vvvv');
  if (byteFF) return run('/bin/sh', ['-c', appendByteFF(VARIABLE), 'sh', forge, ...args], { cwd: ROOT, env });
  return run(forge, args, { cwd: ROOT, env });
}

/** The /bin/sh script that appends one byte 0xff to the variable `name`, then runs its arguments. */
function appendByteFF(name) {
  assert.match(name, /^[A-Z][A-Z0-9_]*$/, `fixture: ${name} is a variable name`);
  return `${name}="$${name}$(printf '\\377')"; export ${name}; exec "$@"`;
}

/** setUp's refusal: the reason of forge's "[FAIL: <reason>] setUp()" line, "" when there is none. */
function setUpRefusal(out) {
  const m = out.match(/^\[FAIL: (.*)\] setUp\(\)/m);
  return m ? m[1] : '';
}

/** How many times forge printed the marker: in hex (any case), and how many of its 8-digit runs. */
function count(out) {
  const lower = out.toLowerCase();
  return { hex: lower.split(MARKER_DIGITS).length - 1, parts: MARKER_PARTS.filter((p) => lower.includes(p)).length };
}
const shown = (out) => out.split(MARKER).join('<marker>').split(MARKER_DIGITS).join('<marker digits>')
  .split(MARKER_DIGITS.toUpperCase()).join('<marker digits>');

// ── the stub RPC ──────────────────────────────────────────────────────────────────────────────────────────────────

const Z32 = '0x' + '00'.repeat(32);
/** A block as eth_getBlockByNumber answers it, enough for forge to set up a fork at `number`. */
const block = (number) => ({
  hash: '0x' + '11'.repeat(32), parentHash: Z32, sha3Uncles: Z32, miner: '0x' + '00'.repeat(20), stateRoot: Z32,
  transactionsRoot: Z32, receiptsRoot: Z32, logsBloom: '0x' + '00'.repeat(256), difficulty: '0x0', number,
  gasLimit: '0x1c9c380', gasUsed: '0x0', timestamp: '0x6750e1c0', extraData: '0x', mixHash: Z32,
  nonce: '0x0000000000000000', baseFeePerGas: '0x1', uncles: [], transactions: [], size: '0x200',
});

/**
 * A JSON-RPC stub on 127.0.0.1. `answer(method, params)` returns a result to send, `{ error }` for a JSON-RPC error,
 * null for an HTTP 429 whose body names no rate limit, `HTTP_500` for an HTTP 500, or `DROP` to close the connection
 * without an answer. Every method asked is logged with the status it got; every request path is kept in `paths`.
 */
const HTTP_500 = Symbol('HTTP 500');
const DROP = Symbol('a dropped connection');
async function startStub(answer) {
  const port = await freePort();
  assert.ok(await portIsFree(port), `fixture: port ${port} on 127.0.0.1 is free before the stub starts`);
  const log = [];
  const paths = [];
  const server = createHttpServer((req, res) => {
    let body = '';
    paths.push(req.url);
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let call;
      try { call = JSON.parse(body); } catch { call = {}; }
      const calls = Array.isArray(call) ? call : [call];
      const replies = [];
      for (const c of calls) {
        const a = answer(c.method, c.params);
        if (a === null) {
          log.push(`429 ${c.method}`);
          res.writeHead(429, { 'content-type': 'application/json' });
          res.end('{"error":"the stub throttles this call"}');
          return;
        }
        if (a === HTTP_500) {
          log.push(`500 ${c.method}`);
          res.writeHead(500, { 'content-type': 'text/plain' });
          res.end('the stub fails this call');
          return;
        }
        if (a === DROP) {
          log.push(`drop ${c.method}`);
          req.socket.destroy();
          return;
        }
        log.push(`200 ${c.method}`);
        replies.push(a && a.error ? { jsonrpc: '2.0', id: c.id, error: a.error } : { jsonrpc: '2.0', id: c.id, result: a });
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(Array.isArray(call) ? replies : replies[0]));
    });
  });
  await new Promise((ok, ko) => { server.once('error', ko); server.listen(port, '127.0.0.1', ok); });
  const stop = () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => ok()); });
  return { url: `http://127.0.0.1:${port}/`, port, log, paths, stop };
}

const NOT_ANVIL = { error: { code: -32601, message: 'the method does not exist' } };
const STUBS = {
  // HTTP 429 to every call, eth_chainId included
  everything: () => null,
  // eth_chainId answered; HTTP 429 to the rest, so to the calls vm.createFork makes
  theFork: (m) => (m === 'eth_chainId' ? SEPOLIA_HEX : null),
  // eth_chainId and the fork answered; HTTP 429 to eth_getCode
  getCode: (m, p) => (m === 'eth_chainId' ? SEPOLIA_HEX : m === 'anvil_nodeInfo' ? NOT_ANVIL
    : m === 'eth_getBlockByNumber' ? block(p[0]) : null),
  // control: everything answered, and the pinned manager has no code
  noCode: (m, p) => (m === 'eth_chainId' ? SEPOLIA_HEX : m === 'anvil_nodeInfo' ? NOT_ANVIL
    : m === 'eth_getBlockByNumber' ? block(p[0]) : m === 'eth_getCode' ? '0x' : null),
  // eth_chainId and the fork answered; eth_getCode fails with HTTP 500, a JSON-RPC error, or a dropped connection
  getCode500: (m, p) => (m === 'eth_chainId' ? SEPOLIA_HEX : m === 'anvil_nodeInfo' ? NOT_ANVIL
    : m === 'eth_getBlockByNumber' ? block(p[0]) : m === 'eth_getCode' ? HTTP_500 : null),
  getCodeError: (m, p) => (m === 'eth_chainId' ? SEPOLIA_HEX : m === 'anvil_nodeInfo' ? NOT_ANVIL
    : m === 'eth_getBlockByNumber' ? block(p[0])
      : m === 'eth_getCode' ? { error: { code: -32000, message: 'the stub fails this call' } } : null),
  getCodeDropped: (m, p) => (m === 'eth_chainId' ? SEPOLIA_HEX : m === 'anvil_nodeInfo' ? NOT_ANVIL
    : m === 'eth_getBlockByNumber' ? block(p[0]) : m === 'eth_getCode' ? DROP : null),
};

// ── 1. the form of the value ──────────────────────────────────────────────────────────────────────────────────────

test('ForkBase refuses by its form, naming the variable, a value that is neither https:// nor a loopback http://, before vm.rpc or vm.createFork sees it: a marker in it is in nothing forge prints at -vvvv', async (t) => {
  const forge = tool('forge');
  assert.ok(forge, 'forge is required by this test (not on PATH nor in ~/.foundry/bin)');
  assert.match(MARKER, /^0x[0-9a-f]{64}$/, 'fixture: the marker is 0x and 64 hex digits');
  const closed = await freePort();
  assert.ok(await portIsFree(closed), `fixture: nothing listens on port ${closed}`);

  const refusedByForm = [
    ['the scheme in capitals', `HTTPS://127.0.0.1:${closed}/?k=${MARKER}`],
    ['a bare value, not a URL', MARKER],
    ['a leading space', ` https://127.0.0.1:${closed}/?k=${MARKER}`],
    ['plain http to a host that is not a loopback name', `http://0.0.0.0:${closed}/?k=${MARKER}`],
    // R2b-5d item 4: an https authority that is not a host and a port, a port above 65535, a "$" placeholder
    ['an https port above 65535', `https://127.0.0.1:99999/?k=${MARKER}`],
    ['an https port of six digits', `https://127.0.0.1:123456/?k=${MARKER}`],
    ['letters where the https port goes (a colon typed for a slash)', `https://127.0.0.1:v2/${MARKER}`],
    ['an https user and password before an at sign', `https://user:${MARKER}@127.0.0.1:${closed}/`],
    ['an https user and password, an at sign, and no host', `https://user:${MARKER}@`],
    ['a space inside the https authority', `https://127.0.0.1 ${MARKER}:${closed}/`],
    ['a "$" placeholder in an https path', `https://127.0.0.1:${closed}/\${R2B5D_NEVER_SET}?k=${MARKER}`],
    ['a loopback http port above 65535', `http://127.0.0.1:99999/?k=${MARKER}`],
    ['review M5: a bracketed loopback host followed by an at sign', `http://[::1]@0.0.0.0:${closed}/?k=${MARKER}`],
    // R2b-5e item 8: the two checks of a bracketed literal (the characters inside the brackets, and empty brackets),
    // on https, where no loopback rule can refuse the host in their place
    ['an https bracketed host holding a letter that is not a hex digit', `https://[::1g]:${closed}/?k=${MARKER}`],
    ['an https bracketed host holding an at sign', `https://[::1@127.0.0.1]:${closed}/?k=${MARKER}`],
    ['an https bracketed host holding a space', `https://[::1 1]:${closed}/?k=${MARKER}`],
    ['an https host of empty brackets', `https://[]:${closed}/?k=${MARKER}`],
  ];
  for (const [what, value] of refusedByForm) {
    await t.test(`${what}: refused by its form, the marker printed 0 times`, async () => {
      const r = await forgeWith(forge, value, closed, true);
      const reason = setUpRefusal(r.out);
      assert.ok(reason, `setUp is refused: ${shown(r.out).slice(-1500)}`);
      const n = count(r.out);
      const where = shown(r.out).split('\n').filter((l) => l.includes('<marker')).slice(0, 6).join('\n');
      assert.equal(n.hex, 0, `${what}: forge prints the value ${n.hex} time(s):\n${where}`);
      assert.equal(n.parts, 0, `${what}: forge prints a part of the value (${n.parts} of its runs of ${PART} hex digits)`);
      assert.ok(reason.includes(VARIABLE), `the refusal names ${VARIABLE}: ${shown(reason)}`);
      const lower = reason.toLowerCase();
      assert.ok(!lower.includes('did not answer') && !lower.includes('unreachable'),
        `${what}: refused by its form before any request, not as an RPC that did not answer: ${shown(reason)}`);
    });
  }

  // Accepted by their form and asked: a loopback http value through the stub (which answers, and serves no code at
  // the manager), and an https one on a port nothing listens on. The marker in the query is printed 0 times.
  const stub = await startStub(STUBS.noCode);
  try {
    await t.test('a loopback http value is accepted and used: the stub is asked, the marker printed 0 times', async () => {
      const r = await forgeWith(forge, `${stub.url}?k=${MARKER}`, closed, true);
      const reason = setUpRefusal(r.out).toLowerCase();
      assert.ok(stub.log.includes('200 eth_chainId'), `the stub was asked eth_chainId: ${stub.log.join(', ')}`);
      assert.ok(stub.log.includes('200 eth_getCode'), `the stub was asked eth_getCode: ${stub.log.join(', ')}`);
      assert.ok(reason.includes('no code'), `the refusal is the stub's missing code: ${shown(reason)}`);
      assert.equal(count(r.out).hex, 0, 'forge prints the query of a loopback http value 0 times');
    });
  } finally {
    await stub.stop();
  }
  assert.ok(await portIsFree(stub.port), `the stub is stopped: port ${stub.port} is free again`);

  await t.test('an https value is accepted and asked eth_chainId: the marker printed 0 times', async () => {
    const r = await forgeWith(forge, `https://127.0.0.1:${closed}/?k=${MARKER}`, closed, true);
    const reason = setUpRefusal(r.out);
    assert.ok(reason.includes(VARIABLE), `the refusal names ${VARIABLE}: ${shown(reason)}`);
    assert.ok(reason.includes('eth_chainId'), `the https value got as far as eth_chainId: ${shown(reason)}`);
    assert.equal(count(r.out).hex, 0, 'forge prints the query of an https value 0 times');
  });

  // R2b-5d item 4, accepted: a port up to 65535, a bracketed literal, a named host with a path. Nothing listens there.
  assert.ok(await portIsFree(65535), 'fixture: nothing listens on port 65535 of 127.0.0.1');
  const acceptedHttps = [
    ['an https value on port 65535', `https://127.0.0.1:65535/?k=${MARKER}`],
    ['an https value to a bracketed literal', `https://[::1]:${closed}/?k=${MARKER}`],
    ['an https value to a named host, with a path', `https://localhost:${closed}/v2/${MARKER}`],
  ];
  for (const [what, value] of acceptedHttps) {
    await t.test(`${what} is accepted and asked eth_chainId: the marker printed 0 times`, async () => {
      const r = await forgeWith(forge, value, closed, true);
      const reason = setUpRefusal(r.out);
      assert.ok(reason.includes(VARIABLE), `the refusal names ${VARIABLE}: ${shown(reason)}`);
      assert.ok(reason.includes('eth_chainId'), `${what} got as far as eth_chainId: ${shown(reason)}`);
      assert.equal(count(r.out).hex, 0, `forge prints the marker of ${what} 0 times`);
    });
  }

  // R2b-5d item 4 (security Q4): forge replaces "${NAME}" in an http value with the value of the variable NAME before
  // it sends the request (measured: the stub's request path held it). A value holding "$" is refused by its form.
  const greedy = await startStub(STUBS.noCode);
  try {
    await t.test('a loopback http value with a "${NAME}" placeholder is refused by its form: the stub is asked nothing, the other variable is never sent', async () => {
      const r = await forgeWith(forge, `${greedy.url}\${R2B5D_OTHER}?k=${MARKER}`, closed, true, { extra: { R2B5D_OTHER: OTHER } });
      const sent = greedy.paths.filter((p) => p.toLowerCase().includes(OTHER_DIGITS)).length;
      assert.deepEqual(greedy.log, [],
        `the stub is asked nothing; it was asked: ${greedy.log.join(', ')}; ${sent} request path(s) held the other variable's value`);
      const reason = setUpRefusal(r.out);
      assert.ok(reason.includes(VARIABLE), `the refusal names ${VARIABLE}: ${shown(reason)}`);
      const lower = reason.toLowerCase();
      assert.ok(!lower.includes('did not answer') && !lower.includes('unreachable'),
        `refused by its form before any request, not as an RPC that did not answer: ${shown(reason)}`);
      assert.equal(count(r.out).hex, 0, 'forge prints the marker 0 times');
      assert.equal(r.out.toLowerCase().split(OTHER_DIGITS).length - 1, 0, "forge prints the other variable's value 0 times");
    });
  } finally {
    await greedy.stop();
  }
  assert.ok(await portIsFree(greedy.port), `the stub is stopped: port ${greedy.port} is free again`);

  // R2b-5d item 2, passes today: a value that is not valid UTF-8 is never handed to a cheatcode that quotes it.
  await t.test('a value that is not valid UTF-8 (the marker and a byte 0xff) is refused as required, naming the variable: the marker printed 0 times', async () => {
    const r = await forgeWith(forge, `https://127.0.0.1:${closed}/?k=${MARKER}`, closed, true, { byteFF: true });
    const reason = setUpRefusal(r.out);
    assert.ok(reason.includes(VARIABLE), `the refusal names ${VARIABLE}: ${shown(reason)}`);
    assert.ok(reason.toLowerCase().includes('required'), `the value is treated as unset: ${shown(reason)}`);
    const n = count(r.out);
    assert.equal(n.hex, 0, `forge prints the value ${n.hex} time(s)`);
    assert.equal(n.parts, 0, `forge prints a part of the value (${n.parts} of its runs of ${PART} hex digits)`);
  });
});

// ── 2. a rate limit on every RPC call ─────────────────────────────────────────────────────────────────────────────

test('a rate limit (HTTP 429) is named as a rate limit on each RPC call of ForkBase: eth_chainId, the fork, eth_getCode; an RPC that answers, or that is not there, is not a rate limit', async (t) => {
  const forge = tool('forge');
  assert.ok(forge, 'forge is required by this test (not on PATH nor in ~/.foundry/bin)');
  const closed = await freePort();
  assert.ok(await portIsFree(closed), `fixture: nothing listens on port ${closed}`);

  const rateLimited = [
    ['eth_chainId', STUBS.everything, (log) => log.includes('429 eth_chainId') && !log.some((l) => l.startsWith('200'))],
    ['the fork (vm.createFork)', STUBS.theFork, (log) => log.includes('200 eth_chainId')
      && log.some((l) => l.startsWith('429') && !l.endsWith('eth_getCode')) && !log.some((l) => l.endsWith('eth_getCode'))],
    ['eth_getCode', STUBS.getCode, (log) => log.includes('200 eth_getBlockByNumber') && log.includes('429 eth_getCode')],
  ];
  for (const [call, answer, asked] of rateLimited) {
    await t.test(`HTTP 429 on ${call}: refused as a rate limit, naming the variable`, async () => {
      const stub = await startStub(answer);
      let r;
      try {
        r = await forgeWith(forge, stub.url, closed, false);
      } finally {
        await stub.stop();
      }
      assert.ok(await portIsFree(stub.port), `the stub is stopped: port ${stub.port} is free again`);
      const counts = [...new Set(stub.log)].map((l) => `${l} x${stub.log.filter((x) => x === l).length}`).join(', ');
      assert.ok(asked(stub.log), `fixture: the stub answered HTTP 429 on ${call} (${counts})`);
      const reason = setUpRefusal(r.out);
      assert.ok(reason, `setUp is refused: ${r.out.slice(-1500)}`);
      assert.ok(reason.includes(VARIABLE), `the refusal names ${VARIABLE}: ${reason}`);
      const lower = reason.toLowerCase();
      assert.ok(lower.includes('rate limit'), `HTTP 429 on ${call} is named as a rate limit: ${reason}`);
      for (const wrong of ['unreachable', 'did not answer', 'refused or failed the fork', 'refused the fork', 'pruned']) {
        assert.ok(!lower.includes(wrong), `HTTP 429 on ${call} is not reported as "${wrong}": ${reason}`);
      }
    });
  }

  await t.test('control: an RPC that answers eth_getCode with no code is refused for the missing code, not as a rate limit', async () => {
    const stub = await startStub(STUBS.noCode);
    let r;
    try {
      r = await forgeWith(forge, stub.url, closed, false);
    } finally {
      await stub.stop();
    }
    const reason = setUpRefusal(r.out).toLowerCase();
    assert.ok(stub.log.includes('200 eth_getCode'), `fixture: the stub answered eth_getCode (${stub.log.join(', ')})`);
    assert.ok(reason.includes('no code'), `the refusal says no code: ${reason}`);
    assert.ok(!reason.includes('rate limit') && !reason.includes('429'), `an RPC that answered is not a rate limit: ${reason}`);
  });

  await t.test('control: a port nothing listens on is refused as unreachable, not as a rate limit', async () => {
    const r = await forgeWith(forge, `http://127.0.0.1:${closed}/`, closed, false);
    const reason = setUpRefusal(r.out).toLowerCase();
    assert.ok(reason.includes(VARIABLE.toLowerCase()), `the refusal names ${VARIABLE}: ${reason}`);
    assert.ok(reason.includes('eth_chainid'), `the refusal is about eth_chainId: ${reason}`);
    assert.ok(!reason.includes('rate limit') && !reason.includes('429'), `an RPC that is not there is not a rate limit: ${reason}`);
  });
});

// ── 5. a failed eth_getCode that is not a rate limit (R2b-5d, review M4) ─────────────────────────────────────────

test('a failed eth_getCode that is not a rate limit (HTTP 500, a JSON-RPC error, a dropped connection) is named a failed read of eth_getCode, never a pruned state or a missing code', async (t) => {
  const forge = tool('forge');
  assert.ok(forge, 'forge is required by this test (not on PATH nor in ~/.foundry/bin)');
  const closed = await freePort();
  assert.ok(await portIsFree(closed), `fixture: nothing listens on port ${closed}`);

  const failures = [
    ['HTTP 500', STUBS.getCode500, '500 eth_getCode'],
    ['a JSON-RPC error', STUBS.getCodeError, '200 eth_getCode'],
    ['a dropped connection', STUBS.getCodeDropped, 'drop eth_getCode'],
  ];
  for (const [what, answer, logged] of failures) {
    await t.test(`${what} on eth_getCode: named a failed read of eth_getCode, naming the variable`, async () => {
      const stub = await startStub(answer);
      let r;
      try {
        r = await forgeWith(forge, stub.url, closed, false);
      } finally {
        await stub.stop();
      }
      assert.ok(await portIsFree(stub.port), `the stub is stopped: port ${stub.port} is free again`);
      const counts = [...new Set(stub.log)].map((l) => `${l} x${stub.log.filter((x) => x === l).length}`).join(', ');
      assert.ok(stub.log.includes('200 eth_getBlockByNumber') && stub.log.includes(logged),
        `fixture: the fork was set up and eth_getCode failed with ${what} (${counts})`);
      const reason = setUpRefusal(r.out);
      assert.ok(reason, `setUp is refused: ${r.out.slice(-1500)}`);
      assert.ok(reason.includes(VARIABLE), `the refusal names ${VARIABLE}: ${reason}`);
      assert.ok(reason.includes('eth_getCode'), `${what} on eth_getCode is named a failed read of eth_getCode: ${reason}`);
      const lower = reason.toLowerCase();
      for (const wrong of ['pruned', 'no code', 'rate limit']) {
        assert.ok(!lower.includes(wrong), `${what} on eth_getCode is not reported as "${wrong}": ${reason}`);
      }
    });
  }
});

// ── 7. a dropped eth_getCode at -vvvv (R2b-5e, security review Q1 of R2b-5d) ─────────────────────────────────────

test('R2b-5e: a connection dropped on eth_getCode, at -vvvv, is named a failed read and prints no part of the RPC value: a marker in its path or its query is in nothing forge prints', async (t) => {
  const forge = tool('forge');
  assert.ok(forge, 'forge is required by this test (not on PATH nor in ~/.foundry/bin)');
  const closed = await freePort();
  assert.ok(await portIsFree(closed), `fixture: nothing listens on port ${closed}`);

  const places = [['query', (u) => `${u}?k=${MARKER}`], ['path', (u) => `${u}v2/${MARKER}`]];
  for (const [place, withMarker] of places) {
    await t.test(`a marker in the ${place} of the value: the marker printed 0 times at -vvvv`, async () => {
      const stub = await startStub(STUBS.getCodeDropped);
      let r;
      try {
        r = await forgeWith(forge, withMarker(stub.url), closed, true);
      } finally {
        await stub.stop();
      }
      assert.ok(await portIsFree(stub.port), `the stub is stopped: port ${stub.port} is free again`);
      const counts = [...new Set(stub.log)].map((l) => `${l} x${stub.log.filter((x) => x === l).length}`).join(', ');
      assert.ok(stub.log.includes('200 eth_getBlockByNumber') && stub.log.includes('drop eth_getCode'),
        `fixture: the fork was set up and the connection was dropped on eth_getCode (${counts})`);
      assert.ok(stub.paths.length > 0 && stub.paths.every((p) => p.toLowerCase().includes(MARKER_DIGITS)),
        `fixture: every request forge sent carried the marker in its ${place} (${stub.paths.length} request(s))`);
      assert.match(r.out, /VM::rpc\("<rpc url>", "eth_getCode"/, 'fixture: at -vvvv the trace shows the eth_getCode cheatcode call');
      const reason = setUpRefusal(r.out);
      assert.ok(reason.includes(VARIABLE), `the refusal names ${VARIABLE}: ${shown(reason)}`);
      assert.ok(reason.includes('eth_getCode'), `the refusal is a failed read of eth_getCode: ${shown(reason)}`);
      const n = count(r.out);
      const where = shown(r.out).split('\n').filter((l) => l.includes('<marker')).slice(0, 6).join('\n');
      assert.equal(n.hex, 0, `forge prints the marker in the ${place} ${n.hex} time(s) at -vvvv:\n${where}`);
      assert.equal(n.parts, 0, `forge prints a part of the marker in the ${place} (${n.parts} of its runs of ${PART} hex digits)`);
    });
  }
});

// ── 3. the word envOr in the two sources ──────────────────────────────────────────────────────────────────────────

test('the sources of ForkBase and of the ReplaceIdentity script hold no "envOr", comments included', () => {
  const found = [];
  for (const file of ['test-layerzero/fork/ForkBase.sol', 'test-layerzero/ReplaceIdentity.s.sol']) {
    const lines = readFileSync(join(ROOT, file), 'utf8').split('\n');
    assert.ok(lines.length > 20, `fixture: ${file} is read`);
    lines.forEach((l, i) => { if (l.includes('envOr')) found.push(`${file}:${i + 1}: ${l.trim()}`); });
  }
  assert.deepEqual(found, [], `"envOr" is found in ${found.length} line(s):\n${found.join('\n')}`);
});
