// SPDX-License-Identifier: AGPL-3.0
// Witness, with the real tools, of the forge command test-layerzero/run-step.mjs runs for a broadcast, argv for argv
// (R2b-3e item 2; run-step.test.mjs pins that run-step hands its fake forge this argv, whole and in order):
//   forge script <script> --sig <function> --sender <address> --force [Sepolia's --legacy --gas-estimate-multiplier 900]
//     --use <solc> --offline --broadcast --slow
// forge at its absolute path, run under scripts/with-key.mjs, which turns the key into an encrypted keystore (ETH_KEYSTORE,
// ETH_PASSWORD); the RPC in FOUNDRY_ETH_RPC_URL (forge 1.8.5's `forge script` ignores ETH_RPC_URL: with no RPC it
// simulates on an empty state and, with --broadcast, exits 0 having sent nothing), profile lz, an environment of PATH,
// HOME, TMPDIR, FOUNDRY_PROFILE, FOUNDRY_ETH_RPC_URL and SIGNER only; no key, password or URL on its command line.
// The solc handed with --use is found as run-step finds it, where svm installs it under the caller's HOME ($HOME/.svm when
// it exists, else the platform's data folder), and is the one test-layerzero/solc-pin.json records for this platform, by
// its sha256. forge runs with a HOME of its own whose svm folders, and a folder first on its PATH, hold a recording solc:
// where forge would look for a compiler without --use. Each broadcast passes and no recording solc runs: the pinned solc
// is the only compiler forge executes (the artifact names solc 0.8.28 all the same). A throwaway local chain (anvil) runs
// inside the test; the account is a random key funded on it. The witness can say no: the same forge command without
// with-key must not sign; without --use, forge runs the recording solc of its HOME's .svm (measured on the red step, a
// mutant). Last, run-step.mjs must exist and name FOUNDRY_ETH_RPC_URL. A missing tool or a missing pinned solc fails the
// test and says so; it never skips.
// Run: node --test test-layerzero/run-step.forge.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, statSync, accessSync, existsSync, realpathSync, constants,
} from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { Wallet } from 'ethers';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const WITH_KEY = join(RACINE, 'scripts', 'with-key.mjs');
const KEY_NAME = 'WITNESS_SIGNER_PRIVATE_KEY';
const LOCAL_CHAIN_ID = 31337;
const SOLC_VERSION = '0.8.28';
const PLATFORM = `${process.platform}-${process.arch}`;
// the version solc 0.8.28 writes in an artifact's metadata (the longVersion of its official list)
const SOLC_LONG_VERSION = '0.8.28+commit.7893614a';
// the platform's data folder svm installs in when HOME holds no .svm (as run-step reads it)
const SVM_DATA = { darwin: ['Library', 'Application Support', 'svm'], linux: ['.local', 'share', 'svm'] }[process.platform];

/** A tool on PATH, or in Foundry's own folder; null when absent. */
function tool(name) {
  for (const d of [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.foundry', 'bin')]) {
    if (!d) continue;
    const p = join(d, name);
    try { accessSync(p, constants.X_OK); if (statSync(p).isFile()) return p; } catch { /* next folder */ }
  }
  return null;
}

/** The solc run-step hands forge: under `home` where svm installs it, its sha256 the one test-layerzero/solc-pin.json
 *  records for this platform. Its physical path. */
function pinnedSolc(home) {
  const record = JSON.parse(readFileSync(join(RACINE, 'test-layerzero', 'solc-pin.json'), 'utf8')).solc?.[PLATFORM];
  assert.ok(record?.version === SOLC_VERSION && /^[0-9a-f]{64}$/.test(record?.sha256 ?? ''), `test-layerzero/solc-pin.json records no solc ${SOLC_VERSION} for ${PLATFORM}`);
  const svm = existsSync(join(home, '.svm')) ? join(home, '.svm') : SVM_DATA && join(home, ...SVM_DATA);
  const file = svm && join(svm, SOLC_VERSION, `solc-${SOLC_VERSION}`);
  assert.ok(file && existsSync(file), `solc ${SOLC_VERSION} is not where svm installs it under HOME: install it (a forge build of profile lz does); this witness never skips`);
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
  assert.equal(digest, record.sha256, `the solc ${SOLC_VERSION} under HOME does not have the sha256 test-layerzero/solc-pin.json records for ${PLATFORM}`);
  return realpathSync.native(file);
}

/** forge's argv as run-step builds it for a broadcast (test-layerzero/run-step.mjs, step 4 and 5 of its header). */
function runStepArgv(script, sig, sender, solc, sepolia) {
  return ['script', script, '--sig', sig, '--sender', sender, '--force',
    ...(sepolia ? ['--legacy', '--gas-estimate-multiplier', '900'] : []), '--use', solc, '--offline', '--broadcast', '--slow'];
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

/** A recording solc at `p`: if anything runs it, it appends its path to `log` and fails. It must never run. */
function recordingSolc(p, log) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `#!/bin/sh\n# a recording solc of the run-step forge witness: it must never run\nprintf '%s\\n' "$0" >> '${log}'\nexit 1\n`);
  chmodSync(p, 0o755);
}

test('forge, run as run-step runs it for a broadcast (its argv whole, --use <the pinned solc> --offline included, under with-key), signs with the keystore, tx.from is the key\'s address, and runs no other solc than the pinned one', async (t) => {
  const forgeFound = tool('forge');
  const anvil = tool('anvil');
  assert.ok(forgeFound, 'forge is missing (neither on PATH nor in ~/.foundry/bin): install Foundry; this witness never skips');
  assert.ok(anvil, 'anvil is missing (neither on PATH nor in ~/.foundry/bin): install Foundry; this witness never skips');
  // run-step runs forge at its physical path, and hands it the solc it found under the caller's HOME
  const forge = realpathSync.native(forgeFound);
  const solc = pinnedSolc(process.env.HOME ?? homedir());

  const base = mkdtempSync(join(tmpdir(), 'run-step-forge-'));
  chmodSync(base, 0o700);
  const project = join(base, 'project');
  const keys = join(base, 'keys');
  const forgeHome = join(base, 'home');
  const firstOnPath = join(base, 'first-on-path');
  for (const d of [project, join(project, 'src'), join(project, 'script'), keys, forgeHome, firstOnPath]) { mkdirSync(d); chmodSync(d, 0o700); }
  writeFileSync(join(project, 'foundry.toml'), FOUNDRY_TOML);
  writeFileSync(join(project, 'src', 'Box.sol'), BOX);
  writeFileSync(join(project, 'script', 'Witness.s.sol'), SCRIPT);

  // where forge would look for a compiler without --use: its HOME's svm folders (the version profile lz names, and a
  // newer one), and a solc first on its PATH
  const solcLog = join(base, 'recording-solc.log');
  const recorders = [
    join(forgeHome, '.svm', SOLC_VERSION, `solc-${SOLC_VERSION}`),
    join(forgeHome, '.svm', '0.8.30', 'solc-0.8.30'),
    ...(SVM_DATA ? [join(forgeHome, ...SVM_DATA, SOLC_VERSION, `solc-${SOLC_VERSION}`)] : []),
    join(firstOnPath, 'solc'),
  ];
  for (const p of recorders) recordingSolc(p, solcLog);
  const solcRuns = () => (existsSync(solcLog) ? readFileSync(solcLog, 'utf8').split('\n').filter(Boolean) : []);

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

    // forge's environment as run-step hands it: PATH and HOME, TMPDIR at its physical path, the profile, the RPC, SIGNER
    const env = {
      PATH: `${firstOnPath}${delimiter}${process.env.PATH ?? ''}`,
      HOME: forgeHome,
      TMPDIR: realpathSync.native(tmpdir()),
      FOUNDRY_PROFILE: 'lz',
      FOUNDRY_ETH_RPC_URL: url,
      SIGNER: signer.address,
    };
    // every transaction of every block, read on the chain (never in forge's broadcast file)
    const transactions = async () => {
      const head = Number.parseInt(await rpc(url, 'eth_blockNumber'), 16);
      const txs = [];
      for (let n = 0; n <= head; n++) txs.push(...(await rpc(url, 'eth_getBlockByNumber', ['0x' + n.toString(16), true])).transactions);
      return txs;
    };

    for (const [what, sepolia] of [["with Sepolia's --legacy --gas-estimate-multiplier 900", true], ['with no chain flag (Arbitrum\'s)', false]]) {
      await t.test(`the broadcast ${what}`, async () => {
        const before = (await transactions()).length;
        const argv = runStepArgv('script/Witness.s.sol:Witness', 'run()', signer.address, solc, sepolia);
        const r = await run(process.execPath, [WITH_KEY, '--key-file', keyFile, '--key', KEY_NAME, '--', forge, ...argv], { cwd: project, env });
        const out = r.out + r.err;
        for (const k of fragments) assert.ok(!out.toLowerCase().includes(k), 'a key fragment in the output');
        // forge says this when it has no RPC: it then simulates on an empty local state and, with --broadcast, exits 0
        // having sent nothing
        assert.ok(!/pass a RPC URL/i.test(out), `forge did not reach the chain through FOUNDRY_ETH_RPC_URL (it ran with no RPC and sent nothing):\n${tail(out)}`);
        assert.deepEqual(solcRuns(), [], `forge ran a solc other than the pinned one it was handed with --use:\n${solcRuns().join('\n')}`);
        assert.equal(r.status, 0, `with-key and forge did not broadcast with run-step's argv (exit ${r.status}):\n${tail(out)}`);
        const txs = (await transactions()).slice(before);
        assert.equal(txs.length, 1, `expected one new transaction on the local chain, found ${txs.length}:\n${tail(out)}`);
        assert.equal(txs[0].from.toLowerCase(), signer.address.toLowerCase(), 'tx.from is not the address of the key in the key file');
        assert.equal(txs[0].to, null, 'the transaction is not the creation the script makes');
        const receipt = await rpc(url, 'eth_getTransactionReceipt', [txs[0].hash]);
        assert.equal(receipt.status, '0x1', 'the creation reverted');
        assert.notEqual(await rpc(url, 'eth_getCode', [receipt.contractAddress, 'latest']), '0x', 'no code at the created address');
        const artifact = JSON.parse(readFileSync(join(project, 'out-lz', 'Box.sol', 'Box.json'), 'utf8'));
        const metadata = typeof artifact.metadata === 'string' ? JSON.parse(artifact.metadata) : artifact.metadata;
        assert.equal(metadata?.compiler?.version, SOLC_LONG_VERSION, `the artifact was not compiled by solc ${SOLC_LONG_VERSION}`);
      });
    }

    // negative control, on the same chain: the same argv without with-key gives forge no key, and it must not sign
    await t.test('control: the same argv without with-key does not sign', async () => {
      const before = (await transactions()).length;
      const bare = await run(forge, runStepArgv('script/Witness.s.sol:Witness', 'run()', signer.address, solc, false), { cwd: project, env });
      assert.notEqual(bare.status, 0, `forge broadcast with no keystore and exited 0:\n${tail(bare.out + bare.err)}`);
      assert.equal((await transactions()).length, before, 'a transaction left the chain without with-key');
      assert.deepEqual(solcRuns(), [], 'forge ran a solc other than the pinned one');
    });

    // the runner this witness stands for hands forge its RPC the same way
    const runStep = join(RACINE, 'test-layerzero', 'run-step.mjs');
    assert.ok(existsSync(runStep), 'test-layerzero/run-step.mjs is absent: the mechanism above has no runner yet');
    assert.ok(readFileSync(runStep, 'utf8').includes('FOUNDRY_ETH_RPC_URL'), 'run-step.mjs does not hand forge its RPC in FOUNDRY_ETH_RPC_URL');
  } finally {
    chain.kill('SIGTERM');
    rmSync(base, { recursive: true, force: true });
  }
});
