// SPDX-License-Identifier: AGPL-3.0
// Witnesses of the corridor runners' transaction tools (txutil.mjs), with no network and no real key: the provider is a
// stub that rejects or answers from memory, the broadcast goes to a stubbed fetch, a throwaway key signs. They pin the
// names the runners import (the launcher's dynamic import included, read from its git index blob), the caller's
// label at the start of every error, and the data kept as spelled (REVERTED, unknown chain, read, unreadable).
// Run: node --test examples/corridor-fx/txutil.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Interface, Transaction, Wallet, keccak256 } from 'ethers';
import * as txutil from './txutil.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const LAUNCHER = 'examples/corridor-fx/live-pass-launcher.mjs';
// The exports and their kind: the runners and the launcher import these names.
const EXPORTS = { CHAINS: 'object', rpcUrls: 'function', providerFor: 'function', withRetries: 'function', sendTx: 'function', callTx: 'function' };
const TO = '0x50ac4aa1a067dfb22f56f61e04ac048d6ea1f2de';
const SEPOLIA_PUBLIC = ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.gateway.tenderly.co'];
const ARBITRUM_PUBLIC = ['https://sepolia-rollup.arbitrum.io/rpc', 'https://arbitrum-sepolia-rpc.publicnode.com'];

/** The export `name` of txutil.mjs, looked up at run time: a missing name fails this assertion, not the module link. */
function exported(name) {
  const value = txutil[name];
  assert.ok(typeof value === EXPORTS[name] && value !== null, `txutil.mjs exports ${name} (${EXPORTS[name]})`);
  return value;
}

/** A signer as the runners hold one (address, provider, populate, sign), all in memory. `pending` and `latest` are the
 *  nonces the provider answers, a function in their place rejects; `receipt(hash)` answers each receipt read. `seen`
 *  records what reached the signer: the transaction to populate, the signed bytes, the hash whose receipt was read. */
function stubSigner({ pending = 7, latest = 6, receipt = async () => null } = {}) {
  const wallet = Wallet.createRandom();
  const seen = { populated: null, raw: null, receiptFor: [] };
  const count = (v) => (typeof v === 'function' ? v() : v);
  const signer = {
    address: wallet.address,
    provider: {
      getTransactionCount: async (address, tag) => {
        assert.equal(address, wallet.address, 'the nonce is read for the signer');
        return count(tag === 'pending' ? pending : latest);
      },
      getTransactionReceipt: async (hash) => { seen.receiptFor.push(hash); return receipt(hash); },
    },
    populateTransaction: async (t) => { seen.populated = t; return { ...t, from: wallet.address, gasPrice: 1n }; },
    signTransaction: async (t) => { seen.raw = await wallet.signTransaction(t); return seen.raw; },
  };
  return { signer, seen };
}
const refuse = (message) => () => Promise.reject(Object.assign(new Error(message), { code: 'NETWORK_ERROR' }));

/** Runs `fn(calls)` with fetch answering `answer(url, body)` (the JSON-RPC body parsed) and without the variables that
 *  add RPC URLs or move the gas floor, so the broadcast list is the public one and nothing leaves the machine. */
async function offline(answer, fn) {
  const saved = { fetch: globalThis.fetch };
  const names = ['SEPOLIA_RPC_URL', 'SEPOLIA_RPC_FALLBACKS', 'ARBITRUM_SEPOLIA_RPC_URL', 'ARBITRUM_SEPOLIA_RPC_FALLBACKS', 'PC_MIN_GAS_PRICE_WEI'];
  for (const n of names) { saved[n] = process.env[n]; delete process.env[n]; }
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body });
    return { json: async () => answer(String(url), body) };
  };
  try { return await fn(calls); } finally {
    globalThis.fetch = saved.fetch;
    for (const n of names) { if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; }
  }
}

/** `promise` settled (its value, or its error), or `late` after `ms`; the timer never outlives the race. */
async function within(ms, promise, late) {
  let timer;
  const clock = new Promise((resolve) => { timer = setTimeout(() => resolve(late), ms); });
  try { return await Promise.race([promise.then((v) => v, (e) => e), clock]); } finally { clearTimeout(timer); }
}

/** The text of the tracked file `rel` (from the repository root) as the git index holds it: the root from
 *  `git rev-parse --show-toplevel` run in this file's folder, the entry from `git ls-files -s -z`, the bytes by id through
 *  `git cat-file --batch`. null for a link, a submodule or a blob holding a NUL byte; an unreadable entry fails, naming
 *  the index it was listed in. */
function indexText(rel) {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: HERE, encoding: 'utf8' });
  assert.equal(top.status, 0, `git rev-parse --show-toplevel fails in ${HERE}: ${top.stderr}`);
  const root = top.stdout.trim();
  const ls = spawnSync('git', ['-C', root, 'ls-files', '-s', '-z'], { maxBuffer: 1 << 28 });
  assert.equal(ls.status, 0, `git ls-files -s -z fails in ${root}: ${ls.stderr}`);
  const entry = ls.stdout.toString('utf8').split('\0').map((e) => /^(\d{6}) ([0-9a-f]+) (\d)\t(.*)$/s.exec(e)).find((m) => m && m[4] === rel);
  assert.ok(entry, `the index of ${root} lists no ${rel}`);
  const [, mode, id] = entry;
  if (mode === '120000' || mode === '160000') return null;
  const cat = spawnSync('git', ['-C', root, 'cat-file', '--batch'], { input: `${id}\n`, maxBuffer: 1 << 28 });
  const nl = cat.stdout ? cat.stdout.indexOf(10) : -1;
  const head = nl < 0 ? '' : cat.stdout.subarray(0, nl).toString('latin1');
  const m = /^([0-9a-f]+) blob (\d+)$/.exec(head);
  assert.ok(cat.status === 0 && m && m[1] === id && cat.stdout.length >= nl + 1 + Number(m[2]),
    `git cat-file --batch cannot read ${rel} (${id}), listed in the index of ${root}: ${head || cat.stderr}`);
  const bytes = cat.stdout.subarray(nl + 1, nl + 1 + Number(m[2]));
  return bytes.includes(0) ? null : bytes.toString('utf8');
}

test('the runners import these names from txutil.mjs', () => {
  const missing = Object.entries(EXPORTS).filter(([n, kind]) => typeof txutil[n] !== kind || txutil[n] === null).map(([n]) => n);
  assert.deepEqual(missing, [], `txutil.mjs lacks ${missing.join(', ')}`);
});

test('CHAINS: the two corridor chains, their chain ids, environment variable names and public fallbacks', () => {
  assert.deepEqual(exported('CHAINS'), {
    sepolia: { chainId: 11155111, envUrl: 'SEPOLIA_RPC_URL', envFallbacks: 'SEPOLIA_RPC_FALLBACKS', legacy: true, fallbacks: SEPOLIA_PUBLIC },
    arbitrum: { chainId: 421614, envUrl: 'ARBITRUM_SEPOLIA_RPC_URL', envFallbacks: 'ARBITRUM_SEPOLIA_RPC_FALLBACKS', legacy: false, fallbacks: ARBITRUM_PUBLIC },
  });
});

test('rpcUrls: the environment URL first, then the environment fallbacks, then the public ones, trimmed, no duplicate, no blank', () => {
  const rpcUrls = exported('rpcUrls');
  const env = { SEPOLIA_RPC_URL: ' https://a.example ', SEPOLIA_RPC_FALLBACKS: 'https://b.example,, https://a.example ,https://sepolia.gateway.tenderly.co' };
  assert.deepEqual(rpcUrls('sepolia', env), ['https://a.example', 'https://b.example', 'https://sepolia.gateway.tenderly.co', 'https://ethereum-sepolia-rpc.publicnode.com']);
  assert.deepEqual(rpcUrls('arbitrum', {}), ARBITRUM_PUBLIC, 'an empty environment leaves the public fallbacks');
  assert.deepEqual(rpcUrls('arbitrum', { ARBITRUM_SEPOLIA_RPC_URL: '', ARBITRUM_SEPOLIA_RPC_FALLBACKS: ' , ' }), ARBITRUM_PUBLIC, 'blank values add nothing');
});

test('an unknown chain is refused with the phrase kept as spelled, by rpcUrls and providerFor alike', () => {
  const rpcUrls = exported('rpcUrls');
  const providerFor = exported('providerFor');
  assert.throws(() => rpcUrls('base', {}), { message: 'unknown chain : base' });
  assert.throws(() => rpcUrls('', {}), { message: 'unknown chain : ' });
  assert.throws(() => providerFor('arbitrum-sepolia', {}), { message: 'unknown chain : arbitrum-sepolia' });
});

test('providerFor: a provider pinned to the chain id of the chain asked, set up without a network call', async () => {
  const providerFor = exported('providerFor');
  for (const [chain, id, env] of [['sepolia', 11155111n, { SEPOLIA_RPC_URL: 'http://127.0.0.1:9' }], ['arbitrum', 421614n, {}]]) {
    const p = providerFor(chain, env);
    try { assert.equal((await within(5000, p.getNetwork(), 'no network after 5 s')).chainId, id, chain); } finally { p.destroy(); }
  }
});

test('withRetries: tries the read as many times as asked, then fails with the caller\'s label first', async () => {
  const withRetries = exported('withRetries');
  let calls = 0;
  const failing = async () => { calls++; throw new Error('block not found'); };
  const e = await within(5000, withRetries(failing, { tries: 3, pauseMs: 1, label: 'pivot pool' }), 'still retrying after 5 s');
  assert.ok(e instanceof Error, `withRetries gives up: ${e}`);
  assert.equal(e.message, 'pivot pool : failed after 3 tries (block not found)');
  assert.equal(calls, 3, 'tries is honoured');
});

test('withRetries: without a label the error starts with « read »', async () => {
  const withRetries = exported('withRetries');
  await assert.rejects(withRetries(async () => { throw new Error('block not found'); }, { tries: 1, pauseMs: 1 }), { message: 'read : failed after 1 tries (block not found)' });
});

test('withRetries: an ethers error is told by its short message, an oversized one cut at 160 characters', async () => {
  const withRetries = exported('withRetries');
  const ethersError = Object.assign(new Error('could not coalesce error (error={ "code": -32000 }, code=UNKNOWN_ERROR, version=6.17.0)'), { shortMessage: 'could not coalesce error' });
  await assert.rejects(withRetries(async () => { throw ethersError; }, { tries: 1, pauseMs: 1, label: 'balance read' }), { message: 'balance read : failed after 1 tries (could not coalesce error)' });
  await assert.rejects(withRetries(async () => { throw new Error('x'.repeat(500)); }, { tries: 1, pauseMs: 1, label: 'balance read' }), { message: `balance read : failed after 1 tries (${'x'.repeat(160)})` });
});

test('withRetries: a read that fails once then answers returns the answer', async () => {
  const withRetries = exported('withRetries');
  let calls = 0;
  assert.equal(await withRetries(async () => { calls++; if (calls === 1) throw new Error('block not found'); return 42n; }, { tries: 3, pauseMs: 1, label: 'pivot pool' }), 42n);
  assert.equal(calls, 2);
});

test('sendTx: a provider that rejects fails with the caller\'s label first, nonce and chain unreadable', async () => {
  const sendTx = exported('sendTx');
  const { signer } = stubSigner({ pending: refuse('connect ECONNREFUSED 127.0.0.1:8545'), latest: refuse('connect ECONNREFUSED 127.0.0.1:8545') });
  await assert.rejects(sendTx(signer, 'sepolia', { to: TO }, { label: 'wrap approve' }),
    { message: 'wrap approve : connect ECONNREFUSED 127.0.0.1:8545 [nonce unreadable, chain unreadable]' });
});

test('sendTx: without a label the error starts with « transaction »', async () => {
  const sendTx = exported('sendTx');
  const { signer } = stubSigner({ pending: refuse('socket hang up'), latest: refuse('socket hang up') });
  await assert.rejects(sendTx(signer, 'arbitrum', { to: TO }), { message: 'transaction : socket hang up [nonce unreadable, chain unreadable]' });
});

test('callTx: the method name is the label, an explicit label wins', async () => {
  const callTx = exported('callTx');
  const contract = { target: TO, interface: new Interface(['function approve(address spender, uint256 amount) returns (bool)']) };
  const { signer } = stubSigner({ pending: refuse('socket hang up'), latest: refuse('socket hang up') });
  await assert.rejects(callTx(signer, 'arbitrum', contract, 'approve', [TO, 1n]), { message: 'approve : socket hang up [nonce unreadable, chain unreadable]' });
  await assert.rejects(callTx(signer, 'arbitrum', contract, 'approve', [TO, 1n], { label: 'approve wSGDX' }), { message: 'approve wSGDX : socket hang up [nonce unreadable, chain unreadable]' });
});

test('sendTx: an « already known » answer reads the receipt of the signed bytes, and a failed receipt says REVERTED after the label', async () => {
  const sendTx = exported('sendTx');
  const { signer, seen } = stubSigner({ receipt: async () => ({ status: 0 }) });
  await offline(() => ({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'already known' } }), async (calls) => {
    const e = await within(10000, sendTx(signer, 'sepolia', { to: TO, data: '0x1234' }, { label: 'conditioned send', gasLimit: 123456n }), 'no answer after 10 s');
    assert.ok(seen.raw, 'the transaction was signed');
    const hash = keccak256(seen.raw);
    assert.ok(e instanceof Error, `sendTx fails on a reverted receipt: ${e}`);
    assert.equal(e.message, `conditioned send : transaction ${hash} REVERTED`);
    assert.deepEqual(seen.receiptFor, [hash], 'the receipt read is the one of the signed transaction');
    assert.deepEqual(seen.populated, { to: TO, data: '0x1234', gasLimit: 123456n, chainId: 11155111, type: 0, nonce: 7 }, 'gasLimit option, chain id, legacy type and pending nonce');
    assert.deepEqual(calls.map((c) => c.url), SEPOLIA_PUBLIC, 'the signed bytes go to every RPC of the list');
    for (const c of calls) assert.deepEqual([c.body.method, c.body.params], ['eth_sendRawTransaction', [seen.raw]]);
    assert.equal(Transaction.from(seen.raw).gasPrice, 10_000_000n, 'the Sepolia gas price floor (0.01 gwei) when the RPC quotes below it');
  });
});

test('sendTx: no RPC accepts and none says why: « empty response » per host, then nonce and chain', async () => {
  const sendTx = exported('sendTx');
  const { signer } = stubSigner();
  await offline(() => ({ jsonrpc: '2.0', id: 1 }), async () => {
    await assert.rejects(sendTx(signer, 'sepolia', { to: TO }, { label: 'fund beneficiary' }), {
      message: 'fund beneficiary : no RPC accepts the broadcast (ethereum-sepolia-rpc.publicnode.com : empty response | sepolia.gateway.tenderly.co : empty response) [nonce 7, chain 6]',
    });
  });
});

test('sendTx: an accepted transaction returns its receipt, read by the hash the RPC gave', async () => {
  const sendTx = exported('sendTx');
  const accepted = `0x${'5a'.repeat(32)}`;
  const receipt = { status: 1, hash: accepted, blockNumber: 42 };
  const { signer, seen } = stubSigner({ receipt: async () => receipt });
  await offline((url) => (url === SEPOLIA_PUBLIC[0] ? { jsonrpc: '2.0', id: 1, result: accepted } : { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'nonce too low' } }), async () => {
    assert.equal(await within(10000, sendTx(signer, 'sepolia', { to: TO }, { label: 'lock' }), 'no answer after 10 s'), receipt);
    assert.deepEqual(seen.receiptFor, [accepted]);
  });
});

test('sendTx: timeoutMs bounds the wait for the receipt, and the TIMEOUT error starts with the label', async () => {
  const sendTx = exported('sendTx');
  const accepted = `0x${'5a'.repeat(32)}`;
  let over = false;
  const { signer } = stubSigner({ receipt: async () => (over ? { status: 1 } : null) });
  await offline(() => ({ jsonrpc: '2.0', id: 1, result: accepted }), async () => {
    const e = await within(8000, sendTx(signer, 'sepolia', { to: TO }, { label: 'deliver', timeoutMs: 50 }), 'still waiting for a receipt after 8 s');
    over = true; // a sender that ignored timeoutMs stops at its next receipt read
    assert.ok(e instanceof Error, `sendTx gives up after timeoutMs: ${e}`);
    assert.equal(e.message, `deliver : TIMEOUT (50 ms) : transaction ${accepted} broadcast (nonce 7), no receipt`);
  });
});

test('every name the launcher destructures from its dynamic import of txutil.mjs is an export of txutil.mjs', () => {
  const text = indexText(LAUNCHER);
  assert.ok(text !== null, `${LAUNCHER} is a tracked text file`);
  const lines = text.split('\n').filter((l) => /\bimport\(/.test(l) && /txutil\.mjs/.test(l));
  assert.ok(lines.length >= 1, `${LAUNCHER} imports txutil.mjs dynamically`);
  const names = [];
  for (const l of lines) {
    const m = /const\s*\{([^}]*)\}\s*=\s*await\s+import\(/.exec(l);
    assert.ok(m, `the launcher destructures its dynamic import of txutil.mjs on one line: ${l.trim()}`);
    names.push(...m[1].split(',').map((s) => s.trim().split(/\s*:\s*/)[0]).filter(Boolean));
  }
  assert.ok(names.length >= 2, `the launcher reads at least the RPC list and the chain table: ${names.join(', ')}`);
  const missing = names.filter((n) => !(n in txutil));
  assert.deepEqual(missing, [], `the launcher destructures names txutil.mjs does not export: ${missing.join(', ')}`);
});
