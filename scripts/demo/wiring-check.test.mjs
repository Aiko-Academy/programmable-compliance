// SPDX-License-Identifier: AGPL-3.0
// Witness of scripts/demo/wiring-check.mjs against two stub JSON-RPC servers made by the test (no network, no local
// chain). Each stub holds, for one side of a wiring block, what the chain would hold if it were pinned as the block says:
// the LayerZero endpoint (eid, delegates, send and receive libraries), the two message libraries (raw ULN configs,
// executor config), the adapter (owner, peer, enforced options, registered composers) and its ComposerSet events. An
// unknown function reverts, as a contract without a fallback does.
// Run: node --test scripts/demo/wiring-check.test.mjs
//
// Readings (unit R2b-2f, item 5), open to contest:
// - A wiring.<side> block whose remoteAdapter is the zero address is a tracker the reader cannot use: refused with exit 2
//   (the reader's exit for such a tracker, as for receiveOptionalDVNCount), before any RPC call, and the refusal names
//   the side (source or destination) and the field (remoteAdapter). Today the peer check reads an adapter with no peer
//   (the endpoint answers the zero word) as equal to a zero remoteAdapter, and the run reports 0 difference.
// - The same holds for a generation's block read with --generation <key>.
// - The accepted control is the live record's values (deployments/fx-corridor.json, unchanged) against a stub that holds
//   them: 0 difference, exit 0. A witness beside it: the stub's peer changed is one difference, on the peer line.
// Readings of unit R2b-2i (the lead's rulings of 2026-12-12), open to contest:
// - The peer is read as the full 32-byte word peers(remoteEid) answers: a word whose low 20 bytes are the remote adapter
//   and whose 12 high bytes are not all zero is not that adapter (LayerZero's receive check compares the whole word). It
//   is one difference, on the peer line ("peer(<eid>)"), exit 1; the other lines are unchanged.
// - wiring.<side>.remoteAdapter must be wiring.<other side>.adapter of the same block (addresses compared without regard
//   to letter case): a mismatch is a difference (exit 1, never a refusal), on a DIFF line that names remoteAdapter and
//   the side. The same holds for a generation's block read with --generation <key>.
// - No value echoed: the --generation value of an absent key, and the part of an --rpc-sepolia or --rpc-arbitrum value
//   that fetch's error message carries, are never printed whole; they are named through
//   examples/corridor-fx/shown.mjs. A 64-hex marker and a base64url marker given as those values are absent from stdout
//   and stderr, and so is every run of 16 of their characters. The run is still never a pass.
// Readings of unit R2b-2j (the lead's rulings of 2026-12-12), open to contest:
// - Arguments: the options that take a value are --rpc-sepolia, --rpc-arbitrum, --tracker and --generation; the flags are
//   --require-contract-owner and --check-dvn-metadata (the header's list). Any other argument, an "=" form of an option
//   included, is refused with exit 2 before any RPC call, on a line holding "unknown argument" and the argument as
//   examples/corridor-fx/shown.mjs names it (shown.mjs's header gives the expected texts: a kebab word as typed in
//   quotes, a kebab key before "=" as "key"=<value withheld>). An option that takes a value, given last or followed by
//   an argument that starts with "--", is refused with exit 2 before any RPC call, on a line naming the option and
//   saying it "needs" its value (the house text: "--generation needs a key").
// - --tracker, and the default tracker beside the reader: a file that is absent, unreadable (a folder, mode 000) or not
//   JSON is refused with exit 2 before any RPC call, naming the file by its basename (shownPath) and the reason by its
//   code (ENOENT, EISDIR, EACCES) or as "not JSON"; never the folder, never the parser's message or the file's text,
//   never a stack trace.
// - A --generation key held by the tracker is printed as typed when it matches /^[A-Za-z][A-Za-z0-9_]{0,63}$/, else as
//   its JSON string, on every line that names it: "generations.<key>.wiring" in the expected-values line and in each
//   field path. A generation that is present but null, a list or not an object is refused (exit 2, before any RPC
//   call) with the words "present but not an object", the key named, and never reported as absent.
// - The address fields of a wiring.<side> block that the reads use (adapter, remoteAdapter, sendLibrary,
//   receiveLibrary, executor, each of requiredDVNs, optionalDVNs and composers) are /^0x[0-9a-fA-F]{40}$/; any other
//   form is refused with exit 2 before any RPC call, the refusal naming the block's field path (wiring.<side>.<field>,
//   or generations.<key>.wiring.<side>.<field>). Addresses in upper-case hex stay accepted.
// - <side>.remoteEid against <other side>.eid: a mismatch is a difference (exit 1) on a DIFF line naming both field
//   paths; it is read from the tracker alone, so it is printed whatever the endpoints answer. The remoteAdapter line's
//   label is exactly "<block>.<side>.remoteAdapter is <block>.<other side>.adapter".
// - A failed fetch is named "could not be fetched (<code>)", ECONNREFUSED for a closed local port, with nothing of the
//   URL (its path, query, or host and port).
// - A server's error text on the "read failed" line holds no character outside printable ASCII (each is "?") and at
//   most 90 of its characters: a newline in it cannot start a forged "ok" line.
// - The lead's rulings on the tester's questions (2026-12-12): the top-level lzEndpointV2 has the shape of an address
//   (/^0x[0-9a-fA-F]{40}$/), else exit 2 before any RPC call, naming lzEndpointV2, with --generation too (Q1). Every
//   eth_call result is hex data of whole bytes (/^0x(?:[0-9a-fA-F]{2})*$/), and every address in an answer that the
//   reader prints or compares (an owner word, a DVN of a ULN config, a composer topic of a ComposerSet log) is
//   /^0x[0-9a-fA-F]{40}$/: a malformed answer is a failed read ("read failed", exit 1), its text never printed, so a
//   newline or ESC in it forges no line (Q2). A tracker that parses but is not an object (null, a list, a number, a
//   string, true) is refused as ruling 2 says, its reason "not an object" (Q3).
// - Every run of the reader preloads a guard, written by the test, that refuses any fetch to a host other than the
//   loopback and logs its host: no run reaches a public network, even where today's reader falls back to a default
//   endpoint (an option given last, an "=" form it drops).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import {
  mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, chmodSync, copyFileSync, existsSync, readdirSync, symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Interface, zeroPadValue, ZeroAddress, ZeroHash, id as hashOf } from 'ethers';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'demo', 'wiring-check.mjs');
const LIVE = join(ROOT, 'deployments', 'fx-corridor.json');

const lc = (a) => String(a).toLowerCase();
const SEP = 11155111;
const ARB = 421614;
const SIDES = ['source', 'destination'];
const CHAIN_OF = { source: SEP, destination: ARB };
const ZERO = '0x0000000000000000000000000000000000000000';
const HOLDER = '0x5161000000000000000000000000000000000001'; // the adapters' owner and delegate in the stub (no code)
const OTHER_PEER = '0x5161000000000000000000000000000000000bad';
// A keyed provider carries its key in the URL path: the stubs' URLs do too.
const SECRET = ['KEY', 'do', 'not', 'print', '0123456789', 'wiring'].join('');

// ── the contracts' read surface (LayerZero EndpointV2, SendUln302, ReceiveUln302, an OFT adapter) ────────────────────
const ULN = 'tuple(uint64 confirmations, uint8 requiredDVNCount, uint8 optionalDVNCount, uint8 optionalDVNThreshold, address[] requiredDVNs, address[] optionalDVNs)';
const IFACE = {
  endpoint: new Interface([
    'function eid() view returns (uint32)',
    'function delegates(address oapp) view returns (address)',
    'function getSendLibrary(address sender, uint32 dstEid) view returns (address)',
    'function isDefaultSendLibrary(address sender, uint32 dstEid) view returns (bool)',
    'function getReceiveLibrary(address receiver, uint32 srcEid) view returns (address lib, bool isDefault)',
  ]),
  sendlib: new Interface([
    `function getAppUlnConfig(address oapp, uint32 remoteEid) view returns (${ULN})`,
    'function executorConfigs(address oapp, uint32 eid) view returns (uint32 maxMessageSize, address executor)',
  ]),
  recvlib: new Interface([`function getAppUlnConfig(address oapp, uint32 remoteEid) view returns (${ULN})`]),
  adapter: new Interface([
    'function owner() view returns (address)',
    'function peers(uint32 eid) view returns (bytes32)',
    'function composers(address composer) view returns (bool)',
    'function enforcedOptions(uint32 eid, uint16 msgType) view returns (bytes)',
  ]),
};
const COMPOSER_SET = hashOf('ComposerSet(address,bool)');

class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const reverted = () => new RpcError(3, 'execution reverted');
const onlyEid = (s, eid) => { if (Number(eid) !== s.remoteEid) throw reverted(); };
const KIND = {
  endpoint: {
    eid: (s) => [s.eid],
    delegates: (s, [o]) => [s.delegates[lc(o)] ?? ZeroAddress],
    getSendLibrary: (s, [o, eid]) => { onlyEid(s, eid); return [s.send[lc(o)] ?? s.defaultLib]; },
    isDefaultSendLibrary: (s, [o, eid]) => { onlyEid(s, eid); return [!s.send[lc(o)]]; },
    getReceiveLibrary: (s, [o, eid]) => { onlyEid(s, eid); return s.recv[lc(o)] ? [s.recv[lc(o)], false] : [s.defaultLib, true]; },
  },
  sendlib: {
    getAppUlnConfig: (s, [o]) => [s.uln[lc(o)] ?? [0, 0, 0, 0, [], []]],
    executorConfigs: (s, [o]) => s.exec[lc(o)] ?? [0, ZeroAddress],
  },
  recvlib: { getAppUlnConfig: (s, [o]) => [s.uln[lc(o)] ?? [0, 0, 0, 0, [], []]] },
  adapter: {
    owner: (s) => [s.owner],
    peers: (s, [eid]) => [s.peers[Number(eid)] ? zeroPadValue(s.peers[Number(eid)], 32) : ZeroHash],
    composers: (s, [c]) => [s.composers.includes(lc(c))],
    enforcedOptions: (s, [eid, type]) => [s.options[Number(eid)]?.[Number(type)] ?? '0x'],
  },
};

// ── a chain pinned as a wiring.<side> block says ─────────────────────────────────────────────────────────────────────
const HEAD = { [SEP]: 12_400_000, [ARB]: 340_000_000 };
const FAKE_CODE = '0x6080604052348015600f57600080fd5b50';

/** The chain of one side, holding what the block `p` pins, the endpoint at `endpoint`. */
function chainFor(id, p, endpoint) {
  const ch = { id, head: HEAD[id], contracts: new Map(), events: [], calls: [] };
  const put = (addr, kind, s) => { ch.contracts.set(lc(addr), { kind, s }); return s; };
  const remote = Number(p.remoteEid);
  put(endpoint, 'endpoint', {
    eid: p.eid, remoteEid: remote, defaultLib: ZeroAddress,
    delegates: { [lc(p.adapter)]: HOLDER }, send: { [lc(p.adapter)]: lc(p.sendLibrary) }, recv: { [lc(p.adapter)]: lc(p.receiveLibrary) },
  });
  const uln = (optional) => [p.confirmations, p.requiredDVNs.length, optional, 0, p.requiredDVNs.map(lc), p.optionalDVNs.map(lc)];
  put(p.sendLibrary, 'sendlib', { uln: { [lc(p.adapter)]: uln(255) }, exec: { [lc(p.adapter)]: [p.maxMessageSize, lc(p.executor)] } });
  put(p.receiveLibrary, 'recvlib', { uln: { [lc(p.adapter)]: uln(p.receiveOptionalDVNCount ?? 255) } });
  put(p.adapter, 'adapter', {
    owner: HOLDER, peers: { [remote]: lc(p.remoteAdapter) }, composers: (p.composers ?? []).map(lc),
    options: { [remote]: { 1: p.enforcedOptions.SEND, 2: p.enforcedOptions.SEND_AND_CALL } },
  });
  (p.composers ?? []).forEach((c, i) => {
    ch.events.push({ address: lc(p.adapter), block: p.composersFromBlock + 1 + i, logIndex: 0,
      topics: [COMPOSER_SET, lc(zeroPadValue(c, 32))], data: lc(zeroPadValue('0x01', 32)) });
  });
  return ch;
}
const adapterOf = (ch, p) => ch.contracts.get(lc(p.adapter)).s;

const toQ = (n) => '0x' + BigInt(n).toString(16);
const blockOf = (tag, head) => (tag === undefined || tag === null || ['latest', 'pending', 'safe', 'finalized'].includes(tag) ? head : Number(BigInt(tag)));
function rpcAnswer(ch, method, params) {
  switch (method) {
    case 'eth_chainId': return toQ(ch.id);
    case 'eth_blockNumber': return toQ(ch.head);
    case 'eth_getCode': return ch.contracts.has(lc(params[0])) ? FAKE_CODE : '0x';
    case 'eth_call': {
      const tx = params[0] ?? {};
      // R2b-2j: ch.failCall(tx) returns the error text the server answers to that call, or undefined
      const failed = ch.failCall?.(tx);
      if (failed !== undefined) throw new RpcError(-32000, failed);
      const truth = () => {
        const c = ch.contracts.get(lc(tx.to ?? ''));
        if (!c) return '0x';
        const iface = IFACE[c.kind];
        let parsed = null;
        try { parsed = iface.parseTransaction({ data: tx.data ?? tx.input ?? '0x' }); } catch { parsed = null; }
        const fn = parsed && KIND[c.kind][parsed.name];
        if (!fn) throw reverted();
        return iface.encodeFunctionResult(parsed.fragment, fn(c.s, [...parsed.args]));
      };
      // R2b-2j: ch.answerCall(tx, truth) gives the raw result the server answers (truth() is the contract's own)
      return ch.answerCall ? ch.answerCall(tx, truth) : truth();
    }
    case 'eth_getLogs': {
      const f = params[0] ?? {};
      const from = blockOf(f.fromBlock, ch.head);
      const to = blockOf(f.toBlock, ch.head);
      const addrs = f.address === undefined || f.address === null ? null : [f.address].flat().map(lc);
      const topics = f.topics ?? [];
      const okTopic = (e) => topics.every((t, i) => t === null || t === undefined || [t].flat().map(lc).includes(e.topics[i]));
      return ch.events.filter((e) => e.block >= from && e.block <= to && (!addrs || addrs.includes(e.address)) && okTopic(e))
        .map((e) => ({ address: e.address, topics: e.topics, data: e.data, blockNumber: toQ(e.block), logIndex: toQ(e.logIndex),
          transactionHash: ZeroHash, blockHash: ZeroHash, transactionIndex: '0x0', removed: false }));
    }
    default: throw new RpcError(-32601, `the method ${method} does not exist/is not available`);
  }
}
function serve(ch) {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch { res.statusCode = 400; res.end('{}'); return; }
      const one = (m) => {
        ch.calls.push({ method: m.method, params: m.params ?? [] });
        try { return { jsonrpc: '2.0', id: m.id, result: rpcAnswer(ch, m.method, m.params ?? []) }; } catch (e) {
          if (e instanceof RpcError) return { jsonrpc: '2.0', id: m.id, error: { code: e.code, message: e.message } };
          return { jsonrpc: '2.0', id: m.id, error: { code: -32603, message: `fixture fault: ${e.message}` } };
        }
      };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${server.address().port}/v2/${SECRET}` })));
}

// ── running the reader ───────────────────────────────────────────────────────────────────────────────────────────
// R2b-2j: every run preloads this guard. A fetch to a host other than the loopback is refused (a TypeError whose cause
// has the code ENETUNREACH, as an unreachable network gives) and its host is appended to the file R2B2J_NET_LOG names;
// nothing leaves the machine. Any other fetch goes to Node's own.
const NET_LOG = 'R2B2J_NET_LOG';
const NET_GUARD_SOURCE = `'use strict';
const { appendFileSync } = require('node:fs');
const own = globalThis.fetch;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
function guardedFetch(input, init) {
  let u = null;
  try { u = new URL(typeof input === 'string' ? input : String(input && input.url !== undefined ? input.url : input)); } catch { u = null; }
  if (u && !LOOPBACK.has(u.hostname)) {
    if (process.env.${NET_LOG}) appendFileSync(process.env.${NET_LOG}, u.hostname + '\\n');
    const cause = Object.assign(new Error('a public host, refused by the test guard'), { code: 'ENETUNREACH' });
    return Promise.reject(Object.assign(new TypeError('fetch failed'), { cause }));
  }
  return own(input, init);
}
guardedFetch.r2b2jGuard = true;
globalThis.fetch = guardedFetch;
`;
const NET_DIR = mkdtempSync(join(tmpdir(), 'r2b2j-net-'));
const NET_GUARD = join(NET_DIR, 'public-network-guard.cjs');
writeFileSync(NET_GUARD, NET_GUARD_SOURCE);
after(() => rmSync(NET_DIR, { recursive: true, force: true }));

function runNode(args, { script = SCRIPT, env = {} } = {}) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, ['--require', NET_GUARD, script, ...args], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.stdout.on('data', (b) => { stdout += b; });
    child.stderr.on('data', (b) => { stderr += b; });
    child.on('close', (status, signal) => { clearTimeout(timer); ok({ status, signal, stdout, stderr, out: `${stdout}${stderr}` }); });
  });
}
const lastLine = (text) => text.trim().split('\n').filter((l) => l.trim() !== '').pop() ?? '';
const readLive = () => JSON.parse(readFileSync(LIVE, 'utf8'));

/**
 * Runs wiring-check on a tracker (the live record, then `edit` applied) against stubs pinned as `expected` says (the
 * live record's blocks by default), then `chainEdit` applied to the stub chains. Returns the run and the number of RPC
 * calls the two stubs received.
 */
async function check({ edit = () => {}, chainEdit = () => {}, args = [], blocks, rpc = {}, argv, script } = {}) {
  const live = readLive();
  const pinned = blocks ?? live.wiring;
  const chains = Object.fromEntries(SIDES.map((side) => [side, chainFor(CHAIN_OF[side], pinned[side], live.lzEndpointV2)]));
  chainEdit(chains, pinned);
  const servers = {};
  for (const side of SIDES) servers[side] = await serve(chains[side]);
  const dir = mkdtempSync(join(tmpdir(), 'r2b2f-wiring-'));
  try {
    const tracker = readLive();
    edit(tracker);
    const file = join(dir, 'fx-corridor.json');
    writeFileSync(file, JSON.stringify(tracker, null, 2) + '\n');
    // rpc.<side>(url): the value given as that side's --rpc option in place of the stub's URL (R2b-2i)
    const url = (side) => (rpc[side] ? rpc[side](servers[side].url) : servers[side].url);
    // R2b-2j: argv({ tracker, sepolia, arbitrum, dir }) gives the whole command line (it may lay files in dir first);
    // script(dir) runs another copy of the reader; the guard's log lists the public hosts a run tried to reach
    const netLog = join(dir, 'public-hosts.log');
    const list = argv
      ? argv({ tracker: file, sepolia: url('source'), arbitrum: url('destination'), dir })
      : ['--tracker', file, '--rpc-sepolia', url('source'), '--rpc-arbitrum', url('destination'), ...args];
    const r = await runNode(list, { script: script ? script(dir) : SCRIPT, env: { [NET_LOG]: netLog } });
    const publicHosts = existsSync(netLog) ? readFileSync(netLog, 'utf8').split('\n').filter(Boolean) : [];
    return { ...r, calls: chains.source.calls.length + chains.destination.calls.length, publicHosts, dir };
  } finally {
    await Promise.all(SIDES.map((side) => new Promise((ok) => { servers[side].server.closeAllConnections?.(); servers[side].server.close(() => ok()); })));
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── the accepted control and the stub's witness ─────────────────────────────────────────────────────────────────────

test('control: the live record\'s wiring block against a stub that holds its values reports 0 difference (exit 0), and names no URL', async () => {
  const live = readLive();
  for (const side of SIDES) {
    assert.equal(live.wiring[side].chainId, CHAIN_OF[side], `fixture: wiring.${side} is chain ${CHAIN_OF[side]}`);
    assert.notEqual(lc(live.wiring[side].remoteAdapter), ZERO, `fixture: the live wiring.${side}.remoteAdapter is not the zero address`);
  }
  const r = await check();
  assert.equal(r.status, 0, `the live record against its own values: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 0 difference/, r.out);
  assert.ok(r.calls > 0, 'the record is compared with the chain');
  for (const side of SIDES) assert.match(r.stdout, new RegExp(`ok\\s+peer\\(${live.wiring[side].remoteEid}\\) is the remote adapter`), `the ${side} peer line is read and ok: ${r.out}`);
  assert.ok(!r.out.includes(SECRET), 'an endpoint URL is printed');
});

test('witness: the stub\'s source adapter peering another address is one difference, on the peer line', async () => {
  const r = await check({ chainEdit: (chains, p) => { adapterOf(chains.source, p.source).peers[p.source.remoteEid] = lc(OTHER_PEER); } });
  assert.equal(r.status, 1, `another peer is a difference: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 1 difference/, r.out);
  assert.match(r.stdout, /DIFF\s+peer\(\d+\) is the remote adapter/, `on the peer line: ${r.out}`);
});

// ── item 5: a zero remoteAdapter is refused before any chain read ───────────────────────────────────────────────────

function assertZeroRefused(r, side, label) {
  assert.equal(r.status, 2, `${label}: refused with exit 2, not compared with the chain: ${r.out}`);
  assert.ok(r.out.includes(side) && r.out.includes('remoteAdapter'), `${label}: the refusal names the side ${side} and the field remoteAdapter: ${r.out}`);
  assert.equal(r.calls, 0, `${label}: no RPC call before the refusal (${r.calls} made)`);
  assert.doesNotMatch(lastLine(r.stdout), /0 difference/, `${label}: a refusal is not a pass: ${r.out}`);
}

for (const side of SIDES) {
  test(`wiring.${side}.remoteAdapter the zero address, on a chain where the ${side} adapter has no peer, is refused (exit 2) before any RPC call, naming ${side} and remoteAdapter`, async () => {
    const r = await check({
      edit: (t) => { t.wiring[side].remoteAdapter = ZERO; },
      chainEdit: (chains, p) => { delete adapterOf(chains[side], p[side]).peers[p[side].remoteEid]; },
    });
    assertZeroRefused(r, side, `wiring.${side}.remoteAdapter zero, no peer set`);
  });

  test(`wiring.${side}.remoteAdapter the zero address, on a chain where the ${side} adapter peers the live remote adapter, is refused (exit 2) before any RPC call`, async () => {
    const r = await check({ edit: (t) => { t.wiring[side].remoteAdapter = ZERO; } });
    assertZeroRefused(r, side, `wiring.${side}.remoteAdapter zero, the peer set`);
  });
}

test('--generation: a generation\'s wiring block whose destination remoteAdapter is the zero address is refused (exit 2) before any RPC call, naming destination and remoteAdapter; the same block with the live value is accepted', async () => {
  const live = readLive();
  const block = (remote) => {
    const { source, destination } = structuredClone(live.wiring);
    destination.remoteAdapter = remote;
    return { source, destination };
  };
  const ok = await check({ edit: (t) => { t.generations = { neutral_tag: { wiring: block(live.wiring.destination.remoteAdapter) } }; }, args: ['--generation', 'neutral_tag'] });
  assert.equal(ok.status, 0, `control: the generation's block with the live values: ${ok.out}`);
  assert.match(lastLine(ok.stdout), /^wiring-check: 0 difference/, ok.out);
  const r = await check({
    edit: (t) => { t.generations = { neutral_tag: { wiring: block(ZERO) } }; },
    chainEdit: (chains, p) => { delete adapterOf(chains.destination, p.destination).peers[p.destination.remoteEid]; },
    args: ['--generation', 'neutral_tag'],
  });
  assertZeroRefused(r, 'destination', 'generations.neutral_tag.wiring.destination.remoteAdapter zero');
});

// ── R2b-2i, ruling 2: the peer is the full 32-byte word ─────────────────────────────────────────────────────────────

/** The word peers(remoteEid) answers on a stub chain, read through the stub's own eth_call (no RPC call is counted). */
function peerWordOf(ch, p) {
  const data = IFACE.adapter.encodeFunctionData('peers', [p.remoteEid]);
  return lc(rpcAnswer(ch, 'eth_call', [{ to: p.adapter, data }, 'latest']));
}
// A peer word whose low 20 bytes are the remote adapter, its high bytes set as named.
const HIGH_BYTES = [
  ['every one of its 12 high bytes 0xab', (a) => '0x' + 'ab'.repeat(12) + lc(a).slice(2)],
  ['only its top byte 0x01', (a) => '0x01' + '00'.repeat(11) + lc(a).slice(2)],
  ['only the byte just above the address 0x01', (a) => '0x' + '00'.repeat(11) + '01' + lc(a).slice(2)],
];
for (const side of SIDES) {
  for (const [what, wordOf] of HIGH_BYTES) {
    test(`R2b-2i: the ${side} adapter's peer word holding the remote adapter in its low 20 bytes and ${what} is one difference, on the peer line (exit 1)`, async () => {
      let witnessed = false;
      const r = await check({
        chainEdit: (chains, p) => {
          const w = wordOf(p[side].remoteAdapter);
          assert.equal(w.length, 66, 'fixture: a 32-byte word');
          adapterOf(chains[side], p[side]).peers[p[side].remoteEid] = w;
          // witness: the stub answers the whole word; its low 20 bytes are the remote adapter, its high bytes not zero
          const got = peerWordOf(chains[side], p[side]);
          assert.equal(got, w, 'fixture: the stub answers the 32-byte word as set');
          assert.equal('0x' + got.slice(26), lc(p[side].remoteAdapter), 'fixture: its low 20 bytes are the remote adapter');
          assert.notEqual(got.slice(2, 26), '0'.repeat(24), 'fixture: its high bytes are not all zero');
          witnessed = true;
        },
      });
      assert.ok(witnessed, 'fixture: the witness ran');
      const eid = readLive().wiring[side].remoteEid;
      assert.equal(r.status, 1, `a peer word that is not the remote adapter's word is a difference: ${r.out}`);
      assert.match(lastLine(r.stdout), /^wiring-check: 1 difference/, `one difference: ${r.out}`);
      assert.match(r.stdout, new RegExp(`DIFF\\s+peer\\(${eid}\\)`), `the difference is on the ${side} peer line: ${r.out}`);
      assert.ok(!r.out.includes(SECRET), 'an endpoint URL is printed');
    });
  }
}

// ── R2b-2i, ruling 2: remoteAdapter against the other side's adapter ────────────────────────────────────────────────

const OTHER_SIDE = { source: 'destination', destination: 'source' };
const STRAY = '0x5161000000000000000000000000000000000a1e'; // neither adapter of the block
/** A DIFF line of the run that holds every one of the needles. */
const diffNaming = (r, ...needles) => r.out.split('\n').some((l) => /\bDIFF\b/.test(l) && needles.every((n) => l.includes(n)));

for (const side of SIDES) {
  test(`R2b-2i: wiring.${side}.remoteAdapter that is not wiring.${OTHER_SIDE[side]}.adapter, on a chain whose ${side} adapter peers it, is a difference (exit 1) on a line naming ${side} and remoteAdapter`, async () => {
    const live = readLive();
    assert.equal(lc(live.wiring[side].remoteAdapter), lc(live.wiring[OTHER_SIDE[side]].adapter), 'fixture: the live block is consistent');
    const r = await check({
      edit: (t) => { t.wiring[side].remoteAdapter = STRAY; },
      chainEdit: (chains, p) => {
        adapterOf(chains[side], p[side]).peers[p[side].remoteEid] = lc(STRAY);
        assert.equal(peerWordOf(chains[side], p[side]), lc(zeroPadValue(STRAY, 32)), 'fixture: the chain peers the tracker\'s remoteAdapter');
      },
    });
    assert.equal(r.status, 1, `a remoteAdapter that is not the other side's adapter is a difference, not a refusal and not a pass: ${r.out}`);
    assert.match(lastLine(r.stdout), /^wiring-check: [1-9]\d* difference/, r.out);
    assert.ok(diffNaming(r, 'remoteAdapter', side), `a DIFF line names ${side} and remoteAdapter: ${r.out}`);
    assert.ok(!r.out.includes(SECRET), 'an endpoint URL is printed');
  });
}

test('R2b-2i: --generation: a generation\'s block whose destination remoteAdapter is not its source adapter, peered on chain, is a difference (exit 1) naming destination and remoteAdapter; the consistent block is 0 difference', async () => {
  const live = readLive();
  const block = (remote) => {
    const { source, destination } = structuredClone(live.wiring);
    destination.remoteAdapter = remote;
    return { source, destination };
  };
  const ok = await check({ edit: (t) => { t.generations = { neutral_tag: { wiring: block(live.wiring.destination.remoteAdapter) } }; }, args: ['--generation', 'neutral_tag'] });
  assert.equal(ok.status, 0, `control: the generation's consistent block: ${ok.out}`);
  assert.match(lastLine(ok.stdout), /^wiring-check: 0 difference/, ok.out);
  const r = await check({
    edit: (t) => { t.generations = { neutral_tag: { wiring: block(STRAY) } }; },
    chainEdit: (chains, p) => { adapterOf(chains.destination, p.destination).peers[p.destination.remoteEid] = lc(STRAY); },
    args: ['--generation', 'neutral_tag'],
  });
  assert.equal(r.status, 1, `the generation's remoteAdapter that is not its source adapter is a difference: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: [1-9]\d* difference/, r.out);
  assert.ok(diffNaming(r, 'remoteAdapter', 'destination'), `a DIFF line names destination and remoteAdapter: ${r.out}`);
});

test('R2b-2i control: remoteAdapter and the other side\'s adapter written in another letter case are one address: 0 difference', async () => {
  const r = await check({
    edit: (t) => {
      t.wiring.source.remoteAdapter = lc(t.wiring.destination.adapter);
      t.wiring.destination.remoteAdapter = '0x' + t.wiring.source.adapter.slice(2).toUpperCase();
      for (const side of SIDES) {
        const [x, y] = [t.wiring[side].remoteAdapter, t.wiring[OTHER_SIDE[side]].adapter];
        assert.notEqual(x, y, `fixture: wiring.${side}.remoteAdapter is written in another case than the other adapter`);
        assert.equal(lc(x), lc(y), `fixture: wiring.${side}.remoteAdapter is the other adapter`);
      }
    },
  });
  assert.equal(r.status, 0, `one address in two letter cases: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 0 difference/, r.out);
});

// ── R2b-2i, ruling 1: no value echoed ───────────────────────────────────────────────────────────────────────────────

const marker64 = () => randomBytes(32).toString('hex');
/** A base64url marker (43 characters) that starts with a letter, so that no reader takes it for an option. */
function markerB64() {
  for (;;) {
    const m = randomBytes(32).toString('base64url');
    if (/^[A-Za-z]/.test(m)) return m;
  }
}
const MARKERS = [['a 64-hex marker', marker64], ['a base64url marker', markerB64]];
/** Neither the marker nor any run of 16 of its characters is printed, in either letter case. */
function assertNotEchoed(r, marker, label) {
  const all = lc(r.out);
  assert.ok(!all.includes(lc(marker)), `${label}: the value is printed whole: ${r.out}`);
  for (let i = 0; i + 16 <= marker.length; i++) {
    assert.ok(!all.includes(lc(marker.slice(i, i + 16))), `${label}: 16 characters of the value are printed: ${r.out}`);
  }
}

for (const [kind, make] of MARKERS) {
  test(`R2b-2i no value echoed: --generation <${kind}>, a key the tracker does not hold, exits 2 before any RPC call and is not printed`, async () => {
    const cases = [
      ['a tracker without generations', () => {}],
      ['a tracker holding another generation', (t) => { t.generations = { neutral_tag: { wiring: structuredClone(t.wiring) } }; }],
    ];
    for (const [what, edit] of cases) {
      const m = make();
      const r = await check({ edit, args: ['--generation', m] });
      assert.equal(r.status, 2, `${what}: an absent key is refused: ${r.out}`);
      assert.equal(r.calls, 0, `${what}: no RPC call before the refusal (${r.calls} made)`);
      assert.match(r.out, /generation/, `${what}: the refusal says what is absent: ${r.out}`);
      assertNotEchoed(r, m, `${what}, --generation <${kind}>`);
    }
  });
}

const RPC_OPTION = { source: '--rpc-sepolia', destination: '--rpc-arbitrum' };
for (const [kind, make] of MARKERS) {
  for (const side of SIDES) {
    test(`R2b-2i no value echoed: ${RPC_OPTION[side]} <${kind}>, a value fetch cannot parse, is never a pass and is not printed`, async () => {
      const m = make();
      assert.throws(() => new URL(m), 'fixture: the value is not a URL');
      const said = await fetch(m, { method: 'POST' }).then(() => '', (e) => String(e.message));
      assert.ok(said.includes(m), `fixture: fetch's own error message carries the value (${said.length} characters)`);
      const r = await check({ rpc: { [side]: () => m } });
      assert.ok(r.status === 1 || r.status === 2, `exit 1 or 2: ${r.out}`);
      assert.doesNotMatch(lastLine(r.stdout), /0 difference/, `a value that is no endpoint is not a pass: ${r.out}`);
      assertNotEchoed(r, m, `${RPC_OPTION[side]} <${kind}>`);
      assert.ok(!r.out.includes(SECRET), 'an endpoint URL is printed');
    });
  }
}

test('R2b-2i no value echoed: an --rpc value fetch refuses naming the whole URL (credentials in it, a port out of range) is never a pass and its marker is not printed', async () => {
  const cases = [
    ['credentials http://fixture:<marker>@host/', (m) => (url) => url.replace('http://', `http://fixture:${m}@`)],
    ['a port out of range, the marker in the path', (m) => (url) => url.replace(/:\d+\//, ':99999/').replace(SECRET, m)],
  ];
  for (const [what, valueOf] of cases) {
    for (const side of SIDES) {
      const m = marker64();
      const value = valueOf(m)('http://127.0.0.1:8545/v2/' + SECRET);
      assert.ok(value.includes(m), `fixture: ${what}: the value carries the marker`);
      const said = await fetch(value, { method: 'POST' }).then(() => '', (e) => String(e.message));
      assert.ok(said.includes(m), `fixture: ${what}: fetch's own error message carries the marker`);
      const r = await check({ rpc: { [side]: valueOf(m) } });
      assert.ok(r.status === 1 || r.status === 2, `${what}, ${RPC_OPTION[side]}: exit 1 or 2: ${r.out}`);
      assert.doesNotMatch(lastLine(r.stdout), /0 difference/, `${what}, ${RPC_OPTION[side]}: not a pass: ${r.out}`);
      assertNotEchoed(r, m, `${what}, ${RPC_OPTION[side]}`);
    }
  }
});

// ══ R2b-2j: the lead's rulings of 2026-12-12 on the demo readers' carried findings ══════════════════════════════════

/** The lines of a run, stdout then stderr, each as printed. */
const runLines = (r) => r.out.split('\n');
/** One line of the run holds every needle. */
const lineNaming = (r, ...needles) => runLines(r).some((l) => needles.every((n) => l.includes(n)));
/** A refusal of the command line or of the tracker: exit 2, no RPC call, no public host tried, never a pass. */
function assertRefusedEarly(r, label) {
  assert.equal(r.status, 2, `${label}: exit 2: ${r.out}`);
  assert.equal(r.calls, 0, `${label}: no RPC call before the refusal (${r.calls} made): ${r.out}`);
  assert.deepEqual(r.publicHosts, [], `${label}: no public host was tried: ${r.out}`);
  assert.doesNotMatch(lastLine(r.stdout), /0 difference/, `${label}: a refusal is not a pass: ${r.out}`);
  assert.ok(!r.out.includes(SECRET), `${label}: an endpoint URL is printed`);
}
/** A local port nothing listens on: a server is opened on a free port, then closed. */
const closedPort = () => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const withGeneration = (key = 'neutral_tag') => (t) => { t.generations = { [key]: { wiring: structuredClone(t.wiring) } }; };

test('R2b-2j fixture: the reader runs with the test guard loaded, which refuses a host other than the loopback and logs it', () => {
  const loaded = spawnSync(process.execPath, ['--require', NET_GUARD, '-e', 'process.stdout.write(String(globalThis.fetch.r2b2jGuard === true))'], { encoding: 'utf8' });
  assert.equal(loaded.stdout, 'true', `fixture: the guard replaces fetch: ${loaded.stderr}`);
  // a reserved name (RFC 2606), refused by the guard before any lookup
  const log = join(NET_DIR, 'witness.log');
  const probe = "fetch('https://guard-witness.invalid/x').then(() => process.stdout.write('reached'), (e) => process.stdout.write(String(e?.cause?.code)))";
  const refused = spawnSync(process.execPath, ['--require', NET_GUARD, '-e', probe], { encoding: 'utf8', env: { ...process.env, [NET_LOG]: log } });
  assert.equal(refused.stdout, 'ENETUNREACH', `fixture: the guard refuses a public host: ${refused.stderr}`);
  assert.equal(readFileSync(log, 'utf8'), 'guard-witness.invalid\n', 'fixture: the guard logs the host it refused');
});

// ── R2b-2j, ruling 1: an argument the reader does not know is refused; an option without its value too ─────────────

test('R2b-2j control: the options and flags of the header, in another order, are known: none is refused as an unknown argument', async () => {
  const cases = [
    ['the three options in another order', {}, ({ tracker, sepolia, arbitrum }) => ['--rpc-arbitrum', arbitrum, '--tracker', tracker, '--rpc-sepolia', sepolia], 0],
    ['--generation neutral_tag first', { edit: withGeneration() },
      ({ tracker, sepolia, arbitrum }) => ['--generation', 'neutral_tag', '--rpc-sepolia', sepolia, '--rpc-arbitrum', arbitrum, '--tracker', tracker], 0],
    ['--require-contract-owner first (the stub\'s owner has no code: a difference per chain)', {},
      ({ tracker, sepolia, arbitrum }) => ['--require-contract-owner', '--tracker', tracker, '--rpc-sepolia', sepolia, '--rpc-arbitrum', arbitrum], 1],
  ];
  for (const [what, opts, argv, status] of cases) {
    const r = await check({ ...opts, argv });
    assert.equal(r.status, status, `${what}: exit ${status}: ${r.out}`);
    assert.doesNotMatch(r.out, /unknown argument/, `${what}: no argument is unknown: ${r.out}`);
    assert.ok(r.calls > 0, `${what}: the chains are read`);
    assert.deepEqual(r.publicHosts, [], `${what}: no public host was tried`);
    if (status === 1) assert.ok(diffNaming(r, 'is a contract'), `${what}: the flag is read: ${r.out}`);
  }
});

test('R2b-2j control: --check-dvn-metadata is a known flag: the run asks for the metadata (refused by the test guard, exit 2), never "unknown argument"', async () => {
  const r = await check({ args: ['--check-dvn-metadata'] });
  assert.deepEqual(r.publicHosts, ['metadata.layerzero-api.com'], `the flag asks LayerZero's metadata, and the guard refused it: ${r.out}`);
  assert.equal(r.status, 2, `a silent source is not a pass: ${r.out}`);
  assert.doesNotMatch(r.out, /unknown argument/, `the flag is known: ${r.out}`);
});

// [what, the unknown argument (from the run's values), the text shown() gives it by its header]
const UNKNOWN_ARGS = [
  ['an option the header does not list', () => '--bogus', '"--bogus"'],
  ['a bare word', () => 'extra', '"extra"'],
  ['--rpc-sepolia=<the stub URL>', ({ sepolia }) => `--rpc-sepolia=${sepolia}`, '"--rpc-sepolia"=<value withheld>'],
  ['--rpc-arbitrum=<the stub URL>', ({ arbitrum }) => `--rpc-arbitrum=${arbitrum}`, '"--rpc-arbitrum"=<value withheld>'],
  ['--tracker=<the tracker file>', ({ tracker }) => `--tracker=${tracker}`, '"--tracker"=<value withheld>'],
  ['--generation=neutral_tag', () => '--generation=neutral_tag', '"--generation"=<value withheld>'],
  ['--require-contract-owner=yes', () => '--require-contract-owner=yes', '"--require-contract-owner"=<value withheld>'],
];
for (const [what, argOf, named] of UNKNOWN_ARGS) {
  test(`R2b-2j: ${what}, beside a complete command line, is refused (exit 2) before any RPC call: "unknown argument" and ${named}`, async () => {
    const r = await check({ edit: withGeneration(), argv: (v) => ['--tracker', v.tracker, '--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum, argOf(v)] });
    assertRefusedEarly(r, what);
    assert.ok(lineNaming(r, 'unknown argument', named), `${what}: one line says "unknown argument" and names it ${named}: ${r.out}`);
    assert.ok(!r.out.includes(r.dir), `${what}: the tracker's folder is printed: ${r.out}`);
  });
}

// The "=" forms in place of the option: today each is dropped, and the reader falls back to its default (the public
// endpoint, refused here by the guard, or the repository's own tracker).
const EQUAL_FORMS = [
  ['--rpc-sepolia=<the stub URL> in place of --rpc-sepolia <url>', (v) => ['--tracker', v.tracker, `--rpc-sepolia=${v.sepolia}`, '--rpc-arbitrum', v.arbitrum], '"--rpc-sepolia"=<value withheld>'],
  ['--rpc-arbitrum=<the stub URL> in place of --rpc-arbitrum <url>', (v) => ['--tracker', v.tracker, '--rpc-sepolia', v.sepolia, `--rpc-arbitrum=${v.arbitrum}`], '"--rpc-arbitrum"=<value withheld>'],
  ['--tracker=<file> in place of --tracker <file>', (v) => [`--tracker=${v.tracker}`, '--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum], '"--tracker"=<value withheld>'],
  ['--generation=neutral_tag in place of --generation neutral_tag', (v) => ['--tracker', v.tracker, '--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum, '--generation=neutral_tag'], '"--generation"=<value withheld>'],
];
for (const [what, argv, named] of EQUAL_FORMS) {
  test(`R2b-2j: ${what} is refused (exit 2) before any RPC call, never dropped: "unknown argument" and ${named}`, async () => {
    const r = await check({ edit: withGeneration(), argv });
    assertRefusedEarly(r, what);
    assert.ok(lineNaming(r, 'unknown argument', named), `${what}: one line says "unknown argument" and names it ${named}: ${r.out}`);
  });
}

for (const [kind, make] of MARKERS) {
  test(`R2b-2j: an unknown argument holding ${kind} (bare, 0x<marker>, --key=<marker>) is refused (exit 2) before any RPC call, "unknown argument", the marker never printed`, async () => {
    for (const [shape, argOf] of [['bare', (m) => m], ['0x<marker>', (m) => `0x${m}`], ['--key=<marker>', (m) => `--key=${m}`]]) {
      const m = make();
      const r = await check({ argv: (v) => ['--tracker', v.tracker, '--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum, argOf(m)] });
      assertRefusedEarly(r, `${shape} (${kind})`);
      assert.match(r.out, /unknown argument/, `${shape} (${kind}): the refusal says "unknown argument": ${r.out}`);
      assertNotEchoed(r, m, `${shape} (${kind})`);
    }
  });
}

// [what, the command line, the option that lacks its value]
const WITHOUT_VALUE = [
  ['--tracker given last', (v) => ['--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum, '--tracker'], '--tracker'],
  ['--tracker followed by --rpc-sepolia', (v) => ['--tracker', '--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum], '--tracker'],
  ['--rpc-sepolia given last', (v) => ['--tracker', v.tracker, '--rpc-arbitrum', v.arbitrum, '--rpc-sepolia'], '--rpc-sepolia'],
  ['--rpc-sepolia followed by --rpc-arbitrum', (v) => ['--tracker', v.tracker, '--rpc-sepolia', '--rpc-arbitrum', v.arbitrum], '--rpc-sepolia'],
  ['--rpc-arbitrum given last', (v) => ['--tracker', v.tracker, '--rpc-sepolia', v.sepolia, '--rpc-arbitrum'], '--rpc-arbitrum'],
  ['--rpc-arbitrum followed by --require-contract-owner', (v) => ['--tracker', v.tracker, '--rpc-sepolia', v.sepolia, '--rpc-arbitrum', '--require-contract-owner'], '--rpc-arbitrum'],
  ['--generation given last', (v) => ['--tracker', v.tracker, '--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum, '--generation'], '--generation'],
  ['--generation followed by --tracker', (v) => ['--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum, '--generation', '--tracker', v.tracker], '--generation'],
];
for (const [what, argv, option] of WITHOUT_VALUE) {
  test(`R2b-2j: ${what} is refused (exit 2) before any RPC call, on a line naming ${option} and saying it needs its value`, async () => {
    const r = await check({ edit: withGeneration(), argv });
    assertRefusedEarly(r, what);
    assert.ok(runLines(r).some((l) => l.includes(option) && /\bneeds\b/.test(l)), `${what}: a line names ${option} and says it needs a value: ${r.out}`);
  });
}

// ── R2b-2j, ruling 2: a tracker that is absent, unreadable or not JSON ──────────────────────────────────────────────

const TRACKER_NAME = 'fx-corridor.json';
// What a JSON parser or a stack says; the refusal says "not JSON" or a code, never these.
const PARSER_TEXT = /Unexpected|SyntaxError|valid JSON|JSON\.parse|in JSON at position|^\s+at\s/m;
/** The marker (and any run of 16 of its characters) and the folder the test made are absent from the run. */
function assertNoFolder(r, m, label) {
  assertNotEchoed(r, m, label);
  assert.ok(!r.out.includes(r.dir), `${label}: the folder is printed: ${r.out}`);
  assert.doesNotMatch(r.out, PARSER_TEXT, `${label}: the parser's message or a stack is printed: ${r.out}`);
}
const fileIn = (dir, m) => { mkdirSync(join(dir, m), { recursive: true }); return join(dir, m, TRACKER_NAME); };
// [what, lay(dir, m): the path given, after laying the files, the reason the refusal names]
const TRACKER_FAULTS = [
  ['absent, its folder absent too', (dir, m) => join(dir, m, TRACKER_NAME), 'ENOENT'],
  ['absent, its folder present', (dir, m) => fileIn(dir, m), 'ENOENT'],
  ['a folder', (dir, m) => { const f = fileIn(dir, m); mkdirSync(f); return f; }, 'EISDIR'],
  ['not JSON: a cut file whose text holds the marker', (dir, m) => { const f = fileIn(dir, m); writeFileSync(f, `{ "wiring": "${m}", `); return f; }, 'not JSON'],
  ['not JSON: a text that starts with the marker', (dir, m) => { const f = fileIn(dir, m); writeFileSync(f, `${m} is no tracker\n`); return f; }, 'not JSON'],
  ['not JSON: an empty file', (dir, m) => { const f = fileIn(dir, m); writeFileSync(f, ''); return f; }, 'not JSON'],
];
if (process.getuid?.() !== 0) {
  TRACKER_FAULTS.push(['unreadable (mode 000)', (dir, m) => { const f = fileIn(dir, m); writeFileSync(f, JSON.stringify(readLive())); chmodSync(f, 0o000); return f; }, 'EACCES']);
}
for (const [kind, make] of MARKERS) {
  for (const [what, lay, reason] of TRACKER_FAULTS) {
    test(`R2b-2j: --tracker <folder>/<${kind}>/${TRACKER_NAME}, ${what}, is refused (exit 2) before any RPC call, naming ${TRACKER_NAME} and ${reason}, never the folder nor the parser's text`, async () => {
      const m = make();
      const r = await check({ argv: ({ sepolia, arbitrum, dir }) => ['--tracker', lay(dir, m), '--rpc-sepolia', sepolia, '--rpc-arbitrum', arbitrum] });
      assertRefusedEarly(r, what);
      assert.ok(lineNaming(r, TRACKER_NAME, reason), `${what}: one line names ${TRACKER_NAME} and ${reason}: ${r.out}`);
      assertNoFolder(r, m, `${what} (${kind})`);
    });
  }
}

test('R2b-2j: --tracker <folder>/<64-hex marker>.json, absent, is refused (exit 2) before any RPC call, its name withheld by the path rule, ENOENT named', async () => {
  const m = marker64();
  const r = await check({ argv: ({ sepolia, arbitrum, dir }) => ['--tracker', join(dir, `${m}.json`), '--rpc-sepolia', sepolia, '--rpc-arbitrum', arbitrum] });
  assertRefusedEarly(r, 'a file named by the marker');
  assert.ok(lineNaming(r, 'ENOENT'), `ENOENT is named: ${r.out}`);
  assert.match(r.out, /withheld/, `the file's name is withheld: ${r.out}`);
  assertNoFolder(r, m, 'a file named by the marker');
});

/** A copy of the reader in <dir>/<m>/, with the modules beside it that it may import: its default tracker is
 *  <dir>/<m>/deployments/fx-corridor.json. */
function readerCopy(dir, m) {
  const root = join(dir, m);
  for (const sub of [['scripts', 'demo'], ['examples', 'corridor-fx']]) {
    mkdirSync(join(root, ...sub), { recursive: true });
    for (const f of readdirSync(join(ROOT, ...sub)).filter((x) => x.endsWith('.mjs') && !x.endsWith('.test.mjs'))) {
      copyFileSync(join(ROOT, ...sub, f), join(root, ...sub, f));
    }
  }
  if (!existsSync(join(root, 'node_modules'))) symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'));
  return join(root, 'scripts', 'demo', 'wiring-check.mjs');
}
const defaultTracker = (dir, m) => { mkdirSync(join(dir, m, 'deployments'), { recursive: true }); return join(dir, m, 'deployments', TRACKER_NAME); };

for (const [kind, make] of MARKERS) {
  test(`R2b-2j: the default tracker (no --tracker), beside a copy of the reader in <folder>/<${kind}>/, absent or not JSON, is refused (exit 2) before any RPC call, naming ${TRACKER_NAME} and ENOENT or "not JSON", never the folder; present, it is read`, async () => {
    const m = make();
    const control = await check({
      script: (dir) => readerCopy(dir, m),
      argv: ({ sepolia, arbitrum, dir }) => { writeFileSync(defaultTracker(dir, m), readFileSync(LIVE, 'utf8')); return ['--rpc-sepolia', sepolia, '--rpc-arbitrum', arbitrum]; },
    });
    assert.equal(control.status, 0, `fixture: the copy reads its default tracker, the live record: ${control.out}`);
    assert.match(lastLine(control.stdout), /^wiring-check: 0 difference/, control.out);
    const faults = [
      ['absent (no deployments folder)', () => {}, 'ENOENT'],
      ['not JSON', (dir) => writeFileSync(defaultTracker(dir, m), `{ "wiring": "${m}" `), 'not JSON'],
    ];
    for (const [what, lay, reason] of faults) {
      const r = await check({ script: (dir) => readerCopy(dir, m), argv: ({ sepolia, arbitrum, dir }) => { lay(dir); return ['--rpc-sepolia', sepolia, '--rpc-arbitrum', arbitrum]; } });
      assertRefusedEarly(r, `the default tracker ${what}`);
      assert.ok(lineNaming(r, TRACKER_NAME, reason), `the default tracker ${what}: one line names ${TRACKER_NAME} and ${reason}: ${r.out}`);
      assertNoFolder(r, m, `the default tracker ${what} (${kind})`);
    }
  });
}

// ── R2b-2j, ruling 3: a --generation key held by the tracker is printed as typed only when it is name-shaped ────────

// Name-shaped (/^[A-Za-z][A-Za-z0-9_]{0,63}$/): printed as typed. Any other key: printed as its JSON string, written
// out here by hand.
const KEY_AS_TYPED = ['neutral_tag', 'G', 'Gen2026_b', 'k'.repeat(64)];
const KEY_AS_JSON = [
  ['neutral-tag', '"neutral-tag"'],
  ['2026_tag', '"2026_tag"'],
  ['_tag', '"_tag"'],
  ['k'.repeat(65), `"${'k'.repeat(65)}"`],
  ['tag with space', '"tag with space"'],
  ['tag.dot', '"tag.dot"'],
  ['tag\ttab', '"tag\\ttab"'],
  ['tag"quote', '"tag\\"quote"'],
  ['tag\n  ok    forged-line', '"tag\\n  ok    forged-line"'],
];
const FORGED_OK = /^\s*ok\s+forged-line/;
for (const [key, printed] of [...KEY_AS_TYPED.map((k) => [k, k]), ...KEY_AS_JSON]) {
  test(`R2b-2j: --generation ${JSON.stringify(key)}, a key the tracker holds, is printed ${printed === key ? 'as typed' : 'as its JSON string'} in the expected-values line and the remoteAdapter labels (0 difference)`, async () => {
    const r = await check({ edit: withGeneration(key), argv: (v) => ['--tracker', v.tracker, '--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum, '--generation', key] });
    assert.equal(r.status, 0, `the generation's block holds the live values: ${r.out}`);
    assert.match(lastLine(r.stdout), /^wiring-check: 0 difference/, r.out);
    const block = `generations.${printed}.wiring`;
    assert.ok(r.stdout.split('\n').some((l) => l.startsWith('wiring-check: ') && l.includes(block)), `the expected-values line names ${block}: ${r.out}`);
    for (const side of SIDES) {
      const label = `ok    ${block}.${side}.remoteAdapter is ${block}.${OTHER_SIDE[side]}.adapter`;
      assert.ok(r.stdout.split('\n').some((l) => l.trim() === label), `the ${side} line is "${label}": ${r.out}`);
    }
    if (printed !== key) assert.ok(!r.out.includes(`generations.${key}`), `the key is printed raw: ${r.out}`);
    assert.ok(!runLines(r).some((l) => FORGED_OK.test(l)), `a key forged an "ok" line: ${r.out}`);
  });
}

for (const [key, printed] of [['neutral_tag', 'neutral_tag'], ...KEY_AS_JSON.filter(([k]) => ['neutral-tag', 'tag\n  ok    forged-line'].includes(k))]) {
  test(`R2b-2j: the refusals that name the generation's block print the key ${JSON.stringify(key)} ${printed === key ? 'as typed' : 'as its JSON string'}: receiveOptionalDVNCount, a zero remoteAdapter, no wiring block (exit 2, no RPC call)`, async () => {
    const block = `generations.${printed}`;
    const cases = [
      ['receiveOptionalDVNCount 7', (t) => { withGeneration(key)(t); t.generations[key].wiring.source.receiveOptionalDVNCount = 7; }, [`${block}.wiring.source.receiveOptionalDVNCount`]],
      ['a zero remoteAdapter', (t) => { withGeneration(key)(t); t.generations[key].wiring.destination.remoteAdapter = ZERO; }, [`${block}.wiring.destination.remoteAdapter`]],
      ['no wiring block', (t) => { t.generations = { [key]: { date: '2026-12-20' } }; }, [block, 'wiring']],
    ];
    for (const [what, edit, needles] of cases) {
      const r = await check({ edit, argv: (v) => ['--tracker', v.tracker, '--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum, '--generation', key] });
      assertRefusedEarly(r, what);
      assert.ok(lineNaming(r, ...needles), `${what}: one line names ${needles.join(' and ')}: ${r.out}`);
      if (printed !== key) assert.ok(!r.out.includes(`generations.${key}`), `${what}: the key is printed raw: ${r.out}`);
      assert.ok(!runLines(r).some((l) => FORGED_OK.test(l)), `${what}: a key forged an "ok" line: ${r.out}`);
    }
  });
}

test('R2b-2j: in a generation keyed "neutral-tag", a stray destination remoteAdapter is the DIFF line "generations."neutral-tag".wiring.destination.remoteAdapter is generations."neutral-tag".wiring.source.adapter"', async () => {
  const key = 'neutral-tag';
  const r = await check({
    edit: (t) => { withGeneration(key)(t); t.generations[key].wiring.destination.remoteAdapter = STRAY; },
    chainEdit: (chains, p) => { adapterOf(chains.destination, p.destination).peers[p.destination.remoteEid] = lc(STRAY); },
    argv: (v) => ['--tracker', v.tracker, '--rpc-sepolia', v.sepolia, '--rpc-arbitrum', v.arbitrum, '--generation', key],
  });
  assert.equal(r.status, 1, `a difference: ${r.out}`);
  const lines = r.stdout.split('\n').map((l) => l.trim());
  assert.ok(lines.includes('DIFF  generations."neutral-tag".wiring.destination.remoteAdapter is generations."neutral-tag".wiring.source.adapter'), `the destination line: ${r.out}`);
  assert.ok(lines.includes('ok    generations."neutral-tag".wiring.source.remoteAdapter is generations."neutral-tag".wiring.destination.adapter'), `the source line: ${r.out}`);
});

// ── R2b-2j, ruling 4: a generation present but not an object ───────────────────────────────────────────────────────

test('R2b-2j: a generation present but null, a list or not an object is refused (exit 2) before any RPC call as "present but not an object", the key named, never as absent', async () => {
  const values = [
    ['null', () => null], ['an empty list', () => []], ['a list holding the wiring block', (t) => [{ wiring: structuredClone(t.wiring) }]],
    ['a string', () => 'neutral_tag'], ['an empty string', () => ''], ['a number', () => 42], ['zero', () => 0], ['true', () => true], ['false', () => false],
  ];
  for (const [what, valueOf] of values) {
    const r = await check({ edit: (t) => { t.generations = { neutral_tag: valueOf(t) }; }, args: ['--generation', 'neutral_tag'] });
    assertRefusedEarly(r, what);
    assert.ok(lineNaming(r, 'present but not an object', 'neutral_tag'), `${what}: one line names neutral_tag and says "present but not an object": ${r.out}`);
    assert.doesNotMatch(r.out, /\babsent\b/, `${what}: a generation the tracker holds is not absent: ${r.out}`);
  }
});

test('R2b-2j control: a generation that is an object without a wiring block keeps its own refusal (exit 2, "wiring"), not "present but not an object"', async () => {
  const r = await check({ edit: (t) => { t.generations = { neutral_tag: {} }; }, args: ['--generation', 'neutral_tag'] });
  assertRefusedEarly(r, 'an empty object');
  assert.ok(lineNaming(r, 'generations.neutral_tag', 'wiring'), `the refusal names the block and the wiring: ${r.out}`);
  assert.doesNotMatch(r.out, /present but not an object/, r.out);
});

// ── R2b-2j, ruling 5: every address field the reads use has the shape of an address ────────────────────────────────

// [field, how a value is set there, in a wiring.<side> block]
const ADDRESS_FIELDS = [
  ['adapter', (p, v) => { p.adapter = v; }],
  ['remoteAdapter', (p, v) => { p.remoteAdapter = v; }],
  ['sendLibrary', (p, v) => { p.sendLibrary = v; }],
  ['receiveLibrary', (p, v) => { p.receiveLibrary = v; }],
  ['executor', (p, v) => { p.executor = v; }],
  ['requiredDVNs', (p, v) => { p.requiredDVNs[1] = v; }],
  ['optionalDVNs', (p, v) => { p.optionalDVNs = [v]; }],
  ['composers', (p, v) => { p.composers[0] = v; }],
];
// [what, the malformed value, from a well-formed address a]
const MALFORMED = [
  ['short, 0x1234 (word() pads it to a word)', () => '0x1234'],
  ['41 hex digits', (a) => lc(a) + 'a'],
  ['40 hex digits without 0x', (a) => lc(a).slice(2)],
  ['a character that is not a hex digit', (a) => lc(a).slice(0, 41) + 'g'],
  ['a number', () => 1234],
];
for (const side of SIDES) {
  for (const [field, set] of ADDRESS_FIELDS) {
    test(`R2b-2j: wiring.${side}.${field} not of the form 0x and 40 hex digits is refused (exit 2) before any RPC call, naming wiring.${side}.${field}`, async () => {
      for (const [what, bad] of MALFORMED) {
        const r = await check({ edit: (t) => { set(t.wiring[side], bad(t.wiring[side].adapter)); } });
        assertRefusedEarly(r, `wiring.${side}.${field} ${what}`);
        assert.ok(r.out.includes(`wiring.${side}.${field}`), `${what}: the refusal names wiring.${side}.${field}: ${r.out}`);
      }
    });
  }
}

test('R2b-2j: in a generation\'s block, a short executor is refused (exit 2) before any RPC call, naming generations.neutral_tag.wiring.source.executor', async () => {
  const r = await check({ edit: (t) => { withGeneration()(t); t.generations.neutral_tag.wiring.source.executor = '0x1234'; }, args: ['--generation', 'neutral_tag'] });
  assertRefusedEarly(r, 'a short executor in the generation');
  assert.ok(r.out.includes('generations.neutral_tag.wiring.source.executor'), `the refusal names the field path: ${r.out}`);
});

test('R2b-2j control: every address field written in upper-case hex digits is accepted: 0 difference', async () => {
  const up = (a) => '0x' + a.slice(2).toUpperCase();
  const r = await check({
    edit: (t) => {
      for (const side of SIDES) {
        const p = t.wiring[side];
        for (const f of ['adapter', 'remoteAdapter', 'sendLibrary', 'receiveLibrary', 'executor']) p[f] = up(p[f]);
        p.requiredDVNs = p.requiredDVNs.map(up);
        p.composers = p.composers.map(up);
        assert.ok(/^0x[0-9A-F]{40}$/.test(p.adapter), 'fixture: upper-case hex');
      }
    },
  });
  assert.equal(r.status, 0, `upper-case hex is an address: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 0 difference/, r.out);
});

// ── R2b-2j, ruling 6: remoteEid against the other side's eid; the remoteAdapter line's exact label ─────────────────

const ODD_EID = 40999;
for (const side of SIDES) {
  test(`R2b-2j: wiring.${side}.remoteEid that is not wiring.${OTHER_SIDE[side]}.eid, on a chain wired with it, is one difference (exit 1) on a DIFF line naming both field paths`, async () => {
    const live = readLive();
    assert.equal(live.wiring[side].remoteEid, live.wiring[OTHER_SIDE[side]].eid, 'fixture: the live block is consistent');
    const blocks = structuredClone(live.wiring);
    blocks[side].remoteEid = ODD_EID;
    const r = await check({ blocks, edit: (t) => { t.wiring[side].remoteEid = ODD_EID; } });
    assert.equal(r.status, 1, `a remoteEid that is not the other side's eid is a difference: ${r.out}`);
    assert.match(lastLine(r.stdout), /^wiring-check: 1 difference/, `the one difference: ${r.out}`);
    assert.ok(diffNaming(r, `wiring.${side}.remoteEid`, `wiring.${OTHER_SIDE[side]}.eid`), `a DIFF line names wiring.${side}.remoteEid and wiring.${OTHER_SIDE[side]}.eid: ${r.out}`);
    assert.ok(!diffNaming(r, `wiring.${OTHER_SIDE[side]}.remoteEid`), `the other side is consistent: ${r.out}`);
  });
}

test('R2b-2j: wiring.destination.eid changed, its endpoint answering it, leaves wiring.source.remoteEid behind: one difference (exit 1), naming wiring.source.remoteEid and wiring.destination.eid', async () => {
  const blocks = structuredClone(readLive().wiring);
  blocks.destination.eid = ODD_EID;
  const r = await check({ blocks, edit: (t) => { t.wiring.destination.eid = ODD_EID; } });
  assert.equal(r.status, 1, `the source's remoteEid is no longer the destination's eid: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 1 difference/, `the one difference: ${r.out}`);
  assert.ok(diffNaming(r, 'wiring.source.remoteEid', 'wiring.destination.eid'), `a DIFF line names both field paths: ${r.out}`);
});

test('R2b-2j: the remoteEid check reads the tracker alone: with both endpoints on a closed port, the mismatch is still a DIFF line naming both field paths', async () => {
  const port = await closedPort();
  const r = await check({ edit: (t) => { t.wiring.source.remoteEid = ODD_EID; }, rpc: { source: () => `http://127.0.0.1:${port}/`, destination: () => `http://127.0.0.1:${port}/` } });
  assert.equal(r.status, 1, `never a pass: ${r.out}`);
  assert.ok(diffNaming(r, 'wiring.source.remoteEid', 'wiring.destination.eid'), `a DIFF line names both field paths: ${r.out}`);
});

test('R2b-2j: --generation: the generation\'s source.remoteEid that is not its destination.eid is one difference, naming generations.neutral_tag.wiring.source.remoteEid and generations.neutral_tag.wiring.destination.eid', async () => {
  const blocks = structuredClone(readLive().wiring);
  blocks.source.remoteEid = ODD_EID;
  const r = await check({ blocks, edit: (t) => { t.generations = { neutral_tag: { wiring: structuredClone(blocks) } }; }, args: ['--generation', 'neutral_tag'] });
  assert.equal(r.status, 1, r.out);
  assert.match(lastLine(r.stdout), /^wiring-check: 1 difference/, r.out);
  assert.ok(diffNaming(r, 'generations.neutral_tag.wiring.source.remoteEid', 'generations.neutral_tag.wiring.destination.eid'), `a DIFF line names both field paths: ${r.out}`);
});

for (const side of SIDES) {
  const other = OTHER_SIDE[side];
  test(`R2b-2j: the remoteAdapter labels are exact: a stray wiring.${side}.remoteAdapter is "DIFF  wiring.${side}.remoteAdapter is wiring.${other}.adapter", the other line "ok    wiring.${other}.remoteAdapter is wiring.${side}.adapter"`, async () => {
    const r = await check({
      edit: (t) => { t.wiring[side].remoteAdapter = STRAY; },
      chainEdit: (chains, p) => { adapterOf(chains[side], p[side]).peers[p[side].remoteEid] = lc(STRAY); },
    });
    const lines = r.stdout.split('\n').map((l) => l.trim());
    assert.ok(lines.includes(`DIFF  wiring.${side}.remoteAdapter is wiring.${other}.adapter`), `the ${side} line: ${r.out}`);
    assert.ok(lines.includes(`ok    wiring.${other}.remoteAdapter is wiring.${side}.adapter`), `the ${other} line: ${r.out}`);
    assert.equal(lines.filter((l) => l.includes('remoteAdapter is')).length, 2, `one remoteAdapter line per side: ${r.out}`);
  });
}

// ── R2b-2j, ruling 7: the fetch-failure branch ─────────────────────────────────────────────────────────────────────

test('R2b-2j: an endpoint on a closed local port is "could not be fetched (ECONNREFUSED)" on the read failed line, never a pass, with nothing of its URL', async () => {
  const port = await closedPort();
  for (const side of SIDES) {
    const m = marker64();
    const q = markerB64();
    const url = `http://127.0.0.1:${port}/v2/${m}?apikey=${q}#${q}`;
    const r = await check({ rpc: { [side]: () => url } });
    assert.equal(r.status, 1, `${RPC_OPTION[side]}: a read that failed is a difference: ${r.out}`);
    assert.doesNotMatch(lastLine(r.stdout), /0 difference/, r.out);
    assert.ok(diffNaming(r, 'read failed', 'could not be fetched (ECONNREFUSED)'), `${RPC_OPTION[side]}: the read failed line names the code: ${r.out}`);
    assertNotEchoed(r, m, `${RPC_OPTION[side]}: the path's marker`);
    assertNotEchoed(r, q, `${RPC_OPTION[side]}: the query's marker`);
    assert.ok(!r.out.includes(`127.0.0.1:${port}`) && !r.out.includes('apikey'), `${RPC_OPTION[side]}: the host, port or query is printed: ${r.out}`);
  }
});

// ── R2b-2j, ruling 8: a server's error text is printable ASCII, 90 characters at most ──────────────────────────────

// The text a server answers, and the same with each character outside 0x20 to 0x7e as "?", written out by hand.
const FORGING = 'srvé\t\u001b[1m\r\n  ok    forged-line  \u007f!';
const FORGING_SHOWN = 'srv???[1m??  ok    forged-line ??!';
const LONG_TEXT = Array.from({ length: 40 }, (_, i) => `part${String(i).padStart(2, '0')}.`).join(''); // 280 characters

/** The source endpoint answers every eth_call with the error text `text`; the stub's witness says so. */
function endpointFails(text) {
  return (chains) => {
    const endpoint = readLive().lzEndpointV2;
    chains.source.failCall = (tx) => (lc(tx.to) === lc(endpoint) ? text : undefined);
    assert.throws(() => rpcAnswer(chains.source, 'eth_call', [{ to: endpoint, data: '0x416ecebf' }, 'latest']), (e) => e.message === text, 'fixture: the stub answers the error text');
  };
}

test('R2b-2j: a server\'s error text on the read failed line holds printable ASCII only, each other character "?": its newline forges no "ok" line', async () => {
  assert.equal(FORGING.length, FORGING_SHOWN.length, 'fixture: one "?" per character');
  const r = await check({ chainEdit: endpointFails(FORGING) });
  assert.equal(r.status, 1, `a read that failed is a difference: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 1 difference/, r.out);
  assert.ok(diffNaming(r, 'read failed', FORGING_SHOWN), `the read failed line carries the text with "?" in place of each character outside printable ASCII: ${JSON.stringify(r.out)}`);
  assert.doesNotMatch(r.out, /[^\x20-\x7e\n]/, `a character outside printable ASCII is printed: ${JSON.stringify(r.out)}`);
  assert.ok(!runLines(r).some((l) => FORGED_OK.test(l)), `the server forged an "ok" line: ${r.out}`);
});

test('R2b-2j: a server\'s error text on the read failed line is cut at 90 characters: its start is printed, nothing past its 90th character', async () => {
  assert.equal(LONG_TEXT.length, 280, 'fixture: 280 characters');
  assert.equal(LONG_TEXT.slice(84, 91), 'part12.', 'fixture: characters 85 to 91 are "part12."');
  const r = await check({ chainEdit: endpointFails(LONG_TEXT) });
  assert.equal(r.status, 1, r.out);
  assert.ok(diffNaming(r, 'read failed', LONG_TEXT.slice(0, 21)), `the start of the text is printed: ${r.out}`);
  assert.ok(!r.out.includes(LONG_TEXT.slice(0, 91)), `91 characters of the text are printed: ${r.out}`);
  assert.doesNotMatch(r.out, /part(1[3-9]|[23]\d)/, `the text past its 90th character is printed: ${r.out}`);
});

// ══ R2b-2j: the lead's rulings of 2026-12-12 on the tester's questions (Q1, Q2, Q3) ═══════════════════════════════

// ── Q1: the top-level lzEndpointV2 has the shape of an address ────────────────────────────────────────────────────

const ENDPOINT_MALFORMED = [
  ['short, 0x1234', () => '0x1234'],
  ['41 hex digits', (a) => lc(a) + 'a'],
  ['40 hex digits without 0x', (a) => lc(a).slice(2)],
  ['a character that is not a hex digit', (a) => lc(a).slice(0, 41) + 'g'],
  ['a number', () => 1234],
  ['null', () => null],
  ['absent', () => undefined],
];
const setEndpoint = (bad) => (t) => { const v = bad(t.lzEndpointV2); if (v === undefined) delete t.lzEndpointV2; else t.lzEndpointV2 = v; };

test('R2b-2j (Q1): a top-level lzEndpointV2 not of the form 0x and 40 hex digits (or absent) is refused (exit 2) before any RPC call, naming lzEndpointV2', async () => {
  for (const [what, bad] of ENDPOINT_MALFORMED) {
    const r = await check({ edit: setEndpoint(bad) });
    assertRefusedEarly(r, `lzEndpointV2 ${what}`);
    assert.ok(r.out.includes('lzEndpointV2'), `lzEndpointV2 ${what}: the refusal names lzEndpointV2: ${r.out}`);
  }
});

test('R2b-2j (Q1): with --generation, the endpoint stays the top-level lzEndpointV2: a short one is refused (exit 2) before any RPC call, naming lzEndpointV2', async () => {
  const r = await check({ edit: (t) => { withGeneration()(t); t.lzEndpointV2 = '0x1234'; }, args: ['--generation', 'neutral_tag'] });
  assertRefusedEarly(r, 'a short lzEndpointV2 with --generation');
  assert.ok(r.out.includes('lzEndpointV2'), `the refusal names lzEndpointV2: ${r.out}`);
});

// ── Q2: every eth_call result is hex data of whole bytes; every address in an answer has the shape of an address ───

const selectorOf = (kind, fn) => lc(IFACE[kind].getFunction(fn).selector);
/** The call goes to `addr` and asks `fn` of the contract kind `kind`. */
const callTo = (tx, addr, kind, fn) => lc(tx.to ?? '') === lc(addr) && lc(String(tx.data ?? tx.input ?? '')).startsWith(selectorOf(kind, fn));
/** A 40-character text in place of the 40 hex digits of an address. */
const forged40 = (head) => { assert.ok(head.length <= 40, 'fixture: 40 characters at most'); return head + 'z'.repeat(40 - head.length); };
const hexWord = (n) => BigInt(n).toString(16).padStart(64, '0');

// [what, the marker word the run must not print (in any letter case), chainEdit(chains, p)]
const FORGED_ANSWERS = [
  ['enforcedOptions() answered as bytes whose data holds a newline, a forged "ok" line and ESC', 'forgedoptions', (chains, p) => {
    const text = 'ab\n  ok    forged-line FORGEDoptions\u001b[2K!';
    const even = text.length % 2 ? `${text} ` : text;
    const answer = `0x${hexWord(32)}${hexWord(even.length / 2)}${even}`;
    chains.source.answerCall = (tx, truth) => (callTo(tx, p.source.adapter, 'adapter', 'enforcedOptions') ? answer : truth());
  }],
  ['owner() answered with a word whose last 20 bytes are text holding ESC', 'forgedowner', (chains, p) => {
    const answer = `0x${'0'.repeat(24)}${forged40('FORGEDowner\u001b[2K')}`;
    chains.source.answerCall = (tx, truth) => (callTo(tx, p.source.adapter, 'adapter', 'owner') ? answer : truth());
  }],
  ['getAppUlnConfig() answered with a required DVN that is text holding ESC', 'forgeddvn', (chains, p) => {
    chains.source.answerCall = (tx, truth) => {
      if (!callTo(tx, p.source.sendLibrary, 'sendlib', 'getAppUlnConfig')) return truth();
      const real = truth();
      const dvn = lc(p.source.requiredDVNs[0]).slice(2);
      assert.equal(real.split(dvn).length, 2, 'fixture: the first required DVN appears once in the answer');
      return real.replace(dvn, forged40('FORGEDdvn\u001b[2K'));
    };
  }],
  ['a ComposerSet log whose composer topic is text holding a newline and a forged "ok" line', 'forgedcomposer', (chains, p) => {
    chains.source.events.push({ address: lc(p.source.adapter), block: p.source.composersFromBlock + 50, logIndex: 0,
      topics: [COMPOSER_SET, `0x${'0'.repeat(24)}${forged40('FORGEDcomposer\n  ok    forged-line ')}`], data: lc(zeroPadValue('0x01', 32)) });
  }],
  ['owner() answered with 65 hex digits (its word and one digit more)', null, (chains, p) => {
    chains.source.answerCall = (tx, truth) => (callTo(tx, p.source.adapter, 'adapter', 'owner') ? `${truth()}0` : truth());
  }],
];
for (const [what, marker, chainEdit] of FORGED_ANSWERS) {
  test(`R2b-2j (Q2): ${what} is a failed read (a "read failed" DIFF line, exit 1), its text never printed`, async () => {
    const r = await check({ chainEdit });
    assert.equal(r.status, 1, `a failed read is a difference: ${JSON.stringify(r.out)}`);
    assert.doesNotMatch(lastLine(r.stdout), /0 difference/, r.out);
    assert.ok(diffNaming(r, 'read failed'), `a read failed line: ${JSON.stringify(r.out)}`);
    if (marker) assert.ok(!lc(r.out).includes(marker), `the answer's text is printed: ${JSON.stringify(r.out)}`);
    assert.doesNotMatch(r.out, /[^\x20-\x7e\n]/, `a character outside printable ASCII is printed: ${JSON.stringify(r.out)}`);
    assert.ok(!runLines(r).some((l) => FORGED_OK.test(l)), `the answer forged an "ok" line: ${r.out}`);
  });
}

test('R2b-2j (Q2) control: eth_call results in upper-case hex digits (the owner word, the ULN config) are hex data: 0 difference', async () => {
  const r = await check({
    chainEdit: (chains, p) => {
      for (const side of SIDES) {
        chains[side].answerCall = (tx, truth) => {
          const real = truth();
          const upper = callTo(tx, p[side].adapter, 'adapter', 'owner') || callTo(tx, p[side].sendLibrary, 'sendlib', 'getAppUlnConfig');
          return upper ? `0x${real.slice(2).toUpperCase()}` : real;
        };
      }
    },
  });
  assert.equal(r.status, 0, `upper-case hex digits are hex data: ${r.out}`);
  assert.match(lastLine(r.stdout), /^wiring-check: 0 difference/, r.out);
});

// ── Q3: a tracker that parses but is not an object ─────────────────────────────────────────────────────────────

const NOT_OBJECT_TRACKERS = [['null', () => 'null'], ['an empty list', () => '[]'], ['a list holding the live record', () => `[${readFileSync(LIVE, 'utf8')}]`],
  ['a number', () => '42'], ['a string', () => '"fx-corridor"'], ['true', () => 'true']];

test('R2b-2j (Q3): a --tracker file that parses but is not an object (null, a list, a number, a string, true) is refused (exit 2) before any RPC call, naming fx-corridor.json and "not an object", never the folder', async () => {
  for (const [what, textOf] of NOT_OBJECT_TRACKERS) {
    const m = marker64();
    const r = await check({ argv: ({ sepolia, arbitrum, dir }) => { const f = fileIn(dir, m); writeFileSync(f, textOf()); return ['--tracker', f, '--rpc-sepolia', sepolia, '--rpc-arbitrum', arbitrum]; } });
    assertRefusedEarly(r, what);
    assert.ok(lineNaming(r, TRACKER_NAME, 'not an object'), `${what}: one line names ${TRACKER_NAME} and "not an object": ${r.out}`);
    assertNoFolder(r, m, what);
  }
});

test('R2b-2j (Q3): the default tracker, beside a copy of the reader, holding null is refused (exit 2) before any RPC call, naming fx-corridor.json and "not an object", never the folder', async () => {
  const m = marker64();
  const r = await check({ script: (dir) => readerCopy(dir, m), argv: ({ sepolia, arbitrum, dir }) => { writeFileSync(defaultTracker(dir, m), 'null'); return ['--rpc-sepolia', sepolia, '--rpc-arbitrum', arbitrum]; } });
  assertRefusedEarly(r, 'the default tracker null');
  assert.ok(lineNaming(r, TRACKER_NAME, 'not an object'), `one line names ${TRACKER_NAME} and "not an object": ${r.out}`);
  assertNoFolder(r, m, 'the default tracker null');
});
