// SPDX-License-Identifier: MIT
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

/** One forge run of the fork test, PC_RPC_11155111 at `value`; the other chain's variable at a port nothing uses. */
function forgeWith(forge, value, closedPort, verbose) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(PC_|ETH_|FOUNDRY_|DAPP_)/.test(k)) delete env[k];
  Object.assign(env, { FOUNDRY_PROFILE: 'lz', [VARIABLE]: value, PC_RPC_421614: `http://127.0.0.1:${closedPort}/` });
  const args = ['test', '--threads', '1', '--match-path', TEST_FILE, '--match-test', TEST_NAME];
  if (verbose) args.push('-vvvv');
  return run(forge, args, { cwd: ROOT, env });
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
 * A JSON-RPC stub on 127.0.0.1. `answer(method, params)` returns a result to send, `{ error }` for a JSON-RPC error, or
 * null for an HTTP 429 whose body names no rate limit. Every method asked is logged with the status it got.
 */
async function startStub(answer) {
  const port = await freePort();
  assert.ok(await portIsFree(port), `fixture: port ${port} on 127.0.0.1 is free before the stub starts`);
  const log = [];
  const server = createHttpServer((req, res) => {
    let body = '';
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
        log.push(`200 ${c.method}`);
        replies.push(a && a.error ? { jsonrpc: '2.0', id: c.id, error: a.error } : { jsonrpc: '2.0', id: c.id, result: a });
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(Array.isArray(call) ? replies : replies[0]));
    });
  });
  await new Promise((ok, ko) => { server.once('error', ko); server.listen(port, '127.0.0.1', ok); });
  const stop = () => new Promise((ok) => { server.closeAllConnections?.(); server.close(() => ok()); });
  return { url: `http://127.0.0.1:${port}/`, port, log, stop };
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
