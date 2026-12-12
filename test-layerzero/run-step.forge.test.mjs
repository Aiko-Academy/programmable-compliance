// SPDX-License-Identifier: MIT
// Witness, with the real tools, of the way test-layerzero/run-step.mjs hands a key to forge for a broadcast:
// scripts/with-key.mjs turns the key into an encrypted keystore, and forge signs with ETH_KEYSTORE and ETH_PASSWORD
// from its environment, the RPC in FOUNDRY_ETH_RPC_URL (forge 1.8.5's `forge script` ignores ETH_RPC_URL: with no
// RPC it simulates on an empty state and, with --broadcast, exits 0 having sent nothing), the sender in --sender,
// profile lz; no key, password or URL on its command line. A throwaway local chain (anvil) runs inside the test, and
// the key is random. The witness can say no: the same forge command without with-key must not sign. Last,
// run-step.mjs must exist and name that variable. A missing tool fails the test and says so; it never skips.
// Run: node --test test-layerzero/run-step.forge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, statSync, accessSync, existsSync, constants } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Wallet } from 'ethers';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const WITH_KEY = join(RACINE, 'scripts', 'with-key.mjs');
const KEY_NAME = 'WITNESS_SIGNER_PRIVATE_KEY';
const LOCAL_CHAIN_ID = 31337;

/** A tool on PATH, or in Foundry's own folder; null when absent. */
function tool(name) {
  for (const d of [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.foundry', 'bin')]) {
    if (!d) continue;
    const p = join(d, name);
    try { accessSync(p, constants.X_OK); if (statSync(p).isFile()) return p; } catch { /* next folder */ }
  }
  return null;
}

function freePort() {
  return new Promise((ok, ko) => {
    const s = createServer();
    s.on('error', ko);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

async function rpc(url, method, params = []) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10000) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

function run(cmd, args, { cwd, env, timeout = 180000 }) {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { cwd, env });
    let out = '', err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('error', (e) => { clearTimeout(timer); ok({ status: 127, out, err: err + e.message }); });
    p.on('close', (status) => { clearTimeout(timer); ok({ status, out, err }); });
  });
}

const tail = (s) => s.trim().split('\n').slice(-12).join('\n');

const FOUNDRY_TOML = `[profile.default]
src = "src"
script = "script"
out = "out"
cache_path = "cache"
libs = []
solc_version = "0.8.28"
offline = true

[profile.lz]
src = "src"
script = "script"
out = "out-lz"
cache_path = "cache-lz"
libs = []
solc_version = "0.8.28"
offline = true
`;

const BOX = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

contract Box {
    uint256 public value = 7;
}
`;

const SCRIPT = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Box} from "../src/Box.sol";

interface Vm {
    function startBroadcast() external;
    function stopBroadcast() external;
}

contract Witness {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external {
        VM.startBroadcast();
        new Box();
        VM.stopBroadcast();
    }
}
`;

test('forge signs a broadcast with the keystore with-key hands it through ETH_KEYSTORE and ETH_PASSWORD, and tx.from is the key\'s address', async () => {
  const forge = tool('forge');
  const anvil = tool('anvil');
  assert.ok(forge, 'forge is missing (neither on PATH nor in ~/.foundry/bin): install Foundry; this witness never skips');
  assert.ok(anvil, 'anvil is missing (neither on PATH nor in ~/.foundry/bin): install Foundry; this witness never skips');

  const base = mkdtempSync(join(tmpdir(), 'run-step-forge-'));
  chmodSync(base, 0o700);
  const project = join(base, 'project');
  const keys = join(base, 'keys');
  for (const d of [project, join(project, 'src'), join(project, 'script'), keys]) { mkdirSync(d); chmodSync(d, 0o700); }
  writeFileSync(join(project, 'foundry.toml'), FOUNDRY_TOML);
  writeFileSync(join(project, 'src', 'Box.sol'), BOX);
  writeFileSync(join(project, 'script', 'Witness.s.sol'), SCRIPT);

  const signer = Wallet.createRandom();
  const fragments = [signer.privateKey.slice(2, 18), signer.privateKey.slice(26, 42), signer.privateKey.slice(50)].map((s) => s.toLowerCase());
  const keyFile = join(keys, 'signer.env');
  writeFileSync(keyFile, `${KEY_NAME}=${signer.privateKey}\n`);
  chmodSync(keyFile, 0o600);

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const chain = spawn(anvil, ['--port', String(port), '--chain-id', String(LOCAL_CHAIN_ID)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let chainLog = '';
  chain.stdout.on('data', (c) => { chainLog += c; });
  chain.stderr.on('data', (c) => { chainLog += c; });
  let chainExit = null;
  chain.on('exit', (c) => { chainExit = c; });
  try {
    let ready = false;
    for (let i = 0; i < 100 && !ready && chainExit === null; i++) {
      try { ready = Number.parseInt(await rpc(url, 'eth_chainId'), 16) === LOCAL_CHAIN_ID; } catch { await new Promise((r) => setTimeout(r, 200)); }
    }
    assert.ok(ready, `the local chain did not start on ${url}:\n${tail(chainLog)}`);
    await rpc(url, 'anvil_setBalance', [signer.address, '0x56BC75E2D63100000']);

    // forge as run-step spawns it: argv without key, password or URL; the RPC and the profile in the environment
    const env = {
      PATH: `${dirname(forge)}${delimiter}${process.env.PATH ?? ''}`,
      HOME: process.env.HOME ?? homedir(),
      ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
      FOUNDRY_ETH_RPC_URL: url,
      FOUNDRY_PROFILE: 'lz',
    };
    const forgeArgs = ['script', 'script/Witness.s.sol:Witness', '--broadcast', '--slow', '--sender', signer.address];
    // every transaction of every block, read on the chain (never in forge's broadcast file)
    const transactions = async () => {
      const head = Number.parseInt(await rpc(url, 'eth_blockNumber'), 16);
      const txs = [];
      for (let n = 0; n <= head; n++) txs.push(...(await rpc(url, 'eth_getBlockByNumber', ['0x' + n.toString(16), true])).transactions);
      return txs;
    };

    const r = await run(process.execPath, [WITH_KEY, '--key-file', keyFile, '--key', KEY_NAME, '--', 'forge', ...forgeArgs], { cwd: project, env });
    const out = r.out + r.err;
    for (const k of fragments) assert.ok(!out.toLowerCase().includes(k), 'a key fragment in the output');
    // forge says this when it has no RPC: it then simulates on an empty local state and, with --broadcast, exits 0
    // having sent nothing
    assert.ok(!/pass a RPC URL/i.test(out), `forge did not reach the chain through FOUNDRY_ETH_RPC_URL (it ran with no RPC and sent nothing):\n${tail(out)}`);
    assert.equal(r.status, 0, `with-key and forge did not broadcast (exit ${r.status}):\n${tail(out)}`);
    const txs = await transactions();
    assert.equal(txs.length, 1, `expected one transaction on the local chain, found ${txs.length}:\n${tail(out)}`);
    assert.equal(txs[0].from.toLowerCase(), signer.address.toLowerCase(), 'tx.from is not the address of the key in the key file');
    assert.equal(txs[0].to, null, 'the transaction is not the creation the script makes');
    const receipt = await rpc(url, 'eth_getTransactionReceipt', [txs[0].hash]);
    assert.equal(receipt.status, '0x1', 'the creation reverted');
    assert.notEqual(await rpc(url, 'eth_getCode', [receipt.contractAddress, 'latest']), '0x', 'no code at the created address');

    // negative control, on the same chain: without with-key, forge has no key and must not sign
    const bare = await run(forge, forgeArgs, { cwd: project, env });
    assert.notEqual(bare.status, 0, `forge broadcast with no keystore and exited 0:\n${tail(bare.out + bare.err)}`);
    assert.equal((await transactions()).length, 1, 'a transaction left the chain without with-key');

    // the runner this witness stands for hands forge its RPC the same way
    const runStep = join(RACINE, 'test-layerzero', 'run-step.mjs');
    assert.ok(existsSync(runStep), 'test-layerzero/run-step.mjs is absent: the mechanism above has no runner yet');
    assert.ok(readFileSync(runStep, 'utf8').includes('FOUNDRY_ETH_RPC_URL'), 'run-step.mjs does not hand forge its RPC in FOUNDRY_ETH_RPC_URL');
  } finally {
    chain.kill('SIGTERM');
    rmSync(base, { recursive: true, force: true });
  }
});
