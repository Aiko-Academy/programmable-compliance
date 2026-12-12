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
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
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
      const c = ch.contracts.get(lc(tx.to ?? ''));
      if (!c) return '0x';
      const iface = IFACE[c.kind];
      let parsed = null;
      try { parsed = iface.parseTransaction({ data: tx.data ?? tx.input ?? '0x' }); } catch { parsed = null; }
      const fn = parsed && KIND[c.kind][parsed.name];
      if (!fn) throw reverted();
      return iface.encodeFunctionResult(parsed.fragment, fn(c.s, [...parsed.args]));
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
function runNode(args) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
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
async function check({ edit = () => {}, chainEdit = () => {}, args = [], blocks } = {}) {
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
    const r = await runNode(['--tracker', file, '--rpc-sepolia', servers.source.url, '--rpc-arbitrum', servers.destination.url, ...args]);
    return { ...r, calls: chains.source.calls.length + chains.destination.calls.length };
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
