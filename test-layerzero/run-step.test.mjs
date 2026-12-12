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
// R2b-3b (the residuals of the round-2 security review): the caller's git configuration cannot hide an untracked file or
// a submodule change from the clean-tree check; both forge runs pass --force; the two trackers and
// corridor-reference.json are held to the pin's rule.
// R2b-3b part 2 (the owner's rulings of 2026-12-12): ethers loads only after the walk of its folder and of its
// dependencies' (Q1); an absent tracker or corridor-reference.json is refused (Q2); an untracked file hidden by an ignore
// rule of the tree, or an edit hidden by a clean filter, is refused (Q4).
// R2b-3b round 3 (the lead's rulings R1 to R5 on the reviews of c980fbc2): each submodule checked out at its gitlink, its
// own index unflagged and its files as on disk, without filters (R1); a top-level remappings.txt that git does not track,
// or an untracked entry directly under lib/ that scripts/corridor-deps.json does not name, refused (R2); ws's optional
// native modules off when ethers loads (R4); ethers loaded only after the tree check (R5); nothing untracked inside a
// submodule, and nothing inside its nested gitlink folders (R6).
// Run: node --test test-layerzero/run-step.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync, statSync, lstatSync,
  readdirSync, copyFileSync, symlinkSync, readlinkSync, realpathSync, appendFileSync, cpSync, utimesSync, renameSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

// ---------------------------------------------------------------------------------------------------------------
// R2b-3b: the three residuals of the round-2 security review (approved, none blocking; each needs the same user, or a
// group member on a shared host).
//   1. git reads the caller's configuration: an ignore file can hide an untracked file from the clean-tree check, and a
//      submodule setting can hide a change inside lib/forge-std, which every corridor script compiles through. Contract:
//      run-step's git calls carry -c core.excludesFile=/dev/null, and its status runs with --ignore-submodules=none.
//   2. out-lz/ and cache-lz/ lie outside git's view and forge reuses a cached artifact. Contract: both forge runs, the
//      simulation and the broadcast, pass --force. (Its other half, the ethers folder with-key loads, is witnessed in
//      scripts/with-key.test.mjs.)
//   3. the two trackers and corridor-reference.json were read through a link, with no owner or mode check. Contract:
//      the four recorded files get the pin's rule (a regular file of this user, not a link, writable by no one else),
//      checked before any key.
// Each case is a subtest that restores the fixture whatever its outcome, so every case shows its own result. The
// settings of residual 1 are measured on git 2.54.0: each hides its change from the status run-step ran before R2b-3b,
// and the two flags of the contract show it again.

/** git status as run-step ran it before R2b-3b, in the caller's configuration: the fixture's HOME (its .gitconfig and
 *  .config/git/ignore are read), the system file off, `extra` added. A case proves something only when this lists
 *  nothing of what the case changed. */
function statusWithoutTheFlags(fx, extra = {}) {
  const r = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--untracked-files=all'],
    { cwd: fx.repo, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: fx.home, GIT_CONFIG_NOSYSTEM: '1', ...extra } });
  assert.equal(r.status, 0, `fixture: git status failed: ${r.stderr}`);
  return r.stdout;
}

test("residual 1: an untracked .sol that the caller's ignore files hide from git status is refused before any key; the same settings with nothing hidden are accepted", async (t) => {
  await withFixture({}, async (fx) => {
    const rel = 'test-layerzero/HiddenStep.s.sol';
    const sol = join(fx.repo, rel);
    const write = () => {
      writeFileSync(sol, '// SPDX-License-Identifier: MIT\npragma solidity 0.8.28;\n\ncontract HiddenStep {}\n');
      chmodSync(sol, 0o644);
    };
    const named = /^run-step: refused: tree: .*HiddenStep\.s\.sol/;
    // control: in plain sight, this .sol is refused by the tree check
    write();
    const plain = await refusedBeforeKey(fx, SIM('src-wrap'), 'the untracked .sol in plain sight');
    assert.match(lastLine(plain.err), named, `the untracked .sol in plain sight: not refused by the tree check naming it: ${lastLine(plain.err)}`);
    rmSync(sol);

    const list = join(fx.base, 'caller-ignore-list');
    writeFileSync(list, 'HiddenStep.s.sol\n');
    chmodSync(list, 0o600);
    const gitconfig = join(fx.home, '.gitconfig');
    const xdg = join(fx.home, '.config');
    const globalFile = join(fx.base, 'caller-global-config');
    writeFileSync(globalFile, `[core]\n\texcludesFile = ${list}\n`);
    chmodSync(globalFile, 0o600);
    // [the setting, the caller's extra environment, set, unset]
    const cases = [
      ['core.excludesFile in HOME/.gitconfig', {},
        () => { writeFileSync(gitconfig, `[core]\n\texcludesFile = ${list}\n`); chmodSync(gitconfig, 0o600); },
        () => rmSync(gitconfig, { force: true })],
      ["git's default ignore file HOME/.config/git/ignore, with no core.excludesFile set", {},
        () => { folder(xdg); folder(join(xdg, 'git')); writeFileSync(join(xdg, 'git', 'ignore'), 'HiddenStep.s.sol\n'); },
        () => rmSync(xdg, { recursive: true, force: true })],
      ['core.excludesFile in the file GIT_CONFIG_GLOBAL names', { GIT_CONFIG_GLOBAL: globalFile }, () => {}, () => {}],
    ];
    for (const [setting, env, set, unset] of cases) {
      await t.test(`an untracked .sol hidden by ${setting}`, async () => {
        set();
        try {
          write();
          assert.equal(statusWithoutTheFlags(fx, env), '', `fixture (${setting}): git status still lists the .sol, so the case proves nothing`);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), `an untracked .sol hidden by ${setting}`, { env });
          assert.match(lastLine(r.err), named, `${setting}: not refused by the tree check naming the .sol: ${lastLine(r.err)}`);
          rmSync(sol);
          // the setting itself is not what is refused
          await simulated(fx, 'src-wrap', `${setting} in place, nothing hidden`, { env });
        } finally { rmSync(sol, { force: true }); unset(); }
      });
    }
  });
});

/** lib/forge-std made a submodule of the fixture tree, as it is in this repository (.gitmodules, copied from the
 *  worktree, names it): a repository of its own at that path, committed in the tree as a gitlink. Returns its folder. */
function addForgeStd(fx) {
  assert.match(readFileSync(join(fx.repo, '.gitmodules'), 'utf8'), /\[submodule "lib\/forge-std"\]\s+path = lib\/forge-std\s/,
    'fixture: .gitmodules does not name the submodule lib/forge-std');
  const dir = join(fx.repo, 'lib', 'forge-std');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'Test.sol'), '// SPDX-License-Identifier: MIT\npragma solidity 0.8.28;\n\nabstract contract FixtureTest {}\n');
  git(dir, fx.home, ['init', '-q', '--initial-branch=main']);
  git(dir, fx.home, ['add', '-A']);
  git(dir, fx.home, ['commit', '-q', '--no-verify', '-m', 'a forge-std of the fixture']);
  fx.git(['-c', 'advice.addEmbeddedRepo=false', 'add', 'lib/forge-std']);
  fx.git(['commit', '-q', '--no-verify', '-m', 'lib/forge-std as a submodule']);
  normalize(fx.repo);
  return dir;
}

test("residual 1: a change inside the submodule lib/forge-std that a submodule setting hides from git status is refused before any key; the settings with nothing changed are accepted", async (t) => {
  await withFixture({}, async (fx) => {
    const dir = addForgeStd(fx);
    const sol = join(dir, 'src', 'Test.sol');
    const original = readFileSync(sol, 'utf8');
    const extra = join(dir, 'src', 'Extra.sol');
    const gitconfig = join(fx.home, '.gitconfig');
    const inHome = (text) => [() => { writeFileSync(gitconfig, text); chmodSync(gitconfig, 0o600); }, () => rmSync(gitconfig, { force: true })];
    const ignore = (value) => inHome(`[submodule "lib/forge-std"]\n\tignore = ${value}\n`);
    const inTree = [() => fx.git(['config', 'submodule.lib/forge-std.ignore', 'all']),
      () => fx.git(['config', '--unset-all', 'submodule.lib/forge-std.ignore'])];
    const edited = ['an edited file',
      () => { writeFileSync(sol, `${original}// edited inside the submodule\n`); chmodSync(sol, 0o644); },
      () => { writeFileSync(sol, original); chmodSync(sol, 0o644); }];
    const untracked = ['an untracked file',
      () => { writeFileSync(extra, '// an untracked file inside the submodule\n'); chmodSync(extra, 0o644); },
      () => rmSync(extra, { force: true })];
    const moved = ['a commit the tree does not record',
      () => git(dir, fx.home, ['commit', '-q', '--no-verify', '--allow-empty', '-m', 'a commit the tree does not record']),
      () => git(dir, fx.home, ['reset', '-q', '--hard', 'HEAD~1'])];
    // [the setting, [set, unset], the change]
    const cases = [
      ['submodule.lib/forge-std.ignore=all in HOME/.gitconfig', ignore('all'), edited],
      ['submodule.lib/forge-std.ignore=dirty in HOME/.gitconfig', ignore('dirty'), edited],
      ['submodule.lib/forge-std.ignore=untracked in HOME/.gitconfig', ignore('untracked'), untracked],
      ['submodule.lib/forge-std.ignore=all in HOME/.gitconfig', ignore('all'), moved],
      ['diff.ignoreSubmodules=all in HOME/.gitconfig', inHome('[diff]\n\tignoreSubmodules = all\n'), edited],
      ["submodule.lib/forge-std.ignore=all in the tree's own .git/config", inTree, edited],
    ];
    await simulated(fx, 'src-wrap', 'lib/forge-std unchanged, no setting');
    for (const [setting, [set, unset], [what, change, undo]] of cases) {
      const label = `${what} inside lib/forge-std, hidden by ${setting}`;
      await t.test(label, async () => {
        let changed = false;
        set();
        try {
          change();
          changed = true;
          assert.equal(statusWithoutTheFlags(fx), '', `fixture (${label}): git status still lists lib/forge-std, so the case proves nothing`);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
          assert.match(lastLine(r.err), /^run-step: refused: tree: .*lib\/forge-std/, `${label}: not refused by the tree check naming lib/forge-std: ${lastLine(r.err)}`);
          undo();
          changed = false;
          // the setting itself is not what is refused
          await simulated(fx, 'src-wrap', `${setting} in place, lib/forge-std unchanged`);
        } finally {
          if (changed) undo();
          unset();
        }
      });
    }
  });
});

test("residual 2: both forge runs, the simulation and the broadcast, pass --force (an artifact cached in out-lz/ or cache-lz/, which git ignores, is never reused)", async (t) => {
  await withFixture({ sealed: true }, async (fx) => {
    await simulated(fx, 'src-wrap', 'the Sepolia simulation');
    await broadcastAccepted(fx, 'the broadcast');
    await simulated(fx, 'dest-wrap-sgd', 'the Arbitrum simulation');
    const calls = fx.scripts();
    assert.equal(calls.length, 3, `fixture: forge script ran ${calls.length} times, expected three`);
    assert.ok(!calls[0].argv.includes('--broadcast') && calls[1].argv.includes('--broadcast'), 'fixture: the second forge call is not the broadcast');
    for (const [label, call] of [['the Sepolia simulation', calls[0]], ['the broadcast', calls[1]], ['the Arbitrum simulation', calls[2]]]) {
      await t.test(`${label} passes --force`, () => {
        assert.ok(call.argv.includes('--force'), `${label}: forge ran without --force: ${JSON.stringify(call.argv)}`);
      });
    }
  });
});

// The four files the clean-tree check lets differ from HEAD: a case of residual 3 proves something only when git status
// lists nothing else, so that the file rule alone can refuse.
const RECORDED = [PIN, PRIVATE_TRACKER, PUBLIC_TRACKER, REFERENCE];

test("residual 3: each tracker and corridor-reference.json is held to the pin's rule: a link, a mode writable by group or others, or a folder in its place is refused before any key, naming the file", async (t) => {
  await withFixture({}, async (fx) => {
    for (const [n, rel] of [PRIVATE_TRACKER, PUBLIC_TRACKER, REFERENCE].entries()) {
      const p = join(fx.repo, rel);
      const original = readFileSync(p);
      // the same bytes, a regular file of this user of mode 600, outside the tree: only "not a link" can refuse the link
      const outside = join(fx.base, `recorded-copy-${n}.json`);
      writeFileSync(outside, original);
      chmodSync(outside, 0o600);
      const restore = () => { rmSync(p, { recursive: true, force: true }); writeFileSync(p, original); chmodSync(p, 0o644); };
      const cases = [
        ['a link to the same bytes outside the tree', () => { rmSync(p); symlinkSync(outside, p); }],
        ['mode 664', () => chmodSync(p, 0o664)],
        ['mode 646', () => chmodSync(p, 0o646)],
        ['an empty folder in its place', () => { rmSync(p); folder(p); }],
      ];
      for (const [what, make] of cases) {
        const label = `${rel}: ${what}`;
        await t.test(label, async () => {
          try {
            make();
            const listed = statusWithoutTheFlags(fx).split('\n').filter(Boolean).map((l) => l.slice(3));
            assert.deepEqual(listed.filter((x) => !RECORDED.includes(x)), [], `fixture (${label}): git status lists another file, so the tree check alone would refuse: ${listed.join(', ')}`);
            const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
            assert.ok(lastLine(r.err).includes(rel), `${label}: the refusal does not name ${rel}: ${lastLine(r.err)}`);
          } finally { restore(); }
        });
      }
    }
    await simulated(fx, 'src-wrap', 'the three files restored: regular files of this user, mode 644');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-3b part 2: the owner's rulings of 2026-12-12 (Q1, Q2, Q4; each the recommended option).

/** git status with residual 1's contract flags (-c core.excludesFile=/dev/null, --ignore-submodules=none) in the
 *  caller's configuration (the fixture's HOME), plus -c core.attributesFile=/dev/null when `attributesOff`. A case of
 *  Q4 proves something only when this lists nothing: the flags already in the contract would let it through. */
function statusWithTheFlags(fx, { attributesOff = false } = {}) {
  const r = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.excludesFile=/dev/null',
    ...(attributesOff ? ['-c', 'core.attributesFile=/dev/null'] : []),
    'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none'],
  { cwd: fx.repo, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: fx.home, GIT_CONFIG_NOSYSTEM: '1' } });
  assert.equal(r.status, 0, `fixture: git status failed: ${r.stderr}`);
  return r.stdout;
}

// Q1: ethers loads after the walk. run-step.mjs imported ethers statically (getAddress, parseEther), and with-key.mjs,
// which it imports for cheminSur, did too: a module planted in node_modules ran before any check. Contract: run-step
// loads no ethers module before it has walked under rule F the folder of the ethers package it will load and the folder
// of each package of ethers' package.json dependencies as resolved from there (at least @noble/curves, @noble/hashes and
// aes-js). The fixture's node_modules, a link to this worktree's, is replaced by a folder of full copies; in the copies
// of ethers and @noble/hashes the modules every import of them reaches end with a planted line that appends its name to
// a marker file outside the tree: no line in the marker after a run means no planted code ran.

let plants = 0;
/** Appends to a module a line that records in `marker` that it was loaded, in the module's own syntax. */
function plant(file, marker, label, esm) {
  assert.ok(existsSync(file), `fixture: ${file} does not exist, a plant there would prove nothing`);
  const binding = `plantedAppend${++plants}`;
  appendFileSync(file, esm
    ? `\nimport { appendFileSync as ${binding} } from 'node:fs';\n${binding}(${JSON.stringify(marker)}, ${JSON.stringify(`${label}\n`)});\n`
    : `\nrequire('node:fs').appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(`${label}\n`)});\n`);
}

/** The fixture's node_modules link replaced by a folder of copies, ethers and @noble/hashes planted. */
function plantModules(fx) {
  const modules = join(fx.repo, 'node_modules');
  assert.ok(lstatSync(modules).isSymbolicLink(), 'fixture: node_modules is not the link copyTree makes');
  rmSync(modules); // the link, not its target
  mkdirSync(modules);
  for (const name of readdirSync(join(RACINE, 'node_modules'))) {
    if (name.startsWith('.')) continue; // npm's own lock file
    cpSync(join(RACINE, 'node_modules', name), join(modules, name), { recursive: true });
  }
  const marker = join(fx.base, 'loaded');
  for (const build of ['lib.esm', 'lib.commonjs']) {
    for (const m of ['index.js', '_version.js']) plant(join(modules, 'ethers', build, m), marker, `ethers ${build}/${m}`, build === 'lib.esm');
  }
  plant(join(modules, '@noble', 'hashes', 'esm', 'utils.js'), marker, '@noble/hashes esm/utils.js', true);
  plant(join(modules, '@noble', 'hashes', 'utils.js'), marker, '@noble/hashes utils.js', false);
  normalize(fx.repo);
  return {
    modules,
    loaded: () => (existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter(Boolean) : []),
    forget: () => rmSync(marker, { force: true }),
  };
}

test('Q1: run-step loads ethers only after walking the ethers it will load and its dependencies: a planted module in a group-writable folder never runs, and the run is refused before any key, naming the folder', async (t) => {
  await withFixture({}, async (fx) => {
    const p = plantModules(fx);
    // control: the copies, nothing group-writable, are accepted, and the planted lines run when ethers loads
    await simulated(fx, 'src-wrap', 'control: node_modules copied and planted, nothing group-writable');
    const seen = p.loaded();
    assert.ok(seen.some((l) => l.startsWith('ethers ')), `fixture: the planted ethers did not run in an accepted run: ${JSON.stringify(seen)}`);
    assert.ok(seen.some((l) => l.startsWith('@noble/hashes ')), `fixture: the planted @noble/hashes did not run in an accepted run: ${JSON.stringify(seen)}`);
    for (const name of ['ethers', '@noble/hashes', '@noble/curves', 'aes-js']) {
      const dir = join(p.modules, name);
      const label = `${name} in node_modules group-writable (775)`;
      await t.test(label, async () => {
        p.forget();
        const mode = lstatSync(dir).mode & 0o7777;
        chmodSync(dir, 0o775);
        let r;
        try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label); } finally { chmodSync(dir, mode); }
        assert.deepEqual(p.loaded(), [], `${label}: a planted module ran: ethers or a dependency was loaded before the walk refused`);
        const last = lastLine(r.err);
        assert.ok(last.includes(dir) || last.includes(realpathSync.native(dir)), `${label}: the refusal does not name ${dir}: ${last}`);
      });
    }
    p.forget();
    await simulated(fx, 'src-wrap', 'the folders restored to their modes');
  });
});

// Q2: absent recorded files. An absent pin is refused today; an absent tracker or corridor-reference.json was digested
// as "absent" and the run went on. Contract: each of the three absent is refused before any key is read, naming it.
test('Q2: an absent tracker (either) or an absent corridor-reference.json is refused before any key, naming it, as an absent pin is; all present, the run is accepted', async (t) => {
  await withFixture({}, async (fx) => {
    await simulated(fx, 'src-wrap', 'control: the four recorded files present');
    for (const rel of [PIN, PRIVATE_TRACKER, PUBLIC_TRACKER, REFERENCE]) {
      const label = `${rel} absent${rel === PIN ? ' (refused today, the reference of the three others)' : ''}`;
      await t.test(label, async () => {
        const p = join(fx.repo, rel);
        const original = readFileSync(p);
        try {
          rmSync(p);
          // git status lists the deletion only, a path the clean-tree check lets differ: the tree check cannot refuse it
          const listed = statusWithTheFlags(fx).split('\n').filter(Boolean);
          assert.deepEqual(listed, [` D ${rel}`], `fixture (${label}): git status does not list the deletion alone: ${listed.join(', ')}`);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
          assert.ok(lastLine(r.err).includes(rel), `${label}: the refusal does not name ${rel}: ${lastLine(r.err)}`);
        } finally { writeFileSync(p, original); chmodSync(p, 0o644); }
      });
    }
    await simulated(fx, 'src-wrap', 'the four recorded files restored');
  });
});

// Q4: three more ways to hide a file from the clean-tree check, past residual 1's flags (measured on git 2.54.0, each
// proven again below on the fixture). Contract: an ignored or excluded untracked file under test-layerzero/ (the src,
// test and script folder of profile lz), scripts/ or examples/corridor-fx/ is refused before any key, whatever rule
// ignores it; a same-size edit of a tracked source that a clean filter hides is refused before any key, whether the
// filter comes from a global core.attributesFile or from .git/info/attributes with its driver in .git/config, and
// whether or not the caller's own git status has since refreshed the index under the filter (after which git status
// trusts the recorded stat, even with -c core.attributesFile=/dev/null); the committed .gitignore's root build and
// dependency folders stay accepted.
test('Q4: an untracked file under test-layerzero/, scripts/ or examples/corridor-fx/ hidden by an ignore rule of the tree (a .gitignore that ignores itself, .git/info/exclude, a rule of the committed .gitignore) is refused before any key, naming it; the rule with nothing hidden is accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const exclude = join(fx.repo, '.git', 'info', 'exclude');
    const excludeBefore = readFileSync(exclude, 'utf8');
    // a file of mode 644 in folders writable by no one else, whatever the umask
    const put = (rel, text) => {
      const p = join(fx.repo, rel);
      mkdirSync(dirname(p), { recursive: true });
      for (let d = dirname(p); d.startsWith(fx.repo + sep); d = dirname(d)) chmodSync(d, lstatSync(d).mode & 0o7755);
      writeFileSync(p, text);
      chmodSync(p, 0o644);
    };
    const drop = (...rels) => { for (const rel of rels) rmSync(join(fx.repo, rel), { recursive: true, force: true }); };
    const excluding = (line) => writeFileSync(exclude, `${excludeBefore}${line}\n`);
    const sol = '// SPDX-License-Identifier: MIT\npragma solidity 0.8.28;\n\ncontract HiddenStep {}\n';
    const mjs = '// SPDX-License-Identifier: AGPL-3.0\nexport const hidden = true;\n';
    // label; set: the rule and the hidden file; unset; control: the rule alone, nothing hidden (null when the rule is
    // itself a hidden file); named: what the refusal must name
    const cases = [
      { label: 'a .gitignore under test-layerzero/ that ignores itself and a .sol beside it',
        set: () => { put('test-layerzero/.gitignore', '.gitignore\nHiddenStep.s.sol\n'); put('test-layerzero/HiddenStep.s.sol', sol); },
        unset: () => drop('test-layerzero/.gitignore', 'test-layerzero/HiddenStep.s.sol'),
        control: null, named: /test-layerzero\/(\.gitignore|HiddenStep\.s\.sol)/ },
      { label: "a .sol under test-layerzero/ excluded through the tree's .git/info/exclude",
        set: () => { excluding('HiddenStep.s.sol'); put('test-layerzero/HiddenStep.s.sol', sol); },
        unset: () => { writeFileSync(exclude, excludeBefore); drop('test-layerzero/HiddenStep.s.sol'); },
        control: () => excluding('HiddenStep.s.sol'), named: /test-layerzero\/HiddenStep\.s\.sol/ },
      { label: "a module under scripts/ excluded through the tree's .git/info/exclude",
        set: () => { excluding('/scripts/hidden-helper.mjs'); put('scripts/hidden-helper.mjs', mjs); },
        unset: () => { writeFileSync(exclude, excludeBefore); drop('scripts/hidden-helper.mjs'); },
        control: () => excluding('/scripts/hidden-helper.mjs'), named: /scripts\/hidden-helper\.mjs/ },
      { label: 'a .gitignore under examples/corridor-fx/ that ignores itself and a module beside it',
        set: () => { put('examples/corridor-fx/.gitignore', '.gitignore\nhidden-step.mjs\n'); put('examples/corridor-fx/hidden-step.mjs', mjs); },
        unset: () => drop('examples/corridor-fx/.gitignore', 'examples/corridor-fx/hidden-step.mjs'),
        control: null, named: /examples\/corridor-fx\/(\.gitignore|hidden-step\.mjs)/ },
      { label: "a .sol under test-layerzero/out/, ignored by the committed .gitignore's out/ rule (forge's src folder is test-layerzero)",
        set: () => {
          put('test-layerzero/out/HiddenStep.s.sol', sol);
          assert.match(fx.git(['-c', 'core.excludesFile=/dev/null', 'check-ignore', '-v', 'test-layerzero/out/HiddenStep.s.sol']), /^\.gitignore:\d+:out\/\t/,
            'fixture: the committed .gitignore does not ignore test-layerzero/out/');
        },
        unset: () => drop('test-layerzero/out'),
        control: null, named: /test-layerzero\/out\// },
    ];
    await simulated(fx, 'src-wrap', 'control: nothing hidden');
    for (const c of cases) {
      await t.test(c.label, async () => {
        try {
          c.set();
          assert.equal(statusWithTheFlags(fx), '', `fixture (${c.label}): git status with residual 1's flags lists the file, so the case proves nothing`);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.label);
          assert.match(lastLine(r.err), c.named, `${c.label}: the refusal does not name the hidden file: ${lastLine(r.err)}`);
        } finally { c.unset(); }
        if (c.control) {
          try {
            c.control();
            await simulated(fx, 'src-wrap', `${c.label}: the rule in place, nothing hidden`);
          } finally { c.unset(); }
        }
      });
    }
    // the committed .gitignore's root build folders are not a refusal (node_modules is the fixture's link). Round 3: the
    // dependency folders lib/oz4/, lib/solidity-bytes-utils/ and lib/layerzero-v2/ left this case: under the lead's
    // ruling R2 an untracked entry directly under lib/ is accepted only when scripts/corridor-deps.json names it, and this
    // fixture's names lib/fixture-dep alone; the R2 test below accepts the three, fetched and named as in this repository.
    await t.test("files in the committed .gitignore's root build folders are accepted", async () => {
      const files = ['out-lz/RedeploySource.s.sol/RedeploySource.json', 'cache-lz/solidity-files-cache.json',
        'broadcast/RedeploySource.s.sol/11155111/run-latest.json'];
      try {
        for (const rel of files) {
          put(rel, '{}\n');
          assert.match(fx.git(['-c', 'core.excludesFile=/dev/null', 'check-ignore', '-v', rel]), /^\.gitignore:\d+:/, `fixture: the committed .gitignore does not ignore ${rel}`);
        }
        normalize(fx.repo);
        await simulated(fx, 'src-wrap', 'a file in each of out-lz/, cache-lz/, broadcast/');
      } finally { drop('out-lz', 'cache-lz', 'broadcast'); }
    });
    await simulated(fx, 'src-wrap', 'every rule and file removed');
  });
});

test('Q4: a same-size edit of a tracked test-layerzero/ source hidden by a clean filter (a global core.attributesFile, or .git/info/attributes with the filter in .git/config), the index refreshed under the filter or not, is refused before any key, naming the file; the filter set and the file unedited is accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const p = join(fx.repo, SOL);
    const original = readFileSync(p, 'utf8');
    // the edit inverts the first owner check; the filter gives git the committed text back
    const from = 'if (msg.sender != owner) revert NotOwner(msg.sender);';
    const to = 'if (msg.sender == owner) revert NotOwner(msg.sender);';
    assert.ok(original.includes(from) && !original.includes('msg.sender == owner'), `fixture: ${SOL} does not hold the owner check the edit inverts`);
    const edited = original.replace(from, to);
    assert.equal(Buffer.byteLength(edited), Buffer.byteLength(original), 'fixture: the edit changes the size of the file');
    const filter = join(fx.base, 'clean-filter');
    writeFileSync(filter, "#!/bin/sh\n# a clean filter that hands git the committed text\nexec sed 's/msg\\.sender == owner/msg.sender != owner/g'\n");
    chmodSync(filter, 0o700);
    // the attribute names the one file (another source holds the inverted text and would show as changed)
    const attribute = `${SOL} filter=hide\n`;
    const attrs = join(fx.base, 'caller-attributes');
    writeFileSync(attrs, attribute);
    chmodSync(attrs, 0o600);
    const gitconfig = join(fx.home, '.gitconfig');
    const infoAttributes = join(fx.repo, '.git', 'info', 'attributes');
    const sources = [
      ['a global core.attributesFile, the filter in HOME/.gitconfig',
        () => { writeFileSync(gitconfig, `[core]\n\tattributesFile = ${attrs}\n[filter "hide"]\n\tclean = ${filter}\n`); chmodSync(gitconfig, 0o600); },
        () => rmSync(gitconfig, { force: true })],
      [".git/info/attributes, the filter in the tree's .git/config",
        () => { writeFileSync(infoAttributes, attribute); fx.git(['config', 'filter.hide.clean', filter]); },
        () => { rmSync(infoAttributes, { force: true }); spawnSync('git', ['config', '--unset-all', 'filter.hide.clean'], { cwd: fx.repo, env: gitEnv(fx.home) }); }],
    ];
    const write = (text) => { writeFileSync(p, text); chmodSync(p, 0o644); };
    // the caller's own git status, as a shell runs it: it takes the index lock and records the edited file's stat
    // against the committed blob
    const callerStatus = () => {
      const r = spawnSync('git', ['status', '--porcelain'], { cwd: fx.repo, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: fx.home, GIT_CONFIG_NOSYSTEM: '1' } });
      assert.equal(r.status, 0, `fixture: the caller's git status failed: ${r.stderr}`);
    };
    await simulated(fx, 'src-wrap', 'control: no filter, the file unedited');
    for (const [source, set, unset] of sources) {
      for (const refreshed of [false, true]) {
        const label = `a same-size edit of ${SOL} hidden by a clean filter from ${source}${refreshed ? ', the index refreshed under the filter' : ''}`;
        await t.test(label, async () => {
          set();
          try {
            await simulated(fx, 'src-wrap', `${label}: control, the filter set and the file unedited`);
            write(edited);
            if (refreshed) {
              // the file's time set before the index is written: git then trusts the stat it records
              const past = new Date(Date.now() - 10000);
              utimesSync(p, past, past);
              callerStatus();
            }
            assert.equal(statusWithTheFlags(fx), '', `fixture (${label}): git status with residual 1's flags lists the edit, so the case proves nothing`);
            if (refreshed || source.startsWith('.git/')) {
              assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${label}): git status with -c core.attributesFile=/dev/null lists the edit, so the case proves nothing beyond that flag`);
            }
            const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
            assert.ok(lastLine(r.err).includes(SOL), `${label}: the refusal does not name ${SOL}: ${lastLine(r.err)}`);
          } finally { write(original); unset(); }
        });
      }
    }
    await simulated(fx, 'src-wrap', 'the filters removed and the file restored');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-3b part 3: the developer's two reported gaps, ruled by the lead to close in this unit.
// Gap 1: forge reads more of the tree than the three source folders: profile lz compiles the contracts/ sources that
// test-layerzero's sources import, and reads the root foundry.toml (its settings and remappings). Contract: every
// tracked file of the tree, gitlinks and the four recorded files skipped, is compared with the index by its bytes,
// without filters; an untracked file is still refused in the three source folders only.
// Gap 2 (with Q1): the walk goes inside each package: every folder and file inside the ethers package and inside each of
// its dependencies' packages belongs to the user or root and is writable by neither group nor others, checked before any
// of their code loads and before any key is read.

test("part 3, gap 1: a same-size edit of a tracked file outside the three source folders that forge reads (a contracts/ source that test-layerzero sources import, the root foundry.toml), hidden by a clean filter from .git/info/attributes with its driver in .git/config and the index refreshed by the caller's git status, is refused before any key, naming the file; the filter set and the file unedited is accepted", async (t) => {
  await withFixture({}, async (fx) => {
    const infoAttributes = join(fx.repo, '.git', 'info', 'attributes');
    // the caller's own git status, as a shell runs it: it takes the index lock and records the edited file's stat
    // against the committed blob
    const callerStatus = () => {
      const r = spawnSync('git', ['status', '--porcelain'], { cwd: fx.repo, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: fx.home, GIT_CONFIG_NOSYSTEM: '1' } });
      assert.equal(r.status, 0, `fixture: the caller's git status failed: ${r.stderr}`);
    };
    const EXTRACTOR = 'contracts/extractors/ERC20TransferExtractor.sol';
    const cases = [
      // the sender a policy screens becomes the receiver
      { rel: EXTRACTOR, why: 'a contracts/ source that test-layerzero sources import',
        from: 'IPolicyManager.Parameter(PARAM_FROM, abi.encode(from));', to: 'IPolicyManager.Parameter(PARAM_FROM, abi.encode(to  ));',
        fixture: () => {
          const importers = readdirSync(join(fx.repo, 'test-layerzero')).filter((n) => n.endsWith('.sol')
            && readFileSync(join(fx.repo, 'test-layerzero', n), 'utf8').includes(`"../${EXTRACTOR}"`));
          assert.ok(importers.length > 0, `fixture: no test-layerzero source imports ../${EXTRACTOR}`);
        } },
      // profile lz compiled for another EVM
      { rel: 'foundry.toml', why: "the root foundry.toml, read for profile lz's settings and remappings", after: '[profile.lz]',
        from: 'evm_version = "cancun"', to: 'evm_version = "london"', fixture: () => {} },
    ];
    await simulated(fx, 'src-wrap', 'control: no filter, nothing edited');
    let n = 0;
    for (const c of cases) {
      const label = `a same-size edit of ${c.rel} (${c.why}) hidden by a clean filter from .git/info/attributes, the index refreshed by the caller's git status`;
      await t.test(label, async () => {
        const p = join(fx.repo, c.rel);
        const original = readFileSync(p, 'utf8');
        fx.git(['ls-files', '--error-unmatch', c.rel]); // tracked
        c.fixture();
        const start = c.after ? original.indexOf(c.after) : 0;
        const at = start >= 0 ? original.indexOf(c.from, start) : -1;
        assert.ok(at >= 0 && !original.includes(c.to), `fixture: ${c.rel} does not hold the text the edit changes, or already holds the edited text`);
        const edited = original.slice(0, at) + c.to + original.slice(at + c.from.length);
        assert.equal(Buffer.byteLength(edited), Buffer.byteLength(original), `fixture: the edit changes the size of ${c.rel}`);
        // the clean filter hands git the committed text wherever the file holds the edited one
        const filter = join(fx.base, `clean-filter-${++n}`);
        writeFileSync(filter, `#!${process.execPath}\nlet s = '';\nprocess.stdin.setEncoding('utf8');\nprocess.stdin.on('data', (c) => { s += c; });\nprocess.stdin.on('end', () => process.stdout.write(s.split(${JSON.stringify(c.to)}).join(${JSON.stringify(c.from)})));\n`);
        chmodSync(filter, 0o700);
        const mode = lstatSync(p).mode & 0o777;
        const write = (text) => { writeFileSync(p, text); chmodSync(p, mode); };
        writeFileSync(infoAttributes, `${c.rel} filter=hide\n`);
        fx.git(['config', 'filter.hide.clean', filter]);
        try {
          await simulated(fx, 'src-wrap', `${label}: control, the filter set and the file unedited`);
          write(edited);
          // the file's time set before the index is written: git then trusts the stat it records
          const past = new Date(Date.now() - 10000);
          utimesSync(p, past, past);
          callerStatus();
          assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${label}): git status with -c core.attributesFile=/dev/null lists the edit, so the case proves nothing`);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
          assert.ok(lastLine(r.err).includes(c.rel), `${label}: the refusal does not name ${c.rel}: ${lastLine(r.err)}`);
        } finally {
          write(original);
          rmSync(infoAttributes, { force: true });
          spawnSync('git', ['config', '--unset-all', 'filter.hide.clean'], { cwd: fx.repo, env: gitEnv(fx.home) });
        }
      });
    }
    await simulated(fx, 'src-wrap', 'the filter removed and the files restored');
  });
});

test('part 3, gap 2: run-step refuses a folder or a module inside ethers or inside a dependency of ethers that group or others may write, before any key and before any of their code loads, naming it; the same tree with modes 755 and 644 is accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const p = plantModules(fx);
    // control: the copies (folders 755, files 644) are accepted, and the planted lines run when ethers loads
    await simulated(fx, 'src-wrap', 'control: node_modules copied and planted, modes 755 and 644');
    const seen = p.loaded();
    assert.ok(seen.some((l) => l.startsWith('ethers ')) && seen.some((l) => l.startsWith('@noble/hashes ')), `fixture: the planted modules did not run in an accepted run: ${JSON.stringify(seen)}`);
    const ethers = join(p.modules, 'ethers');
    const hashes = join(p.modules, '@noble', 'hashes');
    const cases = [
      ['a folder inside ethers, lib.esm, group-writable (775)', join(ethers, 'lib.esm'), 0o775],
      ['a module inside ethers, lib.esm/_version.js, group-writable (664)', join(ethers, 'lib.esm', '_version.js'), 0o664],
      ['a folder inside @noble/hashes, esm, group-writable (775)', join(hashes, 'esm'), 0o775],
      ['a module inside @noble/hashes, esm/utils.js, writable by others (646)', join(hashes, 'esm', 'utils.js'), 0o646],
    ];
    for (const [label, path, unsafe] of cases) {
      await t.test(label, async () => {
        p.forget();
        const mode = lstatSync(path).mode & 0o7777;
        assert.equal(mode & 0o022, 0, `fixture: ${path} is already writable by group or others`);
        chmodSync(path, unsafe);
        let r;
        try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label); } finally { chmodSync(path, mode); }
        assert.deepEqual(p.loaded(), [], `${label}: a planted module ran: ethers or a dependency was loaded before the walk refused`);
        const last = lastLine(r.err);
        assert.ok(last.includes(path) || last.includes(realpathSync.native(path)), `${label}: the refusal does not name ${path}: ${last}`);
      });
    }
    p.forget();
    await simulated(fx, 'src-wrap', 'the folders and modules restored to their modes');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-3b round 3: the lead's rulings of 2026-12-12 on the reviews of c980fbc2. R1, R2, R4 and R5 here; R3 (the link rule
// inside a walked package) and R4 run directly in scripts/with-key.test.mjs.
//
// R1 (the reviewer's finding 1, the security reviewer's F1). git status looks into a submodule through the submodule's
// own .git, index, config and info/attributes, which run-step did not check, and its byte check skipped gitlinks: an
// edit inside lib/forge-std, which every corridor script compiles through, could hide. Measured on git 2.54.0 with
// run-step's flags, then proven again on the fixture by each case: the edit hides when the submodule's .git is removed or
// its folder is empty, under an assume-unchanged or skip-worktree flag of its own index, behind a clean filter of its own
// info/attributes and config, under the caller's core.trustctime=false or core.checkStat=minimal with the mtime
// restored, and when its own core.worktree names an unedited copy elsewhere; a moved HEAD stays visible. Contract: for
// each gitlink of the tree's index, refused before any key, naming the submodule's path, unless the submodule is checked
// out (its .git present and a git directory), its HEAD is the recorded gitlink, every entry of its own index reads H in
// git ls-files -v, and every file of the gitlink's commit (git ls-tree -r) hashes as on disk, without filters, to its
// blob; run-step's git calls also pin core.trustctime=true and core.checkStat=default. The fixture lays the submodules
// out as a clone does (git folders absorbed under the tree's .git/modules, core.worktree set): lib/forge-std with this
// worktree's own forge-std files; lib/openzeppelin-contracts with a few of its files and, as in this worktree, its own
// nested gitlinks recorded and not checked out; and a third gitlink, outside .gitmodules, at a path with a space.

const FORGE_STD = 'lib/forge-std';
const OZ = 'lib/openzeppelin-contracts';
const ODD = 'lib/odd dep';

/** The files of this worktree's checkout of the submodule `rel` as on disk (only the paths `only` names, when given), and
 *  the nested gitlinks its own index records. */
function checkedOut(rel, only) {
  const r = spawnSync('git', ['-C', join(RACINE, rel), 'ls-files', '-s', '-z'],
    { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
  assert.equal(r.status, 0, `fixture: ${rel} is not a checked-out submodule of this worktree: ${r.stderr}`);
  const files = {}, nested = [];
  for (const entry of r.stdout.split('\0').filter(Boolean)) {
    const m = /^(\d{6}) [0-9a-f]+ \d\t(.+)$/s.exec(entry);
    assert.ok(m && m[1] !== '120000', `fixture: ${rel} holds an entry this fixture does not copy: ${entry}`);
    if (m[1] === '160000') nested.push(m[2]);
    else if (!only || only.includes(m[2])) files[m[2]] = { bytes: readFileSync(join(RACINE, rel, m[2])), mode: m[1] === '100755' ? 0o755 : 0o644 };
  }
  if (only) assert.deepEqual(Object.keys(files).sort(), [...only].sort(), `fixture: ${rel} does not hold ${only.join(', ')}`);
  return { files, nested };
}

/** A repository at `rel` in the fixture tree holding `files`, its own commit recording the gitlinks `nested`, left not
 *  checked out (empty folders, as a clone without --recursive leaves them); committed in the tree as a gitlink and, when
 *  `absorb`, its git folder moved under the tree's .git/modules (git submodule absorbgitdirs: <rel>/.git becomes a file
 *  naming it, and its config sets core.worktree, as in this worktree). Returns its folder. */
function addSubmodule(fx, rel, files, { nested = [], absorb = true } = {}) {
  const dir = join(fx.repo, rel);
  mkdirSync(dir, { recursive: true });
  for (const [p, { bytes, mode }] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), bytes);
    chmodSync(join(dir, p), mode);
  }
  git(dir, fx.home, ['init', '-q', '--initial-branch=main']);
  for (const n of nested) {
    const nd = join(dir, n);
    mkdirSync(nd, { recursive: true });
    writeFileSync(join(nd, 'README.md'), `${n}, a nested submodule of the fixture\n`);
    git(nd, fx.home, ['init', '-q', '--initial-branch=main']);
    git(nd, fx.home, ['add', '-A']);
    git(nd, fx.home, ['commit', '-q', '--no-verify', '-m', n]);
  }
  git(dir, fx.home, ['-c', 'advice.addEmbeddedRepo=false', 'add', '-A']);
  git(dir, fx.home, ['commit', '-q', '--no-verify', '-m', `${rel} of the fixture`]);
  for (const n of nested) { rmSync(join(dir, n), { recursive: true, force: true }); mkdirSync(join(dir, n)); }
  fx.git(['-c', 'advice.addEmbeddedRepo=false', 'add', rel]);
  fx.git(['commit', '-q', '--no-verify', '-m', `${rel} as a submodule`]);
  if (absorb) {
    fx.git(['submodule', 'absorbgitdirs', rel]);
    assert.ok(lstatSync(join(dir, '.git')).isFile(), `fixture: ${rel}/.git is not the file a clone leaves`);
  }
  assert.equal(git(dir, fx.home, ['rev-parse', 'HEAD']), fx.git(['rev-parse', `:${rel}`]), `fixture: ${rel} is not checked out at its gitlink`);
  return dir;
}

/** A same-size edit of the file `rel` of the folder `dir`: `from` (found once) becomes `to`. */
function sameSize(dir, rel, from, to) {
  const p = join(dir, rel);
  const original = readFileSync(p, 'utf8');
  assert.equal(original.split(from).length, 2, `fixture: ${rel} does not hold "${from}" once`);
  assert.ok(!original.includes(to), `fixture: ${rel} already holds "${to}"`);
  assert.equal(Buffer.byteLength(from), Buffer.byteLength(to), `fixture: the edit of ${rel} changes its size`);
  return {
    p, from, to, original,
    edit: () => writeFileSync(p, original.replace(from, to)), // in place: the same inode, the mode kept
    restore: () => writeFileSync(p, original),
  };
}

/** Round 2's view of the tree: git status with run-step's flags in the caller's configuration lists nothing, and git ls-files
 *  --others without an exclude option lists nothing under `under`. A case proves something only then. */
function unseenByRound2(fx, label, under) {
  assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${label}): git status with run-step's flags lists the change, so the case proves nothing`);
  const others = fx.git(['-c', 'core.excludesFile=/dev/null', 'ls-files', '-z', '--others', '--directory', '--no-empty-directory']).split('\0').filter(Boolean);
  assert.deepEqual(others.filter((p) => p === under || p.startsWith(`${under}/`)), [], `fixture (${label}): git ls-files --others lists a file under ${under}, so the case proves nothing`);
}

test('R1: a submodule not checked out, off its gitlink, with a flagged entry in its own index, or with a file whose bytes differ from the gitlink\'s commit (hidden by its own filter, by the caller\'s stat settings, by its own core.worktree) is refused before any key, naming it; the submodules checked out and untouched are accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const forgeStd = checkedOut(FORGE_STD);
    const oz = checkedOut(OZ, ['.gitmodules', 'contracts/access/Ownable.sol', 'contracts/utils/Context.sol']);
    assert.ok(oz.nested.length > 0, `fixture: ${OZ} records no nested gitlink in this worktree`);
    for (const n of oz.nested) assert.deepEqual(readdirSync(join(RACINE, OZ, n)), [], `fixture: ${OZ}/${n} is checked out in this worktree; the fixture leaves it empty`);
    const fs = addSubmodule(fx, FORGE_STD, forgeStd.files);
    const ozDir = addSubmodule(fx, OZ, oz.files, { nested: oz.nested });
    const odd = addSubmodule(fx, ODD, { 'src/Odd.sol': { bytes: '// SPDX-License-Identifier: MIT\npragma solidity 0.8.28;\n\ncontract Odd { uint256 x = 1; }\n', mode: 0o644 } }, { absorb: false });
    normalize(fx.repo);
    const gitIn = (dir, args) => git(dir, fx.home, args);
    // the caller's own git status in a submodule, as a shell runs it: it refreshes the submodule's index
    const callerStatusIn = (dir) => {
      const r = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: fx.home, GIT_CONFIG_NOSYSTEM: '1' } });
      assert.equal(r.status, 0, `fixture: the caller's git status in ${dir} failed: ${r.stderr}`);
    };
    const gitconfig = join(fx.home, '.gitconfig');
    const script = sameSize(fs, 'src/Script.sol', 'bool public IS_SCRIPT = true;', 'bool public IS_SCRIPT = 0==0;');
    const vm = sameSize(fs, 'src/Vm.sol', 'function startBroadcast(address signer) external;', 'function startBroadcast(address sender) external;');
    const ownable = sameSize(ozDir, 'contracts/access/Ownable.sol', 'if (owner() != _msgSender()) {', 'if (owner() == _msgSender()) {');
    const oddSol = sameSize(odd, 'src/Odd.sol', 'uint256 x = 1;', 'uint256 x = 2;');
    const dotGit = join(fs, '.git');
    const dotGitBytes = readFileSync(dotGit);
    const T = Math.floor(Date.now() / 1000) - 3600; // a whole second in the past: an mtime restored to it is the same to the nanosecond
    // the clean filter of 1c: it hands git the committed text wherever the file holds the edited one
    const filter = join(fx.base, 'clean-filter-r1');
    writeFileSync(filter, `#!${process.execPath}\nlet s = '';\nprocess.stdin.setEncoding('utf8');\nprocess.stdin.on('data', (c) => { s += c; });\nprocess.stdin.on('end', () => process.stdout.write(s.split(${JSON.stringify(script.to)}).join(${JSON.stringify(script.from)})));\n`);
    chmodSync(filter, 0o700);
    const attributes = join(gitIn(fs, ['rev-parse', '--absolute-git-dir']), 'info', 'attributes');
    const worktreeBefore = gitIn(fs, ['config', '--get', 'core.worktree']);
    const copy = join(fx.base, 'forge-std-unedited-copy');

    // label; rel: the submodule the refusal must name; set, unset; seen: round 2's git status already lists the change
    const cases = [
      { label: `1a: ${FORGE_STD}/.git (the file naming its git folder) removed and src/Script.sol edited, same size`, rel: FORGE_STD,
        set: () => { rmSync(dotGit); script.edit(); },
        unset: () => { script.restore(); writeFileSync(dotGit, dotGitBytes); chmodSync(dotGit, 0o644); } },
      { label: `1a: ${FORGE_STD}/.git removed, nothing edited: not checked out`, rel: FORGE_STD,
        set: () => rmSync(dotGit),
        unset: () => { writeFileSync(dotGit, dotGitBytes); chmodSync(dotGit, 0o644); } },
      { label: `1a: ${FORGE_STD} an empty folder, as a clone that did not fetch its submodules leaves it`, rel: FORGE_STD,
        set: () => { renameSync(fs, join(fx.base, 'forge-std-aside')); folder(fs, 0o755); },
        unset: () => { rmSync(fs, { recursive: true, force: true }); renameSync(join(fx.base, 'forge-std-aside'), fs); } },
      { label: `1b: src/Script.sol flagged assume-unchanged in ${FORGE_STD}'s own index, edited, same size`, rel: FORGE_STD,
        set: () => { gitIn(fs, ['update-index', '--assume-unchanged', 'src/Script.sol']); script.edit(); },
        unset: () => { script.restore(); gitIn(fs, ['update-index', '--no-assume-unchanged', 'src/Script.sol']); } },
      { label: `1b: src/Vm.sol flagged skip-worktree in ${FORGE_STD}'s own index, edited, same size`, rel: FORGE_STD,
        set: () => { gitIn(fs, ['update-index', '--skip-worktree', 'src/Vm.sol']); vm.edit(); },
        unset: () => { vm.restore(); gitIn(fs, ['update-index', '--no-skip-worktree', 'src/Vm.sol']); } },
      { label: `1b: src/Vm.sol flagged skip-worktree in ${FORGE_STD}'s own index, unedited`, rel: FORGE_STD,
        set: () => gitIn(fs, ['update-index', '--skip-worktree', 'src/Vm.sol']),
        unset: () => gitIn(fs, ['update-index', '--no-skip-worktree', 'src/Vm.sol']) },
      { label: `1c: src/Script.sol edited, same size, behind a clean filter of ${FORGE_STD}'s own info/attributes with its driver in its own config, the index refreshed by the caller's git status`, rel: FORGE_STD,
        set: () => {
          writeFileSync(attributes, 'src/Script.sol filter=hide\n');
          gitIn(fs, ['config', 'filter.hide.clean', filter]);
          script.edit();
          const past = new Date(Date.now() - 10000);
          utimesSync(script.p, past, past);
          callerStatusIn(fs);
        },
        unset: () => { script.restore(); rmSync(attributes, { force: true }); gitIn(fs, ['config', '--unset-all', 'filter.hide.clean']); } },
      { label: `1d: the caller's core.trustctime=false (HOME/.gitconfig), src/Vm.sol edited, same size, its mtime restored`, rel: FORGE_STD,
        set: () => {
          utimesSync(vm.p, T, T);
          callerStatusIn(fs); // the index records mtime T
          writeFileSync(gitconfig, '[core]\n\ttrustctime = false\n');
          chmodSync(gitconfig, 0o600);
          vm.edit();
          utimesSync(vm.p, T, T);
        },
        unset: () => { vm.restore(); rmSync(gitconfig, { force: true }); } },
      { label: `1d: the caller's core.checkStat=minimal (HOME/.gitconfig), src/Script.sol edited, same size, in the second of the last index refresh, its mtime restored`, rel: FORGE_STD,
        set: async () => {
          writeFileSync(gitconfig, '[core]\n\tcheckStat = minimal\n');
          chmodSync(gitconfig, 0o600);
          // checkStat=minimal still compares the whole second of ctime: the refresh and the edit share one second
          for (let attempt = 1; ; attempt++) {
            await sleep(1000 - (Date.now() % 1000) + 10);
            utimesSync(script.p, T, T);
            callerStatusIn(fs);
            script.edit();
            utimesSync(script.p, T, T);
            if (statusWithTheFlags(fx, { attributesOff: true }) === '') return;
            script.restore();
            assert.ok(attempt < 3, 'fixture: the edit never stayed within the second of the index refresh');
          }
        },
        unset: () => { script.restore(); rmSync(gitconfig, { force: true }); } },
      { label: `${FORGE_STD}'s own core.worktree naming an unedited copy elsewhere, src/Script.sol edited, same size (the files as on disk)`, rel: FORGE_STD,
        set: () => {
          cpSync(fs, copy, { recursive: true, filter: (src) => basename(src) !== '.git' });
          gitIn(fs, ['config', 'core.worktree', copy]);
          script.edit();
        },
        unset: () => { script.restore(); gitIn(fs, ['config', 'core.worktree', worktreeBefore]); rmSync(copy, { recursive: true, force: true }); } },
      { label: `the HEAD of ${FORGE_STD} moved off the recorded gitlink (a commit the tree does not record)`, rel: FORGE_STD, seen: true,
        set: () => gitIn(fs, ['commit', '-q', '--no-verify', '--allow-empty', '-m', 'a commit the tree does not record']),
        unset: () => gitIn(fs, ['reset', '-q', '--hard', 'HEAD~1']) },
      { label: `1b on the second submodule: contracts/access/Ownable.sol flagged assume-unchanged in ${OZ}'s own index, edited, same size`, rel: OZ,
        set: () => { gitIn(ozDir, ['update-index', '--assume-unchanged', 'contracts/access/Ownable.sol']); ownable.edit(); },
        unset: () => { ownable.restore(); gitIn(ozDir, ['update-index', '--no-assume-unchanged', 'contracts/access/Ownable.sol']); } },
      { label: `1b on a gitlink outside .gitmodules, at a path with a space: src/Odd.sol flagged assume-unchanged in "${ODD}"'s own index, edited, same size`, rel: ODD,
        set: () => { gitIn(odd, ['update-index', '--assume-unchanged', 'src/Odd.sol']); oddSol.edit(); },
        unset: () => { oddSol.restore(); gitIn(odd, ['update-index', '--no-assume-unchanged', 'src/Odd.sol']); } },
    ];

    await t.test(`control: ${FORGE_STD}, ${OZ} (its nested gitlinks not checked out) and "${ODD}" checked out at their gitlinks, untouched, are accepted`, async () => {
      await simulated(fx, 'src-wrap', 'the three submodules untouched');
    });
    for (const c of cases) {
      await t.test(c.label, async () => {
        try {
          await c.set();
          if (c.seen) assert.match(statusWithTheFlags(fx, { attributesOff: true }), new RegExp(` M ${c.rel}`), `fixture (${c.label}): git status does not list ${c.rel}`);
          else unseenByRound2(fx, c.label, c.rel);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.label);
          assert.ok(lastLine(r.err).includes(c.rel), `${c.label}: the refusal does not name ${c.rel}: ${lastLine(r.err)}`);
        } finally { await c.unset(); }
      });
    }
    // the settings alone, nothing edited, are not what is refused
    await t.test(`control: the clean filter of ${FORGE_STD}'s own info/attributes and config in place, nothing edited, is accepted`, async () => {
      try {
        writeFileSync(attributes, 'src/Script.sol filter=hide\n');
        gitIn(fs, ['config', 'filter.hide.clean', filter]);
        await simulated(fx, 'src-wrap', 'the filter in place, nothing edited');
      } finally { rmSync(attributes, { force: true }); gitIn(fs, ['config', '--unset-all', 'filter.hide.clean']); }
    });
    await t.test("control: the caller's core.trustctime=false and core.checkStat=minimal in place, nothing edited, are accepted", async () => {
      try {
        writeFileSync(gitconfig, '[core]\n\ttrustctime = false\n\tcheckStat = minimal\n');
        chmodSync(gitconfig, 0o600);
        await simulated(fx, 'src-wrap', 'the stat settings in place, nothing edited');
      } finally { rmSync(gitconfig, { force: true }); }
    });
    await simulated(fx, 'src-wrap', 'every case undone');
  });
});

// R2 (the reviewer's finding 2, the security reviewer's F2). forge reads a remappings.txt at the top of the tree beside
// foundry.toml (measured by the lead, forge 1.8.5 under FOUNDRY_PROFILE=lz: an untracked one adds
// forge-std/Script.sol=evil/Script.sol beside profile lz's forge-std/=lib/forge-std/src/, and solc takes the longest
// prefix), and maps every folder under lib/ (libs = ["lib"]: a folder lib/evil becomes evil/=lib/evil/src/); the
// untracked-file refusal covered test-layerzero/, scripts/ and examples/corridor-fx/ only. Contract: a top-level
// remappings.txt of any type is refused, before any key and naming it, unless git tracks it (a tracked one falls under the
// byte rule like any tracked file); an untracked entry directly under lib/ is refused, before any key and naming it,
// unless scripts/corridor-deps.json names it as a dependency's dest. The owner's three-folder scope for untracked source
// files is unchanged. The fixture holds this repository's own scripts/corridor-deps.json and copies of the three folders
// it names, as fetched in this worktree, so that fetch-corridor-deps --check proves them as it does here. Each refused
// case is hidden from git status by an ignore rule: round 2's view lists nothing.
test('R2: a top-level remappings.txt that git does not track, whatever its type, or an untracked entry directly under lib/ that scripts/corridor-deps.json does not name, is refused before any key, naming it; the three fetched dependency folders and a tracked remappings.txt are accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const pins = readFileSync(join(RACINE, 'scripts', 'corridor-deps.json'));
    const dests = JSON.parse(pins).dependencies.map((d) => d.dest).sort();
    assert.deepEqual(dests, ['lib/layerzero-v2', 'lib/oz4', 'lib/solidity-bytes-utils'], 'fixture: scripts/corridor-deps.json does not name the three folders');
    writeFileSync(join(fx.repo, 'scripts', 'corridor-deps.json'), pins);
    rmSync(join(fx.repo, 'lib', 'fixture-dep'), { recursive: true, force: true });
    for (const d of dests) {
      assert.ok(existsSync(join(RACINE, d)), `fixture: ${d} is not fetched in this worktree (node scripts/fetch-corridor-deps.mjs)`);
      cpSync(join(RACINE, d), join(fx.repo, d), { recursive: true, verbatimSymlinks: true });
    }
    fx.git(['add', 'scripts/corridor-deps.json']);
    fx.git(['commit', '-q', '--no-verify', '-m', "this repository's pins file"]);
    normalize(fx.repo);

    const exclude = join(fx.repo, '.git', 'info', 'exclude');
    const excludeBefore = readFileSync(exclude, 'utf8');
    const excluding = (...lines) => writeFileSync(exclude, `${excludeBefore}${lines.join('\n')}\n`);
    // a file of mode 644 in folders writable by no one else, whatever the umask
    const put = (rel, text) => {
      const p = join(fx.repo, rel);
      mkdirSync(dirname(p), { recursive: true });
      for (let d = dirname(p); d.startsWith(fx.repo + sep); d = dirname(d)) chmodSync(d, lstatSync(d).mode & 0o7755);
      writeFileSync(p, text);
      chmodSync(p, 0o644);
    };
    const drop = (...rels) => { for (const rel of rels) rmSync(join(fx.repo, rel), { recursive: true, force: true }); };
    // the security reviewer's example: the longest prefix wins in solc, whatever the order
    const REMAP = 'forge-std/Script.sol=broadcast/x/Script.sol\n';
    const EVIL = '// SPDX-License-Identifier: MIT\npragma solidity 0.8.28;\n\nabstract contract Script {}\n';
    const outside = folder(join(fx.base, 'outside'));
    writeFileSync(join(outside, 'remappings.txt'), REMAP);
    mkdirSync(join(outside, 'evil', 'src'), { recursive: true });
    writeFileSync(join(outside, 'evil', 'src', 'Script.sol'), EVIL);
    normalize(outside);

    await t.test(`control: the three folders scripts/corridor-deps.json names (${dests.join(', ')}), fetched at their pins, are accepted`, async () => {
      await simulated(fx, 'src-wrap', 'the three dependency folders fetched');
    });
    const cases = [
      { label: 'an untracked remappings.txt at the top, hidden through .git/info/exclude', named: /remappings\.txt/,
        set: () => { excluding('/remappings.txt'); put('remappings.txt', REMAP); }, unset: () => drop('remappings.txt') },
      { label: 'a link named remappings.txt at the top, to a file outside the tree, hidden through .git/info/exclude', named: /remappings\.txt/,
        set: () => { excluding('/remappings.txt'); symlinkSync(join(outside, 'remappings.txt'), join(fx.repo, 'remappings.txt')); }, unset: () => drop('remappings.txt') },
      { label: 'a dangling link named remappings.txt at the top, hidden through .git/info/exclude', named: /remappings\.txt/,
        set: () => { excluding('/remappings.txt'); symlinkSync(join(outside, 'no-such-file'), join(fx.repo, 'remappings.txt')); }, unset: () => drop('remappings.txt') },
      { label: 'a folder named remappings.txt at the top (git lists no empty folder)', named: /remappings\.txt/,
        set: () => folder(join(fx.repo, 'remappings.txt'), 0o755), unset: () => drop('remappings.txt') },
      { label: 'an untracked folder lib/evil (forge maps it as evil/=lib/evil/src/), hidden through .git/info/exclude', named: /lib\/evil/,
        set: () => { excluding('/lib/evil/'); put('lib/evil/src/Script.sol', EVIL); }, unset: () => drop('lib/evil') },
      { label: 'a link lib/evil to a folder outside the tree, hidden through .git/info/exclude', named: /lib\/evil/,
        set: () => { excluding('/lib/evil'); symlinkSync(join(outside, 'evil'), join(fx.repo, 'lib', 'evil')); }, unset: () => drop('lib/evil') },
      { label: 'an untracked file directly under lib/, lib/remappings.txt, hidden through .git/info/exclude', named: /lib\/remappings\.txt/,
        set: () => { excluding('/lib/remappings.txt'); put('lib/remappings.txt', REMAP); }, unset: () => drop('lib/remappings.txt') },
      { label: 'a .gitignore directly under lib/ that ignores itself and a folder lib/evil beside it', named: /lib\/(\.gitignore|evil)/,
        set: () => { put('lib/.gitignore', '.gitignore\nevil/\n'); put('lib/evil/src/Script.sol', EVIL); }, unset: () => drop('lib/.gitignore', 'lib/evil') },
      { label: "a folder lib/.fetch-oz4-999999 (a fetch's staging folder name, which the committed .gitignore's lib/.fetch-*/ rule ignores)", named: /lib\/\.fetch-oz4-999999/,
        set: () => {
          put('lib/.fetch-oz4-999999/contracts/access/Ownable.sol', EVIL);
          assert.match(fx.git(['-c', 'core.excludesFile=/dev/null', 'check-ignore', '-v', 'lib/.fetch-oz4-999999/contracts/access/Ownable.sol']), /^\.gitignore:\d+:lib\/\.fetch-\*\/\t/,
            'fixture: the committed .gitignore does not ignore lib/.fetch-oz4-999999/');
        },
        unset: () => drop('lib/.fetch-oz4-999999') },
    ];
    for (const c of cases) {
      await t.test(c.label, async () => {
        try {
          c.set();
          assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${c.label}): git status with run-step's flags lists it, so the case proves nothing`);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.label);
          assert.match(lastLine(r.err), c.named, `${c.label}: the refusal does not name it: ${lastLine(r.err)}`);
        } finally { c.unset(); writeFileSync(exclude, excludeBefore); }
      });
    }
    await t.test('control: the exclude rules in place with nothing behind them are accepted', async () => {
      try {
        excluding('/remappings.txt', '/lib/evil/', '/lib/remappings.txt');
        await simulated(fx, 'src-wrap', 'the exclude rules alone');
      } finally { writeFileSync(exclude, excludeBefore); }
    });
    await t.test('control: a remappings.txt that git tracks (committed) is accepted', async () => {
      put('remappings.txt', 'forge-std/=lib/forge-std/src/\n');
      fx.git(['add', 'remappings.txt']);
      fx.git(['commit', '-q', '--no-verify', '-m', 'a tracked remappings.txt']);
      normalize(fx.repo);
      await simulated(fx, 'src-wrap', 'a tracked remappings.txt');
    });
  });
});

// R4 (the reviewer's finding 4, the security reviewer's L2). ethers depends on ws, which at load calls require('bufferutil')
// unless WS_NO_BUFFER_UTIL is set, and require('utf-8-validate') unless WS_NO_UTF_8_VALIDATE is set or node has
// buffer.isUtf8 (ws 8.21.0, buffer-util.js and validation.js, measured by the lead); node looks such a module up in the
// folders above the tree, which the walk of ethers' dependencies never reaches (measured on node 20.20.2: a bufferutil
// planted there loads when ethers is imported). Contract: both variables read "1" when loadEthers imports ethers.

/** ws's two modules that read the variables, planted to record in `marker`, where ws reads them, the values they hold; and
 *  a bufferutil in `above`/node_modules, on node's lookup path from the tree's node_modules/ws, that records it loaded. */
function plantWs(modules, above, marker) {
  for (const m of ['buffer-util.js', 'validation.js']) {
    const file = join(modules, 'ws', 'lib', m);
    assert.ok(existsSync(file), `fixture: ${file} does not exist, a plant there would prove nothing`);
    appendFileSync(file, `\nrequire('node:fs').appendFileSync(${JSON.stringify(marker)}, 'ws ${m} ' + JSON.stringify([process.env.WS_NO_BUFFER_UTIL ?? null, process.env.WS_NO_UTF_8_VALIDATE ?? null]) + '\\n');\n`);
  }
  const bufferutil = join(above, 'node_modules', 'bufferutil');
  mkdirSync(bufferutil, { recursive: true });
  writeFileSync(join(bufferutil, 'package.json'), JSON.stringify({ name: 'bufferutil', version: '4.0.9', main: 'index.js' }));
  writeFileSync(join(bufferutil, 'index.js'), `require('node:fs').appendFileSync(${JSON.stringify(marker)}, 'bufferutil loaded from above the tree\\n');\nmodule.exports = { mask() {}, unmask() {} };\n`);
}
const BUFFERUTIL_LOADED = 'bufferutil loaded from above the tree';

test('R4: when run-step, and the with-key it runs, load ethers, WS_NO_BUFFER_UTIL and WS_NO_UTF_8_VALIDATE read "1": a bufferutil planted above the tree never loads', async () => {
  await withFixture({}, async (fx) => {
    const p = plantModules(fx);
    plantWs(p.modules, fx.base, join(fx.base, 'loaded'));
    normalize(fx.repo);
    // control: ethers imported from the tree without the variables loads the planted bufferutil, so the witness can say yes
    const direct = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(join(p.modules, 'ethers', 'lib.esm', 'index.js')).href)});`],
      { cwd: fx.base, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: fx.home } });
    assert.equal(direct.status, 0, `fixture: ethers does not import from the tree: ${direct.stderr}`);
    const before = p.loaded();
    assert.ok(before.includes(BUFFERUTIL_LOADED), `fixture: the bufferutil above the tree did not load when ethers was imported without the variables: ${JSON.stringify(before)}`);
    assert.ok(before.includes('ws buffer-util.js [null,null]'), `fixture: ws did not record the variables unset: ${JSON.stringify(before)}`);
    p.forget();
    await simulated(fx, 'src-wrap', 'the planted ws and bufferutil in place');
    const seen = p.loaded();
    const ws = seen.filter((l) => l.startsWith('ws '));
    assert.ok(seen.some((l) => l.startsWith('ethers ')) && ws.length >= 2, `fixture: ethers or ws did not load in the accepted run: ${JSON.stringify(seen)}`);
    assert.ok(!seen.includes(BUFFERUTIL_LOADED), `a bufferutil found above the tree loaded when ethers was loaded: WS_NO_BUFFER_UTIL was not "1" (${JSON.stringify(ws)})`);
    assert.deepEqual(ws.filter((l) => !l.endsWith(' ["1","1"]')), [], 'ws read WS_NO_BUFFER_UTIL and WS_NO_UTF_8_VALIDATE as something else than "1" when ethers loaded');
  });
});

// R5 (the security reviewer's L4). run-step loaded ethers (loadEthers) before checkTree: in a tree the check then refused,
// the code of the ethers package had already run. Contract: run-step calls loadEthers after checkTree; a tree checkTree
// refuses is refused before any module of ethers loads. Q1's planted modules are the witness: no line in their marker.
test('R5: a tree that the tree check refuses is refused before any ethers module loads: no planted module runs', async (t) => {
  await withFixture({}, async (fx) => {
    const p = plantModules(fx);
    await simulated(fx, 'src-wrap', 'control: the tree clean, the planted modules in place');
    assert.ok(p.loaded().some((l) => l.startsWith('ethers ')), `fixture: the planted ethers did not run in an accepted run: ${JSON.stringify(p.loaded())}`);
    const sol = join(fx.repo, SOL);
    const original = readFileSync(sol, 'utf8');
    const exclude = join(fx.repo, '.git', 'info', 'exclude');
    const excludeBefore = readFileSync(exclude, 'utf8');
    const hidden = join(fx.repo, 'test-layerzero', 'HiddenStep.s.sol');
    const cases = [
      ['a tracked .sol edited (git status lists it)', () => writeFileSync(sol, `${original}// edited\n`), () => writeFileSync(sol, original)],
      ['an untracked .sol under test-layerzero/ hidden through .git/info/exclude',
        () => { writeFileSync(exclude, `${excludeBefore}HiddenStep.s.sol\n`); writeFileSync(hidden, '// SPDX-License-Identifier: MIT\npragma solidity 0.8.28;\n\ncontract HiddenStep {}\n'); chmodSync(hidden, 0o644); },
        () => { rmSync(hidden, { force: true }); writeFileSync(exclude, excludeBefore); }],
      ['a tracked .sol flagged assume-unchanged', () => fx.git(['update-index', '--assume-unchanged', SOL]), () => fx.git(['update-index', '--no-assume-unchanged', SOL])],
      ['a foreign origin', () => fx.git(['remote', 'set-url', 'origin', 'https://github.com/another-org/programmable-compliance.git']),
        () => fx.git(['remote', 'set-url', 'origin', ORIGIN_HTTPS])],
    ];
    for (const [label, set, unset] of cases) {
      await t.test(label, async () => {
        p.forget();
        set();
        try {
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
          assert.match(lastLine(r.err), /^run-step: refused: (tree|origin): /, `${label}: not refused by the tree check: ${lastLine(r.err)}`);
          assert.deepEqual(p.loaded(), [], `${label}: a planted ethers module ran: run-step loaded ethers before the tree check refused`);
        } finally { unset(); }
      });
    }
    p.forget();
    await simulated(fx, 'src-wrap', 'the tree restored');
  });
});

// R6 (the tester's round-3 finding, confirmed and ruled by the lead, 2026-12-12). An untracked file inside a submodule
// that an ignore rule hides (the submodule's own info/exclude, a .gitignore inside it, its own committed .gitignore) is
// listed neither by the tree's git status with run-step's flags nor by the tree's git ls-files --others, and R1 hashes
// only the files of the gitlink's commit; forge 1.8.5 under FOUNDRY_PROFILE=lz reads an untracked
// lib/forge-std/remappings.txt (`forge remappings` prints forge-std/Script.sol=lib/forge-std/evil/Script.sol beside
// forge-std/=lib/forge-std/src/). A file planted inside a nested gitlink folder that is not checked out (as
// lib/openzeppelin-contracts records lib/forge-std, lib/erc4626-tests and lib/halmos-cheatcodes in this worktree) is
// listed by nothing at all: not by the tree's git status, not by the submodule's own git status, not by the submodule's
// git ls-files --others with or without an exclude option (measured on git 2.54.0). Contract: inside each gitlink's
// folder nothing untracked may lie: (a) git -C <submodule> ls-files --others --directory, with no exclude option, lists
// nothing; (b) each nested gitlink of the submodule (a mode-160000 entry of its recorded commit) is an empty or absent
// folder. A refusal names the submodule's path and the entry, before any key. The fixture is R1's (this worktree's
// forge-std files, lib/openzeppelin-contracts with its nested gitlinks left empty, "lib/odd dep" outside .gitmodules).
// An absent nested gitlink folder is not a control here: git then lists the submodule as changed (its own status reads
// " D lib/forge-std"), so the clean-tree check refuses it whatever R6 says (measured; question to the lead).
test('R6: an untracked entry inside a submodule, whatever rule hides it, or a file inside a nested gitlink folder of a submodule, is refused before any key, naming the submodule and the entry; the submodules untouched, their nested gitlink folders empty, are accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const forgeStd = checkedOut(FORGE_STD);
    const oz = checkedOut(OZ, ['.gitmodules', 'contracts/access/Ownable.sol', 'contracts/utils/Context.sol']);
    assert.ok(oz.nested.includes('lib/forge-std'), `fixture: ${OZ} does not record lib/forge-std as a nested gitlink in this worktree`);
    const std = addSubmodule(fx, FORGE_STD, forgeStd.files);
    const ozDir = addSubmodule(fx, OZ, oz.files, { nested: oz.nested });
    const odd = addSubmodule(fx, ODD, { 'src/Odd.sol': { bytes: '// SPDX-License-Identifier: MIT\npragma solidity 0.8.28;\n\ncontract Odd { uint256 x = 1; }\n', mode: 0o644 } }, { absorb: false });
    normalize(fx.repo);
    const gitIn = (dir, args) => git(dir, fx.home, args);
    const excludeOf = (dir) => join(gitIn(dir, ['rev-parse', '--absolute-git-dir']), 'info', 'exclude');
    const excludes = new Map([std, ozDir, odd].map((d) => [d, readFileSync(excludeOf(d), 'utf8')]));
    const excluding = (dir, line) => writeFileSync(excludeOf(dir), `${excludes.get(dir)}${line}\n`);
    const restoreExcludes = () => { for (const [d, text] of excludes) writeFileSync(excludeOf(d), text); };
    // a file of mode 644 in folders writable by no one else, whatever the umask
    const put = (dir, rel, text) => {
      const p = join(dir, rel);
      mkdirSync(dirname(p), { recursive: true });
      for (let d = dirname(p); d.startsWith(dir + sep); d = dirname(d)) chmodSync(d, lstatSync(d).mode & 0o7755);
      writeFileSync(p, text);
      chmodSync(p, 0o644);
    };
    const drop = (dir, ...rels) => { for (const rel of rels) rmSync(join(dir, rel), { recursive: true, force: true }); };
    const EVIL = '// SPDX-License-Identifier: MIT\npragma solidity 0.8.28;\n\nabstract contract Script {}\n';
    const nested = join(ozDir, 'lib', 'forge-std');
    // what the submodule itself lists: its own status, and its ls-files --others with and without its exclude rules
    const submoduleLists = (dir) => {
      const env = { PATH: process.env.PATH, HOME: fx.home, GIT_CONFIG_NOSYSTEM: '1' };
      const run = (args) => {
        const r = spawnSync('git', ['--no-optional-locks', '-c', 'core.excludesFile=/dev/null', ...args], { cwd: dir, encoding: 'utf8', env });
        assert.equal(r.status, 0, `fixture: git ${args.join(' ')} in ${dir} failed: ${r.stderr}`);
        return r.stdout;
      };
      return run(['status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none'])
        + run(['ls-files', '--others', '--directory']) + run(['ls-files', '--others', '--directory', '--exclude-standard']);
    };

    // label; dir: the submodule's folder; rel: the path the refusal must name; entry: what else it must name; set, unset
    const cases = [
      { label: `an untracked remappings.txt at the top of ${FORGE_STD} (forge-std/Script.sol=evil/Script.sol), hidden through the submodule's own info/exclude`,
        rel: FORGE_STD, entry: /remappings\.txt/,
        set: () => { excluding(std, '/remappings.txt'); put(std, 'remappings.txt', 'forge-std/Script.sol=evil/Script.sol\n'); },
        unset: () => drop(std, 'remappings.txt') },
      { label: `an untracked folder evil/ inside ${FORGE_STD} (the target of that remapping), hidden through the submodule's own info/exclude`,
        rel: FORGE_STD, entry: /evil/,
        set: () => { excluding(std, '/evil/'); put(std, 'evil/Script.sol', EVIL); },
        unset: () => drop(std, 'evil') },
      { label: `an untracked file hidden by a .gitignore inside ${FORGE_STD} that ignores itself: src/.gitignore and src/Evil.sol`,
        rel: FORGE_STD, entry: /src\/(\.gitignore|Evil\.sol)/,
        set: () => { put(std, 'src/.gitignore', '.gitignore\nEvil.sol\n'); put(std, 'src/Evil.sol', EVIL); },
        unset: () => drop(std, 'src/.gitignore', 'src/Evil.sol') },
      { label: `an untracked folder out/ inside ${FORGE_STD}, which forge-std's own committed .gitignore ignores`,
        rel: FORGE_STD, entry: /out\//,
        set: () => {
          put(std, 'out/Script.sol/Script.json', '{}\n');
          assert.match(gitIn(std, ['-c', 'core.excludesFile=/dev/null', 'check-ignore', '-v', 'out/Script.sol/Script.json']), /^\.gitignore:\d+:out\/\t/,
            "fixture: forge-std's committed .gitignore does not ignore out/");
        },
        unset: () => drop(std, 'out') },
      { label: `a file planted inside the nested gitlink folder lib/forge-std of ${OZ}, which is not checked out (no rule hides it: git lists it nowhere)`,
        rel: OZ, entry: /lib\/forge-std/,
        set: () => {
          assert.deepEqual(readdirSync(nested), [], `fixture: ${OZ}/lib/forge-std is not the empty folder of a nested gitlink`);
          put(ozDir, 'lib/forge-std/src/Script.sol', EVIL);
          assert.equal(submoduleLists(ozDir), '', `fixture: ${OZ}'s own git status or ls-files --others lists the planted file, so the case does not need R6 (b)`);
        },
        unset: () => { drop(ozDir, 'lib/forge-std/src'); assert.deepEqual(readdirSync(nested), [], 'fixture: the nested gitlink folder is not empty again'); } },
      { label: `an untracked file inside "${ODD}", a gitlink outside .gitmodules at a path with a space, hidden through its own info/exclude`,
        rel: ODD, entry: /Evil\.sol/,
        set: () => { excluding(odd, 'src/Evil.sol'); put(odd, 'src/Evil.sol', EVIL); },
        unset: () => drop(odd, 'src/Evil.sol') },
    ];

    await t.test(`control: ${FORGE_STD}, ${OZ} and "${ODD}" untouched, the nested gitlink folders of ${OZ} empty, are accepted`, async () => {
      for (const n of oz.nested) assert.deepEqual(readdirSync(join(ozDir, n)), [], `fixture: ${OZ}/${n} is not empty`);
      await simulated(fx, 'src-wrap', 'the three submodules untouched');
    });
    for (const c of cases) {
      await t.test(c.label, async () => {
        try {
          c.set();
          unseenByRound2(fx, c.label, c.rel);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.label);
          const last = lastLine(r.err);
          assert.ok(last.includes(c.rel), `${c.label}: the refusal does not name ${c.rel}: ${last}`);
          assert.match(last, c.entry, `${c.label}: the refusal does not name the entry: ${last}`);
        } finally { c.unset(); restoreExcludes(); }
      });
    }
    await t.test(`control: the exclude rules of the submodules in place with nothing behind them, and the nested gitlink folder of ${OZ} empty again, are accepted`, async () => {
      try {
        excluding(std, '/remappings.txt\n/evil/');
        excluding(odd, 'src/Evil.sol');
        assert.deepEqual(readdirSync(nested), [], `fixture: ${OZ}/lib/forge-std is not empty`);
        await simulated(fx, 'src-wrap', 'the exclude rules alone, the nested folder empty');
      } finally { restoreExcludes(); }
    });
  });
});
