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
// `composersFromBlock`, a field each side carries) and requires that set to EQUAL the announced list: a registered
// composer that is not announced, or an announced one that is not registered, is a difference. A composer that is
// removed must leave the announced list, not stay "registered" in the documentation.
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
//   --require-contract-owner   fail when the adapter owner (which is also its delegate) is an EOA, an EOA with an
//                          EIP-7702 delegation included. The owner can replace the DVN set or the peer, so in
//                          production it is a multisig or a timelock. It proves that the owner has code, not which
//                          contract it is. Without the flag an EOA owner is reported as a warning (acceptable on a
//                          demo).
//   --check-dvn-metadata   read LayerZero's public DVN metadata (testnet) and fail when a required DVN is unknown,
//                          deprecated, or flagged lzReadCompatible (the lzRead variant of a DVN is not the one
//                          a message pathway uses). Needs network access to metadata.layerzero-api.com; if that
//                          call fails the run fails, a silent source is not a pass. A body that is not JSON, or JSON
//                          that is not an object, is refused (exit 2) without the parser's text or the body's, and so
//                          is a required DVN's entry that is not an object. Each DVN's canonicalName and version are
//                          printed as a server's text is (below).
// Any other argument, an "=" form of an option included (--rpc-sepolia=<url>), is refused as an unknown argument,
// named through shown(); so is an option that takes a value given last or followed by another "--" argument, and an
// option that takes a value given twice (the same value or another), named, neither value printed. Each exits 2 before
// any read. A flag given twice is read once.
//
// Before any network call (exit 2 otherwise): the tracker is a readable JSON object (a refusal names it by its file
// name through shownPath() and the reason by its code or as "not JSON", never its folder nor the parser's text); a
// generation given by --generation is an object; lzEndpointV2 and every address field of the block that a read uses
// (adapter, remoteAdapter, sendLibrary, receiveLibrary, executor, each of requiredDVNs, optionalDVNs and composers) are
// 0x and 40 hex digits; each side carries chainId and eid, integers, and composersFromBlock, a non-negative integer
// (safe integers: a JSON number past 2^53 is not exact); maxMessageSize, when present, is an integer (absent, the
// executor line differs); requiredDVNNames, optional, is a list of strings of printable ASCII (absent, no DVN name is
// printed). A refusal names the field path, never the value. A generation key is printed
// as typed when it has the shape /^[A-Za-z][A-Za-z0-9_]{0,63}$/, else as its JSON string with each character that
// JSON.stringify leaves raw outside printable ASCII written \uXXXX (a C1 control, U+2028, a bidi override cannot break
// or reorder a line); the keys an absent-key refusal lists are written the same way. Each side's remoteEid must be the
// other side's eid in the same block: a mismatch is a difference.
//
// What a server says is read at the boundary, and anything else is a failed read ("read failed", exit 1), never
// printed, never dropped, never read as a number:
//   - an eth_call result is hex data of whole bytes; an address word of an answer (an owner, a delegate, a library, the
//     executor, a DVN of a ULN config) is 12 zero bytes, then the address; isDefaultSendLibrary() is exactly the word 0
//     or 1;
//   - the owner's eth_getCode answer is hex data of whole bytes: "0x" or zero bytes only is no code (an EOA), and so is
//     an EIP-7702 delegation designator, 0xef0100 and exactly 20 bytes, letter case aside (an EOA with a delegation: a
//     WARN line, or a difference under --require-contract-owner); any other answer that starts with 0xef, letter case
//     aside, is a failed read (EIP-3541 forbids deploying such code); any other byte is code; "0x0" is not whole bytes;
//   - eth_blockNumber, and each log's blockNumber and logIndex, are quantities (0x and hex digits), and the head is not
//     below composersFromBlock (a replay of nothing is a failed read); an eth_getLogs answer is a list; each ComposerSet
//     log has ComposerSet's topic0, the adapter's address (letter case aside), a topics[1] of 12 zero bytes then an
//     address, and data of one 32-byte word equal to 0 or 1.
// A server's error text is printed through the one filter of the demo readers, scripts/demo/server-text.mjs, told the
// two endpoints of the run (each --rpc value, or the default in its place): each endpoint's URL becomes its host; its
// path, its query, and each path segment and query value of 8 characters or more are withheld wherever they appear,
// the longest first; any other URL becomes its host. Then each character outside printable ASCII is "?", 90 characters
// at most, so that the text cannot start a line of its own. The filter does not catch a part shorter than 8 characters
// echoed alone, the name of a query parameter that has a value, nor a key the server echoes in another encoding or
// split.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shown, shownPath } from '../../examples/corridor-fx/shown.mjs';
import { textFilter } from './server-text.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HEX_DATA = /^0x(?:[0-9a-fA-F]{2})*$/;
const QUANTITY = /^0x[0-9a-fA-F]+$/;
const NOT_PRINTABLE = /[^\x20-\x7e]/g;
const isAddress = (v) => typeof v === 'string' && ADDRESS.test(v);
const refuse = (text) => { console.error(`wiring-check: ${text}`); process.exit(2); };

// The options that take a value (with what they take), and the flags: the header's list. A value option given twice is
// refused, neither value printed; a flag given twice is read once.
const VALUE = { '--rpc-sepolia': 'a URL', '--rpc-arbitrum': 'a URL', '--tracker': 'a file', '--generation': 'a key (for example neutral_tag)' };
const FLAGS = new Set(['--require-contract-owner', '--check-dvn-metadata']);
const given = {};
const flags = new Set();
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (Object.hasOwn(VALUE, a)) {
    const v = argv[++i];
    if (v === undefined || v.startsWith('--')) refuse(`${a} needs ${VALUE[a]}`);
    if (Object.hasOwn(given, a)) refuse(`${a} is given twice (neither value is printed): give it once`);
    given[a] = v;
  } else if (FLAGS.has(a)) flags.add(a);
  else refuse(`unknown argument ${shown(a)}`);
}
const flag = (name) => flags.has(name);
const opt = (name, def) => (Object.hasOwn(given, name) ? given[name] : def);

// The tracker: its file named by shownPath() only, the reason by its code; the parser's message quotes the file's text.
const trackerFile = opt('--tracker', join(ROOT, 'deployments', 'fx-corridor.json'));
const codeOf = (e) => (typeof e?.code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(e.code) ? e.code : 'an error');
let trackerText;
try { trackerText = readFileSync(trackerFile, 'utf8'); } catch (e) { refuse(`the tracker ${shownPath(trackerFile)} cannot be read (${codeOf(e)})`); }
let tracker;
try { tracker = JSON.parse(trackerText); } catch { refuse(`the tracker ${shownPath(trackerFile)} is not JSON`); }
if (!tracker || typeof tracker !== 'object' || Array.isArray(tracker)) refuse(`the tracker ${shownPath(trackerFile)} is not an object`);

// A generation key held by the tracker is printed as typed only when it is name-shaped, else as its JSON string, each
// character JSON.stringify leaves raw outside printable ASCII written \uXXXX (its short escapes, \n or \t, stay).
const jsonShown = (k) => JSON.stringify(k).replace(NOT_PRINTABLE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const keyShown = (k) => (/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k) ? k : jsonShown(k));
let wiring = tracker.wiring;
let blockName = 'wiring';
if (Object.hasOwn(given, '--generation')) {
  const key = opt('--generation');
  const generations = tracker.generations && typeof tracker.generations === 'object' && !Array.isArray(tracker.generations) ? tracker.generations : {};
  if (!Object.hasOwn(generations, key)) {
    const held = Object.keys(generations).map(jsonShown);
    refuse(`the generation given by --generation, ${shown(key)}, is absent from ${shownPath(trackerFile)}, which holds ${held.length ? `the generations ${held.join(', ')}` : 'none'}`);
  }
  const gen = generations[key];
  const at = `generations.${keyShown(key)}`;
  if (gen === null || typeof gen !== 'object' || Array.isArray(gen)) refuse(`${at} of ${shownPath(trackerFile)} is present but not an object`);
  wiring = gen.wiring;
  blockName = `${at}.wiring`;
  if (!wiring?.source || !wiring?.destination) refuse(`${at} carries no "wiring" block with a source and a destination`);
  console.log(`wiring-check: the expected values are those of ${blockName}`);
}
if (!wiring) refuse('the tracker carries no "wiring" block');
const ENDPOINT = tracker.lzEndpointV2;
if (!isAddress(ENDPOINT)) refuse(`lzEndpointV2 of ${shownPath(trackerFile)} is not an address (0x and 40 hex digits)`);

// receiveOptionalDVNCount is the number 0, the number 255, or absent (255). Any other value (a string, null, another
// number) is a tracker this reader cannot use: refused before any network call, naming the field and the form.
for (const side of ['source', 'destination']) {
  const p = wiring[side];
  if (!p || typeof p !== 'object' || Array.isArray(p)) refuse(`${blockName}.${side} is not an object`);
  if (Object.hasOwn(p, 'receiveOptionalDVNCount') && p.receiveOptionalDVNCount !== 0 && p.receiveOptionalDVNCount !== 255) {
    refuse(`${blockName}.${side}.receiveOptionalDVNCount must be the number 0 (a receive side that inherits LayerZero's default) or the number 255 (explicitly none), or be absent (255)`);
  }
  // A zero remoteAdapter would read as equal to the peer of an adapter that has none (the zero word): refused too.
  if (/^0x0{40}$/i.test(String(p.remoteAdapter))) {
    refuse(`${blockName}.${side}.remoteAdapter is the zero address: an adapter with no peer would read as peering it`);
  }
  // Every field a read takes as an address: word() would pad a short one into another address.
  const single = [['adapter', p.adapter], ['remoteAdapter', p.remoteAdapter], ['sendLibrary', p.sendLibrary],
    ['receiveLibrary', p.receiveLibrary], ['executor', p.executor]];
  for (const [field, v] of single) if (!isAddress(v)) refuse(`${blockName}.${side}.${field} is not an address (0x and 40 hex digits)`);
  const lists = [['requiredDVNs', p.requiredDVNs], ['optionalDVNs', p.optionalDVNs], ['composers', p.composers ?? []]];
  for (const [field, list] of lists) {
    if (!Array.isArray(list)) refuse(`${blockName}.${side}.${field} is not a list of addresses`);
    list.forEach((v, i) => { if (!isAddress(v)) refuse(`${blockName}.${side}.${field}[${i}] is not an address (0x and 40 hex digits)`); });
  }
  // The fields read as numbers, each required: an absent composersFromBlock would skip the composer replay. The value
  // is never printed (a field typed by mistake may hold anything).
  const numbers = [['chainId', p.chainId, 'an integer'], ['eid', p.eid, 'an integer'], ['composersFromBlock', p.composersFromBlock, 'a non-negative integer']];
  for (const [field, v, form] of numbers) {
    if (v === undefined) refuse(`${blockName}.${side}.${field} is absent: each side carries it, ${form}`);
    if (!Number.isSafeInteger(v) || (field === 'composersFromBlock' && v < 0)) refuse(`${blockName}.${side}.${field} is not ${form}`);
  }
  // maxMessageSize is printed and compared: absent, the executor line differs as before; present, an integer.
  if (p.maxMessageSize !== undefined && !Number.isSafeInteger(p.maxMessageSize)) refuse(`${blockName}.${side}.maxMessageSize is not an integer`);
  // The DVN names are printed: optional, and when present a list of strings of printable ASCII.
  const names = p.requiredDVNNames;
  if (names !== undefined && !(Array.isArray(names) && names.every((n) => typeof n === 'string' && /^[\x20-\x7e]*$/.test(n)))) {
    refuse(`${blockName}.${side}.requiredDVNNames is not a list of names of printable ASCII`);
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
// The address of an answer's word: 12 zero bytes, then the address. Any other word, or none (an answer too short to
// hold one), is a failed read.
const addrOf = (w) => {
  if (typeof w !== 'string' || !/^0{24}[0-9a-fA-F]{40}$/.test(w)) throw new Error('an answer holds no address where one is due (not printed)');
  return '0x' + w.slice(24);
};
// A quantity as JSON-RPC writes one, 0x and hex digits; anything else is a failed read, never read as a number.
const quantity = (v, what) => {
  if (typeof v !== 'string' || !QUANTITY.test(v)) throw new Error(`${what} is not a quantity (not printed)`);
  return BigInt(v);
};

// A server's text, as printed: through the one filter of the demo readers (server-text.mjs), told the endpoints this
// run uses, then 90 characters at most.
const FILTER = textFilter();
for (const c of CHAINS) FILTER.add(c.rpc);
const printable = (s) => FILTER.printable(s, 90);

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

// An eth_call result is hex data of whole bytes, else the read fails without printing it.
async function ethCall(rpc, to, data) {
  let out;
  try { out = await rpcCall(rpc, 'eth_call', [{ to, data }, 'latest']); }
  catch (e) { throw e instanceof EndpointError ? e : new Error(`${to}: ${e.message}`); }
  if (typeof out !== 'string' || !HEX_DATA.test(out)) throw new Error(`${to}: the eth_call answer is not hex data (not printed)`);
  return out.slice(2);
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


// One log of the adapter's ComposerSet query, read strictly: a log that is not that event of that adapter, or whose
// fields have another form, is a failed read, never dropped.
function composerLog(l, adapter) {
  const malformed = (what) => new Error(`a ComposerSet log ${what} (not printed)`);
  if (!l || typeof l !== 'object' || Array.isArray(l)) throw malformed('is not an object');
  if (typeof l.address !== 'string' || lc(l.address) !== lc(adapter)) throw malformed('is not at the adapter');
  const t = l.topics;
  if (!Array.isArray(t) || typeof t[0] !== 'string' || lc(t[0]) !== COMPOSER_SET) throw malformed('has another topic0');
  if (typeof t[1] !== 'string' || !/^0x0{24}[0-9a-fA-F]{40}$/.test(t[1])) throw malformed('carries no composer address');
  if (typeof l.data !== 'string' || !/^0x0{63}[01]$/.test(l.data)) throw malformed('carries no word 0 or 1');
  return {
    block: quantity(l.blockNumber, 'a ComposerSet log\'s blockNumber'), index: quantity(l.logIndex, 'a ComposerSet log\'s logIndex'),
    composer: '0x' + t[1].slice(26).toLowerCase(), on: l.data.endsWith('1'),
  };
}

// Replays `ComposerSet` from `from` to the head. Public RPCs cap the block range of a log query, so the range is
// paged and halved on a range error; an RPC that has pruned the history is an ERROR, never a silent empty set.
async function discoverComposers(rpc, adapter, from) {
  const head = Number(quantity(await rpcCall(rpc, 'eth_blockNumber', []), 'the eth_blockNumber answer'));
  // a start above the head (a value from the other chain, a digit too many, or a node behind) would replay nothing
  if (from > head) throw new Error(`composersFromBlock ${from} is above the chain head ${head}: nothing would be replayed`);
  const events = [];
  let page = 5_000_000;
  for (let a = from; a <= head;) {
    const b = Math.min(a + page - 1, head);
    let logs;
    try {
      logs = await rpcCall(rpc, 'eth_getLogs', [{ address: adapter, topics: [COMPOSER_SET], fromBlock: '0x' + a.toString(16), toBlock: '0x' + b.toString(16) }]);
    } catch (e) {
      if (/pruned|history/i.test(e.message)) throw new Error(`history unavailable on this RPC (${e.message}); pass an archive endpoint`);
      if (page <= 2_000) throw e;
      page = Math.floor(page / 4); // "range too large" or "too many results": smaller pages
      continue;
    }
    if (!Array.isArray(logs)) throw new Error('the eth_getLogs answer is not a list (not printed)');
    for (const l of logs) events.push(composerLog(l, adapter));
    a = b + 1;
  }
  events.sort((x, y) => (x.block === y.block ? Number(x.index - y.index) : Number(x.block - y.block)));
  const state = new Map();
  for (const e of events) state.set(e.composer, e.on);
  return [...state].filter(([, on]) => on).map(([a]) => a).sort();
}

// LayerZero's DVN metadata: a body that is not JSON, or JSON that is not an object, is refused without the parser's
// text or the body's; a failed fetch is named by its code.
let dvnMetadata = null;
if (flag('--check-dvn-metadata')) {
  const unreadable = (why) => refuse(`DVN metadata unreadable (${why}); a silent source is not a pass`);
  let res;
  try { res = await fetch('https://metadata.layerzero-api.com/v1/metadata/dvns?environment=testnet'); } catch (e) { unreadable(`could not be fetched (${codeOf(e?.cause)})`); }
  if (!res.ok) unreadable(`HTTP ${res.status}`);
  let text;
  try { text = await res.text(); } catch (e) { unreadable(`its body could not be read (${codeOf(e?.cause ?? e)})`); }
  try { dvnMetadata = JSON.parse(text); } catch { unreadable('not JSON'); }
  if (!dvnMetadata || typeof dvnMetadata !== 'object' || Array.isArray(dvnMetadata)) unreadable('not an object');
}

let bad = 0;
const say = (ok, label) => { console.log(`  ${ok ? 'ok  ' : 'DIFF'}  ${label}`); if (!ok) bad++; };

for (const c of CHAINS) {
  const p = wiring[c.key];
  console.log(`\n== ${c.name} (chain ${p.chainId}), adapter ${p.adapter}`);
  const other = c.key === 'source' ? 'destination' : 'source';
  say(lc(p.remoteAdapter) === lc(wiring[other]?.adapter), `${blockName}.${c.key}.remoteAdapter is ${blockName}.${other}.adapter`);
  // read from the tracker alone, as the line above: printed whatever the endpoint answers
  say(Number.isInteger(p.remoteEid) && p.remoteEid === wiring[other]?.eid, `${blockName}.${c.key}.remoteEid is ${blockName}.${other}.eid`);
  try {
    const adapter = p.adapter;
    const eid = BigInt('0x' + (await ethCall(c.rpc, ENDPOINT, SEL.eid))).toString();
    say(Number(eid) === p.eid, `endpoint.eid() = ${eid}, expected ${p.eid} (witness: this is the right chain)`);

    const owner = addrOf(words(await ethCall(c.rpc, adapter, SEL.owner))[0]);
    const delegate = addrOf(words(await ethCall(c.rpc, ENDPOINT, SEL.delegates + word(adapter)))[0]);
    say(lc(owner) === lc(delegate), 'adapter delegate equals adapter owner');
    // whole bytes, else a failed read ("0x0" included); "0x" or zero bytes only is no code, and an EIP-7702 delegation
    // designator (0xef0100 and exactly 20 bytes, letter case aside) is an EOA that delegates its execution, never a
    // contract; any other answer that starts with 0xef is a failed read: EIP-3541 forbids deploying such code
    const code = await rpcCall(c.rpc, 'eth_getCode', [owner, 'latest']);
    if (typeof code !== 'string' || !HEX_DATA.test(code)) throw new Error('the eth_getCode answer for the owner is not hex data of whole bytes (not printed)');
    const delegated = /^0xef0100[0-9a-f]{40}$/i.test(code);
    if (!delegated && /^0xef/i.test(code)) throw new Error('the eth_getCode answer for the owner starts with 0xef, which no code can (not printed)');
    const ownerIsContract = !delegated && !/^0x(?:00)*$/.test(code);
    const eoa = delegated ? 'an EOA with an EIP-7702 delegation' : 'an EOA';
    if (flag('--require-contract-owner')) say(ownerIsContract, `owner ${owner} is a contract (multisig or timelock)${ownerIsContract ? '' : `: it is ${eoa}`}`);
    else console.log(`  ${ownerIsContract ? 'info' : 'WARN'}  owner ${owner} is ${ownerIsContract ? 'a contract' : `${eoa}: acceptable on a demo, not in production`}`);

    const peer = words(await ethCall(c.rpc, adapter, SEL.peers + num(p.remoteEid)))[0];
    // the whole word: high bytes that are not zero make another peer
    say(peer !== undefined && lc(peer) === word(String(p.remoteAdapter)), `peer(${p.remoteEid}) is the remote adapter`);

    // a bool: exactly the word 0 or 1, else a failed read (any other word must not read as "pinned")
    const defWord = words(await ethCall(c.rpc, ENDPOINT, SEL.isDefaultSendLibrary + word(adapter) + num(p.remoteEid)))[0];
    if (typeof defWord !== 'string' || !/^0{63}[01]$/.test(defWord)) throw new Error('isDefaultSendLibrary() answered no word 0 or 1 (not printed)');
    const isDefSend = defWord.endsWith('1');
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
    // the DVN names are optional (checked above): absent, none is printed
    const names = p.requiredDVNNames;
    for (const [label, lib, optional] of [['send', p.sendLibrary, 255], ['receive', p.receiveLibrary, receiveOptional]]) {
      const u = decodeUln(await ethCall(c.rpc, lib, SEL.getAppUlnConfig + word(adapter) + num(p.remoteEid)));
      const ok = u.confirmations === p.confirmations && u.requiredCount === p.requiredDVNs.length && u.optionalCount === optional
        && u.threshold === 0 && sameList(u.required, p.requiredDVNs) && sameList(u.optional, p.optionalDVNs);
      say(ok, `${label} ULN: ${u.confirmations} confirmations, required DVN ${u.required.join(',')}${names ? ` (${names.join(',')})` : ''}, `
        + (optional === 255 ? 'no optional DVN (explicit)' : `optional DVN count ${u.optionalCount}, expected ${optional} (inherits LayerZero's default)`));
    }

    if (dvnMetadata) {
      const known = dvnMetadata[c.meta]?.dvns ?? {};
      for (const [i, d] of p.requiredDVNs.entries()) {
        const entry = Object.entries(known).find(([a]) => lc(a) === lc(d));
        // an entry that is not an object is refused, as a body that is not an object is: never read as known
        if (entry && (!entry[1] || typeof entry[1] !== 'object' || Array.isArray(entry[1]))) {
          refuse(`DVN metadata unreadable (the entry of ${d} is not an object); a silent source is not a pass`);
        }
        const m = entry?.[1];
        const name = names?.[i] === undefined ? '' : `${names[i]} `;
        // the metadata's own words go through the filter of a server's text
        say(!!m && !m.deprecated && !m.lzReadCompatible,
          `DVN ${name}${d}: ${m ? `${printable(m.canonicalName)} v${printable(m.version)}${m.deprecated ? ', DEPRECATED' : ''}${m.lzReadCompatible ? ', lzReadCompatible (not the message pathway variant)' : ', message variant'}` : 'NOT in the testnet metadata'}`);
      }
    }

    const ex = words(await ethCall(c.rpc, p.sendLibrary, SEL.executorConfigs + word(adapter) + num(p.remoteEid)));
    say(Number(BigInt('0x' + ex[0])) === p.maxMessageSize && lc(addrOf(ex[1])) === lc(p.executor), `executor ${p.executor}, max message ${p.maxMessageSize} bytes`);

    for (const comp of p.composers || []) {
      const reg = BigInt('0x' + words(await ethCall(c.rpc, adapter, SEL.composers + word(comp)))[0]) === 1n;
      say(reg, `composer ${comp} is registered on the adapter`);
    }
    // composersFromBlock is required (checked above): the replay always runs
    const found = await discoverComposers(c.rpc, adapter, p.composersFromBlock);
    const announced = (p.composers || []).map(lc).sort();
    const extra = found.filter((x) => !announced.includes(x));
    const missing = announced.filter((x) => !found.includes(x));
    say(extra.length === 0 && missing.length === 0,
      `registered composers (replayed from block ${p.composersFromBlock}) equal the announced list: ${found.length} registered, ${announced.length} announced${extra.length ? `; registered but NOT announced: ${extra.join(',')}` : ''}${missing.length ? `; announced but NOT registered: ${missing.join(',')}` : ''}`);

    for (const [label, type] of [['SEND', 1], ['SEND_AND_CALL', 2]]) {
      const got = decodeBytes(await ethCall(c.rpc, adapter, SEL.enforcedOptions + num(p.remoteEid) + num(type)));
      say(got === p.enforcedOptions[label], `enforced options ${label}: ${got === '0x' ? 'none' : got}`);
    }
  } catch (e) {
    say(false, `read failed (${e instanceof EndpointError ? e.message : printable(e.message)}); a silent RPC is not a pass`);
  }
}

console.log(bad === 0 ? '\nwiring-check: 0 difference. The pathway is pinned as the tracker says.' : `\nwiring-check: ${bad} difference(s).`);
process.exit(bad === 0 ? 0 : 1);
