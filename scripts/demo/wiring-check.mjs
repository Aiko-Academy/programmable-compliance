#!/usr/bin/env node
// scripts/demo/wiring-check.mjs
//
// Reads the LayerZero pathway of the FX corridor on both public test networks and compares it with the
// values pinned in deployments/fx-corridor.json under "wiring". For each chain it checks the peer, the
// send and receive libraries (explicitly set, not the default), the send and receive ULN config, the
// executor, and the enforced options. The send side's optional DVN count is expected at 255 (explicitly none);
// the receive side's at the block's receiveOptionalDVNCount, 255 when the field is absent (0 records a live
// receive side that inherits LayerZero's default). That field is the number 0 or the number 255: any other value exits
// 2 before any RPC call. So does a remoteAdapter that is the zero address, on either side: an adapter with no peer
// answers the zero word, which the peer check would read as equal to it.
//
// It also DISCOVERS which composers are registered on each adapter (it replays the `ComposerSet` events from
// `composersFromBlock`) and requires that set to EQUAL the announced list: a registered composer that is not
// announced, or an announced one that is not registered, is a difference. A composer that is removed must leave
// the announced list, not stay "registered" in the documentation.
//
// It reads the RAW values set by the application (getAppUlnConfig, executorConfigs), not the merged
// "effective" value, because only the raw value tells a pinned setting from an inherited default.
//
// The peer is read as the whole 32-byte word peers(remoteEid) answers, as LayerZero compares it on receive: a word that
// holds the remote adapter in its low 20 bytes and anything but zero in its 12 high bytes is a difference. Each side's
// remoteAdapter must also be the other side's adapter in the same block (letter case aside): a mismatch is a difference.
//
// An endpoint is never printed: fetch's own error message carries the URL it was given, whole (a key in its path, or a
// value typed by mistake), so it is dropped; the failure is named by its kind and the value through shown().
//
// Read only. No build, no private key, no dependency: JSON-RPC over fetch. Exit code 1 if any check
// differs, so the verdict is read from the exit code, not from a log.
//
//   node scripts/demo/wiring-check.mjs
//
// Needs Node 18+ (global fetch). Options:
//   --rpc-sepolia <url>    override the Ethereum Sepolia endpoint
//   --rpc-arbitrum <url>   override the Arbitrum Sepolia endpoint
//   --tracker <file>       read the expected values from another tracker file (default: the surface's own)
//   --generation <key>     read the expected values of the generation recorded under generations.<key> (written by
//                          scripts/demo/record-generation.mjs) in place of the top-level "wiring" block; the endpoint
//                          stays the top-level lzEndpointV2. An absent key, a generation without a wiring block, or
//                          the flag without a value exits 2 before any RPC call. The refusal of an absent key names
//                          it through shown() (a key typed by mistake, or expanded by the shell, must not reach a
//                          log) and lists the generation keys the tracker holds, or says it holds none.
//   --require-contract-owner   fail when the adapter owner (which is also its delegate) is an EOA. The owner can
//                          replace the DVN set or the peer, so in production it is a multisig or a timelock.
//                          Without the flag an EOA owner is reported as a warning (acceptable on a demo).
//   --check-dvn-metadata   read LayerZero's public DVN metadata (testnet) and fail when a required DVN is unknown,
//                          deprecated, or flagged lzReadCompatible (the lzRead variant of a DVN is not the one
//                          a message pathway uses). Needs network access to metadata.layerzero-api.com; if that
//                          call fails the run fails, a silent source is not a pass.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shown, shownPath } from '../../examples/corridor-fx/shown.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };

const trackerFile = opt('--tracker', join(ROOT, 'deployments', 'fx-corridor.json'));
const tracker = JSON.parse(readFileSync(trackerFile, 'utf8'));
let wiring = tracker.wiring;
if (flag('--generation')) {
  const key = opt('--generation');
  if (key === undefined || key.startsWith('--')) { console.error('wiring-check: --generation needs a key (for example neutral_tag)'); process.exit(2); }
  const gen = Object.hasOwn(tracker.generations ?? {}, key) ? tracker.generations[key] : undefined;
  if (!gen || typeof gen !== 'object') {
    const held = Object.keys(tracker.generations ?? {}).map((k) => JSON.stringify(k));
    console.error(`wiring-check: the generation given by --generation, ${shown(key)}, is absent from ${shownPath(trackerFile)}, which holds ${held.length ? `the generations ${held.join(', ')}` : 'none'}`);
    process.exit(2);
  }
  wiring = gen.wiring;
  if (!wiring?.source || !wiring?.destination) { console.error(`wiring-check: generations.${key} carries no "wiring" block with a source and a destination`); process.exit(2); }
  console.log(`wiring-check: the expected values are those of generations.${key}.wiring`);
}
if (!wiring) { console.error('the tracker carries no "wiring" block'); process.exit(2); }
const ENDPOINT = tracker.lzEndpointV2;

// receiveOptionalDVNCount is the number 0, the number 255, or absent (255). Any other value (a string, null, another
// number) is a tracker this reader cannot use: refused before any network call, naming the field and the form.
const blockName = flag('--generation') ? `generations.${opt('--generation')}.wiring` : 'wiring';
for (const side of ['source', 'destination']) {
  const p = wiring[side];
  if (p && typeof p === 'object' && Object.hasOwn(p, 'receiveOptionalDVNCount')
    && p.receiveOptionalDVNCount !== 0 && p.receiveOptionalDVNCount !== 255) {
    console.error(`wiring-check: ${blockName}.${side}.receiveOptionalDVNCount must be the number 0 (a receive side that inherits LayerZero's default) or the number 255 (explicitly none), or be absent (255)`);
    process.exit(2);
  }
  // A zero remoteAdapter would read as equal to the peer of an adapter that has none (the zero word): refused too.
  if (p && typeof p === 'object' && /^0x0{40}$/i.test(String(p.remoteAdapter))) {
    console.error(`wiring-check: ${blockName}.${side}.remoteAdapter is the zero address: an adapter with no peer would read as peering it`);
    process.exit(2);
  }
}

const CHAINS = [
  { key: 'source', name: 'Ethereum Sepolia', meta: 'sepolia', rpc: opt('--rpc-sepolia', 'https://sepolia.gateway.tenderly.co') },
  { key: 'destination', name: 'Arbitrum Sepolia', meta: 'arbsep', rpc: opt('--rpc-arbitrum', 'https://sepolia-rollup.arbitrum.io/rpc') },
];

// 4-byte selectors of the read functions used below.
const SEL = {
  peers: '0xbb0b6a53', getSendLibrary: '0xb96a277f', isDefaultSendLibrary: '0xdc93c8a2',
  getReceiveLibrary: '0x402f8468', getAppUlnConfig: '0x39e3f938', executorConfigs: '0x4d963200',
  enforcedOptions: '0x5535d461', composers: '0x99b06189', eid: '0x416ecebf', owner: '0x8da5cb5b', delegates: '0x587cde1e',
};

const COMPOSER_SET = '0xf187b99b31c88b74fa21e883dccac0126dd2610a75243cf016e9d9530656bdaf'; // ComposerSet(address,bool)

const word = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const num = (n) => BigInt(n).toString(16).padStart(64, '0');
const lc = (a) => String(a).toLowerCase();
const addrOf = (w) => '0x' + w.slice(24);

// fetch's own error message carries the URL it was given, whole: it is never kept. The failure is named by its kind,
// the value through shown(), and the error passes ethCall and the chain's "read failed" line unchanged.
class EndpointError extends Error {}
function endpointError(rpc, e) {
  let u = null;
  try { u = new URL(rpc); } catch { u = null; }
  const why = !u ? 'is not a URL' : u.username || u.password ? 'is a URL holding credentials, which fetch refuses'
    : `could not be fetched (${String(e?.cause?.code ?? e?.name ?? 'an error')})`;
  return new EndpointError(`the endpoint ${why}: ${shown(String(rpc))}`);
}

// A public RPC answers "rate limit exceeded" under a burst of reads: retry with a growing pause, then fail loudly
// (a silent RPC is not a pass). Any other error is not retried.
async function rpcCall(rpc, method, params) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try { res = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); }
    catch (e) { throw endpointError(rpc, e); }
    const j = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }));
    if (!j.error) return j.result;
    if (attempt < 5 && /rate limit|429|too many|timeout/i.test(j.error.message)) { await new Promise((r) => setTimeout(r, 1000 * attempt)); continue; }
    throw new Error(j.error.message);
  }
}

async function ethCall(rpc, to, data) {
  try { return (await rpcCall(rpc, 'eth_call', [{ to, data }, 'latest'])).replace(/^0x/, ''); }
  catch (e) { throw e instanceof EndpointError ? e : new Error(`${to}: ${e.message}`); }
}
const words = (hex) => hex.match(/.{64}/g) ?? [];

// getAppUlnConfig returns one dynamic struct: (uint64, uint8, uint8, uint8, address[], address[]).
function decodeUln(hex) {
  const w = words(hex);
  const base = Number(BigInt('0x' + w[0])) / 32; // offset of the struct, in words
  const s = (i) => w[base + i];
  const arr = (offWord) => {
    const at = base + Number(BigInt('0x' + offWord)) / 32;
    const n = Number(BigInt('0x' + w[at]));
    return Array.from({ length: n }, (_, k) => addrOf(w[at + 1 + k]));
  };
  return {
    confirmations: Number(BigInt('0x' + s(0))), requiredCount: Number(BigInt('0x' + s(1))),
    optionalCount: Number(BigInt('0x' + s(2))), threshold: Number(BigInt('0x' + s(3))),
    required: arr(s(4)), optional: arr(s(5)),
  };
}
// enforcedOptions returns `bytes`: offset word, length word, then the data.
function decodeBytes(hex) {
  const w = words(hex.padEnd(Math.ceil(hex.length / 64) * 64, '0'));
  const len = Number(BigInt('0x' + w[1]));
  return '0x' + hex.slice(128, 128 + len * 2);
}
const sameList = (a, b) => a.length === b.length && a.every((x, i) => lc(x) === lc(b[i]));


// Replays `ComposerSet` from `from` to the head. Public RPCs cap the block range of a log query, so the range is
// paged and halved on a range error; an RPC that has pruned the history is an ERROR, never a silent empty set.
async function discoverComposers(rpc, adapter, from) {
  const head = Number(BigInt(await rpcCall(rpc, 'eth_blockNumber', [])));
  const events = [];
  let page = 5_000_000;
  for (let a = from; a <= head;) {
    const b = Math.min(a + page - 1, head);
    try {
      const logs = await rpcCall(rpc, 'eth_getLogs', [{ address: adapter, topics: [COMPOSER_SET], fromBlock: '0x' + a.toString(16), toBlock: '0x' + b.toString(16) }]);
      events.push(...logs);
      a = b + 1;
    } catch (e) {
      if (/pruned|history/i.test(e.message)) throw new Error(`history unavailable on this RPC (${e.message}); pass an archive endpoint`);
      if (page <= 2_000) throw e;
      page = Math.floor(page / 4); // "range too large" or "too many results": smaller pages
    }
  }
  events.sort((x, y) => Number(BigInt(x.blockNumber) - BigInt(y.blockNumber)) || Number(BigInt(x.logIndex) - BigInt(y.logIndex)));
  const state = new Map();
  for (const e of events) state.set('0x' + e.topics[1].slice(26).toLowerCase(), BigInt(e.data) === 1n);
  return [...state].filter(([, on]) => on).map(([a]) => a).sort();
}

let dvnMetadata = null;
if (flag('--check-dvn-metadata')) {
  try {
    const r = await fetch('https://metadata.layerzero-api.com/v1/metadata/dvns?environment=testnet');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    dvnMetadata = await r.json();
  } catch (e) { console.error(`DVN metadata unreadable (${e.message}); a silent source is not a pass`); process.exit(2); }
}

let bad = 0;
const say = (ok, label) => { console.log(`  ${ok ? 'ok  ' : 'DIFF'}  ${label}`); if (!ok) bad++; };

for (const c of CHAINS) {
  const p = wiring[c.key];
  console.log(`\n== ${c.name} (chain ${p.chainId}), adapter ${p.adapter}`);
  const other = c.key === 'source' ? 'destination' : 'source';
  say(lc(p.remoteAdapter) === lc(wiring[other]?.adapter), `${blockName}.${c.key}.remoteAdapter is ${blockName}.${other}.adapter`);
  try {
    const adapter = p.adapter;
    const eid = BigInt('0x' + (await ethCall(c.rpc, ENDPOINT, SEL.eid))).toString();
    say(Number(eid) === p.eid, `endpoint.eid() = ${eid}, expected ${p.eid} (witness: this is the right chain)`);

    const owner = addrOf(words(await ethCall(c.rpc, adapter, SEL.owner))[0]);
    const delegate = addrOf(words(await ethCall(c.rpc, ENDPOINT, SEL.delegates + word(adapter)))[0]);
    say(lc(owner) === lc(delegate), 'adapter delegate equals adapter owner');
    const ownerIsContract = (await rpcCall(c.rpc, 'eth_getCode', [owner, 'latest'])).length > 2;
    if (flag('--require-contract-owner')) say(ownerIsContract, `owner ${owner} is a contract (multisig or timelock)`);
    else console.log(`  ${ownerIsContract ? 'info' : 'WARN'}  owner ${owner} is ${ownerIsContract ? 'a contract' : 'an EOA: acceptable on a demo, not in production'}`);

    const peer = words(await ethCall(c.rpc, adapter, SEL.peers + num(p.remoteEid)))[0];
    // the whole word: high bytes that are not zero make another peer
    say(peer !== undefined && lc(peer) === word(String(p.remoteAdapter)), `peer(${p.remoteEid}) is the remote adapter`);

    const isDefSend = BigInt('0x' + words(await ethCall(c.rpc, ENDPOINT, SEL.isDefaultSendLibrary + word(adapter) + num(p.remoteEid)))[0]) === 1n;
    const sendLib = addrOf(words(await ethCall(c.rpc, ENDPOINT, SEL.getSendLibrary + word(adapter) + num(p.remoteEid)))[0]);
    say(!isDefSend, 'send library is pinned (not the default)');
    say(lc(sendLib) === lc(p.sendLibrary), `send library is ${p.sendLibrary}`);

    const rw = words(await ethCall(c.rpc, ENDPOINT, SEL.getReceiveLibrary + word(adapter) + num(p.remoteEid)));
    say(BigInt('0x' + rw[1]) === 0n, 'receive library is pinned (not the default)');
    say(lc(addrOf(rw[0])) === lc(p.receiveLibrary), `receive library is ${p.receiveLibrary}`);

    // The send side is always expected at an optional DVN count of 255 (explicitly none). The receive side is expected
    // at the block's receiveOptionalDVNCount, 255 when absent: 0 records a live receive side that inherits LayerZero's
    // default (ruled on 2026-12-12). Any value other than the number 0 or 255 was refused above, before any read.
    const receiveOptional = p.receiveOptionalDVNCount ?? 255;
    for (const [label, lib, optional] of [['send', p.sendLibrary, 255], ['receive', p.receiveLibrary, receiveOptional]]) {
      const u = decodeUln(await ethCall(c.rpc, lib, SEL.getAppUlnConfig + word(adapter) + num(p.remoteEid)));
      const ok = u.confirmations === p.confirmations && u.requiredCount === p.requiredDVNs.length && u.optionalCount === optional
        && u.threshold === 0 && sameList(u.required, p.requiredDVNs) && sameList(u.optional, p.optionalDVNs);
      say(ok, `${label} ULN: ${u.confirmations} confirmations, required DVN ${u.required.join(',')} (${p.requiredDVNNames.join(',')}), `
        + (optional === 255 ? 'no optional DVN (explicit)' : `optional DVN count ${u.optionalCount}, expected ${optional} (inherits LayerZero's default)`));
    }

    if (dvnMetadata) {
      const known = dvnMetadata[c.meta]?.dvns ?? {};
      for (const [i, d] of p.requiredDVNs.entries()) {
        const m = Object.entries(known).find(([a]) => lc(a) === lc(d))?.[1];
        const name = p.requiredDVNNames[i] ?? d;
        say(!!m && !m.deprecated && !m.lzReadCompatible,
          `DVN ${name} ${d}: ${m ? `${m.canonicalName} v${m.version}${m.deprecated ? ', DEPRECATED' : ''}${m.lzReadCompatible ? ', lzReadCompatible (not the message pathway variant)' : ', message variant'}` : 'NOT in the testnet metadata'}`);
      }
    }

    const ex = words(await ethCall(c.rpc, p.sendLibrary, SEL.executorConfigs + word(adapter) + num(p.remoteEid)));
    say(Number(BigInt('0x' + ex[0])) === p.maxMessageSize && lc(addrOf(ex[1])) === lc(p.executor), `executor ${p.executor}, max message ${p.maxMessageSize} bytes`);

    for (const comp of p.composers || []) {
      const reg = BigInt('0x' + words(await ethCall(c.rpc, adapter, SEL.composers + word(comp)))[0]) === 1n;
      say(reg, `composer ${comp} is registered on the adapter`);
    }
    if (p.composersFromBlock !== undefined) {
      const found = await discoverComposers(c.rpc, adapter, p.composersFromBlock);
      const announced = (p.composers || []).map(lc).sort();
      const extra = found.filter((x) => !announced.includes(x));
      const missing = announced.filter((x) => !found.includes(x));
      say(extra.length === 0 && missing.length === 0,
        `registered composers (replayed from block ${p.composersFromBlock}) equal the announced list: ${found.length} registered, ${announced.length} announced${extra.length ? `; registered but NOT announced: ${extra.join(',')}` : ''}${missing.length ? `; announced but NOT registered: ${missing.join(',')}` : ''}`);
    }

    for (const [label, type] of [['SEND', 1], ['SEND_AND_CALL', 2]]) {
      const got = decodeBytes(await ethCall(c.rpc, adapter, SEL.enforcedOptions + num(p.remoteEid) + num(type)));
      say(got === p.enforcedOptions[label], `enforced options ${label}: ${got === '0x' ? 'none' : got}`);
    }
  } catch (e) {
    say(false, `read failed (${e instanceof EndpointError ? e.message : String(e.message).slice(0, 90)}); a silent RPC is not a pass`);
  }
}

console.log(bad === 0 ? '\nwiring-check: 0 difference. The pathway is pinned as the tracker says.' : `\nwiring-check: ${bad} difference(s).`);
process.exit(bad === 0 ? 0 : 1);
