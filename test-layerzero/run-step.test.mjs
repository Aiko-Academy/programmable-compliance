// SPDX-License-Identifier: MIT
// Witness of test-layerzero/run-step.mjs, the key-safe runner: the only way a redeploy step reaches forge (trust rule F,
// plan R2-b, unit R2b-3). Everything it talks to is made by the test:
//   - the tree is a temporary git repository holding a copy of this worktree's files (tracked, and untracked but not
//     ignored, as they are on disk), with an origin, a pin file and a pinned third-party dependency of its own;
//   - forge is a fake, first on PATH, that records its argv, the NAMES of its environment, a few non-secret values
//     (FOUNDRY_PROFILE, MODEL_WRAP, SIGNER, ETH_FROM, POSE_NAME, and the paths TMPDIR and ETH_KEYSTORE), a digest of
//     FOUNDRY_ETH_RPC_URL (the variable forge 1.8.5 reads the RPC from: `forge script` ignores ETH_RPC_URL) and the
//     address field of the keystore it was handed; it exits with a code the test chooses;
//   - the chains are two stub JSON-RPC servers (no network), whose URL carries a key in its path, as a keyed provider's
//     does: no output may show it;
//   - the key is random, in a key file of mode 600; the caller's environment carries decoys (a key under a key-like
//     name, FOUNDRY_ settings, an RPC of its own, a stale MODEL_WRAP and SIGNER) that must not reach forge.
// The pin file fixture (test-layerzero/deployments-leg/redeploy-neutral-tag.json) has the shape R2b-1 writes:
//   { generation, pinned_at, source_commit, predecessor: {<chain id>: {NAME: address}}, successor: {<chain id>:
//     {NAME: null | address}} }, NAME as corridor-env names it (WRAP_SRC, WRAP_SGD, ...), each predecessor copied from
//   the private tracker. run-step reads that file itself to build a step's environment.
// Steps used: src-wrap (Sepolia) and dest-wrap-sgd (Arbitrum), both one CREATE that needs no discovered value.
// Round 2 (reviews of round 1, findings F1 to F12): a .env in the tree and a global foundry.toml refused; forge's and
// with-key's environment an allowlist; the simulation bound to the recorded files, the step environment and the RPC
// host; a relative ENV_FILE read from the caller's folder; TMPDIR's physical path; the tree and the pin under rule F;
// forge resolved once; http only on loopback; a run token against a forged footer; git without fsmonitor and without
// hidden index flags; refusals that come before a key proven to leave with-key unrun.
// Run: node --test test-layerzero/run-step.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync, statSync, lstatSync,
  readdirSync, copyFileSync, symlinkSync, readlinkSync, realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { Wallet, getAddress } from 'ethers';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const f = (...p) => p.join('');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

const SEPOLIA = 11155111;
const ARBITRUM = 421614;
const NONCE = 42; // the stub's nonce, latest and pending
const BLOCK = 0x1234; // the stub's block number, 4660
const KEY_NAME = 'STEP_SIGNER_PRIVATE_KEY';
const SIGNER = Wallet.createRandom();
const OTHER = Wallet.createRandom();
const hexOf = (w) => w.privateKey.slice(2).toLowerCase();
// pieces of each key: none may appear in an output, an argv or an environment value
const FRAGMENTS = [SIGNER, OTHER].flatMap((w) => [hexOf(w).slice(0, 16), hexOf(w).slice(24, 40), hexOf(w).slice(48)]);
const SECRET = ['KEY', 'do', 'not', 'print', '0123456789', 'abcdef'].join('');
const ORIGIN_HTTPS = 'https://github.com/Aiko-Academy/programmable-compliance.git';
const ORIGIN_SSH = 'git@github.com:Aiko-Academy/programmable-compliance.git';
const PIN = 'test-layerzero/deployments-leg/redeploy-neutral-tag.json';
const PRIVATE_TRACKER = 'test-layerzero/deployments-leg/fx-corridor.json';
const PUBLIC_TRACKER = 'deployments/fx-corridor.json';
const REFERENCE = 'deployments/corridor-reference.json';
const SOL = 'test-layerzero/PolicyWrapperOZ4.sol';
const ESTIMATE = '0.25'; // ETH, what the fake forge says a step needs
const WEI = 10n ** 18n;
const randomAddress = () => getAddress('0x' + randomBytes(20).toString('hex'));

// The pin's names (shared with R2b-1, whose tests fix the shape), each mapped to the private tracker's entry its
// predecessor is copied from: the ten replaced contracts, then the reused ones the scripts read.
const TRACKER = JSON.parse(readFileSync(join(RACINE, PRIVATE_TRACKER), 'utf8'));
const PIN_NAMES = {
  [SEPOLIA]: {
    side: 'source',
    replaced: { WRAP_SRC: 'wEURX_PolicyWrapper', SRC_ADAPTER_FX: 'SRC_ADAPTER_FX', RETURN_RECEIVER: 'RETURN_RECEIVER',
      BENEFICIARY_GATE: 'BeneficiaryMirrorGate', VLEI_POLICY_SRC: 'VleiAttestationPolicy' },
    reused: { MANAGER_SRC: 'AtelierPolicyManager', ZK_POLICY_SRC: 'AtelierZkSanctionsWrapperPolicy', EURX_SEPOLIA: 'EURX_TokenRep',
      SEAL_SRC: 'TestSeal', IDS_SRC: 'AtelierIds', CREDS_SRC: 'AtelierCreds' },
  },
  [ARBITRUM]: {
    side: 'destination',
    replaced: { WRAP_SGD: 'wSGDX_delivery_PolicyWrapper', WRAP_EUR: 'wEURX_reception_PolicyWrapper', RECV_ADAPTER_EUR: 'RECV_ADAPTER_EUR',
      COMPOSER_ARBITRUM_FX: 'COMPOSER_ARBITRUM_FX', VLEI_POLICY_DST: 'VleiAttestationPolicy' },
    reused: { MANAGER_DST: 'AtelierPolicyManager', ZK_POLICY_DST: 'AtelierZkSanctionsWrapperPolicy', EURX_ARBITRUM: 'EURX_reception_TokenRep',
      SGDX_ARBITRUM: 'SGDX_delivery_TokenRep', SEAL_DST: 'TestSeal', IDS_DST: 'AtelierIds', CREDS_DST: 'AtelierCreds' },
  },
};
// what the wrapper steps must hand forge as MODEL_WRAP: the predecessor, read from the tracker, never the caller's
const MODEL_SRC_WRAP = TRACKER.source.contracts.wEURX_PolicyWrapper;
const MODEL_DEST_WRAP_SGD = TRACKER.destination.contracts.wSGDX_delivery_PolicyWrapper;

/** The pin file as R2b-1 writes it: { generation, pinned_at, source_commit, predecessor: {<chain>: {NAME: address}},
 *  successor: {<chain>: {NAME: null | address}} }, successors for the ten replaced contracts only. */
function pinFixture({ sourceCommit = null, successors = false } = {}) {
  const predecessor = {}, successor = {};
  for (const [chain, { side, replaced, reused }] of Object.entries(PIN_NAMES)) {
    predecessor[chain] = {};
    for (const [name, entry] of Object.entries({ ...replaced, ...reused })) {
      const a = TRACKER[side].contracts[entry];
      if (!/^0x[0-9a-fA-F]{40}$/.test(a ?? '')) throw new Error(`fixture: the tracker has no address for ${side}.${entry}`);
      predecessor[chain][name] = a;
    }
    successor[chain] = Object.fromEntries(Object.keys(replaced).map((n) => [n, successors ? randomAddress() : null]));
  }
  return { generation: 'neutral-tag', pinned_at: new Date().toISOString(), source_commit: sourceCommit, predecessor, successor };
}

// ---------------------------------------------------------------------------------------------------------------
// The tree: a copy of this worktree in a fresh repository.

let FILES = null;
function worktreeFiles() {
  if (FILES) return FILES;
  const r = spawnSync('git', ['-C', RACINE, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
  if (r.status !== 0) throw new Error(`fixture: git ls-files failed: ${r.stderr}`);
  FILES = [...new Set(r.stdout.split('\0').filter(Boolean))].filter((p) => !p.startsWith('lib/') && !p.startsWith('node_modules/'));
  return FILES;
}

function gitEnv(home) {
  return {
    PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
  };
}

function git(cwd, home, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: gitEnv(home) });
  if (r.status !== 0) throw new Error(`fixture: git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** No folder or file of the fixture tree is writable by group or others, whatever the umask: a path's trust is what
 *  each test sets on purpose, never an accident of the environment. */
function normalize(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = lstatSync(p);
    if (s.isSymbolicLink()) continue;
    chmodSync(p, s.mode & 0o7755);
    if (s.isDirectory()) normalize(p);
  }
  chmodSync(dir, lstatSync(dir).mode & 0o7755);
}

/** Copies the worktree's files into `tree`, with a pinned dependency of its own (so fetch-corridor-deps --check has
 *  something to prove without the network), node_modules linked, and the pin file. */
function copyTree(tree, pin) {
  for (const rel of worktreeFiles()) {
    const src = join(RACINE, rel);
    if (!existsSync(src)) continue;
    const s = lstatSync(src);
    if (s.isDirectory()) continue; // a submodule's gitlink
    const dst = join(tree, rel);
    mkdirSync(dirname(dst), { recursive: true });
    if (s.isSymbolicLink()) symlinkSync(readlinkSync(src), dst);
    else { copyFileSync(src, dst); chmodSync(dst, s.mode & 0o111 ? 0o755 : 0o644); }
  }
  // the dependency's digest follows the formula scripts/corridor-deps.json states: sha256 of the sorted lines
  // "F <path> <sha256 of the file>"
  const content = 'a pinned dependency of the fixture\n';
  const tree_ = sha256(`F README.txt ${sha256(content)}`);
  const pinSha = sha256('fixture tarball');
  mkdirSync(join(tree, 'lib', 'fixture-dep'), { recursive: true });
  writeFileSync(join(tree, 'lib', 'fixture-dep', 'README.txt'), content);
  writeFileSync(join(tree, 'lib', 'fixture-dep', '.pin.json'), JSON.stringify({ name: 'fixture-dep', sha256: pinSha, tree: tree_ }));
  writeFileSync(join(tree, 'scripts', 'corridor-deps.json'), JSON.stringify({
    note: 'fixture of the run-step witness',
    dependencies: [{ name: 'fixture-dep', kind: 'npm', url: 'https://registry.example.invalid/fixture-dep.tgz', sha256: pinSha, tree: tree_, dest: 'lib/fixture-dep' }],
  }, null, 2) + '\n');
  symlinkSync(join(RACINE, 'node_modules'), join(tree, 'node_modules'));
  writeFileSync(join(tree, PIN), JSON.stringify(pin, null, 2) + '\n');
}

function initRepo(root, home, origin) {
  git(root, home, ['init', '-q', '--initial-branch=main']);
  writeFileSync(join(root, '.git', 'info', 'exclude'), 'node_modules\n**/lib/fixture-dep/\n');
  git(root, home, ['add', '-A']);
  git(root, home, ['commit', '-q', '--no-verify', '-m', 'fixture']);
  if (origin) git(root, home, ['remote', 'add', 'origin', origin]);
  return git(root, home, ['rev-parse', 'HEAD']);
}

// ---------------------------------------------------------------------------------------------------------------
// The chains: one stub JSON-RPC server per chain.

const hex = (n) => '0x' + BigInt(n).toString(16);
const word = (a) => '0x' + '0'.repeat(24) + a.slice(2).toLowerCase();

function answer(st, m) {
  switch (m.method) {
    case 'eth_chainId': return { result: hex(st.chainId) };
    case 'net_version': return { result: String(st.chainId) };
    case 'eth_blockNumber': return { result: hex(BLOCK) };
    case 'eth_getBlockByNumber': return { result: { number: hex(BLOCK), hash: '0x' + 'ab'.repeat(32), parentHash: '0x' + 'aa'.repeat(32), timestamp: hex(1765400000), gasLimit: hex(30000000), gasUsed: '0x0', baseFeePerGas: '0x1', miner: '0x' + '00'.repeat(20), transactions: [] } };
    case 'eth_getTransactionCount': return { result: hex(m.params?.[1] === 'pending' ? st.pending : st.latest) };
    case 'eth_getBalance': return { result: hex(st.balance) };
    case 'eth_call': return { result: st.emptyCall ? '0x' : word(st.owner) };
    case 'eth_getCode': return { result: '0x6080604052' };
    case 'eth_gasPrice': return { result: hex(1000000000) };
    case 'eth_maxPriorityFeePerGas': return { result: '0x1' };
    case 'eth_estimateGas': return { result: hex(21000) };
    case 'eth_getStorageAt': return { result: '0x' + '00'.repeat(32) };
    case 'eth_getLogs': return { result: [] };
    case 'eth_feeHistory': return { result: { oldestBlock: hex(BLOCK), baseFeePerGas: ['0x1', '0x1'], gasUsedRatio: [0.5], reward: [['0x1']] } };
    default: return { error: { code: -32601, message: `the stub does not serve ${m.method}` } };
  }
}

// st.requests counts the requests the stub received; st.gate, when set, is asked about each request and holds the
// ones it says yes to without an answer (st.held), so a test can stop run-step while it waits on the chain.
function stub(chainId, listenOn = '127.0.0.1') {
  const st = { chainId, latest: NONCE, pending: NONCE, balance: 10n * WEI, owner: SIGNER.address, emptyCall: false, status: 200,
    requests: 0, gate: null, held: [] };
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      st.requests++;
      if (st.status !== 200) { res.statusCode = st.status; res.end('{}'); return; }
      let body;
      try { body = JSON.parse(raw); } catch { res.statusCode = 400; res.end('{}'); return; }
      if (st.gate && st.gate(body)) { st.held.push(res); return; }
      const one = (m) => ({ jsonrpc: '2.0', id: m.id, ...answer(st, m) });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  const close = () => { for (const r of st.held.splice(0)) r.destroy(); server.closeAllConnections(); server.close(); };
  const name = listenOn.includes(':') ? `[${listenOn}]` : listenOn;
  return new Promise((ok, ko) => {
    server.on('error', ko);
    server.listen(0, listenOn, () => ok({
      st, server, close, host: `${name}:${server.address().port}`, url: `http://${name}:${server.address().port}/v2/${SECRET}`,
    }));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// forge: a fake first on PATH.

// A footer as run-step writes it, printed by forge itself (round 2, F9): a log whose last line it is must not count as
// a simulation that exited 0.
const FORGED_FOOTER = `RUN-STEP exit=0 nonce_after=${NONCE} block_after=${BLOCK}`;

// cfg: exit (its code), estimated, marker; forgedFooter (print FORGED_FOOTER last); hang (write forge.pid, then wait
// until killed); markDone (write forge-done just before exiting).
const FAKE_FORGE = (dir) => `#!${process.execPath}
// The fake forge of the run-step witness: records what it was given, prints a forge-like summary, exits as told.
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const dir = ${JSON.stringify(dir)};
const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
const fragments = JSON.parse(fs.readFileSync(path.join(dir, 'fragments.json'), 'utf8'));
const env = process.env; const argv = process.argv.slice(2);
let keystoreAddress = null;
if (env.ETH_KEYSTORE) { try { keystoreAddress = JSON.parse(fs.readFileSync(env.ETH_KEYSTORE, 'utf8')).address || 'none'; } catch { keystoreAddress = 'unreadable'; } }
const values = Object.values(env).join('\\n').toLowerCase();
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({
  argv, names: Object.keys(env).sort(),
  values: Object.fromEntries(['FOUNDRY_PROFILE', 'MODEL_WRAP', 'SIGNER', 'ETH_FROM', 'TMPDIR', 'ETH_KEYSTORE', 'POSE_NAME'].map((n) => [n, env[n] ?? null])),
  rpcHash: env.FOUNDRY_ETH_RPC_URL ? crypto.createHash('sha256').update(env.FOUNDRY_ETH_RPC_URL).digest('hex') : null,
  keystoreAddress, passwordIsFile: env.ETH_PASSWORD ? fs.existsSync(env.ETH_PASSWORD) && fs.statSync(env.ETH_PASSWORD).isFile() : null,
  keyInEnv: fragments.some((k) => values.includes(k)),
}) + '\\n');
if (argv[0] !== 'script') { console.log('forge Version: 0.0.0-fake'); process.exit(0); }
console.log('Script ran successfully.');
console.log('');
console.log('== Logs ==');
console.log('  FAKE-FORGE-OUTPUT ' + cfg.marker);
console.log('');
console.log('## Setting up 1 EVM.');
console.log('');
console.log('==========================');
console.log('');
console.log('Estimated gas price: 1.000000014 gwei');
console.log('');
console.log('Estimated total gas used for script: 250000');
console.log('');
console.log('Estimated amount required: ' + cfg.estimated + ' ETH');
console.log('');
console.log('==========================');
if (cfg.forgedFooter) console.log(${JSON.stringify(FORGED_FOOTER)});
if (cfg.hang) {
  fs.writeFileSync(path.join(dir, 'forge.pid'), String(process.pid));
  setTimeout(() => process.exit(cfg.exit), 120000);
} else {
  if (cfg.markDone) fs.writeFileSync(path.join(dir, 'forge-done'), '');
  process.exit(cfg.exit);
}
`;

// ---------------------------------------------------------------------------------------------------------------
// One fixture: a base folder holding the tree, a home, the key file, the log folder, the fake forge; two stubs.

async function makeFixture({ sealed = false, successors = false, origin = ORIGIN_HTTPS } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'run-step-'));
  chmodSync(base, 0o700);
  const home = join(base, 'home');
  const keys = join(base, 'keys');
  const logDir = join(base, 'logs');
  const bin = join(base, 'bin');
  const repo = join(base, 'repo');
  for (const d of [home, keys, logDir, bin, repo]) { mkdirSync(d); chmodSync(d, 0o700); }

  const keyFile = join(keys, 'signer.env');
  writeFileSync(keyFile, `# fixture\n${KEY_NAME}=${SIGNER.privateKey}\nBROKEN_PRIVATE_KEY=not-a-key\n`);
  chmodSync(keyFile, 0o600);

  writeFileSync(join(bin, 'forge'), FAKE_FORGE(bin));
  chmodSync(join(bin, 'forge'), 0o755);
  writeFileSync(join(bin, 'fragments.json'), JSON.stringify(FRAGMENTS));
  const marker = randomBytes(8).toString('hex');
  const setForge = (cfg) => writeFileSync(join(bin, 'config.json'), JSON.stringify({ exit: 0, estimated: ESTIMATE, marker, ...cfg }));
  setForge({});

  copyTree(repo, pinFixture({ successors }));
  const c0 = initRepo(repo, home, origin);
  if (sealed) {
    const pin = JSON.parse(readFileSync(join(repo, PIN), 'utf8'));
    pin.source_commit = c0;
    writeFileSync(join(repo, PIN), JSON.stringify(pin, null, 2) + '\n');
    git(repo, home, ['add', PIN]);
    git(repo, home, ['commit', '-q', '--no-verify', '-m', 'seal']);
  }
  normalize(repo);

  const sepolia = await stub(SEPOLIA);
  const arbitrum = await stub(ARBITRUM);
  const env = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: home,
    ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
    GIT_CONFIG_NOSYSTEM: '1',
    ENV_FILE: keyFile,
    PC_STEP_LOG_DIR: logDir,
    PC_RPC_11155111: sepolia.url,
    PC_RPC_421614: arbitrum.url,
    // decoys of the caller: none may reach forge
    FOUNDRY_PROFILE: 'default',
    FOUNDRY_OPTIMIZER_RUNS: '1',
    FOUNDRY_ETH_RPC_URL: 'http://127.0.0.1:9/a-decoy-of-the-caller',
    DEPLOYER_PRIVATE_KEY: OTHER.privateKey,
    [KEY_NAME]: SIGNER.privateKey,
    MODEL_WRAP: randomAddress(),
    SIGNER: randomAddress(),
  };
  const fx = {
    base, home, keys, keyFile, logDir, bin, repo, env, sepolia, arbitrum, marker, c0, setForge,
    head: () => git(repo, home, ['rev-parse', 'HEAD']),
    git: (args) => git(repo, home, args),
    calls: () => (existsSync(join(bin, 'calls.jsonl'))
      ? readFileSync(join(bin, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    scripts: () => fx.calls().filter((c) => c.argv[0] === 'script'),
    // a fake forge left waiting (cfg.hang) by a test that stopped run-step: killed once, its pid file removed so the
    // pid is never signalled again
    stopForge: () => {
      const f = join(bin, 'forge.pid');
      if (!existsSync(f)) return;
      try { process.kill(Number(readFileSync(f, 'utf8')), 'SIGKILL'); } catch { /* already gone */ }
      rmSync(f, { force: true });
    },
    close: () => {
      sepolia.close(); arbitrum.close();
      fx.stopForge();
      spawnSync('chmod', ['-R', 'u+rwx', base]);
      rmSync(base, { recursive: true, force: true });
    },
  };
  return fx;
}

async function withFixture(opts, body) {
  const fx = await makeFixture(opts);
  try { return await body(fx); } finally { fx.close(); }
}

function runStep(fx, args, { env = {}, unset = [], cwd, script } = {}) {
  const e = { ...fx.env, ...env };
  for (const n of unset) delete e[n];
  return new Promise((ok) => {
    const p = spawn(process.execPath, [script ?? join(fx.repo, 'test-layerzero', 'run-step.mjs'), ...args], { cwd: cwd ?? fx.repo, env: e });
    let out = '', err = '';
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('close', (status) => ok({ status, out, err }));
  });
}

const listing = (d) => (existsSync(d) ? readdirSync(d).sort() : null);
const tail = (s) => s.trim().split('\n').slice(-12).join('\n');
const lower = (s) => String(s).toLowerCase();

function noSecretIn(text, label) {
  const t = lower(text);
  assert.ok(!t.includes(lower(SECRET)), `${label}: the RPC URL's key was shown`);
  assert.ok(!t.includes('/v2/'), `${label}: the RPC URL's path was shown, not its host only`);
  for (const k of FRAGMENTS) assert.ok(!t.includes(k), `${label}: a key fragment was shown`);
  assert.ok(!t.includes('a-decoy-of-the-caller'), `${label}: the value of the caller's FOUNDRY_ETH_RPC_URL was shown`);
}

/** A refusal: exit 2, one last stderr line "run-step: refused: <component>: <reason>", forge never ran, nothing new in
 *  the log folder, no key, no URL in any output. */
async function refused(fx, args, label, { env, unset, cwd, logDir, script } = {}) {
  const watched = logDir ?? (env?.PC_STEP_LOG_DIR || fx.logDir);
  const before = listing(watched);
  const callsBefore = fx.calls().length; // 0 unless the test ran an accepted control first
  const r = await runStep(fx, args, { env, unset, cwd, script });
  const out = r.out + r.err;
  assert.equal(r.status, 2, `${label}: exit ${r.status}, a refusal must exit 2\n${tail(out)}`);
  assert.equal(fx.calls().length, callsBefore, `${label}: the fake forge ran`);
  assert.deepEqual(listing(watched), before, `${label}: something was written in the log folder`);
  const last = r.err.trim().split('\n').at(-1) ?? '';
  assert.match(last, /^run-step: refused: \S[^\n]*?: \S/, `${label}: the last stderr line is not "run-step: refused: <component>: <reason>"`);
  noSecretIn(out, label);
  return r;
}

/** A TMPDIR for one run holding the folder of a helper that died (pid 999999, above any pid of this system):
 *  scripts/with-key.mjs removes such a folder at start, once it has read its keys. The folder still there after a run
 *  proves with-key never got that far. */
function keyWitness(fx) {
  const dir = mkdtempSync(join(fx.base, 'tmp-'));
  chmodSync(dir, 0o700);
  const dead = join(dir, 'with-key-999999-witness');
  mkdirSync(dead);
  chmodSync(dead, 0o700);
  return { dir, untouched: () => existsSync(dead) };
}

/** A refusal that comes before any key is read (trust rule F): as refused(), and scripts/with-key.mjs never ran. Two
 *  witnesses: with-key's "signer NAME address" line is absent, and the dead helper's folder of keyWitness is still in
 *  the TMPDIR the run was given. */
async function refusedBeforeKey(fx, args, label, opts = {}) {
  const w = keyWitness(fx);
  const r = await refused(fx, args, label, { ...opts, env: { TMPDIR: w.dir, ...(opts.env ?? {}) } });
  assert.ok(!r.err.includes(`signer ${KEY_NAME}`), `${label}: scripts/with-key.mjs ran (its signer line is in the output): the refusal came after a key was read`);
  assert.ok(w.untouched(), `${label}: scripts/with-key.mjs ran (it removed the dead helper's folder from TMPDIR): the refusal came after a key was read`);
  return r;
}

const lastLine = (s) => s.trim().split('\n').at(-1) ?? '';
function folder(p, mode = 0o700) { mkdirSync(p); chmodSync(p, mode); return p; }
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const SIM = (step) => [step, '--key', KEY_NAME];
const BROADCAST = (step) => [step, '--key', KEY_NAME, '--broadcast'];

function flagValue(argv, flag) {
  const i = argv.indexOf(flag);
  if (i >= 0) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : undefined;
}

/** The one log a run wrote: its name, mode, lines. */
function newLog(dir, before, label) {
  const added = listing(dir).filter((n) => !before.includes(n));
  assert.equal(added.length, 1, `${label}: expected one new log in the log folder, found ${JSON.stringify(added)}`);
  const p = join(dir, added[0]);
  const s = lstatSync(p);
  const lines = readFileSync(p, 'utf8').split('\n').map((l) => l.trimEnd()).filter(Boolean);
  return { name: added[0], path: p, stat: s, lines, text: lines.join('\n') };
}

const sepoliaChain = (v) => v === String(SEPOLIA) || /^(ethereum-)?sepolia$/i.test(v);
const arbitrumChain = (v) => v === String(ARBITRUM) || /arbitrum/i.test(v);

/** The fields of a RUN-STEP line ("RUN-STEP k=v k=v ..."), or null. Round 2 adds fields of its own to the header and
 *  the footer (the digest, the run token, forge's path): the plan's fields are required, others are allowed. */
function runStepFields(line) {
  if (typeof line !== 'string' || !line.startsWith('RUN-STEP ')) return null;
  const o = {};
  for (const part of line.slice('RUN-STEP '.length).split(' ')) {
    const i = part.indexOf('=');
    if (i <= 0) return null;
    o[part.slice(0, i)] = part.slice(i + 1);
  }
  return o;
}
const HEADER_KEYS = ['step', 'chain', 'mode', 'head', 'source', 'signer', 'nonce', 'block'];
const FOOTER_KEYS = ['exit', 'nonce_after', 'block_after'];

function checkHeader(line, { step, chain, mode, head, signer, label }) {
  const h = runStepFields(line);
  assert.ok(h && HEADER_KEYS.every((k) => k in h), `${label}: the first line is not the header "RUN-STEP step= chain= mode= head= source= signer= nonce= block=": ${line}`);
  assert.equal(h.step, step, `${label}: header step`);
  assert.ok(chain(h.chain), `${label}: header chain ${h.chain}`);
  assert.ok(h.mode.startsWith(mode), `${label}: header mode ${h.mode}, expected ${mode}`);
  assert.match(h.head, /^[0-9a-f]{7,40}$/, `${label}: header head ${h.head}`);
  assert.ok(head.startsWith(h.head), `${label}: header head ${h.head} is not HEAD ${head}`);
  assert.match(h.signer, /^0x[0-9a-fA-F]{40}$/, `${label}: header signer ${h.signer}`);
  assert.equal(lower(h.signer), lower(signer), `${label}: header signer`);
  assert.ok([String(NONCE), hex(NONCE)].includes(h.nonce), `${label}: header nonce ${h.nonce}, the chain says ${NONCE}`);
  assert.ok([String(BLOCK), hex(BLOCK)].includes(h.block), `${label}: header block ${h.block}, the chain says ${BLOCK}`);
  return h;
}

/** The footer: the last line is a RUN-STEP line with nonce_after= and block_after=; the exit code is on the last
 *  RUN-STEP line that carries exit= (the footer, or a line of its own written before the chain is read after forge). */
function checkFooter(lines, exit, label) {
  const last = runStepFields(lines.at(-1));
  assert.ok(last && 'nonce_after' in last && 'block_after' in last, `${label}: the last line is not the footer "RUN-STEP exit= nonce_after= block_after=": ${lines.at(-1)}`);
  const exits = lines.slice(1).map(runStepFields).filter((f) => f && 'exit' in f);
  assert.ok(exits.length > 0, `${label}: no RUN-STEP line carries exit=`);
  assert.equal(exits.at(-1).exit, String(exit), `${label}: footer exit`);
  return last;
}

// ---------------------------------------------------------------------------------------------------------------
// Refusals: each exits 2, and the fake forge never runs.

test('an unknown step is refused, and no PoseDurcie function is a step', async () => {
  await withFixture({}, async (fx) => {
    // the delta's functions and PoseDurcie's own; absurd ids that an object lookup would find on its prototype
    const ids = ['no-such-step', 'source', 'dest', 'adaptateur', 'composeur', 'lier', 'requis', 'miroir', 'sourceReprise',
      'destReprise', 'toString', '__proto__', 'constructor', 'hasOwnProperty', 'src-wrap/../x', ''];
    for (const id of ids) await refused(fx, SIM(id), `step ${JSON.stringify(id)}`);
    await refused(fx, ['--key', KEY_NAME], 'no step at all');
  });
});

test('the step table names no PoseDurcie script', () => {
  const p = join(RACINE, 'test-layerzero', 'run-step.mjs');
  assert.ok(existsSync(p), 'test-layerzero/run-step.mjs is absent');
  assert.ok(!readFileSync(p, 'utf8').includes('PoseDurcie'), 'run-step.mjs names PoseDurcie: its functions are outside the table');
});

test('the command line is refused when --key is missing or malformed, or carries an unknown option', async () => {
  await withFixture({}, async (fx) => {
    await refused(fx, ['src-wrap'], 'no --key');
    await refused(fx, ['src-wrap', '--key'], '--key without a name');
    await refused(fx, ['src-wrap', '--key', 'step signer; true'], 'a key name that is not upper case, digits and _');
    await refused(fx, ['src-wrap', '--key', KEY_NAME, '--rpc-url', fx.sepolia.url], 'an RPC URL on the command line');
    await refused(fx, ['src-wrap', '--key', KEY_NAME, f('--priv', 'ate-key'), OTHER.privateKey], 'a key on the command line');
  });
});

test('ENV_FILE unset, empty or missing is refused', async () => {
  await withFixture({}, async (fx) => {
    await refused(fx, SIM('src-wrap'), 'ENV_FILE unset', { unset: ['ENV_FILE'] });
    await refused(fx, SIM('src-wrap'), 'ENV_FILE empty', { env: { ENV_FILE: '' } });
    await refused(fx, SIM('src-wrap'), 'ENV_FILE missing', { env: { ENV_FILE: join(fx.keys, 'absent.env') } });
  });
});

test('a key file of mode 644, a key file that is a link, a missing or malformed key are refused', async () => {
  await withFixture({}, async (fx) => {
    const loose = join(fx.keys, 'loose.env');
    writeFileSync(loose, readFileSync(fx.keyFile)); chmodSync(loose, 0o644);
    await refused(fx, SIM('src-wrap'), 'key file mode 644', { env: { ENV_FILE: loose } });
    const link = join(fx.keys, 'link.env');
    symlinkSync(fx.keyFile, link);
    await refused(fx, SIM('src-wrap'), 'key file is a link', { env: { ENV_FILE: link } });
    await refused(fx, ['src-wrap', '--key', 'ABSENT_PRIVATE_KEY'], 'a key name absent from the file');
    await refused(fx, ['src-wrap', '--key', 'BROKEN_PRIVATE_KEY'], 'a value that is not 64 hex digits');
  });
});

test('a group-writable folder on the key file path, or a link whose parent folder is group-writable, is refused', async () => {
  await withFixture({}, async (fx) => {
    const open = join(fx.base, 'open');
    mkdirSync(open);
    const inOpen = join(open, 'signer.env');
    writeFileSync(inOpen, readFileSync(fx.keyFile)); chmodSync(inOpen, 0o600);
    chmodSync(open, 0o775);
    await refused(fx, SIM('src-wrap'), 'a group-writable folder holds the key file', { env: { ENV_FILE: inOpen } });
    // the link sits in a group-writable folder and points at the safe one: its realpath is safe, its path is not
    // (today's with-key walks only the realpath and accepts it)
    const open2 = join(fx.base, 'open2');
    mkdirSync(open2);
    symlinkSync(fx.keys, join(open2, 'link'));
    chmodSync(open2, 0o775);
    await refused(fx, SIM('src-wrap'), 'a link in a group-writable folder', { env: { ENV_FILE: join(open2, 'link', 'signer.env') } });
  });
});

test('TMPDIR writable by others without the sticky bit is refused', async () => {
  await withFixture({}, async (fx) => {
    const open = join(fx.base, 'opentmp');
    mkdirSync(open); chmodSync(open, 0o777);
    await refused(fx, SIM('src-wrap'), 'TMPDIR 777, no sticky bit', { env: { TMPDIR: open } });
  });
});

test('the log folder unset, inside the tree, reached through a link into the tree, of mode 755, or under an unsafe parent is refused', async () => {
  await withFixture({}, async (fx) => {
    await refused(fx, SIM('src-wrap'), 'PC_STEP_LOG_DIR unset', { unset: ['PC_STEP_LOG_DIR'] });
    await refused(fx, SIM('src-wrap'), 'PC_STEP_LOG_DIR empty', { env: { PC_STEP_LOG_DIR: '' } });
    const inside = join(fx.repo, 'run-logs');
    mkdirSync(inside); chmodSync(inside, 0o700);
    await refused(fx, SIM('src-wrap'), 'a log folder inside the tree', { env: { PC_STEP_LOG_DIR: inside } });
    const link = join(fx.base, 'logs-link');
    symlinkSync(inside, link);
    await refused(fx, SIM('src-wrap'), 'a link to a log folder inside the tree', { env: { PC_STEP_LOG_DIR: link } });
    const wide = join(fx.base, 'logs755');
    mkdirSync(wide); chmodSync(wide, 0o755);
    await refused(fx, SIM('src-wrap'), 'a log folder of mode 755', { env: { PC_STEP_LOG_DIR: wide } });
    const openParent = join(fx.base, 'open-parent');
    mkdirSync(openParent); chmodSync(openParent, 0o775);
    const under = join(openParent, 'logs');
    await refused(fx, SIM('src-wrap'), 'an absent log folder under a group-writable parent', { env: { PC_STEP_LOG_DIR: under }, logDir: under });
    assert.ok(!existsSync(under), 'the log folder was created under a group-writable parent');
  });
});

test('a foreign origin, or none, is refused', async () => {
  await withFixture({}, async (fx) => {
    for (const url of [
      'https://github.com/another-org/programmable-compliance.git',
      'https://github.com/Aiko-Academy/programmable-compliance-fork.git',
      'git@gitlab.com:Aiko-Academy/programmable-compliance.git',
      'https://github.com.example.invalid/Aiko-Academy/programmable-compliance.git',
      'https://example.invalid/github.com/Aiko-Academy/programmable-compliance.git',
    ]) {
      fx.git(['remote', 'set-url', 'origin', url]);
      await refused(fx, SIM('src-wrap'), `origin ${url}`);
    }
    fx.git(['remote', 'remove', 'origin']);
    await refused(fx, SIM('src-wrap'), 'no origin');
  });
});

test('a dirty .sol, an untracked file outside the allowlist, or a source differing from source_commit is refused', async () => {
  await withFixture({}, async (fx) => {
    const sol = join(fx.repo, SOL);
    const original = readFileSync(sol, 'utf8');
    writeFileSync(sol, original + '\n// changed after the seal\n');
    await refused(fx, SIM('src-wrap'), 'a dirty .sol');
    writeFileSync(sol, original);
    writeFileSync(join(fx.repo, 'notes.txt'), 'an untracked file\n');
    await refused(fx, SIM('src-wrap'), 'an untracked file outside the allowlist');
  });
  await withFixture({ sealed: true }, async (fx) => {
    const sol = join(fx.repo, SOL);
    writeFileSync(sol, readFileSync(sol, 'utf8') + '\n// committed after the seal\n');
    fx.git(['commit', '-q', '--no-verify', '-am', 'a source change after the seal']);
    await refused(fx, SIM('src-wrap'), 'a committed source change since source_commit');
  });
});

test('a pinned dependency that fails fetch-corridor-deps --check is refused', async () => {
  await withFixture({}, async (fx) => {
    rmSync(join(fx.repo, 'lib', 'fixture-dep'), { recursive: true, force: true });
    await refused(fx, SIM('src-wrap'), 'a dependency missing from lib/');
  });
});

test('a runner that is not at the top of its git tree is refused', async () => {
  const base = mkdtempSync(join(tmpdir(), 'run-step-outer-'));
  chmodSync(base, 0o700);
  const home = join(base, 'home');
  mkdirSync(home, { mode: 0o700 });
  const outer = join(base, 'outer');
  mkdirSync(outer, { mode: 0o700 });
  try {
    await withFixture({}, async (fx) => {
      // the same files, one folder below the top of another repository that has the right origin
      const inner = join(outer, 'inner');
      copyTree(inner, pinFixture());
      initRepo(outer, home, ORIGIN_HTTPS);
      normalize(outer);
      await refused(fx, SIM('src-wrap'), 'a runner one folder below the top of its tree',
        { cwd: inner, script: join(inner, 'test-layerzero', 'run-step.mjs') });
    });
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('an unset or failing RPC is refused, and named by its host only', async () => {
  await withFixture({}, async (fx) => {
    await refused(fx, SIM('src-wrap'), 'PC_RPC_11155111 unset', { unset: ['PC_RPC_11155111'] });
    await refused(fx, SIM('src-wrap'), 'PC_RPC_11155111 empty', { env: { PC_RPC_11155111: '' } });
    await refused(fx, SIM('dest-wrap-sgd'), 'PC_RPC_421614 unset', { unset: ['PC_RPC_421614'] });
    fx.sepolia.st.status = 500;
    const r = await refused(fx, SIM('src-wrap'), 'an RPC answering HTTP 500');
    assert.ok(r.err.includes('127.0.0.1'), `the failing RPC is not named by its host: ${tail(r.err)}`);
  });
});

test('a chain id that is not the step chain is refused', async () => {
  await withFixture({}, async (fx) => {
    fx.sepolia.st.chainId = 1;
    await refused(fx, SIM('src-wrap'), 'chain id 1 on a Sepolia step');
    fx.sepolia.st.chainId = SEPOLIA;
    await refused(fx, SIM('dest-wrap-sgd'), 'the Sepolia RPC given for an Arbitrum step', { env: { PC_RPC_421614: fx.sepolia.url } });
  });
});

test('a derived address different from owner(), or an owner() with no answer, is refused', async () => {
  await withFixture({}, async (fx) => {
    fx.sepolia.st.owner = OTHER.address;
    await refused(fx, SIM('src-wrap'), 'owner() is another address');
    fx.sepolia.st.owner = SIGNER.address;
    fx.sepolia.st.emptyCall = true;
    await refused(fx, SIM('src-wrap'), 'owner() answers nothing');
  });
});

test('a pending nonce greater than the latest is refused', async () => {
  await withFixture({}, async (fx) => {
    fx.sepolia.st.pending = NONCE + 1;
    await refused(fx, SIM('src-wrap'), 'pending nonce 43, latest 42');
  });
});

test('a CREATE step whose successor is already recorded is refused', async () => {
  await withFixture({ successors: true }, async (fx) => {
    await refused(fx, SIM('src-wrap'), 'src-wrap with its successor recorded');
    await refused(fx, SIM('dest-wrap-sgd'), 'dest-wrap-sgd with its successor recorded');
  });
});

test('a broadcast without a matching simulation is refused', async () => {
  await withFixture({ sealed: true }, async (fx) => {
    await refused(fx, BROADCAST('src-wrap'), 'a broadcast with no simulation at all');
  });
});

test('a broadcast with source_commit null is refused, even after a simulation that passed', async () => {
  await withFixture({}, async (fx) => {
    const sim = await runStep(fx, SIM('src-wrap'));
    assert.equal(sim.status, 0, `the simulation: exit ${sim.status}\n${tail(sim.out + sim.err)}`);
    const calls = fx.calls().length;
    const before = listing(fx.logDir);
    const r = await runStep(fx, BROADCAST('src-wrap'));
    assert.equal(r.status, 2, `a broadcast with source_commit null: exit ${r.status}\n${tail(r.out + r.err)}`);
    assert.equal(fx.calls().length, calls, 'the fake forge ran for the refused broadcast');
    assert.deepEqual(listing(fx.logDir), before, 'the refused broadcast wrote a log');
  });
});

test('a broadcast is refused when its simulation failed, was of another step, or the nonce, HEAD or balance moved', async () => {
  // [label, the simulated step, the simulation's expected exit, set up before it, change after it]
  const cases = [
    ['the simulation exited 7', 'src-wrap', 7, (fx) => fx.setForge({ exit: 7 }), (fx) => fx.setForge({})],
    ['the simulation was of another step', 'dest-wrap-sgd', 0, () => {}, () => {}],
    ['the nonce moved since the simulation', 'src-wrap', 0, () => {}, (fx) => { fx.sepolia.st.latest = NONCE + 1; fx.sepolia.st.pending = NONCE + 1; }],
    ['HEAD moved since the simulation', 'src-wrap', 0, () => {}, (fx) => {
      // an allowed file: only HEAD differs from the simulation's
      const p = join(fx.repo, PRIVATE_TRACKER);
      const t = JSON.parse(readFileSync(p, 'utf8'));
      t.fixture_note = 'committed after the simulation';
      writeFileSync(p, JSON.stringify(t, null, 2) + '\n');
      fx.git(['commit', '-q', '--no-verify', '-am', 'tracker']);
      normalize(fx.repo);
    }],
    ['the balance is below twice the estimate', 'src-wrap', 0, () => {}, (fx) => { fx.sepolia.st.balance = 49n * WEI / 100n; }],
  ];
  for (const [label, simStep, simExit, beforeSim, afterSim] of cases) {
    await withFixture({ sealed: true }, async (fx) => {
      beforeSim(fx);
      const sim = await runStep(fx, SIM(simStep));
      assert.equal(sim.status, simExit, `${label}: the simulation exited ${sim.status}, expected ${simExit}\n${tail(sim.out + sim.err)}`);
      afterSim(fx);
      const calls = fx.calls().length;
      const before = listing(fx.logDir);
      const r = await runStep(fx, BROADCAST('src-wrap'));
      assert.equal(r.status, 2, `${label}: exit ${r.status}, a refusal must exit 2\n${tail(r.out + r.err)}`);
      assert.equal(fx.calls().length, calls, `${label}: the fake forge ran for the refused broadcast`);
      assert.deepEqual(listing(fx.logDir), before, `${label}: the refused broadcast wrote a log`);
      noSecretIn(r.out + r.err, label);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Accepted runs.

/** forge's environment: the step chain's RPC in FOUNDRY_ETH_RPC_URL (the caller's own dropped), FOUNDRY_PROFILE=lz,
 *  and no other FOUNDRY_ variable. */
function checkForgeEnv(call, rpcUrl, label) {
  assert.ok(call.names.includes('FOUNDRY_ETH_RPC_URL'), `${label}: FOUNDRY_ETH_RPC_URL is not in forge's environment`);
  assert.equal(call.rpcHash, sha256(rpcUrl), `${label}: FOUNDRY_ETH_RPC_URL is not the step chain's RPC`);
  assert.equal(call.values.FOUNDRY_PROFILE, 'lz', `${label}: FOUNDRY_PROFILE is ${call.values.FOUNDRY_PROFILE}, not lz`);
  assert.deepEqual(call.names.filter((n) => n.startsWith('FOUNDRY_')), ['FOUNDRY_ETH_RPC_URL', 'FOUNDRY_PROFILE'],
    `${label}: a FOUNDRY_ variable other than FOUNDRY_ETH_RPC_URL and FOUNDRY_PROFILE reached forge`);
}

// A variable whose name holds PRIVATE_KEY or MNEMONIC never reaches forge; with-key's own PC_KEYSTORE_<NAME> (a path)
// and PC_ADDRESS_<NAME> (an address) carry the key's name but not the key.
const keyLikeNames = (call) => call.names.filter((n) => /PRIVATE_KEY|MNEMONIC/i.test(n) && !/^PC_(KEYSTORE|ADDRESS)_/.test(n));

function checkSimCall(call, { label, rpcUrl, model, sepolia }) {
  const { argv } = call;
  assert.equal(lower(flagValue(argv, '--sender')), lower(SIGNER.address), `${label}: argv does not carry --sender <derived address>: ${JSON.stringify(argv)}`);
  assert.ok(!argv.includes('--broadcast'), `${label}: a simulation carries --broadcast`);
  for (const a of argv) {
    for (const k of FRAGMENTS) assert.ok(!lower(a).includes(k), `${label}: a key fragment in argv`);
    assert.ok(!a.includes(SECRET) && !a.includes('127.0.0.1') && !/^https?:/.test(a), `${label}: the RPC URL in argv`);
  }
  assert.ok(!argv.includes('--rpc-url') && !argv.includes('--fork-url'), `${label}: an RPC flag in argv`);
  checkForgeEnv(call, rpcUrl, label);
  assert.deepEqual(keyLikeNames(call), [], `${label}: a key-like variable reached forge`);
  assert.equal(call.keyInEnv, false, `${label}: a key fragment in forge's environment`);
  assert.ok(!call.names.includes('ETH_KEYSTORE') && !call.names.includes('ETH_PASSWORD'), `${label}: a simulation was handed a keystore`);
  assert.equal(lower(call.values.SIGNER), lower(SIGNER.address), `${label}: SIGNER is not the derived address`);
  assert.equal(lower(call.values.MODEL_WRAP), lower(model), `${label}: MODEL_WRAP is not the pinned predecessor`);
  const legacy = argv.includes('--legacy');
  const mult = flagValue(argv, '--gas-estimate-multiplier');
  if (sepolia) {
    assert.ok(legacy, `${label}: a Sepolia step without --legacy`);
    assert.equal(mult, '900', `${label}: a Sepolia step without --gas-estimate-multiplier 900`);
  } else {
    assert.ok(!legacy && mult === undefined, `${label}: Sepolia flags on a step of another chain`);
  }
}

test('an accepted Sepolia simulation: --sender, no key, no URL, FOUNDRY_ETH_RPC_URL and FOUNDRY_PROFILE=lz, Sepolia flags, log 600 with header and footer', async () => {
  await withFixture({}, async (fx) => {
    const r = await runStep(fx, SIM('src-wrap'));
    const out = r.out + r.err;
    assert.equal(r.status, 0, `exit ${r.status}\n${tail(out)}`);
    noSecretIn(out, 'src-wrap simulation');
    const scripts = fx.scripts();
    assert.equal(scripts.length, 1, `forge script ran ${scripts.length} times`);
    assert.ok(fx.calls().every((c) => !c.argv.includes('--broadcast')), 'a simulation called forge with --broadcast');
    checkSimCall(scripts[0], { label: 'src-wrap', rpcUrl: fx.sepolia.url, model: MODEL_SRC_WRAP, sepolia: true });
    const log = newLog(fx.logDir, [], 'src-wrap');
    assert.match(log.name, /^\d\S*-src-wrap-\S+-sim\.log$/, `the log name ${log.name} is not <UTC>-<step>-<chain>-sim.log`);
    assert.equal(log.stat.mode & 0o777, 0o600, `the log has mode ${(log.stat.mode & 0o777).toString(8)}`);
    assert.ok(log.stat.isFile(), 'the log is not a regular file');
    checkHeader(log.lines[0], { step: 'src-wrap', chain: sepoliaChain, mode: 'sim', head: fx.head(), signer: SIGNER.address, label: 'src-wrap' });
    checkFooter(log.lines, 0, 'src-wrap');
    assert.ok(log.text.includes(`FAKE-FORGE-OUTPUT ${fx.marker}`), "forge's output is not in the log");
    assert.ok(r.out.includes(`FAKE-FORGE-OUTPUT ${fx.marker}`), "forge's output is not shown (tee)");
    assert.ok((out + log.text).includes('FOUNDRY_OPTIMIZER_RUNS'), "the caller's FOUNDRY_OPTIMIZER_RUNS was dropped without being named");
    noSecretIn(log.text, 'the log');
  });
});

test('an accepted Arbitrum simulation carries no Sepolia flag and reads its own chain (ssh origin)', async () => {
  await withFixture({ origin: ORIGIN_SSH }, async (fx) => {
    const r = await runStep(fx, SIM('dest-wrap-sgd'));
    assert.equal(r.status, 0, `exit ${r.status}\n${tail(r.out + r.err)}`);
    const scripts = fx.scripts();
    assert.equal(scripts.length, 1, `forge script ran ${scripts.length} times`);
    checkSimCall(scripts[0], { label: 'dest-wrap-sgd', rpcUrl: fx.arbitrum.url, model: MODEL_DEST_WRAP_SGD, sepolia: false });
    const log = newLog(fx.logDir, [], 'dest-wrap-sgd');
    assert.match(log.name, /-dest-wrap-sgd-\S+-sim\.log$/, `the log name ${log.name}`);
    checkHeader(log.lines[0], { step: 'dest-wrap-sgd', chain: arbitrumChain, mode: 'sim', head: fx.head(), signer: SIGNER.address, label: 'dest-wrap-sgd' });
    checkFooter(log.lines, 0, 'dest-wrap-sgd');
  });
});

test("forge's exit code is run-step's: a fake forge exiting 7 makes run-step exit 7", async () => {
  await withFixture({}, async (fx) => {
    fx.setForge({ exit: 7 });
    const r = await runStep(fx, SIM('src-wrap'));
    assert.equal(r.status, 7, `exit ${r.status}, forge exited 7\n${tail(r.out + r.err)}`);
    assert.equal(fx.scripts().length, 1, 'forge script did not run once');
    const log = newLog(fx.logDir, [], 'exit 7');
    checkFooter(log.lines, 7, 'exit 7');
  });
});

test('an absent log folder under an accepted parent is created with mode 700', async () => {
  await withFixture({}, async (fx) => {
    // a sibling whose name starts with the tree's own name lies outside the tree
    const fresh = join(fx.base, 'repo-logs');
    const r = await runStep(fx, SIM('src-wrap'), { env: { PC_STEP_LOG_DIR: fresh } });
    assert.equal(r.status, 0, `exit ${r.status}\n${tail(r.out + r.err)}`);
    assert.ok(existsSync(fresh), 'the log folder was not created');
    assert.equal(statSync(fresh).mode & 0o777, 0o700, `the log folder has mode ${(statSync(fresh).mode & 0o777).toString(8)}`);
    newLog(fresh, [], 'fresh log folder');
  });
});

test('the two trackers, the pin file and corridor-reference.json may differ from source_commit and HEAD', async () => {
  await withFixture({ sealed: true }, async (fx) => {
    const touch = (rel) => {
      const p = join(fx.repo, rel);
      const t = JSON.parse(readFileSync(p, 'utf8'));
      t.fixture_note = `changed by the witness ${rel}`;
      writeFileSync(p, JSON.stringify(t, null, 2) + '\n');
    };
    touch(PRIVATE_TRACKER);
    fx.git(['commit', '-q', '--no-verify', '-am', 'a tracker change after the seal']);
    touch(PUBLIC_TRACKER);
    touch(REFERENCE);
    normalize(fx.repo);
    const r = await runStep(fx, SIM('src-wrap'));
    assert.equal(r.status, 0, `exit ${r.status}\n${tail(r.out + r.err)}`);
    assert.equal(fx.scripts().length, 1, 'forge script did not run once');
    const log = newLog(fx.logDir, [], 'allowed files');
    const h = checkHeader(log.lines[0], { step: 'src-wrap', chain: sepoliaChain, mode: 'sim', head: fx.head(), signer: SIGNER.address, label: 'allowed files' });
    assert.ok(fx.c0.startsWith(h.source) && h.source.length >= 7, `header source ${h.source} is not source_commit ${fx.c0}`);
  });
});

test('an accepted broadcast: the simulated command plus --broadcast --slow, signed through a keystore at twice the estimate', async () => {
  await withFixture({ sealed: true }, async (fx) => {
    const sim = await runStep(fx, SIM('src-wrap'));
    assert.equal(sim.status, 0, `the simulation: exit ${sim.status}\n${tail(sim.out + sim.err)}`);
    fx.sepolia.st.balance = 2n * 25n * WEI / 100n; // exactly twice "Estimated amount required: 0.25 ETH"
    const before = listing(fx.logDir);
    const r = await runStep(fx, BROADCAST('src-wrap'));
    const out = r.out + r.err;
    assert.equal(r.status, 0, `the broadcast: exit ${r.status}\n${tail(out)}`);
    noSecretIn(out, 'broadcast');
    const scripts = fx.scripts();
    assert.equal(scripts.length, 2, `forge script ran ${scripts.length} times, expected the simulation then the broadcast`);
    const [s, b] = scripts;
    assert.ok(b.argv.includes('--broadcast') && b.argv.includes('--slow'), `the broadcast lacks --broadcast --slow: ${JSON.stringify(b.argv)}`);
    assert.equal(lower(flagValue(b.argv, '--sender')), lower(SIGNER.address), 'the broadcast lacks --sender <derived address>');
    for (const a of s.argv) assert.ok(b.argv.includes(a), `the broadcast is not the simulated command: ${a} is missing`);
    for (const a of b.argv) {
      for (const k of FRAGMENTS) assert.ok(!lower(a).includes(k), 'a key fragment in the broadcast argv');
      assert.ok(!a.includes(SECRET) && !a.includes('127.0.0.1'), 'the RPC URL in the broadcast argv');
    }
    checkForgeEnv(b, fx.sepolia.url, 'broadcast');
    assert.ok(b.names.includes('ETH_KEYSTORE') && b.names.includes('ETH_PASSWORD'), 'the broadcast has no keystore in its environment');
    assert.equal(lower(`0x${b.keystoreAddress}`), lower(SIGNER.address), "the keystore handed to forge is not the derived signer's");
    assert.equal(b.passwordIsFile, true, 'ETH_PASSWORD is not a password file');
    assert.equal(b.keyInEnv, false, 'a key fragment in the broadcast environment');
    assert.deepEqual(keyLikeNames(b), [], 'a key-like variable reached the broadcast');
    const log = newLog(fx.logDir, before, 'broadcast');
    assert.match(log.name, /-src-wrap-\S+-broadcast\.log$/, `the log name ${log.name}`);
    assert.equal(log.stat.mode & 0o777, 0o600, `the broadcast log has mode ${(log.stat.mode & 0o777).toString(8)}`);
    checkHeader(log.lines[0], { step: 'src-wrap', chain: sepoliaChain, mode: 'broadcast', head: fx.head(), signer: SIGNER.address, label: 'broadcast' });
    checkFooter(log.lines, 0, 'broadcast');
  });
});

test('paths with spaces and shell characters reach with-key and forge as plain arguments: no shell runs them', async () => {
  await withFixture({}, async (fx) => {
    const odd = join(fx.base, 'keys $(touch SHELL-RAN) dir');
    mkdirSync(odd); chmodSync(odd, 0o700);
    const keyFile = join(odd, 'signer;touch SHELL-RAN2.env');
    writeFileSync(keyFile, readFileSync(fx.keyFile)); chmodSync(keyFile, 0o600);
    const logs = join(fx.base, 'logs `touch SHELL-RAN3`');
    mkdirSync(logs); chmodSync(logs, 0o700);
    const r = await runStep(fx, SIM('src-wrap'), { env: { ENV_FILE: keyFile, PC_STEP_LOG_DIR: logs } });
    assert.equal(r.status, 0, `exit ${r.status}\n${tail(r.out + r.err)}`);
    for (const d of [fx.repo, fx.base, odd, logs]) {
      for (const n of ['SHELL-RAN', 'SHELL-RAN2.env', 'SHELL-RAN3']) assert.ok(!existsSync(join(d, n)), `a shell ran a path: ${n} in ${d}`);
    }
    newLog(logs, [], 'odd log folder');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Round 2: the findings of the round-1 reviews (F1 to F11; F12 is in scripts/with-key.test.mjs).

const KNOWN_KEYS = new Set([...HEADER_KEYS, ...FOOTER_KEYS]);

/** A JSON file of the tree changed in place (a field added), mode 644 whatever the umask. */
function touchJson(fx, rel) {
  const p = join(fx.repo, rel);
  const t = JSON.parse(readFileSync(p, 'utf8'));
  t.fixture_note = `changed by the witness ${randomBytes(4).toString('hex')}`;
  writeFileSync(p, JSON.stringify(t, null, 2) + '\n');
  chmodSync(p, 0o644);
}

function editPin(fx, change) {
  const p = join(fx.repo, PIN);
  const pin = JSON.parse(readFileSync(p, 'utf8'));
  change(pin);
  writeFileSync(p, JSON.stringify(pin, null, 2) + '\n');
  chmodSync(p, 0o644);
}

async function simulated(fx, step, label, opts) {
  const r = await runStep(fx, SIM(step), opts);
  assert.equal(r.status, 0, `${label}: the simulation exited ${r.status}\n${tail(r.out + r.err)}`);
  return r;
}

/** A src-wrap broadcast refused by its gate: exit 2, forge not run, no log written, one refusal line. */
async function broadcastRefused(fx, label, opts) {
  const calls = fx.calls().length;
  const before = listing(fx.logDir);
  const r = await runStep(fx, BROADCAST('src-wrap'), opts);
  assert.equal(r.status, 2, `${label}: exit ${r.status}, the broadcast must be refused\n${tail(r.out + r.err)}`);
  assert.equal(fx.calls().length, calls, `${label}: the fake forge ran for the refused broadcast`);
  assert.deepEqual(listing(fx.logDir), before, `${label}: the refused broadcast wrote a log`);
  assert.match(lastLine(r.err), /^run-step: refused: \S[^\n]*?: \S/, `${label}: the last stderr line is not "run-step: refused: <component>: <reason>"`);
  noSecretIn(r.out + r.err, label);
  return r;
}

/** A src-wrap broadcast that runs: exit 0, forge run once more, with --broadcast. */
async function broadcastAccepted(fx, label, opts) {
  const before = fx.scripts().length;
  const r = await runStep(fx, BROADCAST('src-wrap'), opts);
  assert.equal(r.status, 0, `${label}: the broadcast exited ${r.status}\n${tail(r.out + r.err)}`);
  const scripts = fx.scripts();
  assert.equal(scripts.length, before + 1, `${label}: forge script did not run once for the broadcast`);
  assert.ok(scripts.at(-1).argv.includes('--broadcast'), `${label}: forge ran without --broadcast`);
  return r;
}

test('F1: a .env at the top of the tree, whatever its type, is refused (component tree) before any key; without it the run is accepted', async () => {
  await withFixture({}, async (fx) => {
    // forge 1.8.5 loads <tree>/.env, whose FOUNDRY_ and DAPP_ values reach its configuration; git ignores .env, so the
    // tree's status never lists it
    const dotEnv = join(fx.repo, '.env');
    const target = join(fx.base, 'elsewhere.env');
    writeFileSync(target, 'FOUNDRY_OPTIMIZER_RUNS=7\n');
    chmodSync(target, 0o600);
    const kinds = [
      ['a regular .env', () => { writeFileSync(dotEnv, 'DAPP_OPTIMIZER_RUNS=9\n'); chmodSync(dotEnv, 0o600); }],
      ['a .env that is a link to a file', () => symlinkSync(target, dotEnv)],
      ['a .env that is a dangling link', () => symlinkSync(join(fx.base, 'no-such-file'), dotEnv)],
      ['a .env that is a folder', () => folder(dotEnv)],
    ];
    for (const [label, make] of kinds) {
      make();
      const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
      assert.match(lastLine(r.err), /^run-step: refused: tree: .*\.env/, `${label}: not refused by the tree check naming .env: ${lastLine(r.err)}`);
      rmSync(dotEnv, { recursive: true, force: true });
    }
    await simulated(fx, 'src-wrap', 'no .env in the tree');
  });
});

test('F1b: a global foundry.toml in HOME, whatever its type, is refused (component config) before any key; without it the run is accepted', async () => {
  await withFixture({}, async (fx) => {
    // forge merges $HOME/.foundry/foundry.toml into every project's configuration
    const dir = folder(join(fx.home, '.foundry'));
    const toml = join(dir, 'foundry.toml');
    const target = join(fx.base, 'global.toml');
    writeFileSync(target, '[profile.lz]\noptimizer_runs = 7\n');
    const kinds = [
      ['a regular foundry.toml', () => writeFileSync(toml, '[profile.lz]\noptimizer_runs = 7\n')],
      ['a foundry.toml that is a link to a file', () => symlinkSync(target, toml)],
      ['a foundry.toml that is a dangling link', () => symlinkSync(join(fx.base, 'no-such.toml'), toml)],
      ['a foundry.toml that is a folder', () => folder(toml)],
    ];
    for (const [label, make] of kinds) {
      make();
      const r = await refusedBeforeKey(fx, SIM('src-wrap'), `HOME holds ${label}`);
      assert.match(lastLine(r.err), /^run-step: refused: config: .*foundry\.toml/, `${label}: not refused by the config check naming foundry.toml: ${lastLine(r.err)}`);
      rmSync(toml, { recursive: true, force: true });
    }
    await simulated(fx, 'src-wrap', 'HOME/.foundry without foundry.toml');
  });
});

test("F2: forge and with-key get an allowlisted environment: the caller's decoys reach neither, and are named, never shown", async () => {
  await withFixture({ sealed: true }, async (fx) => {
    const marker = `decoy${randomBytes(6).toString('hex')}`;
    // NODE_OPTIONS preloads a probe in every node process that receives it: the probe records which one it is
    const probeDir = folder(join(fx.base, `probe-${marker}`));
    const records = join(probeDir, 'records.jsonl');
    const probe = join(probeDir, 'probe.cjs');
    writeFileSync(probe, `require('fs').appendFileSync(${JSON.stringify(records)}, JSON.stringify({ script: process.argv[1] ?? null, execArgv: process.execArgv }) + '\\n');\n`);
    const decoys = {
      WRAP_SRC: randomAddress(), COMPOSER_ARBITRUM_FX: randomAddress(), NODE_OPTIONS: `--require ${probe}`,
      DAPP_OPTIMIZER_RUNS: '9', ETH_FROM: OTHER.address, FOUNDRY_OPTIMIZER_RUNS: '1', GIT_DIR: join(fx.base, `git-dir-${marker}`),
    };
    const values = [decoys.WRAP_SRC, decoys.COMPOSER_ARBITRUM_FX, decoys.ETH_FROM, marker].map(lower);
    // the allowlist: PATH, HOME, TMPDIR, what run-step sets; with-key adds its keystore, password, address variables
    const SET = new Set(['PATH', 'HOME', 'TMPDIR', 'FOUNDRY_PROFILE', 'FOUNDRY_ETH_RPC_URL', 'SIGNER', 'POSE_NAME']);
    const WITH_KEY = new Set(['ETH_KEYSTORE', 'ETH_PASSWORD', 'ETH_FROM', `PC_KEYSTORE_${KEY_NAME}`, `PC_ADDRESS_${KEY_NAME}`]);
    // macOS: the node runtime adds __CF_USER_TEXT_ENCODING to every node process it starts (measured by the lead,
    // 2026-12-12: a node child spawned with env {A} has it, a sh child has not), so the fake forge, a node script, has it
    // whatever run-step passes; it is tolerated on darwin only and carries no caller value.
    const RUNTIME = process.platform === 'darwin' ? new Set(['__CF_USER_TEXT_ENCODING']) : new Set();
    const allowed = (n, broadcast) => SET.has(n) || RUNTIME.has(n) || n.startsWith('MODEL_') || (broadcast && WITH_KEY.has(n));

    for (const [label, args, broadcast] of [['the simulation', SIM('src-wrap'), false], ['the broadcast', BROADCAST('src-wrap'), true]]) {
      const before = listing(fx.logDir);
      const r = await runStep(fx, args, { env: decoys });
      const out = r.out + r.err;
      assert.equal(r.status, 0, `${label} with the decoys: exit ${r.status}\n${tail(out)}`);
      const call = fx.scripts().at(-1);
      assert.equal(call.argv.includes('--broadcast'), broadcast, `${label}: not the expected forge call`);
      for (const n of Object.keys(decoys)) {
        if (!(broadcast && n === 'ETH_FROM')) assert.ok(!call.names.includes(n), `${label}: the caller's ${n} reached forge`);
      }
      if (broadcast) assert.equal(lower(call.values.ETH_FROM), lower(SIGNER.address), `${label}: ETH_FROM is not with-key's own (the signer's)`);
      assert.deepEqual(call.names.filter((n) => !allowed(n, broadcast)), [], `${label}: forge received variables outside the allowlist`);
      for (const n of ['PATH', 'HOME', 'TMPDIR', 'FOUNDRY_PROFILE', 'FOUNDRY_ETH_RPC_URL', 'SIGNER', 'MODEL_WRAP']) {
        assert.ok(call.names.includes(n), `${label}: ${n} is missing from forge's environment`);
      }
      const log = newLog(fx.logDir, before, label);
      const said = lower(`${out}\n${log.text}`);
      for (const n of Object.keys(decoys)) assert.ok(said.includes(lower(n)), `${label}: the caller's ${n} was left out without being named`);
      for (const v of values) assert.ok(!said.includes(v), `${label}: the value of a decoy was shown`);
    }
    const recs = existsSync(records) ? readFileSync(records, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    assert.ok(recs.some((x) => x.script?.endsWith('run-step.mjs')), 'fixture: the NODE_OPTIONS probe never loaded in run-step, so it proves nothing');
    const reached = recs.filter((x) => (x.script && (x.script.endsWith('with-key.mjs') || basename(x.script) === 'forge'))
      || x.execArgv.some((a) => a === '-p' || a === '--print'));
    assert.deepEqual(reached.map((x) => x.script ?? x.execArgv.join(' ')), [],
      "the caller's NODE_OPTIONS reached with-key (which holds the decrypted key), the child it derives the signer with, or forge");
  });
});

test('F3: a broadcast is refused when the pin or a recorded file changed since its simulation, and accepted once simulated again', async () => {
  await withFixture({ sealed: true }, async (fx) => {
    const cases = [
      // the stub answers owner() = signer at any address: only the gate can stop this broadcast
      ['a predecessor in the pin', () => editPin(fx, (pin) => { pin.predecessor[SEPOLIA].WRAP_SRC = randomAddress(); })],
      ['the private tracker', () => touchJson(fx, PRIVATE_TRACKER)],
      ['the public tracker', () => touchJson(fx, PUBLIC_TRACKER)],
      ['corridor-reference.json', () => touchJson(fx, REFERENCE)],
    ];
    for (const [what, change] of cases) {
      await simulated(fx, 'src-wrap', what);
      change();
      await broadcastRefused(fx, `${what} changed after the simulation`);
      await simulated(fx, 'src-wrap', `${what}, simulated again`);
      await broadcastAccepted(fx, `${what}, an unchanged replay after a new simulation`);
    }
  });
});

test('F3: the simulation binds the files as on disk and the RPC host: the same bytes restored still broadcast, another host does not', async () => {
  await withFixture({ sealed: true }, async (fx) => {
    const p = join(fx.repo, PRIVATE_TRACKER);
    const original = readFileSync(p);
    await simulated(fx, 'src-wrap', 'before an edit undone');
    touchJson(fx, PRIVATE_TRACKER);
    writeFileSync(p, original);
    chmodSync(p, 0o644);
    await broadcastAccepted(fx, 'a tracker edited then restored to the same bytes');
    // the host as run-step names an RPC (URL.host: name and port); the path of the same host may carry another key
    await simulated(fx, 'src-wrap', 'before another key in the URL path');
    await broadcastAccepted(fx, 'the same host with another key in its path', { env: { PC_RPC_11155111: `${fx.sepolia.url}rotated` } });
    const other = await stub(SEPOLIA);
    try {
      await simulated(fx, 'src-wrap', 'before another host');
      await broadcastRefused(fx, 'a broadcast through another RPC host than its simulation', { env: { PC_RPC_11155111: other.url } });
    } finally { other.close(); }
  });
});

test("F4: a relative ENV_FILE is the caller's file, never the file of the same path under the tree", async () => {
  await withFixture({}, async (fx) => {
    const caller = folder(join(fx.base, 'caller'));
    folder(join(caller, 'keys'));
    const mine = join(caller, 'keys', '.env.signer');
    writeFileSync(mine, `${KEY_NAME}=${SIGNER.privateKey}\n`);
    chmodSync(mine, 0o600);
    // the same relative path under the tree, another key; git ignores it (.env.*), so the tree stays clean
    folder(join(fx.repo, 'keys'));
    const decoy = join(fx.repo, 'keys', '.env.signer');
    writeFileSync(decoy, `${KEY_NAME}=${OTHER.privateKey}\n`);
    chmodSync(decoy, 0o600);
    const before = listing(fx.logDir);
    const r = await runStep(fx, SIM('src-wrap'), { env: { ENV_FILE: join('keys', '.env.signer') }, cwd: caller });
    assert.equal(r.status, 0, `a relative ENV_FILE from the caller's folder: exit ${r.status}\n${tail(r.out + r.err)}`);
    assert.equal(lower(fx.scripts().at(-1).values.SIGNER), lower(SIGNER.address), "the signer is not the key of the caller's file");
    const log = newLog(fx.logDir, before, 'relative ENV_FILE');
    checkHeader(log.lines[0], { step: 'src-wrap', chain: sepoliaChain, mode: 'sim', head: fx.head(), signer: SIGNER.address, label: 'relative ENV_FILE' });
  });
});

test('F4, F5: an ENV_FILE named through .. after a link is the file the kernel opens, relative or absolute', async () => {
  await withFixture({}, async (fx) => {
    // links/l -> deep/inner: for the kernel, links/l/../keys is deep/keys; a lexical clean-up would say links/keys
    const deep = folder(join(fx.base, 'deep'));
    folder(join(deep, 'inner'));
    const kernelKeys = folder(join(deep, 'keys'));
    writeFileSync(join(kernelKeys, 'signer.env'), `${KEY_NAME}=${SIGNER.privateKey}\n`);
    chmodSync(join(kernelKeys, 'signer.env'), 0o600);
    const links = folder(join(fx.base, 'links'));
    symlinkSync(join(deep, 'inner'), join(links, 'l'));
    const lexicalKeys = folder(join(links, 'keys'));
    writeFileSync(join(lexicalKeys, 'signer.env'), `${KEY_NAME}=${OTHER.privateKey}\n`);
    chmodSync(join(lexicalKeys, 'signer.env'), 0o600);
    const absolute = `${fx.base}/links/l/../keys/signer.env`; // never join(): it would clean the .. up
    assert.ok(readFileSync(absolute, 'utf8').includes(SIGNER.privateKey), 'fixture: the kernel does not open deep/keys at that path');
    for (const [label, envFile, cwd] of [['absolute', absolute, fx.repo], ['relative', 'links/l/../keys/signer.env', fx.base]]) {
      const r = await runStep(fx, SIM('src-wrap'), { env: { ENV_FILE: envFile }, cwd });
      assert.equal(r.status, 0, `${label} ENV_FILE through .. after a link: exit ${r.status}\n${tail(r.out + r.err)}`);
      assert.equal(lower(fx.scripts().at(-1).values.SIGNER), lower(SIGNER.address), `${label}: the key read is not the one the kernel opens at that path`);
    }
  });
});

test('F5: TMPDIR given through a link reaches forge and with-key as its physical path, and the keystore lies there', async () => {
  await withFixture({ sealed: true }, async (fx) => {
    const real = folder(join(fx.base, 'realtmp'));
    const link = join(fx.base, 'tmplink');
    symlinkSync(real, link);
    const physical = realpathSync.native(real);
    await simulated(fx, 'src-wrap', 'TMPDIR through a link', { env: { TMPDIR: link } });
    const sim = fx.scripts().at(-1);
    assert.equal(sim.values.TMPDIR, physical, `the simulation's TMPDIR is ${sim.values.TMPDIR}, not the physical path ${physical}`);
    await broadcastAccepted(fx, 'TMPDIR through a link', { env: { TMPDIR: link } });
    const b = fx.scripts().at(-1);
    assert.equal(b.values.TMPDIR, physical, `the broadcast's TMPDIR is ${b.values.TMPDIR}, not the physical path ${physical}`);
    assert.ok(String(b.values.ETH_KEYSTORE).startsWith(physical + sep), `the keystore ${b.values.ETH_KEYSTORE} does not lie under the physical TMPDIR ${physical}`);
  });
});

test("F6: the tree's folder passes rule F, and the pin file is a regular file of this user, not a link, writable by no one else", async () => {
  await withFixture({}, async (fx) => {
    const pinPath = join(fx.repo, PIN);
    const original = readFileSync(pinPath);
    // a link to the same content outside the tree: git lists a type change of an allowed file, nothing else
    const outside = join(fx.base, 'pin-copy.json');
    writeFileSync(outside, original);
    chmodSync(outside, 0o600);
    rmSync(pinPath);
    symlinkSync(outside, pinPath);
    await refusedBeforeKey(fx, SIM('src-wrap'), 'the pin file is a link');
    rmSync(pinPath);
    writeFileSync(pinPath, original);
    for (const mode of [0o664, 0o646]) {
      chmodSync(pinPath, mode);
      await refusedBeforeKey(fx, SIM('src-wrap'), `the pin file has mode ${mode.toString(8)}`);
    }
    chmodSync(pinPath, 0o644);
    await simulated(fx, 'src-wrap', 'the pin file restored, mode 644');
    chmodSync(fx.repo, 0o775);
    await refusedBeforeKey(fx, SIM('src-wrap'), "the tree's own folder is group-writable");
    chmodSync(fx.repo, 0o755);
  });
});

test('F7: forge is resolved once to an absolute path whose folder passes rule F, and the header names that path', async () => {
  await withFixture({}, async (fx) => {
    const before = listing(fx.logDir);
    await simulated(fx, 'src-wrap', 'forge first on PATH');
    const log = newLog(fx.logDir, before, 'forge path');
    const h = runStepFields(log.lines[0]) ?? {};
    const want = realpathSync.native(join(fx.bin, 'forge'));
    const same = (v) => { try { return realpathSync.native(v) === want; } catch { return false; } };
    assert.ok(Object.values(h).some((v) => v.startsWith('/') && v.endsWith('/forge') && same(v)),
      `the header names no absolute path of the forge it ran (${want}): ${log.lines[0]}`);
    chmodSync(fx.bin, 0o775);
    await refusedBeforeKey(fx, SIM('src-wrap'), 'forge in a group-writable folder');
    chmodSync(fx.bin, 0o700);
    const open = folder(join(fx.base, 'open-parent'));
    const bin2 = folder(join(open, 'bin'));
    copyFileSync(join(fx.bin, 'forge'), join(bin2, 'forge'));
    chmodSync(join(bin2, 'forge'), 0o755);
    chmodSync(open, 0o775);
    await refusedBeforeKey(fx, SIM('src-wrap'), 'forge in a folder under a group-writable one', { env: { PATH: `${bin2}:${process.env.PATH}` } });
    await refusedBeforeKey(fx, SIM('src-wrap'), 'no forge on PATH', { env: { PATH: '/usr/bin:/bin' } });
  });
});

test('F8: an http RPC is accepted on 127.0.0.1, ::1 and localhost only; another host is refused before any request, named by its host', async () => {
  await withFixture({}, async (fx) => {
    const port = new URL(fx.sepolia.url).port;
    const viaAny = `http://0.0.0.0:${port}/v2/${SECRET}`;
    // fixture: 0.0.0.0 reaches the local stub (no network), so only the scheme rule can refuse it
    const probe = await fetch(viaAny, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }) });
    assert.equal((await probe.json()).result, hex(SEPOLIA), 'fixture: 0.0.0.0 does not reach the stub here');
    const requests = fx.sepolia.st.requests;
    const r = await refusedBeforeKey(fx, SIM('src-wrap'), 'http on 0.0.0.0', { env: { PC_RPC_11155111: viaAny } });
    assert.ok(lastLine(r.err).includes('0.0.0.0'), `the refusal does not name the host: ${lastLine(r.err)}`);
    assert.equal(fx.sepolia.st.requests, requests, 'an http endpoint on another host than loopback was contacted');
    const v6 = await stub(SEPOLIA, '::1');
    try {
      for (const [label, url] of [['127.0.0.1', fx.sepolia.url], ['localhost', `http://localhost:${port}/v2/${SECRET}`], ['::1', v6.url]]) {
        await simulated(fx, 'src-wrap', `http on ${label}`, { env: { PC_RPC_11155111: url } });
      }
    } finally { v6.close(); }
  });
});

test('F9: a simulation log whose last line is a footer printed by forge, without the run token, opens no broadcast', async () => {
  await withFixture({ sealed: true }, async (fx) => {
    // forge prints a footer of its own and is still running when run-step stops: the log ends on forge's line
    fx.setForge({ forgedFooter: true, hang: true });
    const before = listing(fx.logDir);
    const p = spawn(process.execPath, [join(fx.repo, 'test-layerzero', 'run-step.mjs'), ...SIM('src-wrap')], { cwd: fx.repo, env: fx.env, stdio: 'ignore' });
    const closed = new Promise((ok) => p.on('close', ok));
    // forge has printed everything once it waits (forge.pid); run-step then gets a moment to write it to the log (it
    // tees as it comes in round 1: the log ends on the forged line). A log that holds no footer at all must be refused
    // just the same, so the broadcast below is judged either way.
    const pidFile = join(fx.bin, 'forge.pid');
    for (let i = 0; i < 600 && !existsSync(pidFile); i++) await sleep(50);
    const forgeWaited = existsSync(pidFile);
    for (let i = 0; i < 100; i++) {
      const added = (listing(fx.logDir) ?? []).filter((n) => !before.includes(n));
      if (added.length === 1 && lastLine(readFileSync(join(fx.logDir, added[0]), 'utf8')) === FORGED_FOOTER) break;
      await sleep(50);
    }
    p.kill('SIGKILL');
    await closed;
    fx.stopForge();
    assert.ok(forgeWaited, 'fixture: the simulation never reached forge');
    fx.setForge({});
    await broadcastRefused(fx, 'a forged footer without the run token');
  });
});

test('F9: the exit code is in the log before run-step reads the chain after forge', async () => {
  await withFixture({}, async (fx) => {
    fx.setForge({ exit: 7, markDone: true });
    // every request that comes once forge has ended is held: run-step is stopped while it waits
    fx.sepolia.st.gate = () => existsSync(join(fx.bin, 'forge-done'));
    const before = listing(fx.logDir);
    const p = spawn(process.execPath, [join(fx.repo, 'test-layerzero', 'run-step.mjs'), ...SIM('src-wrap')], { cwd: fx.repo, env: fx.env, stdio: 'ignore' });
    let done = false;
    const closed = new Promise((ok) => p.on('close', () => { done = true; ok(); }));
    for (let i = 0; i < 600 && !done && fx.sepolia.st.held.length === 0; i++) await sleep(50);
    const held = fx.sepolia.st.held.length > 0;
    p.kill('SIGKILL');
    await closed;
    fx.sepolia.st.gate = null;
    assert.ok(existsSync(join(fx.bin, 'forge-done')), 'fixture: forge did not run');
    const log = newLog(fx.logDir, before, 'stopped after forge');
    const exits = log.lines.slice(1).map(runStepFields).filter((f) => f && 'exit' in f);
    assert.ok(exits.length > 0 && exits.at(-1).exit === '7',
      `the log holds no exit=7 line${held ? ' when run-step was stopped while reading the chain after forge' : ''}: ${log.lines.slice(-2).join(' | ')}`);
  });
});

test('F9: each run carries a random token of its own in its header and its footer', async () => {
  await withFixture({}, async (fx) => {
    const tokens = [];
    for (const i of [1, 2]) {
      const before = listing(fx.logDir);
      await simulated(fx, 'src-wrap', `run ${i}`);
      const log = newLog(fx.logDir, before, `run ${i}`);
      const h = runStepFields(log.lines[0]), f = runStepFields(log.lines.at(-1));
      assert.ok(h && f, `run ${i}: no header or no footer`);
      // the token: a field outside the plan's own, in the header and in the footer with the same value, 16 characters
      // or more
      const shared = Object.keys(h).filter((k) => !KNOWN_KEYS.has(k) && k in f && f[k] === h[k] && h[k].length >= 16);
      assert.ok(shared.length > 0, `run ${i}: the header and the footer share no token: ${log.lines[0]} / ${log.lines.at(-1)}`);
      tokens.push(Object.fromEntries(shared.map((k) => [k, h[k]])));
    }
    assert.ok(Object.keys(tokens[0]).some((k) => k in tokens[1] && tokens[0][k] !== tokens[1][k]), 'two runs carry the same token: it is not drawn per run');
  });
});

test('F10: a tracked file hidden from git status (assume-unchanged, skip-worktree, an fsmonitor that says nothing changed) is refused', async () => {
  await withFixture({}, async (fx) => {
    const sol = join(fx.repo, SOL);
    const original = readFileSync(sol, 'utf8');
    const edit = () => { writeFileSync(sol, `${original}\n// changed behind git status\n`); chmodSync(sol, 0o644); };
    const restore = () => { writeFileSync(sol, original); chmodSync(sol, 0o644); };
    // the fixture proves each case: git status, as run-step ran it in round 1, sees nothing
    const hidden = (label) => {
      const s = spawnSync('git', ['--no-optional-locks', 'status', '--porcelain=v1', '--untracked-files=all'], { cwd: fx.repo, encoding: 'utf8', env: gitEnv(fx.home) });
      assert.equal(s.stdout, '', `fixture (${label}): git status still shows a change, so the case proves nothing: ${s.stdout}`);
    };
    for (const flag of ['assume-unchanged', 'skip-worktree']) {
      fx.git(['update-index', `--${flag}`, SOL]);
      edit();
      hidden(flag);
      await refusedBeforeKey(fx, SIM('src-wrap'), `an edited .sol flagged ${flag}`);
      restore();
      await refusedBeforeKey(fx, SIM('src-wrap'), `an unedited .sol flagged ${flag}`);
      fx.git(['update-index', `--no-${flag}`, SOL]);
    }
    await simulated(fx, 'src-wrap', 'no flag left');
    const hook = join(fx.base, 'fsmonitor-hook');
    writeFileSync(hook, "#!/bin/sh\n# fsmonitor hook, protocol 2: a token, then no path (nothing changed)\nprintf 'fixture-token\\0'\n");
    chmodSync(hook, 0o700);
    fx.git(['config', 'core.fsmonitor', hook]);
    fx.git(['config', 'core.fsmonitorHookVersion', '2']);
    fx.git(['status', '--porcelain']);
    fx.git(['status', '--porcelain']);
    edit();
    hidden('fsmonitor');
    await refusedBeforeKey(fx, SIM('src-wrap'), 'an edited .sol that an fsmonitor hook hides');
  });
});

test('F11: the refusals that come before a key leave scripts/with-key.mjs unrun, and an accepted run does run it', async () => {
  await withFixture({}, async (fx) => {
    // the witness can say yes: an accepted simulation derives the signer, and with-key clears the dead helper's folder
    const w = keyWitness(fx);
    await simulated(fx, 'src-wrap', 'control', { env: { TMPDIR: w.dir } });
    assert.ok(!w.untouched(), 'fixture: an accepted run left the dead helper folder, so the witness cannot see with-key run');
    const loose = join(fx.keys, 'loose.env');
    writeFileSync(loose, readFileSync(fx.keyFile));
    chmodSync(loose, 0o644);
    await refusedBeforeKey(fx, ['no-such-step', '--key', KEY_NAME], 'an unknown step');
    await refusedBeforeKey(fx, SIM('src-wrap'), 'ENV_FILE unset', { unset: ['ENV_FILE'] });
    await refusedBeforeKey(fx, SIM('src-wrap'), 'a key file of mode 644', { env: { ENV_FILE: loose } });
    await refusedBeforeKey(fx, SIM('src-wrap'), 'PC_STEP_LOG_DIR unset', { unset: ['PC_STEP_LOG_DIR'] });
    const inside = folder(join(fx.repo, 'run-logs'));
    await refusedBeforeKey(fx, SIM('src-wrap'), 'a log folder inside the tree', { env: { PC_STEP_LOG_DIR: inside } });
    rmSync(inside, { recursive: true, force: true });
    await refusedBeforeKey(fx, SIM('src-wrap'), 'PC_RPC_11155111 unset', { unset: ['PC_RPC_11155111'] });
    fx.sepolia.st.chainId = 1;
    await refusedBeforeKey(fx, SIM('src-wrap'), 'chain id 1 on a Sepolia step');
    fx.sepolia.st.chainId = SEPOLIA;
    fx.sepolia.st.status = 500;
    await refusedBeforeKey(fx, SIM('src-wrap'), 'an RPC answering HTTP 500');
    fx.sepolia.st.status = 200;
    writeFileSync(join(fx.repo, 'notes.txt'), 'an untracked file\n');
    await refusedBeforeKey(fx, SIM('src-wrap'), 'an untracked file outside the allowlist');
    rmSync(join(fx.repo, 'notes.txt'));
    fx.git(['remote', 'set-url', 'origin', 'https://github.com/another-org/programmable-compliance.git']);
    await refusedBeforeKey(fx, SIM('src-wrap'), 'a foreign origin');
    fx.git(['remote', 'set-url', 'origin', ORIGIN_HTTPS]);
    rmSync(join(fx.repo, 'lib', 'fixture-dep'), { recursive: true, force: true });
    await refusedBeforeKey(fx, SIM('src-wrap'), 'a dependency missing from lib/');
  });
});

test('F11: a log folder of mode 755 is refused by the early check, before with-key runs', async () => {
  await withFixture({}, async (fx) => {
    const wide = folder(join(fx.base, 'logs755'), 0o755);
    await refusedBeforeKey(fx, SIM('src-wrap'), 'a log folder of mode 755', { env: { PC_STEP_LOG_DIR: wide } });
  });
});

test('F11: a source_commit that is not an ancestor of HEAD, or no commit of the tree, is refused', async () => {
  await withFixture({}, async (fx) => {
    // a commit on a side branch that touches an allowed file only: git diff against it lists allowed files, so its
    // ancestry alone decides
    fx.git(['checkout', '-q', '-b', 'side']);
    touchJson(fx, PRIVATE_TRACKER);
    fx.git(['commit', '-q', '--no-verify', '-am', 'a tracker change on a side branch']);
    const side = fx.head();
    fx.git(['checkout', '-q', 'main']);
    editPin(fx, (pin) => { pin.source_commit = side; });
    fx.git(['commit', '-q', '--no-verify', '-am', 'sealed on the side commit']);
    normalize(fx.repo);
    await refusedBeforeKey(fx, SIM('src-wrap'), 'source_commit on a side branch, not an ancestor of HEAD');
    editPin(fx, (pin) => { pin.source_commit = randomBytes(20).toString('hex'); });
    fx.git(['commit', '-q', '--no-verify', '-am', 'sealed on a commit the tree does not hold']);
    normalize(fx.repo);
    await refusedBeforeKey(fx, SIM('src-wrap'), 'source_commit that is no commit of the tree');
  });
});

test("F11: GIT_DIR-style variables of the caller do not change the tree run-step checks", async () => {
  await withFixture({}, async (fx) => {
    // the tree holds an uncommitted .sol change; another repository holds the same change committed, the public origin
    // and the same excludes: a git that followed the caller's GIT_DIR there would find nothing to refuse
    const sol = join(fx.repo, SOL);
    const changed = `${readFileSync(sol, 'utf8')}\n// committed only in the other repository\n`;
    const alt = join(fx.base, 'alt');
    git(fx.base, fx.home, ['clone', '-q', '--no-hardlinks', fx.repo, alt]);
    git(alt, fx.home, ['remote', 'set-url', 'origin', ORIGIN_HTTPS]);
    copyFileSync(join(fx.repo, '.git', 'info', 'exclude'), join(alt, '.git', 'info', 'exclude'));
    writeFileSync(join(alt, SOL), changed);
    git(alt, fx.home, ['commit', '-q', '--no-verify', '-am', 'the change, committed elsewhere']);
    writeFileSync(sol, changed);
    chmodSync(sol, 0o644);
    const seen = spawnSync('git', ['--no-optional-locks', 'status', '--porcelain=v1', '--untracked-files=all'],
      { cwd: fx.repo, encoding: 'utf8', env: { ...gitEnv(fx.home), GIT_DIR: join(alt, '.git') } });
    assert.equal(seen.stdout, '', `fixture: with GIT_DIR on the other repository, git still sees a change in the tree: ${seen.stdout}`);
    await refusedBeforeKey(fx, SIM('src-wrap'), 'GIT_DIR names a clean repository', { env: { GIT_DIR: join(alt, '.git') } });
  });
});
