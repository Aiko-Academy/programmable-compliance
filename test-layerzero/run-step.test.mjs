// SPDX-License-Identifier: AGPL-3.0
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
// R2b-3c (what the tree check still trusted after R2b-3b, each item measured on toys first): replace refs and objects that
// do not hash to their id, the index against HEAD, the git dependency under lib/, the git folders and git's environment,
// and the small items of the round-3 reviews.
// R2b-3c round 2 (the reviews of 5b07f831): every entry inside the git folders run-step finds, a submodule's nested gitlinks
// checked before git status, the .git file and commondir read as git reads them, git without a global or system
// configuration, readDependencies' dest and commit checks; the fixture runs under umask 022, run-step under the caller's.
// R2b-3c round 3 (the security review of 9afc4eda, S1): git status starts no child in a submodule or a nested gitlink
// (--ignore-submodules=dirty, in run-step and in fetch-corridor-deps --check), and every folder of a checkout is held to
// the owner and mode rule.
// R2b-3d (the owner's decision of 2026-12-12 16:30 UTC and the items carried from R2b-3c and U3): the solc binary forge
// runs is checked against test-layerzero/solc-pin.json and handed to forge with --use and --offline; node_modules is
// checked against scripts/ethers-closure.json before ethers loads; git files no walk held, include sections, git found
// through PATH, checkout files' modes, nonce_after on pending and latest, a $ in PC_RPC_, successors before the key, a
// --key NAME that forge's environment holds, C3 on an address, RPC error text. The fixture writes both records into its
// tree, the fake solc into its HOME, as the contract below says.
// R2b-3e (the lead's rulings of 2026-12-13, before R2-c's first broadcast): a keyless `run-step <step> --close` for a
// broadcast log left without a footer, update-tracker-set recording the closed log; forge's argv pinned whole, the one
// run-step.forge.test.mjs runs with the real forge; every child run-step starts handed a PATH whose first entry is the
// checked git's own folder, the caller's PATH following unchanged, and no folder of PATH walked for that (the lead's
// ruling of 2026-12-13 03:47 UTC); the node's error text through scripts/demo/server-text.mjs. The fake forge can print
// lines of a script (a POSE line), and the stub answers the transaction reads update-tracker-set makes.
// R2b-12d (plan R2b-12 unit U4, the lead's rulings of 2026-12-13): the two handover rows run: NEW_OWNER and
// HANDOVER_CONFIRM read on chain, accepted under the witness rule and the settings check, both before any key; and the
// three findings carried from the R2b-3e review (the checked git reached through a link, C2's message, these comments).
// R2b-12e (plan R2b-12 unit U5, the lead's rulings of 2026-12-13): the six keyless check rows run, the test Safe read back
// after the handover, no footer after a failed chain read, forge's output through the shared filter, an upper-case
// scheme refused, and the endpoint() witness tied to the check itself (the section at the end of this file). The fake
// forge can write raw pieces of text on stdout and stderr (cfg.writes).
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
import { join, dirname, basename, sep, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { Wallet, getAddress } from 'ethers';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
// The umask this run was given (the red matrix runs the file by default and under umask 002): run-step, and what it
// starts, runs under it. The fixture itself (its git calls and the files it writes) runs under 022: git writes an index,
// a ref or a folder of objects with the umask's group bit (measured under umask 002, git 2.54.0), and a file or folder of
// the fixture is writable by group only where a case makes it so.
const CALLER_UMASK = process.umask(0o022);
/** Runs `fn` with the process umask at `mask`, then puts the umask back: a child spawned inside `fn` keeps `mask`. */
function underUmask(mask, fn) {
  const before = process.umask(mask);
  try { return fn(); } finally { process.umask(before); }
}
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

// ---------------------------------------------------------------------------------------------------------------
// R2b-3d: the two records the runner checks what forge and node load against (the contract these tests fix).
//
// test-layerzero/solc-pin.json: { "solc": { "<platform>": { "version": "0.8.28", "sha256": "<64 hex>", "list": "<URL of
// the official list the sha256 was read from>" }, ... } }, <platform> as node names it, `${process.platform}-${process.arch}`
// (darwin-arm64, darwin-x64, linux-x64). run-step finds the solc of that version as forge's svm does: $HOME/.svm/<v>/solc-<v>
// when $HOME/.svm exists, else under the platform's data folder ($HOME/Library/Application Support/svm on darwin,
// $HOME/.local/share/svm on linux); its folder walked under rule F (cheminSur), the file a regular file of root or this
// user writable by no one else, its sha256 the recorded one; then forge gets `--use <its absolute physical path>` and
// `--offline` on both runs. Absent, unreadable, another sha256, no record for the platform, or the record absent: refused
// before any key, component solc, naming the version and the platform, never the binary's path under HOME in full.
//
// scripts/ethers-closure.json: { "regenerate": "npm ci --ignore-scripts && node <a script of the repository> [arguments]",
// "packages": { "<package-lock.json key, node_modules/<name>>": { "version": "<the lockfile's>", "digest": "<64 hex>" } } },
// one entry per package of ethers' closure in package-lock.json (ethers, then the dependencies and optional dependencies
// of each, resolved as node resolves them). digest: the sha256 (hex) of the lines "F <path> <sha256 of the file's bytes>"
// for each regular file and "L <path> <the link's target as readlink gives it>" for each link, at any depth inside the
// package's folder (a nested node_modules included), <path> relative to that folder with "/", a folder adding no line of
// its own, the lines sorted (JavaScript's default sort) and joined with "\n". scripts/with-key.mjs loadEthers (so run-step
// too) checks, before any module of ethers loads and before any key: every package the record names has that digest on
// disk, and each package it walks (ethers and ethers' package.json dependencies, as resolved) lies inside a package folder
// the record names; otherwise it refuses, naming the package, never a file's content.
const SOLC_RECORD = 'test-layerzero/solc-pin.json';
const SOLC_VERSION = '0.8.28';
const PLATFORM = `${process.platform}-${process.arch}`;
const MODULES_RECORD = 'scripts/ethers-closure.json';
// the fake solc of the fixture: never run (the fake forge does not compile), only hashed by run-step
const FAKE_SOLC = `#!/bin/sh\n# the fake solc ${SOLC_VERSION} of the run-step witness\necho 'Version: ${SOLC_VERSION}+commit.00000000.fixture'\n`;

/** The folder svm installs solc in under `home`: the .svm layout, or the platform's data folder. */
function svmFolder(home, layout = 'svm') {
  if (layout === 'svm') return join(home, '.svm');
  return process.platform === 'darwin' ? join(home, 'Library', 'Application Support', 'svm') : join(home, '.local', 'share', 'svm');
}

/** The fake solc written at <svm folder>/<version>/solc-<version> under `home`, every folder made mode 755; returns its path. */
function installFakeSolc(home, layout = 'svm') {
  const svm = svmFolder(home, layout);
  let p = home;
  for (const part of svm.slice(home.length + 1).split(sep)) {
    p = join(p, part);
    if (!existsSync(p)) mkdirSync(p);
    chmodSync(p, 0o755);
  }
  const dir = join(svm, SOLC_VERSION);
  if (!existsSync(dir)) mkdirSync(dir);
  chmodSync(dir, 0o755);
  const bin = join(dir, `solc-${SOLC_VERSION}`);
  writeFileSync(bin, FAKE_SOLC);
  chmodSync(bin, 0o755);
  return bin;
}

/** The tree's solc record with this platform's entry set to the fake solc's sha256 (the other entries as copied from this
 *  worktree, when it holds the file). */
function writeSolcRecord(tree) {
  const p = join(tree, SOLC_RECORD);
  const record = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : { note: 'the solc forge runs, by platform (fixture)', solc: {} };
  record.solc = { ...(record.solc ?? {}) };
  record.solc[PLATFORM] = { version: SOLC_VERSION, sha256: sha256(FAKE_SOLC), list: `https://binaries.soliditylang.org/${process.platform === 'darwin' ? 'macosx-amd64' : 'linux-amd64'}/list.json` };
  writeFileSync(p, `${JSON.stringify(record, null, 2)}\n`);
  chmodSync(p, 0o644);
}

/** The digest of a package folder as the record's contract states it (see above). */
function packageDigest(dir) {
  const rows = [];
  const walk = (d, rel) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name), r = rel ? `${rel}/${name}` : name;
      const s = lstatSync(p);
      if (s.isSymbolicLink()) rows.push(`L ${r} ${readlinkSync(p)}`);
      else if (s.isDirectory()) walk(p, r);
      else if (s.isFile()) rows.push(`F ${r} ${createHash('sha256').update(readFileSync(p)).digest('hex')}`);
      else throw new Error(`fixture: ${p} is neither a file, a folder nor a link`);
    }
  };
  walk(dir, '');
  rows.sort();
  return sha256(rows.join('\n'));
}

/** ethers' closure in this worktree's package-lock.json: the lockfile keys, ethers first resolved from the top. */
function ethersClosure() {
  const lock = JSON.parse(readFileSync(join(RACINE, 'package-lock.json'), 'utf8'));
  const from = (at, name) => {
    for (let p = at; ;) {
      const key = `${p ? `${p}/` : ''}node_modules/${name}`;
      if (lock.packages[key]) return key;
      if (!p) return null;
      const i = p.lastIndexOf('/node_modules/');
      p = i < 0 ? '' : p.slice(0, i);
    }
  };
  const closure = new Map();
  const todo = [from('', 'ethers')];
  while (todo.length) {
    const key = todo.pop();
    if (closure.has(key)) continue;
    const entry = lock.packages[key];
    closure.set(key, entry.version);
    for (const name of Object.keys({ ...(entry.dependencies ?? {}), ...(entry.optionalDependencies ?? {}) })) {
      const r = from(key, name);
      if (r) todo.push(r);
    }
  }
  return closure;
}

/** The tree's record of node_modules, written from what lies in its node_modules now (each package of ethers' closure,
 *  and `extra` package folders); the note and regenerate fields copied from this worktree's record when it has one. */
function writeModulesRecord(tree, { extra = [] } = {}) {
  const p = join(tree, MODULES_RECORD);
  const ours = join(RACINE, MODULES_RECORD);
  const record = existsSync(ours) ? JSON.parse(readFileSync(ours, 'utf8')) : { note: 'fixture', regenerate: 'npm ci --ignore-scripts && node scripts/fixture.mjs' };
  record.packages = {};
  for (const [key, version] of ethersClosure()) record.packages[key] = { version, digest: packageDigest(join(tree, key)) };
  for (const key of extra) {
    const version = JSON.parse(readFileSync(join(tree, key, 'package.json'), 'utf8')).version;
    record.packages[key] = { version, digest: packageDigest(join(tree, key)) };
  }
  writeFileSync(p, `${JSON.stringify(record, null, 2)}\n`);
  chmodSync(p, 0o644);
}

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

/** R2b-3d (the developer's flake, measured on git 2.54.0): automatic maintenance, run after a commit, may pack and remove
 *  loose objects while run-step's tree walk reads them ("<fixture>/.git/objects/.. cannot be read"). Every repository a
 *  fixture commits in turns it off in its own config before its first commit. */
function noAutoMaintenance(dir, home) {
  git(dir, home, ['config', 'maintenance.auto', 'false']);
  git(dir, home, ['config', 'gc.auto', '0']);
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
  // R2b-3d: the records of what forge and node load, as this fixture lays them out (committed with the rest)
  writeSolcRecord(tree);
  writeModulesRecord(tree);
}

function initRepo(root, home, origin) {
  git(root, home, ['init', '-q', '--initial-branch=main']);
  noAutoMaintenance(root, home);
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
  // R2b-3d: st.errors answers a method with a JSON-RPC error of that text
  if (st.errors && Object.hasOwn(st.errors, m.method)) return { error: { code: -32000, message: st.errors[m.method] } };
  // R2b-3e: once the file st.after.flag exists (the fake forge writes it as it ends), st.after.errors answers a method
  // with a JSON-RPC error of that text: the chain read after forge fails, and only that one
  if (st.after?.errors && existsSync(st.after.flag) && Object.hasOwn(st.after.errors, m.method)) {
    return { error: { code: -32000, message: st.after.errors[m.method] } };
  }
  // R2b-3e: st.txs (a Map from a lower-case hash to { tx, receipt }) answers the two reads update-tracker-set makes of a
  // transaction; a hash it does not hold is answered as before (the stub does not serve the method)
  if ((m.method === 'eth_getTransactionByHash' || m.method === 'eth_getTransactionReceipt') && st.txs?.has(String(m.params?.[0] ?? '').toLowerCase())) {
    const t = st.txs.get(String(m.params[0]).toLowerCase());
    return { result: m.method === 'eth_getTransactionByHash' ? t.tx : t.receipt };
  }
  switch (m.method) {
    case 'eth_chainId': return { result: hex(st.chainId) };
    case 'net_version': return { result: String(st.chainId) };
    case 'eth_blockNumber': return { result: hex(BLOCK) };
    case 'eth_getBlockByNumber': return { result: { number: hex(BLOCK), hash: '0x' + 'ab'.repeat(32), parentHash: '0x' + 'aa'.repeat(32), timestamp: hex(1765400000), gasLimit: hex(30000000), gasUsed: '0x0', baseFeePerGas: '0x1', miner: '0x' + '00'.repeat(20), transactions: [] } };
    // R2b-3d: once the file st.after.flag exists (the fake forge writes it as it ends), st.after's nonces are answered
    case 'eth_getTransactionCount': {
      const n = st.after && existsSync(st.after.flag) ? st.after : st;
      return { result: hex(m.params?.[1] === 'pending' ? n.pending : n.latest) };
    }
    case 'eth_getBalance': return { result: hex(st.balance) };
    // R2b-12c: a strict stub answers eth_call by (to, data) from st.calls, then st.fallback, and "0x" otherwise (what a
    // codeless target answers); the default stub answers every eth_call with owner() = st.owner, as before
    case 'eth_call': {
      if (!st.strict) return { result: st.emptyCall ? '0x' : word(st.owner) };
      const call = m.params?.[0] ?? {};
      const [to, data] = [String(call.to ?? '').toLowerCase(), String(call.data ?? call.input ?? '').toLowerCase()];
      return st.calls.get(`${to}|${data}`) ?? st.fallback?.(to, data) ?? { result: '0x' };
    }
    // R2b-12c: code from st.code (lower-case address to code), "0x" where none is set
    case 'eth_getCode': return { result: st.code.get(String(m.params?.[0] ?? '').toLowerCase()) ?? '0x' };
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
    requests: 0, gate: null, held: [], strict: false, calls: new Map(), fallback: null, code: new Map(), errors: null, after: null, txs: null };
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

// cfg: exit (its code), estimated (null: no "Estimated amount required" line), estimateTwice (that line twice), marker;
// forgedFooter (print FORGED_FOOTER last); hang (write forge.pid, then wait until killed); markDone (write forge-done
// just before exiting); record (the names of the variables whose values it also records, R2b-12c); lines (lines it
// prints among its logs, as a script's console.log would: a POSE line, R2b-3e); writes (R2b-12e: [{ to: 'out' | 'err',
// text, wait }] written as they are, in order, each `wait` ms after the previous one has been written, after the
// summary and before it exits: a text with no newline, or a line in two pieces, reaches run-step as forge sends it).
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
  values: Object.fromEntries(['FOUNDRY_PROFILE', 'MODEL_WRAP', 'SIGNER', 'ETH_FROM', 'TMPDIR', 'ETH_KEYSTORE', 'POSE_NAME', ...(cfg.record ?? [])].map((n) => [n, env[n] ?? null])),
  rpcHash: env.FOUNDRY_ETH_RPC_URL ? crypto.createHash('sha256').update(env.FOUNDRY_ETH_RPC_URL).digest('hex') : null,
  keystoreAddress, passwordIsFile: env.ETH_PASSWORD ? fs.existsSync(env.ETH_PASSWORD) && fs.statSync(env.ETH_PASSWORD).isFile() : null,
  keyInEnv: fragments.some((k) => values.includes(k)),
}) + '\\n');
if (argv[0] !== 'script') { console.log('forge Version: 0.0.0-fake'); process.exit(0); }
console.log('Script ran successfully.');
console.log('');
console.log('== Logs ==');
console.log('  FAKE-FORGE-OUTPUT ' + cfg.marker);
for (const l of cfg.lines ?? []) console.log('  ' + l);
console.log('');
console.log('## Setting up 1 EVM.');
console.log('');
console.log('==========================');
console.log('');
console.log('Estimated gas price: 1.000000014 gwei');
console.log('');
console.log('Estimated total gas used for script: 250000');
console.log('');
if (cfg.estimated !== null) console.log('Estimated amount required: ' + cfg.estimated + ' ETH');
if (cfg.estimateTwice) console.log('Estimated amount required: ' + cfg.estimated + ' ETH');
console.log('');
console.log('==========================');
if (cfg.forgedFooter) console.log(${JSON.stringify(FORGED_FOOTER)});
const finish = () => {
  if (cfg.hang) {
    fs.writeFileSync(path.join(dir, 'forge.pid'), String(process.pid));
    setTimeout(() => process.exit(cfg.exit), 120000);
  } else {
    if (cfg.markDone) fs.writeFileSync(path.join(dir, 'forge-done'), '');
    process.exit(cfg.exit);
  }
};
const writes = cfg.writes ?? [];
const next = (i) => {
  if (i >= writes.length) return finish();
  const w = writes[i];
  const stream = w.to === 'err' ? process.stderr : process.stdout;
  setTimeout(() => stream.write(w.text, () => next(i + 1)), w.wait ?? 0);
};
next(0);
`;

// ---------------------------------------------------------------------------------------------------------------
// One fixture: a base folder holding the tree, a home, the key file, the log folder, the fake forge; two stubs.

/** The folder, as PATH names it, of the first executable git in the absolute folders of this process's PATH (the git
 *  run-step finds on the host's PATH). */
const HOST_GIT_FOLDER = (() => {
  for (const d of (process.env.PATH ?? '').split(':').filter((x) => isAbsolute(x))) {
    try { if (statSync(join(d, 'git')).isFile()) return d; } catch { /* next folder */ }
  }
  throw new Error('fixture: no git in the absolute folders of PATH');
})();

async function makeFixture({ sealed = false, successors = false, origin = ORIGIN_HTTPS } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'run-step-'));
  chmodSync(base, 0o700);
  const home = join(base, 'home');
  const keys = join(base, 'keys');
  const logDir = join(base, 'logs');
  const bin = join(base, 'bin');
  const repo = join(base, 'repo');
  for (const d of [home, keys, logDir, bin, repo]) { mkdirSync(d); chmodSync(d, 0o700); }
  // R2b-3d: the solc 0.8.28 forge would have installed, in the fixture's HOME (the .svm layout)
  const solc = installFakeSolc(home);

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
    // R2b-3e: the fake forge's folder, then the folder of the git this machine's PATH finds first, then that PATH, so that
    // the git run-step checks is the host's first git. run-step walks no PATH folder before git's hit (the lead's ruling of
    // 2026-12-13 03:47 UTC): it hands every child a PATH whose first entry is the checked git's own folder, the caller's
    // PATH following unchanged (measured 2026-12-13 on macOS 27.2.1: /System/Cryptexes/App/usr/bin, before /usr/bin in
    // the default PATH, lies through /System/Volumes/Preboot/Cryptexes, a folder of mode 777)
    PATH: `${bin}:${HOST_GIT_FOLDER}:${process.env.PATH}`,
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
    base, home, keys, keyFile, logDir, bin, repo, env, sepolia, arbitrum, marker, c0, setForge, solc,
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

function runStep(fx, args, { env = {}, unset = [], cwd, script, umask = CALLER_UMASK } = {}) {
  const e = { ...fx.env, ...env };
  for (const n of unset) delete e[n];
  return new Promise((ok) => {
    const p = underUmask(umask, () => spawn(process.execPath, [script ?? join(fx.repo, 'test-layerzero', 'run-step.mjs'), ...args], { cwd: cwd ?? fx.repo, env: e }));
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
    // the delta's functions and PoseDurcie's own; ids drawn at run time in the step id form and checked to be no id of the
    // table (R2b-3d, the lead's item 16: they replace five former function names); absurd ids that an object lookup would
    // find on its prototype
    const table = await import(pathToFileURL(join(RACINE, 'test-layerzero', 'run-step-table.mjs')).href);
    const known = new Set([...table.ROWS, ...table.CHECKS].map((r) => r.id));
    const drawn = [];
    while (drawn.length < 5) {
      const words = Array.from({ length: 1 + (drawn.length % 2) }, () => Array.from(randomBytes(4 + (drawn.length % 3)), (b) => 'abcdefghijklmnopqrstuvwxyz'[b % 26]).join(''));
      const id = words.join('-');
      assert.match(id, /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, `fixture: the drawn id ${id} is not of the step id form`);
      if (!known.has(id) && !drawn.includes(id)) drawn.push(id);
    }
    const ids = ['no-such-step', 'source', 'dest', ...drawn, 'sourceReprise',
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
    const p = underUmask(CALLER_UMASK, () => spawn(process.execPath, [join(fx.repo, 'test-layerzero', 'run-step.mjs'), ...SIM('src-wrap')], { cwd: fx.repo, env: fx.env, stdio: 'ignore' }));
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
    const p = underUmask(CALLER_UMASK, () => spawn(process.execPath, [join(fx.repo, 'test-layerzero', 'run-step.mjs'), ...SIM('src-wrap')], { cwd: fx.repo, env: fx.env, stdio: 'ignore' }));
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
    noAutoMaintenance(alt, fx.home);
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
  noAutoMaintenance(dir, fx.home);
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
  // R2b-3d: the record of node_modules made again for the planted copies and committed, so that the walk's cases below
  // still reach the walk (a planted file the record does not hold is refused by its own test)
  const record = () => {
    writeModulesRecord(fx.repo);
    fx.git(['add', MODULES_RECORD]);
    fx.git(['commit', '-q', '--no-verify', '--allow-empty', '-m', 'the record of the planted node_modules']);
    normalize(fx.repo);
  };
  record();
  normalize(fx.repo);
  return {
    modules, record,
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
  noAutoMaintenance(dir, fx.home);
  for (const n of nested) {
    const nd = join(dir, n);
    mkdirSync(nd, { recursive: true });
    writeFileSync(join(nd, 'README.md'), `${n}, a nested submodule of the fixture\n`);
    git(nd, fx.home, ['init', '-q', '--initial-branch=main']);
    noAutoMaintenance(nd, fx.home);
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
// buffer.isUtf8 (ws 8.23.0, buffer-util.js and validation.js, measured by the lead); node looks such a module up in the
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
    p.record(); // R2b-3d: the planted ws recorded, so that the case reaches the import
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

// ---------------------------------------------------------------------------------------------------------------
// R2b-3c: what the tree check still trusted after R2b-3b. Each item was measured first on toy repositories (git 2.54.0,
// run-step's git flags) and is encoded only where the measurement confirmed it; each case below proves again, on the
// fixture, that the round-3 checks let it through. The contract, per item (the lead's brief):
//   1. replace refs: a replace ref over a commit or a tree hides a staged same-size edit from git status at the top of
//      the tree, and inside a submodule from git status and from R1's byte check (R1 lists the recorded commit's blobs
//      through it). run-step's git calls carry --no-replace-objects. (A replace ref over a blob hides nothing: measured.)
//   2. the index against HEAD: git status trusts the cache-tree extension of the index, so a staged change under a
//      cache-tree spliced to HEAD's tree ids is listed by nothing. Every entry of the index equals
//      `git --no-replace-objects ls-tree -r --full-tree HEAD` by mode, id and path, compared by run-step itself; the
//      four recorded files may differ, as everywhere.
//   3. objects that do not hash to their id: git reads a loose object without hashing it again, except a commit that
//      ls-tree peels and a submodule's root tree (measured: a forged gitlink commit or root tree makes ls-tree exit 128,
//      a refusal already). A forged subtree, in the store or in one that objects/info/alternates names, and a forged
//      HEAD commit at the top, hide a staged edit. The chain from HEAD, and from each recorded gitlink, to every blob is
//      verified by hashing each commit's and tree's content, and an alternates file in a git folder run-step reads is
//      refused.
//   4. the git dependency (lib/layerzero-v2, kind git in scripts/corridor-deps.json) lies outside R1 and R6, vouched for
//      by fetch-corridor-deps --check alone, which an assume-unchanged or skip-worktree flag, a clean filter or a
//      core.worktree of the dependency's own, a file in its nested gitlink folder, a replace ref or a forged tree pass
//      (measured). It is held as a submodule is: checked out, HEAD the pinned commit, no flagged entry, its files the
//      bytes of that commit's blobs, nothing else in its folder.
//   5. git folders and git's environment: a clean filter of a submodule's own config runs during run-step's git status
//      with the caller's whole environment (ENV_FILE, the PC_RPC_ values, a key under a key's name), and a promisor
//      submodule runs its remote.origin.uploadpack when ls-tree misses an object (measured; GIT_NO_LAZY_FETCH=1 stops
//      it). (a) every git folder run-step's git calls read (the tree's, its common git folder, each submodule's, each
//      git dependency's) passes with-key's cheminSur walk before the first git call; (b) git runs with an allowlisted
//      environment, GIT_NO_LAZY_FETCH=1 in it.
//   6. small items of the round-3 reviews: a lib/ folder that cannot be listed passed (run-step.mjs:371; only ENOENT
//      may); a malformed scripts/corridor-deps.json was blamed on a folder of lib/ (:370); :260 had no test of its own
//      (a core.worktree naming an unedited copy is the case only :260 refuses). No case was found that only :261
//      refuses: git status lists a moved submodule HEAD under every setting tried (measured).

/** The same-size edit Q4 makes to SOL: its first owner check inverted. */
function ownerCheckEdit(fx) {
  const p = join(fx.repo, SOL);
  const original = readFileSync(p, 'utf8');
  const from = 'if (msg.sender != owner) revert NotOwner(msg.sender);';
  const to = 'if (msg.sender == owner) revert NotOwner(msg.sender);';
  assert.ok(original.includes(from) && !original.includes(to), `fixture: ${SOL} does not hold the owner check the edit inverts`);
  const edited = original.replace(from, to);
  return {
    edit: () => { writeFileSync(p, edited); chmodSync(p, 0o644); },
    restore: () => { writeFileSync(p, original); chmodSync(p, 0o644); },
  };
}

/** git in `dir` in the fixture's environment: the bytes of its output, untrimmed (an object's content). */
function gitBytes(dir, home, args) {
  const r = spawnSync('git', args, { cwd: dir, env: gitEnv(home) });
  if (r.status !== 0) throw new Error(`fixture: git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

const gitDirOf = (fx, dir) => git(dir, fx.home, ['rev-parse', '--absolute-git-dir']);
const looseObject = (objects, id) => join(objects, id.slice(0, 2), id.slice(2));
/** The id an `ls-files -s` line gives, and the id an `ls-tree` line gives. */
const stagedId = (line) => line.split(/\s+/)[1];
const treeId = (line) => line.split(/\s+/)[2];

/** A file's bytes and mode, kept: the function returned puts them back. */
function keepFile(p) {
  const bytes = readFileSync(p);
  const mode = lstatSync(p).mode & 0o7777;
  return () => { rmSync(p, { force: true }); writeFileSync(p, bytes); chmodSync(p, mode); };
}

/** Runs the cleanups pushed in `later`, the last first, every one even when one throws. */
function undoAll(later) {
  let first = null;
  for (const f of later.splice(0).reverse()) { try { f(); } catch (e) { first ??= e; } }
  if (first) throw first;
}

/** Writes in the object store `objects` a loose object of `type` holding `content` under the id `id`, which it does not
 *  hash to (git reads a loose object without hashing it again). Returns a function that puts back what was there. */
function forgeObject(objects, id, type, content) {
  const header = Buffer.from(`${type} ${content.length}\0`);
  assert.notEqual(createHash(id.length === 64 ? 'sha256' : 'sha1').update(header).update(content).digest('hex'), id, 'fixture: the forged content hashes to its id');
  const p = looseObject(objects, id);
  const before = existsSync(p) ? readFileSync(p) : null;
  mkdirSync(dirname(p), { recursive: true });
  rmSync(p, { force: true });
  writeFileSync(p, deflateSync(Buffer.concat([header, content])));
  chmodSync(p, 0o444);
  return () => { rmSync(p, { force: true }); if (before) { writeFileSync(p, before); chmodSync(p, 0o444); } };
}

/** Moves the loose object `id` of the git folder `gitDir` into the object store `store`, unchanged. Returns a function
 *  that moves it back. */
function moveObject(gitDir, id, store) {
  const from = looseObject(join(gitDir, 'objects'), id);
  const to = looseObject(store, id);
  assert.ok(existsSync(from), `fixture: ${id} is not a loose object of ${gitDir}`);
  mkdirSync(dirname(to), { recursive: true });
  renameSync(from, to);
  return () => renameSync(to, from);
}

/** The entries part and the extensions of a git index of version 2 or 3. */
function indexParts(buf) {
  assert.equal(buf.toString('latin1', 0, 4), 'DIRC', 'fixture: not a git index');
  const version = buf.readUInt32BE(4);
  assert.ok(version === 2 || version === 3, `fixture: an index of version ${version}; the splice reads versions 2 and 3`);
  let o = 12;
  for (let n = buf.readUInt32BE(8); n > 0; n--) {
    const extended = version === 3 && (buf.readUInt16BE(o + 60) & 0x4000) !== 0;
    const end = buf.indexOf(0, o + 62 + (extended ? 2 : 0)) + 1; // the path's NUL; the entry is padded to 8 bytes
    o += Math.ceil((end - o) / 8) * 8;
  }
  const exts = [];
  for (let e = o; e < buf.length - 20;) {
    const size = buf.readUInt32BE(e + 4);
    exts.push({ sig: buf.toString('latin1', e, e + 4), bytes: buf.subarray(e, e + 8 + size) });
    e += 8 + size;
  }
  return { entries: buf.subarray(0, o), exts };
}

/** The tree's index rewritten with its own entries and the cache-tree (TREE extension) that `git read-tree HEAD`
 *  writes, HEAD's tree ids, under a fresh checksum: git status then takes each folder the cache-tree names as HEAD's. */
function spliceCacheTree(fx) {
  const index = join(fx.repo, '.git', 'index');
  const ofHead = join(fx.base, 'index-of-head');
  const r = spawnSync('git', ['read-tree', 'HEAD'], { cwd: fx.repo, encoding: 'utf8', env: { ...gitEnv(fx.home), GIT_INDEX_FILE: ofHead } });
  assert.equal(r.status, 0, `fixture: git read-tree HEAD failed: ${r.stderr}`);
  const ours = indexParts(readFileSync(index));
  const tree = indexParts(readFileSync(ofHead)).exts.find((e) => e.sig === 'TREE');
  rmSync(ofHead, { force: true });
  assert.ok(tree, 'fixture: git read-tree HEAD wrote no cache-tree');
  const body = Buffer.concat([ours.entries, tree.bytes, ...ours.exts.filter((e) => e.sig !== 'TREE').map((e) => e.bytes)]);
  writeFileSync(index, Buffer.concat([body, createHash('sha1').update(body).digest()]));
}

/** The caller's own git status in `dir`, as a shell runs it: it refreshes the index there. */
function callerStatusIn(fx, dir) {
  const r = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: fx.home, GIT_CONFIG_NOSYSTEM: '1' } });
  assert.equal(r.status, 0, `fixture: the caller's git status in ${dir} failed: ${r.stderr}`);
}

test("R2b-3c item 1: a replace ref (refs/replace/) over HEAD's commit or one of its trees that hides a staged same-size edit, at the top of the tree or inside lib/forge-std, is refused before any key, naming the file or the submodule; at the top, a replace ref left with nothing edited is accepted (run-step reads the objects themselves)", async (t) => {
  await withFixture({}, async (fx) => {
    const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    normalize(fx.repo);
    const gitIn = (dir, args) => git(dir, fx.home, args);
    const sol = ownerCheckEdit(fx);
    const script = sameSize(fs, 'src/Script.sol', 'bool public IS_SCRIPT = true;', 'bool public IS_SCRIPT = 0==0;');
    const head = fx.head();
    const headTests = fx.git(['rev-parse', 'HEAD:test-layerzero']);
    const gitlink = fx.git(['rev-parse', `HEAD:${FORGE_STD}`]);
    const gitlinkSrc = gitIn(fs, ['rev-parse', `${gitlink}:src`]);
    const treeIndex = join(fx.repo, '.git', 'index');
    const subIndex = join(gitDirOf(fx, fs), 'index');
    // a same-size edit, staged: the index holds it, and the disk; HEAD alone, read through the replace ref, is compared
    const stageTop = () => { sol.edit(); fx.git(['add', SOL]); };
    const stageSub = () => { script.edit(); gitIn(fs, ['add', 'src/Script.sol']); };
    const replace = (dir, id, by, later) => { gitIn(dir, ['replace', id, by]); later.push(() => gitIn(dir, ['replace', '-d', id])); };
    const cases = [
      { label: `top: a same-size edit of ${SOL} staged, HEAD's commit replaced by a commit of the edited tree`, named: SOL,
        set: (later) => { stageTop(); replace(fx.repo, head, fx.git(['commit-tree', fx.git(['write-tree']), '-p', head, '-m', 'the edited tree']), later); } },
      { label: `top: a same-size edit of ${SOL} staged, HEAD's tree of test-layerzero/ replaced by the edited one`, named: SOL,
        set: (later) => { stageTop(); replace(fx.repo, headTests, fx.git(['write-tree', '--prefix=test-layerzero/']), later); } },
      { label: `${FORGE_STD}: a same-size edit of src/Script.sol staged in its own index, the gitlink's commit replaced there by a commit of the edited tree`, named: FORGE_STD, sub: true,
        set: (later) => { stageSub(); replace(fs, gitlink, gitIn(fs, ['commit-tree', gitIn(fs, ['write-tree']), '-p', gitlink, '-m', 'the edited tree']), later); } },
      { label: `${FORGE_STD}: a same-size edit of src/Script.sol staged in its own index, the gitlink's tree of src/ replaced there by the edited one`, named: FORGE_STD, sub: true,
        set: (later) => { stageSub(); replace(fs, gitlinkSrc, gitIn(fs, ['write-tree', '--prefix=src/']), later); } },
    ];
    await t.test(`control: the tree and ${FORGE_STD} untouched, no replace ref, are accepted`, async () => {
      await simulated(fx, 'src-wrap', 'no replace ref');
    });
    for (const c of cases) {
      await t.test(c.label, async () => {
        const later = [keepFile(treeIndex), keepFile(subIndex), sol.restore, script.restore];
        try {
          c.set(later);
          if (c.sub) {
            unseenByRound2(fx, c.label, FORGE_STD);
            // R1 reads the recorded commit through the replace ref: it lists the edited bytes as the commit's
            const onDisk = gitIn(fs, ['hash-object', '--no-filters', 'src/Script.sol']);
            assert.equal(treeId(gitIn(fs, ['ls-tree', gitlink, 'src/Script.sol'])), onDisk, `fixture (${c.label}): ls-tree of the gitlink does not list the edited bytes, so R1 refuses it already`);
          } else {
            assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${c.label}): git status with run-step's flags lists the edit, so the case proves nothing`);
          }
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.label);
          assert.ok(lastLine(r.err).includes(c.named), `${c.label}: the refusal does not name ${c.named}: ${lastLine(r.err)}`);
        } finally { undoAll(later); }
      });
    }
    await t.test("control: HEAD's commit replaced by a commit of the edited tree, the index and the disk unedited, is accepted: the replace ref is not what is refused, run-step reads the objects themselves", async () => {
      const restoreIndex = keepFile(treeIndex);
      stageTop();
      const edited = fx.git(['commit-tree', fx.git(['write-tree']), '-p', head, '-m', 'the edited tree']);
      restoreIndex();
      sol.restore();
      const later = [];
      try {
        replace(fx.repo, head, edited, later);
        assert.match(statusWithTheFlags(fx, { attributesOff: true }), new RegExp(`^M  ${SOL}$`, 'm'), 'fixture: git status does not read HEAD through the replace ref');
        await simulated(fx, 'src-wrap', 'a replace ref over HEAD, nothing edited');
      } finally { undoAll(later); }
    });
    await t.test('control: every replace ref removed and every edit undone: accepted', async () => {
      assert.equal(fx.git(['replace', '-l']), '', 'fixture: a replace ref is left in the tree');
      assert.equal(gitIn(fs, ['replace', '-l']), '', `fixture: a replace ref is left in ${FORGE_STD}`);
      await simulated(fx, 'src-wrap', 'every case undone');
    });
  });
});

test("R2b-3c item 2: a staged change that a cache-tree spliced to HEAD's tree ids hides from git status (a same-size edit of a test-layerzero/ source; the gitlink of lib/forge-std staged at a commit HEAD does not record) is refused before any key, naming it; a staged edit of a recorded file is accepted", async (t) => {
  await withFixture({}, async (fx) => {
    const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    normalize(fx.repo);
    const gitIn = (dir, args) => git(dir, fx.home, args);
    const sol = ownerCheckEdit(fx);
    const treeIndex = join(fx.repo, '.git', 'index');
    const gitlink = fx.git(['rev-parse', `HEAD:${FORGE_STD}`]);
    const cases = [
      { label: `a same-size edit of ${SOL} staged, the cache-tree of test-layerzero/ and of the top spliced to HEAD's tree ids`, path: SOL,
        set: (later) => { later.push(sol.restore); sol.edit(); fx.git(['add', SOL]); } },
      { label: `the gitlink of ${FORGE_STD} staged at a commit of its own that HEAD does not record (its HEAD moved there, its files unchanged), the cache-tree spliced to HEAD's tree ids`, path: FORGE_STD,
        set: (later) => {
          gitIn(fs, ['commit', '-q', '--no-verify', '--allow-empty', '-m', 'a commit HEAD does not record']);
          later.push(() => gitIn(fs, ['reset', '-q', '--hard', gitlink]));
          fx.git(['add', FORGE_STD]);
        } },
    ];
    await t.test(`control: the tree and ${FORGE_STD} untouched are accepted`, async () => {
      await simulated(fx, 'src-wrap', 'nothing staged');
    });
    for (const c of cases) {
      await t.test(c.label, async () => {
        const later = [keepFile(treeIndex)];
        try {
          c.set(later);
          assert.match(statusWithTheFlags(fx, { attributesOff: true }), new RegExp(`^M  ${c.path}$`, 'm'), `fixture (${c.label}): git status does not list the staged change before the splice`);
          spliceCacheTree(fx);
          assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${c.label}): git status with run-step's flags still lists the staged change, so the case proves nothing`);
          assert.notEqual(stagedId(fx.git(['ls-files', '-s', '--', c.path])), treeId(fx.git(['ls-tree', 'HEAD', '--', c.path])), `fixture (${c.label}): the index holds HEAD's id`);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.label);
          assert.ok(lastLine(r.err).includes(c.path), `${c.label}: the refusal does not name ${c.path}: ${lastLine(r.err)}`);
        } finally { undoAll(later); }
      });
    }
    await t.test(`control: a staged edit of ${PUBLIC_TRACKER}, a recorded file that may differ from HEAD, is accepted`, async () => {
      const later = [keepFile(treeIndex), keepFile(join(fx.repo, PUBLIC_TRACKER))];
      try {
        touchJson(fx, PUBLIC_TRACKER);
        fx.git(['add', PUBLIC_TRACKER]);
        await simulated(fx, 'src-wrap', `a staged edit of ${PUBLIC_TRACKER}`);
      } finally { undoAll(later); }
    });
    await t.test('control: every case undone: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every case undone');
    });
  });
});

test("R2b-3c item 3: an object that does not hash to its id and hides a staged same-size edit (at the top, a forged tree of test-layerzero/ or a forged HEAD commit; in lib/forge-std, a forged tree in its store or in a store its objects/info/alternates names) is refused before any key, naming the path at fault; an objects/info/alternates file in a git folder run-step reads is refused, its objects honest", async (t) => {
  await withFixture({}, async (fx) => {
    const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    normalize(fx.repo);
    const gitIn = (dir, args) => git(dir, fx.home, args);
    const sol = ownerCheckEdit(fx);
    const script = sameSize(fs, 'src/Script.sol', 'bool public IS_SCRIPT = true;', 'bool public IS_SCRIPT = 0==0;');
    const head = fx.head();
    const headTests = fx.git(['rev-parse', 'HEAD:test-layerzero']);
    const gitlink = fx.git(['rev-parse', `HEAD:${FORGE_STD}`]);
    const gitlinkSrc = gitIn(fs, ['rev-parse', `${gitlink}:src`]);
    const treeGit = join(fx.repo, '.git');
    const subGit = gitDirOf(fx, fs);
    for (const [g, id] of [[treeGit, head], [treeGit, headTests], [subGit, gitlinkSrc]]) {
      assert.ok(existsSync(looseObject(join(g, 'objects'), id)), `fixture: ${id} is not a loose object of ${g}`);
    }
    const stageTop = () => { sol.edit(); fx.git(['add', SOL]); };
    const stageSub = () => { script.edit(); gitIn(fs, ['add', 'src/Script.sol']); };
    let stores = 0;
    const store = () => { const d = join(fx.base, `object-store-${++stores}`, 'objects'); mkdirSync(d, { recursive: true }); return d; };
    const alternates = (g, dir, later) => {
      const p = join(g, 'objects', 'info', 'alternates');
      writeFileSync(p, `${dir}\n`);
      later.push(() => rmSync(p, { force: true }));
    };
    // what the top-level ls-tree of HEAD lists for SOL is what the index holds: comparing the index with HEAD (item 2)
    // does not see it
    const lsTreeAgrees = (label) => assert.equal(treeId(fx.git(['--no-replace-objects', 'ls-tree', '-r', '--full-tree', 'HEAD', '--', SOL])),
      stagedId(fx.git(['ls-files', '-s', '--', SOL])), `fixture (${label}): ls-tree of HEAD does not list the staged bytes, so comparing the index with HEAD refuses it already`);
    const r1Agrees = (label) => assert.equal(treeId(gitIn(fs, ['--no-replace-objects', 'ls-tree', gitlink, 'src/Script.sol'])),
      gitIn(fs, ['hash-object', '--no-filters', 'src/Script.sol']), `fixture (${label}): ls-tree of the gitlink does not list the edited bytes, so R1 refuses it already`);
    const cases = [
      { label: `top: a same-size edit of ${SOL} staged, HEAD's tree of test-layerzero/ forged in the tree's own store to list it`, named: /test-layerzero/,
        set: (later) => {
          stageTop();
          const edited = fx.git(['write-tree', '--prefix=test-layerzero/']);
          later.push(forgeObject(join(treeGit, 'objects'), headTests, 'tree', gitBytes(fx.repo, fx.home, ['cat-file', 'tree', edited])));
        },
        check: (label) => { assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${label}): git status with run-step's flags lists the edit`); lsTreeAgrees(label); } },
      { label: `top: a same-size edit of ${SOL} staged, HEAD's commit forged in the tree's own store to name the edited tree`, named: /HEAD|test-layerzero/,
        set: (later) => {
          stageTop();
          const edited = fx.git(['write-tree']);
          const text = gitBytes(fx.repo, fx.home, ['cat-file', 'commit', head]).toString('utf8');
          assert.match(text, /^tree [0-9a-f]+\n/, 'fixture: the commit does not open with its tree');
          later.push(forgeObject(join(treeGit, 'objects'), head, 'commit', Buffer.from(text.replace(/^tree [0-9a-f]+\n/, `tree ${edited}\n`))));
        },
        check: (label) => assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${label}): git status with run-step's flags lists the edit`) },
      { label: `${FORGE_STD}: a same-size edit of src/Script.sol staged in its own index, the gitlink's tree of src/ forged in the submodule's store to list it`, named: /lib\/forge-std/,
        set: (later) => {
          stageSub();
          const edited = gitIn(fs, ['write-tree', '--prefix=src/']);
          later.push(forgeObject(join(subGit, 'objects'), gitlinkSrc, 'tree', gitBytes(fs, fx.home, ['cat-file', 'tree', edited])));
        },
        check: (label) => { unseenByRound2(fx, label, FORGE_STD); r1Agrees(label); } },
      { label: `${FORGE_STD}: a same-size edit of src/Script.sol staged in its own index, the gitlink's tree of src/ absent from the submodule's store and forged in a store its objects/info/alternates names`, named: /lib\/forge-std/,
        set: (later) => {
          stageSub();
          const edited = gitIn(fs, ['write-tree', '--prefix=src/']);
          const content = gitBytes(fs, fx.home, ['cat-file', 'tree', edited]);
          later.push(moveObject(subGit, gitlinkSrc, store()));
          const other = store();
          later.push(forgeObject(other, gitlinkSrc, 'tree', content));
          alternates(subGit, other, later);
        },
        check: (label) => { unseenByRound2(fx, label, FORGE_STD); r1Agrees(label); } },
      { label: `${FORGE_STD}: an objects/info/alternates file in its git folder naming a store that holds the gitlink's tree of src/, moved there unchanged; nothing edited`, named: /lib\/forge-std/,
        set: (later) => { const other = store(); later.push(moveObject(subGit, gitlinkSrc, other)); alternates(subGit, other, later); },
        check: (label) => {
          assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${label}): git status lists something`);
          assert.equal(gitIn(fs, ['cat-file', '-t', gitlinkSrc]), 'tree', `fixture (${label}): git does not read the moved object through the alternates file`);
        } },
      { label: "top: an objects/info/alternates file in the tree's git folder naming a store that holds HEAD's tree of test-layerzero/, moved there unchanged; nothing edited", named: /\.git/,
        set: (later) => { const other = store(); later.push(moveObject(treeGit, headTests, other)); alternates(treeGit, other, later); },
        check: (label) => {
          assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${label}): git status lists something`);
          assert.equal(fx.git(['cat-file', '-t', headTests]), 'tree', `fixture (${label}): git does not read the moved object through the alternates file`);
        } },
    ];
    await t.test(`control: the objects of the tree and of ${FORGE_STD} untouched, no alternates file, are accepted`, async () => {
      await simulated(fx, 'src-wrap', 'the objects untouched');
    });
    for (const c of cases) {
      await t.test(c.label, async () => {
        const later = [keepFile(join(treeGit, 'index')), keepFile(join(subGit, 'index')), sol.restore, script.restore];
        try {
          c.set(later);
          c.check(c.label);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.label);
          assert.match(lastLine(r.err), c.named, `${c.label}: the refusal does not name the path at fault: ${lastLine(r.err)}`);
        } finally { undoAll(later); }
      });
    }
    await t.test('control: every object back in place, no alternates file: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every case undone');
    });
  });
});

// The git dependency of items 4 and 5: lib/layerzero-v2 as scripts/fetch-corridor-deps.mjs fetches it.
const LZ = 'lib/layerzero-v2';
const LZ_SOL = 'protocol/contracts/EndpointV2.sol';

/** A git dependency as scripts/fetch-corridor-deps.mjs leaves LayerZero-v2 in lib/layerzero-v2: a repository of its own
 *  (its .git a folder) checked out at its commit, recording a nested gitlink lib/forge-std left as an empty folder (as
 *  the real one does); scripts/corridor-deps.json names it by that commit beside the fixture's npm dependency, and the
 *  tree commits that file. The committed .gitignore ignores the folder. Returns its folder, its commit and a same-size
 *  edit of its source. */
function addGitDependency(fx) {
  const dir = join(fx.repo, LZ);
  mkdirSync(join(dir, dirname(LZ_SOL)), { recursive: true });
  writeFileSync(join(dir, LZ_SOL), '// SPDX-License-Identifier: MIT\npragma solidity 0.8.28;\n\ncontract EndpointV2 { uint256 public x = 1; }\n');
  writeFileSync(join(dir, 'README.md'), 'a git dependency of the fixture\n');
  const nested = join(dir, 'lib', 'forge-std');
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(nested, 'README.md'), 'a nested gitlink of the git dependency\n');
  git(nested, fx.home, ['init', '-q', '--initial-branch=main']);
  noAutoMaintenance(nested, fx.home);
  git(nested, fx.home, ['add', 'README.md']);
  git(nested, fx.home, ['commit', '-q', '--no-verify', '-m', 'the nested gitlink']);
  git(dir, fx.home, ['init', '-q', '--initial-branch=main']);
  noAutoMaintenance(dir, fx.home);
  git(dir, fx.home, ['-c', 'advice.addEmbeddedRepo=false', 'add', LZ_SOL, 'README.md', 'lib/forge-std']);
  git(dir, fx.home, ['commit', '-q', '--no-verify', '-m', 'the git dependency of the fixture']);
  rmSync(nested, { recursive: true, force: true });
  mkdirSync(nested);
  const commit = git(dir, fx.home, ['rev-parse', 'HEAD']);
  const pinsFile = join(fx.repo, 'scripts', 'corridor-deps.json');
  const pins = JSON.parse(readFileSync(pinsFile, 'utf8'));
  pins.dependencies.push({ name: 'LayerZero-v2', kind: 'git', url: 'https://example.invalid/LayerZero-v2.git', commit, ref: 'main', dest: LZ });
  writeFileSync(pinsFile, JSON.stringify(pins, null, 2) + '\n');
  fx.git(['add', 'scripts/corridor-deps.json']);
  fx.git(['commit', '-q', '--no-verify', '-m', 'a git dependency in the pins file']);
  assert.match(fx.git(['-c', 'core.excludesFile=/dev/null', 'check-ignore', '-v', `${LZ}/${LZ_SOL}`]), /^\.gitignore:\d+:lib\/layerzero-v2\/\t/,
    'fixture: the committed .gitignore does not ignore lib/layerzero-v2/');
  normalize(fx.repo);
  const check = depCheck(fx);
  assert.equal(check.status, 0, `fixture: fetch-corridor-deps --check refuses the git dependency at its pin: ${check.stderr}`);
  return { dir, commit, sol: sameSize(dir, LZ_SOL, 'uint256 public x = 1;', 'uint256 public x = 2;') };
}

/** scripts/fetch-corridor-deps.mjs --check run in the fixture tree, as run-step runs it today. */
function depCheck(fx) {
  return spawnSync(process.execPath, [join(fx.repo, 'scripts', 'fetch-corridor-deps.mjs'), '--check'], { cwd: fx.repo, encoding: 'utf8', env: gitEnv(fx.home) });
}

test('R2b-3c item 4: the git dependency lib/layerzero-v2 that scripts/corridor-deps.json names is held as a submodule is: an entry of its own index flagged, a file whose bytes differ from the pinned commit (behind its own clean filter, its own core.worktree, a replace ref or a forged tree), a file in its nested gitlink folder, or an alternates file in its git folder, each passing fetch-corridor-deps --check, is refused before any key, naming it; the dependency at its pin is accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const dep = addGitDependency(fx);
    const gitIn = (dir, args) => git(dir, fx.home, args);
    const depGit = join(dep.dir, '.git');
    const filter = join(fx.base, 'clean-filter-dep');
    writeFileSync(filter, `#!${process.execPath}\nlet s = '';\nprocess.stdin.setEncoding('utf8');\nprocess.stdin.on('data', (c) => { s += c; });\nprocess.stdin.on('end', () => process.stdout.write(s.split(${JSON.stringify(dep.sol.to)}).join(${JSON.stringify(dep.sol.from)})));\n`);
    chmodSync(filter, 0o700);
    const copy = join(fx.base, 'layerzero-v2-unedited-copy');
    const stage = () => { dep.sol.edit(); gitIn(dep.dir, ['add', LZ_SOL]); };
    const contracts = gitIn(dep.dir, ['rev-parse', `${dep.commit}:${dirname(LZ_SOL)}`]);
    const protocol = gitIn(dep.dir, ['rev-parse', `${dep.commit}:protocol`]);
    const cases = [
      { label: `${LZ_SOL} flagged assume-unchanged in the dependency's own index, edited, same size (the developer's C2)`,
        set: (later) => { gitIn(dep.dir, ['update-index', '--assume-unchanged', LZ_SOL]); later.push(() => gitIn(dep.dir, ['update-index', '--no-assume-unchanged', LZ_SOL])); dep.sol.edit(); } },
      { label: `${LZ_SOL} flagged skip-worktree in the dependency's own index, edited, same size`,
        set: (later) => { gitIn(dep.dir, ['update-index', '--skip-worktree', LZ_SOL]); later.push(() => gitIn(dep.dir, ['update-index', '--no-skip-worktree', LZ_SOL])); dep.sol.edit(); } },
      { label: `${LZ_SOL} edited, same size, behind a clean filter of the dependency's own .git/info/attributes with its driver in its own .git/config, its index refreshed by the caller's git status`,
        set: (later) => {
          const attributes = join(depGit, 'info', 'attributes');
          writeFileSync(attributes, `${LZ_SOL} filter=hide\n`);
          later.push(() => rmSync(attributes, { force: true }));
          gitIn(dep.dir, ['config', 'filter.hide.clean', filter]);
          later.push(() => gitIn(dep.dir, ['config', '--unset-all', 'filter.hide.clean']));
          dep.sol.edit();
          const past = new Date(Date.now() - 10000);
          utimesSync(dep.sol.p, past, past);
          callerStatusIn(fx, dep.dir);
        } },
      { label: `the dependency's own core.worktree naming an unedited copy elsewhere, ${LZ_SOL} edited, same size`,
        set: (later) => {
          cpSync(dep.dir, copy, { recursive: true, filter: (src) => basename(src) !== '.git' });
          later.push(() => rmSync(copy, { recursive: true, force: true }));
          gitIn(dep.dir, ['config', 'core.worktree', copy]);
          later.push(() => gitIn(dep.dir, ['config', '--unset', 'core.worktree']));
          dep.sol.edit();
        } },
      { label: 'a file planted inside its nested gitlink folder lib/forge-std, which is not checked out (git lists it nowhere)',
        set: (later) => {
          const p = join(dep.dir, 'lib', 'forge-std', 'src', 'Script.sol');
          mkdirSync(dirname(p), { mode: 0o755 });
          chmodSync(dirname(p), 0o755);
          writeFileSync(p, '// SPDX-License-Identifier: MIT\npragma solidity 0.8.28;\n\nabstract contract Script {}\n');
          chmodSync(p, 0o644);
          later.push(() => rmSync(dirname(p), { recursive: true, force: true }));
        } },
      { label: `${LZ_SOL} edited, same size, staged in the dependency's own index, its pinned commit replaced there (refs/replace/) by a commit of the edited tree`,
        set: (later) => {
          stage();
          gitIn(dep.dir, ['replace', dep.commit, gitIn(dep.dir, ['commit-tree', gitIn(dep.dir, ['write-tree']), '-p', dep.commit, '-m', 'the edited tree'])]);
          later.push(() => gitIn(dep.dir, ['replace', '-d', dep.commit]));
        } },
      { label: `${LZ_SOL} edited, same size, staged in the dependency's own index, the pinned commit's tree of ${dirname(LZ_SOL)}/ forged in its store to list it`,
        set: (later) => {
          stage();
          const edited = gitIn(dep.dir, ['write-tree', `--prefix=${dirname(LZ_SOL)}/`]);
          later.push(forgeObject(join(depGit, 'objects'), contracts, 'tree', gitBytes(dep.dir, fx.home, ['cat-file', 'tree', edited])));
        } },
      { label: "an objects/info/alternates file in the dependency's git folder naming a store that holds the pinned commit's tree of protocol/, moved there unchanged; nothing edited",
        set: (later) => {
          const other = join(fx.base, 'dependency-store', 'objects');
          mkdirSync(other, { recursive: true });
          later.push(moveObject(depGit, protocol, other));
          const p = join(depGit, 'objects', 'info', 'alternates');
          writeFileSync(p, `${other}\n`);
          later.push(() => rmSync(p, { force: true }));
          assert.equal(gitIn(dep.dir, ['cat-file', '-t', protocol]), 'tree', 'fixture: git does not read the moved object through the alternates file');
        } },
    ];
    await t.test(`control: ${LZ} at its pinned commit, untouched, is accepted`, async () => {
      await simulated(fx, 'src-wrap', 'the git dependency at its pin');
    });
    for (const c of cases) {
      await t.test(c.label, async () => {
        const later = [keepFile(join(depGit, 'index')), dep.sol.restore];
        try {
          c.set(later);
          const check = depCheck(fx);
          assert.equal(check.status, 0, `fixture (${c.label}): fetch-corridor-deps --check refuses it, so the case proves nothing: ${check.stderr}`);
          assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', `fixture (${c.label}): the tree's git status lists something`);
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.label);
          assert.ok(lastLine(r.err).includes(LZ), `${c.label}: the refusal does not name ${LZ}: ${lastLine(r.err)}`);
        } finally { undoAll(later); }
      });
    }
    await t.test('control: every case undone: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every case undone');
    });
  });
});

/** A program git runs (a clean filter that hands back what it reads, or an upload-pack that fails) that appends to a
 *  marker one JSON line per run: the names of its environment, the kinds of secret its values hold (a kind, never a
 *  value: the RPC URL's key, a key, the key file's path), GIT_NO_LAZY_FETCH, and GIT_CONFIG_GLOBAL and GIT_CONFIG_NOSYSTEM
 *  (round 2). */
function envRecorder(fx, name, { filter }) {
  const probe = join(fx.base, `${name}.probe.json`);
  writeFileSync(probe, JSON.stringify({
    'the RPC URL\'s key': [lower(SECRET)],
    'a key': FRAGMENTS,
    "the key file's path": [...new Set([fx.keyFile, realpathSync.native(fx.keyFile)].map(lower))],
  }));
  chmodSync(probe, 0o600);
  const marker = join(fx.base, `${name}.records`);
  const program = join(fx.base, name);
  writeFileSync(program, `#!${process.execPath}
// planted by the run-step witness: records what git hands the program it runs
const fs = require('fs');
const probe = JSON.parse(fs.readFileSync(${JSON.stringify(probe)}, 'utf8'));
const values = Object.values(process.env).join('\\n').toLowerCase();
fs.appendFileSync(${JSON.stringify(marker)}, JSON.stringify({
  names: Object.keys(process.env).sort(),
  holds: Object.keys(probe).filter((kind) => probe[kind].some((s) => values.includes(s))),
  lazyFetch: process.env.GIT_NO_LAZY_FETCH ?? null,
  config: { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL ?? null, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM ?? null },
}) + '\\n');
${filter ? 'process.stdin.pipe(process.stdout);' : 'process.exit(1);'}
`);
  chmodSync(program, 0o700);
  return {
    program,
    records: () => (existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    forget: () => rmSync(marker, { force: true }),
  };
}

/** Each run of a recorder: no ENV_FILE and no PC_RPC_ variable, no value holding a secret, GIT_NO_LAZY_FETCH=1. */
function noSecretInGit(records, label) {
  for (const r of records) {
    const named = r.names.filter((n) => n === 'ENV_FILE' || n.startsWith('PC_RPC_'));
    assert.deepEqual(named, [], `${label}: git ran it with ${named.join(', ')} in its environment`);
    assert.deepEqual(r.holds, [], `${label}: a value of the environment git ran it with holds ${r.holds.join(', ')}`);
    assert.equal(r.lazyFetch, '1', `${label}: git ran it with GIT_NO_LAZY_FETCH=${r.lazyFetch}, not 1`);
  }
}

/** A recorder planted as the clean filter of `file` in the repository `dir` (its git folder `gitDir`): the attribute in
 *  its own info/attributes, the driver in its own config, the file's time moved so that each git status runs it. */
function plantFilter(fx, dir, gitDir, file, recorder, later) {
  const attributes = join(gitDir, 'info', 'attributes');
  writeFileSync(attributes, `${file} filter=record\n`);
  // both planted files writable by their owner only, whatever the umask: a case makes one group-writable on purpose
  chmodSync(attributes, 0o644);
  later.push(() => rmSync(attributes, { force: true }));
  git(dir, fx.home, ['config', 'filter.record.clean', recorder.program]);
  chmodSync(join(gitDir, 'config'), 0o644);
  later.push(() => git(dir, fx.home, ['config', '--unset-all', 'filter.record.clean']));
  const past = new Date(Date.now() - 20000);
  utimesSync(join(dir, file), past, past);
}

test("R2b-3c item 5a: a git folder that run-step's git calls read, writable by group (the tree's own, the folder above lib/forge-std's, lib/forge-std's, the git dependency's), is refused before any key and before git runs a filter of the submodule, naming it; at 755 they are accepted", async (t) => {
  await withFixture({}, async (fx) => {
    const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    const dep = addGitDependency(fx);
    normalize(fx.repo);
    const subGit = gitDirOf(fx, fs);
    const rec = envRecorder(fx, 'filter-5a', { filter: true });
    const planted = [];
    plantFilter(fx, fs, subGit, 'src/Script.sol', rec, planted);
    try {
      rec.forget();
      assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', 'fixture: git status lists something');
      assert.ok(rec.records().length > 0, "fixture: the filter planted in lib/forge-std's config does not run during git status, so it witnesses nothing");
      await t.test('control: every git folder at 755, the filter in place: accepted', async () => {
        await simulated(fx, 'src-wrap', 'the git folders at 755');
      });
      const folders = [
        ["the tree's git folder", join(fx.repo, '.git')],
        [`the folder above ${FORGE_STD}'s git folder, .git/modules`, join(fx.repo, '.git', 'modules')],
        [`${FORGE_STD}'s git folder`, subGit],
        [`the git dependency's git folder, ${LZ}/.git`, join(dep.dir, '.git')],
      ];
      for (const [what, dir] of folders) {
        const label = `${what} writable by group (775)`;
        await t.test(label, async () => {
          const mode = lstatSync(dir).mode & 0o7777;
          assert.equal(mode & 0o022, 0, `fixture: ${dir} is already writable by group or others`);
          chmodSync(dir, 0o775);
          rec.forget();
          let r;
          try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label); } finally { chmodSync(dir, mode); }
          const last = lastLine(r.err);
          assert.ok(last.includes(dir) || last.includes(realpathSync.native(dir)), `${label}: the refusal does not name ${dir}: ${last}`);
          assert.deepEqual(rec.records(), [], `${label}: git ran the filter planted in ${FORGE_STD}'s config: a git call came before the walk of the git folders`);
        });
      }
      await t.test('control: the git folders back at 755: accepted', async () => {
        await simulated(fx, 'src-wrap', 'the git folders restored');
      });
    } finally { undoAll(planted); }
  });
});

test('R2b-3c item 5a: run from a linked worktree, its own git folder or the common git folder writable by group is refused before any key, naming it; at 755 the run is accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const wt = join(fx.base, 'linked');
    fx.git(['worktree', 'add', '-q', '--detach', wt, 'HEAD']);
    symlinkSync(join(RACINE, 'node_modules'), join(wt, 'node_modules'));
    mkdirSync(join(wt, 'lib'), { recursive: true });
    cpSync(join(fx.repo, 'lib', 'fixture-dep'), join(wt, 'lib', 'fixture-dep'), { recursive: true });
    normalize(fx.repo);
    normalize(wt);
    const own = git(wt, fx.home, ['rev-parse', '--absolute-git-dir']);
    const common = join(fx.repo, '.git');
    assert.notEqual(realpathSync.native(own), realpathSync.native(common), 'fixture: the linked worktree has no git folder of its own');
    const opts = { cwd: wt, script: join(wt, 'test-layerzero', 'run-step.mjs') };
    await t.test('control: run from the linked worktree, its git folders at 755: accepted', async () => {
      await simulated(fx, 'src-wrap', 'run from a linked worktree', opts);
    });
    for (const [what, dir] of [["the linked worktree's own git folder (.git/worktrees/linked)", own], ['the common git folder', common]]) {
      const label = `${what} writable by group (775), run from the linked worktree`;
      await t.test(label, async () => {
        const mode = lstatSync(dir).mode & 0o7777;
        chmodSync(dir, 0o775);
        let r;
        try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label, opts); } finally { chmodSync(dir, mode); }
        const last = lastLine(r.err);
        assert.ok(last.includes(dir) || last.includes(realpathSync.native(dir)), `${label}: the refusal does not name ${dir}: ${last}`);
      });
    }
  });
});

test("R2b-3c item 5b: git runs with an allowlisted environment and GIT_NO_LAZY_FETCH=1: a clean filter planted in lib/forge-std's own config, or in the git dependency's, runs without ENV_FILE, a PC_RPC_ variable, the key file's path or a key; the upload-pack command a promisor lib/forge-std names never runs", async (t) => {
  await withFixture({}, async (fx) => {
    const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    const dep = addGitDependency(fx);
    normalize(fx.repo);
    const gitIn = (dir, args) => git(dir, fx.home, args);
    const subGit = gitDirOf(fx, fs);
    const gitlink = fx.git(['rev-parse', `HEAD:${FORGE_STD}`]);
    const gitlinkSrc = gitIn(fs, ['rev-parse', `${gitlink}:src`]);
    // R2b-3d, item 8: since run-step's git status passes --ignore-submodules=dirty (R2b-3c round 3), git starts no git in the
    // submodule, so this filter never runs and checking the environment it ran with checked an empty list. Reworded to
    // what it proves now: the filter planted in the submodule's own config never runs under run-step, the run accepted.
    await t.test(`a clean filter planted in ${FORGE_STD}'s own config and info/attributes, which git status with --ignore-submodules=none runs, never runs under run-step (its git status starts no git in the submodule)`, async () => {
      const rec = envRecorder(fx, 'filter-5b-sub', { filter: true });
      const later = [];
      try {
        plantFilter(fx, fs, subGit, 'src/Script.sol', rec, later);
        assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', 'fixture: git status lists something');
        assert.ok(rec.records().length > 0, 'fixture: the planted filter does not run during git status with --ignore-submodules=none, so its empty recorder would witness nothing');
        stale(join(fs, 'src', 'Script.sol'));
        rec.forget();
        await simulated(fx, 'src-wrap', `the filter planted in ${FORGE_STD}`);
        assert.deepEqual(rec.records(), [], `the filter planted in ${FORGE_STD}'s own config ran ${rec.records().length} time(s) under run-step: a git it started ran inside the submodule`);
      } finally { undoAll(later); }
    });
    await t.test(`a clean filter planted in the git dependency's own .git/config and .git/info/attributes, run by git status there`, async () => {
      const rec = envRecorder(fx, 'filter-5b-dep', { filter: true });
      const later = [];
      try {
        plantFilter(fx, dep.dir, join(dep.dir, '.git'), LZ_SOL, rec, later);
        const r = spawnSync('git', ['--no-optional-locks', 'status', '--porcelain'], { cwd: dep.dir, encoding: 'utf8', env: gitEnv(fx.home) });
        assert.equal(r.status, 0, `fixture: git status in ${LZ} failed: ${r.stderr}`);
        assert.ok(rec.records().length > 0, `fixture: the filter planted in ${LZ} does not run during git status there`);
        rec.forget();
        await simulated(fx, 'src-wrap', `the filter planted in ${LZ}`);
        noSecretInGit(rec.records(), `the filter planted in ${LZ}`);
      } finally { undoAll(later); }
    });
    await t.test(`${FORGE_STD} made a promisor of a partial clone whose remote.origin.uploadpack is planted, the gitlink's tree of src/ missing from its store: the upload-pack never runs, and the run is refused before any key, naming ${FORGE_STD}`, async () => {
      const rec = envRecorder(fx, 'uploadpack-5b', { filter: false });
      const upstream = join(fx.base, 'forge-std-upstream.git');
      git(fx.base, fx.home, ['init', '-q', '--bare', upstream]);
      const later = [];
      try {
        const set = (key, value) => {
          const before = spawnSync('git', ['config', '--get', key], { cwd: fs, encoding: 'utf8', env: gitEnv(fx.home) });
          gitIn(fs, ['config', key, value]);
          later.push(() => (before.status === 0 ? gitIn(fs, ['config', key, before.stdout.trim()]) : gitIn(fs, ['config', '--unset-all', key])));
        };
        set('core.repositoryformatversion', '1');
        set('extensions.partialClone', 'origin');
        set('remote.origin.url', upstream);
        set('remote.origin.promisor', 'true');
        set('remote.origin.uploadpack', rec.program);
        const aside = join(fx.base, 'aside-store', 'objects');
        mkdirSync(aside, { recursive: true });
        later.push(moveObject(subGit, gitlinkSrc, aside));
        // the witness can say yes: ls-tree of the gitlink, in the fixture's environment, fetches the missing tree
        const lazy = spawnSync('git', ['ls-tree', '-r', gitlink], { cwd: fs, encoding: 'utf8', env: gitEnv(fx.home) });
        assert.notEqual(lazy.status, 0, 'fixture: ls-tree read the missing tree');
        assert.ok(rec.records().length > 0, 'fixture: ls-tree of the gitlink did not run the planted upload-pack, so the case witnesses nothing');
        rec.forget();
        const r = await refusedBeforeKey(fx, SIM('src-wrap'), 'a promisor lib/forge-std missing a tree');
        assert.ok(lastLine(r.err).includes(FORGE_STD), `a promisor ${FORGE_STD}: the refusal does not name it: ${lastLine(r.err)}`);
        assert.equal(rec.records().length, 0, `the upload-pack planted in ${FORGE_STD}'s config ran ${rec.records().length} time(s): git fetched a missing object from the promisor remote (GIT_NO_LAZY_FETCH is not 1)`);
      } finally { undoAll(later); }
    });
    await t.test('control: every plant removed: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every case undone');
    });
  });
});

test('R2b-3c item 6: a lib/ folder that cannot be listed is refused, naming it; a malformed scripts/corridor-deps.json is refused naming it, never a folder of lib/; lib/forge-std whose own core.worktree names an unedited copy elsewhere is refused naming it (the case only run-step.mjs:260 refuses)', async (t) => {
  await withFixture({}, async (fx) => {
    const lib = join(fx.repo, 'lib');
    const pinsFile = join(fx.repo, 'scripts', 'corridor-deps.json');
    const pins = readFileSync(pinsFile);
    await t.test('control: the fixture as made is accepted', async () => {
      await simulated(fx, 'src-wrap', 'the fixture as made');
    });
    await t.test('lib/ at mode 300: searchable, so lib/fixture-dep passes fetch-corridor-deps --check, but not listable', async () => {
      chmodSync(lib, 0o300);
      try {
        assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', 'fixture: git status lists something');
        const check = depCheck(fx);
        assert.equal(check.status, 0, `fixture: fetch-corridor-deps --check refuses it, so the case proves nothing: ${check.stderr}`);
        const r = await refusedBeforeKey(fx, SIM('src-wrap'), 'lib/ at mode 300');
        assert.match(lastLine(r.err), /\blib\b/, `lib/ at mode 300: the refusal does not name lib/: ${lastLine(r.err)}`);
      } finally { chmodSync(lib, 0o755); }
    });
    for (const [what, text] of [['text that is not JSON', '{ "dependencies": [\n'], ['JSON whose dependencies is not a list', '{ "dependencies": 5 }\n']]) {
      const label = `scripts/corridor-deps.json committed as ${what}`;
      await t.test(label, async () => {
        writeFileSync(pinsFile, text);
        fx.git(['add', 'scripts/corridor-deps.json']);
        fx.git(['commit', '-q', '--no-verify', '-m', `the pins file as ${what}`]);
        try {
          assert.equal(statusWithTheFlags(fx, { attributesOff: true }), '', 'fixture: git status lists something');
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
          const last = lastLine(r.err);
          assert.ok(last.includes('scripts/corridor-deps.json'), `${label}: the refusal does not name scripts/corridor-deps.json: ${last}`);
          assert.ok(!last.includes('lib/fixture-dep'), `${label}: the refusal blames lib/fixture-dep, which the malformed file does not name, instead of the file: ${last}`);
        } finally {
          writeFileSync(pinsFile, pins);
          chmodSync(pinsFile, 0o644);
          fx.git(['add', 'scripts/corridor-deps.json']);
          fx.git(['commit', '-q', '--no-verify', '-m', 'the pins file back']);
        }
      });
    }
    await t.test(`${FORGE_STD}'s own core.worktree naming an unedited copy elsewhere, nothing edited (its HEAD is the gitlink): refused, naming it`, async () => {
      const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
      normalize(fx.repo);
      const gitIn = (dir, args) => git(dir, fx.home, args);
      const copy = join(fx.base, 'forge-std-unedited-copy-6');
      const worktreeBefore = gitIn(fs, ['config', '--get', 'core.worktree']);
      await simulated(fx, 'src-wrap', `${FORGE_STD} checked out, untouched`);
      cpSync(fs, copy, { recursive: true, filter: (src) => basename(src) !== '.git' });
      gitIn(fs, ['config', 'core.worktree', copy]);
      try {
        assert.equal(gitIn(fs, ['rev-parse', 'HEAD']), fx.git(['rev-parse', `HEAD:${FORGE_STD}`]), 'fixture: the HEAD of lib/forge-std is not the gitlink');
        assert.equal(realpathSync.native(gitIn(fs, ['rev-parse', '--show-toplevel'])), realpathSync.native(copy), 'fixture: git does not take the copy as the work tree of lib/forge-std');
        unseenByRound2(fx, 'core.worktree naming an unedited copy', FORGE_STD);
        const r = await refusedBeforeKey(fx, SIM('src-wrap'), `${FORGE_STD}'s core.worktree naming an unedited copy`);
        assert.ok(lastLine(r.err).includes(FORGE_STD), `the refusal does not name ${FORGE_STD}: ${lastLine(r.err)}`);
      } finally { gitIn(fs, ['config', 'core.worktree', worktreeBefore]); rmSync(copy, { recursive: true, force: true }); }
    });
    await t.test('control: every case undone: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every case undone');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-3c round 2 (the reviews of 5b07f831): what lies inside the git folders, nested gitlinks before git status, the .git
// file and commondir read as git reads them, git's global and system configuration, and readDependencies' two checks.
// Each item was measured first on toy repositories (git 2.54.0, run-step's flags and environment):
//   F1. git reads a git folder's files whatever their mode: a clean filter whose driver lies in a config of mode 664 and
//       whose attribute lies in an info/attributes of mode 664 runs during run-step's git status. Inside every git folder
//       run-step finds (the tree's, the common one, each submodule's, each git dependency's, modules/ down to a nested
//       submodule's), every entry passes the rule with-key's package walk applies (owner, mode, links). The entries,
//       one walk for all of them:
//         entry               where a case puts it                                   why git reads it (measured)
//         config              the tree's, lib/forge-std's, the git dependency's,     filter drivers, core.fsmonitor
//                             the common one (from a linked worktree)
//         info/attributes     the same four; a link out of the tree's                the attribute naming a filter
//         config.worktree     the tree's, a linked worktree's own                    read under extensions.worktreeConfig
//         info/exclude        the tree's                                             ignore rules (read from the common
//                                                                                   folder; a linked worktree's own info/
//                                                                                   is not read)
//         hooks/, a hook      the tree's; a recorder hook in the git dependency's    post-index-change runs when a git
//                                                                                   status with optional locks writes the
//                                                                                   index (as fetch-corridor-deps runs it)
//         index, HEAD         the tree's, lib/forge-std's, a linked worktree's own   flags and cache-tree; the commit
//         refs/, packed-refs  the tree's                                             the commit HEAD names
//         commondir, gitdir   a linked worktree's own                                the common folder git reads
//         objects/info/       the tree's                                             alternates
//         modules/            a nested submodule's config under                      the walk goes down modules/
//                             lib/openzeppelin-contracts' modules/
//   F2. git status --ignore-submodules=none at the top starts a status in each submodule, which starts one in each of its
//       populated nested gitlinks (a .git folder there, or a .git file naming a folder under the submodule's modules/)
//       and runs the filter that nested git folder names. Each submodule's checkout, its nested gitlink folders empty, is
//       checked before git status.
//   The .git file and commondir: git strips a trailing CR and LF only, several of them; a trailing space, tab or U+00A0
//       stays part of the path, and git reads the folder of that name when there is one (its filter runs). run-step reads
//       the path git reads: the decoy folder of that name is walked, and refused, or the trailing character is refused.
//   git's environment: a filter driver in $HOME/.gitconfig or in $HOME/.config/git/config runs under run-step's git, and a
//       core.fsmonitor there runs under fetch-corridor-deps --check's git status; with GIT_CONFIG_GLOBAL=/dev/null and
//       GIT_CONFIG_NOSYSTEM=1 neither runs, and git hands both variables to the programs it starts. The git installed on
//       the test machine reads a system file inside its developer tools folder, which GIT_CONFIG_NOSYSTEM=1 drops (git
//       config --list --show-origin): no test can plant it, so a filter witnesses the variable.
//   readDependencies: its dest check and its full-commit check had no test (deleting either line left every test green).
//       The pins file names the git folders walked before git runs, so both refuse before git status: a filter of the
//       tree's own, which git status runs, witnesses it.
//   umask 002: git run with optional locks, as fetch-corridor-deps --check runs it in the git dependency, rewrites that
//       index with the umask's group bit; under F1 the next run would refuse it.

/** The mode of `p`, writable by its owner only before a case changes it; the function returned puts it back. */
function keepMode(p) {
  const mode = lstatSync(p).mode & 0o7777;
  assert.equal(mode & 0o022, 0, `fixture: ${p} is already writable by group or others`);
  return () => chmodSync(p, mode);
}

/** The refusal's last line names `p`: as given, as its physical path, or as the physical path of its folder followed by
 *  its own name (a link, or a name that resolves to nothing); or, when `tree` is given and `p` lies inside it, as its path
 *  from the top of the tree, whole (a refusal line is cut at 160 characters, and an absolute path under a long default
 *  TMPDIR may not fit). */
function namesPath(last, p, label, tree) {
  const forms = new Set([p]);
  try { forms.add(join(realpathSync.native(dirname(p)), basename(p))); } catch { /* named as given */ }
  try { forms.add(realpathSync.native(p)); } catch { /* named as given */ }
  if ([...forms].some((form) => last.includes(form))) return;
  const top = tree ? realpathSync.native(tree) : null;
  const relative = top ? [...forms].filter((form) => form.startsWith(top + sep)).map((form) => form.slice(top.length + 1)) : [];
  const whole = (rel) => new RegExp(`(^|[^A-Za-z0-9._/-])${rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9._/-]|$)`).test(last);
  assert.ok(relative.some(whole), `${label}: the refusal does not name ${p}${relative.length ? ` (or ${relative[0]} from the top of the tree)` : ''}: ${last}`);
}

/** The time of each file `paths` names moved back, a second further at each call: the next git status hashes it again,
 *  through its filter, whatever an index refreshed since says. */
let staleTick = 0;
function stale(...paths) {
  const past = new Date(Date.now() - 120000 - 1000 * ++staleTick);
  for (const p of paths) utimesSync(p, past, past);
}

/** git status as run-step runs it at the top (its flags), in the caller's configuration (`extra` added): what it prints. */
function statusAsRunStep(dir, home, extra = {}) {
  const r = spawnSync('git', ['--no-replace-objects', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.excludesFile=/dev/null',
    '-c', 'core.attributesFile=/dev/null', 'status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none'],
  { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, ...extra } });
  assert.equal(r.status, 0, `fixture: git status in ${dir} failed: ${r.stderr}`);
  return r.stdout;
}

/** The physical path of the git folder (`--absolute-git-dir`) or common git folder (`--git-common-dir`) git finds from
 *  `dir`, its output untrimmed (a trailing space or U+00A0 kept). */
function gitFolderOf(dir, home, which) {
  const r = spawnSync('git', ['rev-parse', which], { cwd: dir, encoding: 'utf8', env: gitEnv(home) });
  assert.equal(r.status, 0, `fixture: git rev-parse ${which} in ${dir} failed: ${r.stderr}`);
  const p = r.stdout.replace(/\n$/, '');
  return realpathSync.native(isAbsolute(p) ? p : join(dir, p));
}

test("R2b-3c round 2, F1: a config or an info/attributes of mode 664 in the tree's git folder, in lib/forge-std's or in the git dependency's, a recorder filter planted there, or a recorder post-index-change hook of mode 775 in the git dependency's, is refused before any key, naming the file, and no planted filter or hook runs; at 644 the filters run under git status and the run is accepted, two runs in a row under umask 002 included", async (t) => {
  await withFixture({}, async (fx) => {
    const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    const dep = addGitDependency(fx);
    normalize(fx.repo);
    const folders = [
      { what: "the tree's git folder", dir: fx.repo, gitDir: join(fx.repo, '.git'), file: SOL },
      { what: `${FORGE_STD}'s git folder`, dir: fs, gitDir: gitDirOf(fx, fs), file: 'src/Script.sol' },
      { what: `the git dependency's git folder, ${LZ}/.git`, dir: dep.dir, gitDir: join(dep.dir, '.git'), file: LZ_SOL },
    ];
    const staleAll = () => stale(...folders.map((x) => join(x.dir, x.file)));
    const forget = () => { for (const x of folders) x.rec.forget(); };
    const ran = () => folders.filter((x) => x.rec.records().length > 0).map((x) => x.what);
    const planted = [];
    try {
      for (const [i, x] of folders.entries()) {
        x.rec = envRecorder(fx, `filter-r2-f1-${i}`, { filter: true });
        plantFilter(fx, x.dir, x.gitDir, x.file, x.rec, planted);
      }
      // the witness: each filter runs under git status, at the top (the tree's, and lib/forge-std's through the status git
      // starts there) and in the git dependency, where fetch-corridor-deps --check runs git status
      staleAll();
      forget();
      assert.equal(statusAsRunStep(fx.repo, fx.home), '', 'fixture: git status lists something');
      const inDep = spawnSync('git', ['--no-optional-locks', 'status', '--porcelain'], { cwd: dep.dir, encoding: 'utf8', env: gitEnv(fx.home) });
      assert.equal(inDep.status, 0, `fixture: git status in ${LZ} failed: ${inDep.stderr}`);
      assert.deepEqual(ran(), folders.map((x) => x.what), 'fixture: a planted filter does not run under git status, so its empty recorder would witness nothing');
      await t.test('control: the config and info/attributes of each git folder at 644, the filters in place: accepted', async () => {
        staleAll();
        await simulated(fx, 'src-wrap', 'the planted files at 644');
      });
      for (const x of folders) {
        for (const name of ['config', 'info/attributes']) {
          const p = join(x.gitDir, name);
          const label = `${x.what}: its ${name} of mode 664, the filter it names planted`;
          await t.test(label, async () => {
            const restore = keepMode(p);
            chmodSync(p, 0o664);
            staleAll();
            forget();
            let r;
            try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label); } finally { restore(); }
            namesPath(lastLine(r.err), p, label, fx.repo);
            assert.deepEqual(ran(), [], `${label}: git ran the filter planted in ${ran().join(' and ')} before the refusal`);
          });
        }
      }
      await t.test("the git dependency's git folder: a post-index-change hook of mode 775 in its hooks/, which a git status with optional locks there runs (as fetch-corridor-deps --check runs it)", async () => {
        const label = "the git dependency's hooks/post-index-change of mode 775";
        const hookRec = envRecorder(fx, 'hook-r2-dep', { filter: false });
        const hook = join(folders[2].gitDir, 'hooks', 'post-index-change');
        mkdirSync(dirname(hook), { recursive: true });
        writeFileSync(hook, `#!/bin/sh\nexec '${hookRec.program}' "$@"\n`);
        chmodSync(hook, 0o755);
        const restoreIndex = keepFile(join(folders[2].gitDir, 'index'));
        try {
          // the witness: a git status with optional locks in the dependency, its file stale, writes the index and runs it
          staleAll();
          const s = spawnSync('git', ['status', '--porcelain'], { cwd: dep.dir, encoding: 'utf8', env: gitEnv(fx.home) });
          assert.equal(s.status, 0, `fixture: git status in ${LZ} failed: ${s.stderr}`);
          assert.ok(hookRec.records().length > 0, `fixture: git status with optional locks in ${LZ} does not run its post-index-change hook, so its empty recorder would witness nothing`);
          chmodSync(hook, 0o775);
          staleAll();
          hookRec.forget();
          forget();
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
          namesPath(lastLine(r.err), hook, label, fx.repo);
          assert.equal(hookRec.records().length, 0, `${label}: git ran the hook (${hookRec.records().length} time(s)) before the refusal`);
          assert.deepEqual(ran(), [], `${label}: git ran the filter planted in ${ran().join(' and ')} before the refusal`);
        } finally { rmSync(hook, { force: true }); restoreIndex(); }
      });
      await t.test("two runs in a row, run-step under umask 002, the git dependency's file stale in its index: both accepted (what fetch-corridor-deps --check, which run-step runs, writes in the dependency's git folder is not refused by the next run)", async () => {
        const restoreIndex = keepFile(join(folders[2].gitDir, 'index'));
        try {
          staleAll();
          for (const n of [1, 2]) {
            const r = await runStep(fx, SIM('src-wrap'), { umask: 0o002 });
            assert.equal(r.status, 0, `run ${n} of two under umask 002: exit ${r.status}, expected 0\n${tail(r.out + r.err)}`);
          }
        } finally { restoreIndex(); }
      });
      await t.test('control: every file back at 644: accepted', async () => {
        staleAll();
        await simulated(fx, 'src-wrap', 'every file back at 644');
      });
    } finally { undoAll(planted); }
  });
});

test("R2b-3c round 2, F1, entry by entry: in the tree's git folder its index, HEAD, packed-refs, a branch under refs/heads/, refs/heads/ itself, info/exclude, a hook, hooks/ itself, objects/info/ and a config.worktree that extensions.worktreeConfig makes git read; under its modules/, lib/forge-std's HEAD and index and the config of a nested submodule's git folder left under lib/openzeppelin-contracts' modules/; each writable by group, or info/attributes a link to a file outside the git folder, is refused before any key, naming it; the same entries writable by their owner only are accepted", async (t) => {
  await withFixture({}, async (fx) => {
    addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    const oz = checkedOut(OZ, ['.gitmodules', 'contracts/access/Ownable.sol', 'contracts/utils/Context.sol']);
    assert.ok(oz.nested.includes('lib/forge-std'), `fixture: ${OZ} does not record lib/forge-std as a nested gitlink in this worktree`);
    addSubmodule(fx, OZ, oz.files, { nested: oz.nested });
    const g = join(fx.repo, '.git');
    // the refs packed, then a branch beside them; a hook of the user's; a config.worktree git reads; a nested submodule's
    // git folder left under modules/ (a nested gitlink initialised once, its folder emptied since)
    fx.git(['pack-refs', '--all']);
    fx.git(['branch', 'side']);
    assert.ok(existsSync(join(g, 'packed-refs')) && existsSync(join(g, 'refs', 'heads', 'side')), 'fixture: no packed-refs, or no loose branch beside it');
    mkdirSync(join(g, 'hooks'), { recursive: true });
    writeFileSync(join(g, 'hooks', 'post-index-change'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(g, 'hooks', 'post-index-change'), 0o755);
    mkdirSync(join(g, 'objects', 'info'), { recursive: true });
    fx.git(['config', 'extensions.worktreeConfig', 'true']);
    writeFileSync(join(g, 'config.worktree'), '[fixture]\n\tnote = read under extensions.worktreeConfig\n');
    assert.equal(fx.git(['config', 'fixture.note']), 'read under extensions.worktreeConfig', 'fixture: git does not read .git/config.worktree');
    git(fx.base, fx.home, ['init', '-q', '--bare', join(g, 'modules', OZ, 'modules', 'lib', 'forge-std')]);
    normalize(fx.repo);
    const outside = join(fx.base, 'attributes-outside-the-git-folder');
    writeFileSync(outside, '# no attribute\n');
    chmodSync(outside, 0o644);
    const entries = [
      ['index', 0o664], ['HEAD', 0o664], ['packed-refs', 0o664], ['refs/heads/side', 0o664], ['refs/heads', 0o775],
      ['info/exclude', 0o664], ['hooks/post-index-change', 0o775], ['hooks', 0o775], ['objects/info', 0o775],
      ['config.worktree', 0o664], [`modules/${FORGE_STD}/HEAD`, 0o664], [`modules/${FORGE_STD}/index`, 0o664],
      [`modules/${OZ}/modules/lib/forge-std/config`, 0o664],
    ];
    await t.test("control: every entry of the tree's git folder writable by its owner only: accepted", async () => {
      await simulated(fx, 'src-wrap', 'the git folder as made');
    });
    for (const [rel, mode] of entries) {
      const p = join(g, rel);
      const label = `.git/${rel} of mode ${mode.toString(8)}`;
      await t.test(label, async () => {
        const restore = keepMode(p);
        chmodSync(p, mode);
        let r;
        try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label); } finally { restore(); }
        namesPath(lastLine(r.err), p, label, fx.repo);
      });
    }
    await t.test('.git/info/attributes a link to a file of mode 644 outside the git folder', async () => {
      const p = join(g, 'info', 'attributes');
      assert.ok(!existsSync(p), 'fixture: .git/info/attributes already exists');
      symlinkSync(outside, p);
      let r;
      try { r = await refusedBeforeKey(fx, SIM('src-wrap'), 'info/attributes a link out of the git folder'); } finally { rmSync(p, { force: true }); }
      namesPath(lastLine(r.err), p, 'info/attributes a link out of the git folder', fx.repo);
    });
    await t.test('control: every entry back: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every entry back');
    });
  });
});

test("R2b-3c round 2, F1 run from a linked worktree: in its own git folder (.git/worktrees/linked) HEAD, index, commondir, gitdir and a config.worktree that extensions.worktreeConfig makes git read, and in the common git folder config and info/attributes (a recorder filter planted there), each of mode 664, are refused before any key, naming the file, and the filter never runs; at 644 the filter runs under git status and the run is accepted", async (t) => {
  await withFixture({}, async (fx) => {
    const wt = join(fx.base, 'linked');
    fx.git(['worktree', 'add', '-q', '--detach', wt, 'HEAD']);
    symlinkSync(join(RACINE, 'node_modules'), join(wt, 'node_modules'));
    mkdirSync(join(wt, 'lib'), { recursive: true });
    cpSync(join(fx.repo, 'lib', 'fixture-dep'), join(wt, 'lib', 'fixture-dep'), { recursive: true });
    const own = git(wt, fx.home, ['rev-parse', '--absolute-git-dir']);
    const common = join(fx.repo, '.git');
    assert.notEqual(realpathSync.native(own), realpathSync.native(common), 'fixture: the linked worktree has no git folder of its own');
    fx.git(['config', 'extensions.worktreeConfig', 'true']);
    writeFileSync(join(own, 'config.worktree'), "[fixture]\n\tnote = the linked worktree's own\n");
    assert.equal(git(wt, fx.home, ['config', 'fixture.note']), "the linked worktree's own", "fixture: git does not read the linked worktree's config.worktree");
    const rec = envRecorder(fx, 'filter-r2-common', { filter: true });
    const planted = [];
    try {
      plantFilter(fx, wt, common, SOL, rec, planted);
      normalize(fx.repo);
      normalize(wt);
      const opts = { cwd: wt, script: join(wt, 'test-layerzero', 'run-step.mjs') };
      stale(join(wt, SOL));
      rec.forget();
      assert.equal(statusAsRunStep(wt, fx.home), '', 'fixture: git status in the linked worktree lists something');
      assert.ok(rec.records().length > 0, 'fixture: the filter planted in the common git folder does not run under git status in the linked worktree, so its empty recorder would witness nothing');
      await t.test('control: run from the linked worktree, every file at 644, the filter in place: accepted', async () => {
        stale(join(wt, SOL));
        await simulated(fx, 'src-wrap', 'run from a linked worktree', opts);
      });
      const files = [
        ...['HEAD', 'index', 'commondir', 'gitdir', 'config.worktree'].map((name) => [`the linked worktree's own ${name}`, join(own, name)]),
        ...['config', 'info/attributes'].map((name) => [`the common git folder's ${name}`, join(common, name)]),
      ];
      for (const [what, p] of files) {
        const label = `${what} of mode 664, run from the linked worktree`;
        await t.test(label, async () => {
          const restore = keepMode(p);
          chmodSync(p, 0o664);
          stale(join(wt, SOL));
          rec.forget();
          let r;
          try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label, opts); } finally { restore(); }
          namesPath(lastLine(r.err), p, label);
          assert.equal(rec.records().length, 0, `${label}: git ran the filter planted in the common git folder before the refusal`);
        });
      }
      await t.test('control: every file back at 644: accepted', async () => {
        await simulated(fx, 'src-wrap', 'every file back, run from the linked worktree', opts);
      });
    } finally { undoAll(planted); }
  });
});

test("R2b-3c round 2, F2: a nested gitlink of lib/openzeppelin-contracts (lib/forge-std) checked out at the commit the submodule records, its git folder a .git folder there or a folder under the submodule's modules/ that a .git file names, a recorder filter planted in that git folder's config and info/attributes, is refused before any key, naming the submodule and the nested gitlink, and the filter never runs: each submodule's checkout, its nested gitlink folders empty, is checked before git status", async (t) => {
  await withFixture({}, async (fx) => {
    const oz = checkedOut(OZ, ['.gitmodules', 'contracts/access/Ownable.sol', 'contracts/utils/Context.sol']);
    assert.ok(oz.nested.includes('lib/forge-std'), `fixture: ${OZ} does not record lib/forge-std as a nested gitlink in this worktree`);
    const ozDir = addSubmodule(fx, OZ, oz.files, { nested: oz.nested });
    normalize(fx.repo);
    await t.test(`control: ${OZ} untouched, its nested gitlink folders empty: accepted`, async () => {
      await simulated(fx, 'src-wrap', 'the nested gitlink folders empty');
    });
    // the nested gitlink checked out: a repository of its own in its folder, recorded by a new commit of the submodule,
    // which the tree records in turn (git status at the top then lists nothing)
    const nestedDir = join(ozDir, 'lib', 'forge-std');
    writeFileSync(join(nestedDir, 'README.md'), 'a nested gitlink, checked out\n');
    git(nestedDir, fx.home, ['init', '-q', '--initial-branch=main']);
    noAutoMaintenance(nestedDir, fx.home);
    git(nestedDir, fx.home, ['add', 'README.md']);
    git(nestedDir, fx.home, ['commit', '-q', '--no-verify', '-m', 'the nested gitlink, checked out']);
    git(ozDir, fx.home, ['-c', 'advice.addEmbeddedRepo=false', 'add', 'lib/forge-std']);
    git(ozDir, fx.home, ['commit', '-q', '--no-verify', '-m', `${OZ} records its nested gitlink checked out`]);
    fx.git(['add', OZ]);
    fx.git(['commit', '-q', '--no-verify', '-m', `the tree records ${OZ}`]);
    const rec = envRecorder(fx, 'filter-r2-nested', { filter: true });
    const cases = [
      { label: 'its git folder a .git folder inside the nested gitlink folder', set: () => {} },
      { label: `its git folder moved under ${OZ}'s modules/ (git submodule absorbgitdirs), the nested gitlink folder holding a .git file that names it`,
        set: () => {
          git(ozDir, fx.home, ['submodule', 'absorbgitdirs', 'lib/forge-std']);
          assert.ok(lstatSync(join(nestedDir, '.git')).isFile(), 'fixture: the nested gitlink folder holds no .git file');
        } },
    ];
    for (const c of cases) {
      await t.test(c.label, async () => {
        c.set();
        normalize(fx.repo);
        const nestedGit = git(nestedDir, fx.home, ['rev-parse', '--absolute-git-dir']);
        const planted = [];
        try {
          plantFilter(fx, nestedDir, nestedGit, 'README.md', rec, planted);
          stale(join(nestedDir, 'README.md'));
          rec.forget();
          assert.equal(statusAsRunStep(fx.repo, fx.home), '', `fixture (${c.label}): git status lists something, so the nested gitlink is not at the commit ${OZ} records`);
          assert.ok(rec.records().length > 0, `fixture (${c.label}): git status at the top does not run the nested gitlink's filter, so its empty recorder would witness nothing`);
          stale(join(nestedDir, 'README.md'));
          rec.forget();
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.label);
          const last = lastLine(r.err);
          assert.ok(last.includes(OZ), `${c.label}: the refusal does not name ${OZ}: ${last}`);
          assert.match(last, /lib\/forge-std/, `${c.label}: the refusal does not name the nested gitlink lib/forge-std: ${last}`);
          assert.equal(rec.records().length, 0, `${c.label}: git status ran the nested gitlink's filter (${rec.records().length} time(s)) before the refusal: the submodule's checkout is checked after git status`);
        } finally { undoAll(planted); }
      });
    }
  });
});

test("R2b-3c round 2, the .git file as git reads it: lib/forge-std/.git naming its git folder (outside the tree) followed by a space or by U+00A0 makes git read the folder of that name, a decoy writable by group whose filter runs: refused before any key, naming lib/forge-std or the decoy, the decoy's filter never run; the same .git file ending in CR LF, once or twice, is accepted", async (t) => {
  await withFixture({}, async (fx) => {
    const fsDir = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files, { absorb: false });
    // lib/forge-std's git folder moved out of the tree (a folder of the user's elsewhere), named by a .git file
    const honest = join(fx.base, 'forge-std-git');
    renameSync(join(fsDir, '.git'), honest);
    git(fx.base, fx.home, ['--git-dir', honest, 'config', 'core.worktree', fsDir]);
    const dotGit = join(fsDir, '.git');
    const gitfile = (end) => { writeFileSync(dotGit, `gitdir: ${honest}${end}`); chmodSync(dotGit, 0o644); };
    gitfile('\n');
    normalize(fx.repo);
    normalize(honest);
    assert.equal(gitFolderOf(fsDir, fx.home, '--absolute-git-dir'), realpathSync.native(honest), `fixture: git does not read ${FORGE_STD} through its .git file`);
    await t.test(`control: ${FORGE_STD}/.git naming its git folder outside the tree, ending in LF: accepted`, async () => {
      await simulated(fx, 'src-wrap', 'the .git file ending in LF');
    });
    for (const [what, end] of [['CR LF', '\r\n'], ['CR LF CR LF', '\r\n\r\n']]) {
      await t.test(`control: ${FORGE_STD}/.git ending in ${what}, which git strips: accepted`, async () => {
        gitfile(end);
        try {
          assert.equal(gitFolderOf(fsDir, fx.home, '--absolute-git-dir'), realpathSync.native(honest), `fixture: git does not strip ${what}`);
          await simulated(fx, 'src-wrap', `the .git file ending in ${what}`);
        } finally { gitfile('\n'); }
      });
    }
    for (const [what, end, tag] of [['a space', ' ', 'space'], ['U+00A0', ' ', 'nbsp']]) {
      const label = `${FORGE_STD}/.git naming its git folder followed by ${what}: git reads the decoy of that name, writable by group, whose filter runs`;
      await t.test(label, async () => {
        const decoy = `${honest}${end}`;
        const rec = envRecorder(fx, `filter-r2-decoy-${tag}`, { filter: true });
        cpSync(honest, decoy, { recursive: true });
        try {
          writeFileSync(join(decoy, 'info', 'attributes'), 'src/Script.sol filter=record\n');
          chmodSync(join(decoy, 'info', 'attributes'), 0o644);
          git(fx.base, fx.home, ['--git-dir', decoy, 'config', 'filter.record.clean', rec.program]);
          chmodSync(decoy, 0o775);
          gitfile(`${end}\n`);
          assert.equal(gitFolderOf(fsDir, fx.home, '--absolute-git-dir'), realpathSync.native(decoy), `fixture (${label}): git does not read the decoy`);
          stale(join(fsDir, 'src', 'Script.sol'));
          rec.forget();
          assert.equal(statusAsRunStep(fx.repo, fx.home), '', `fixture (${label}): git status lists something`);
          assert.ok(rec.records().length > 0, `fixture (${label}): git status does not run the decoy's filter, so its empty recorder would witness nothing`);
          stale(join(fsDir, 'src', 'Script.sol'));
          rec.forget();
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
          const last = lastLine(r.err);
          assert.ok(last.includes(FORGE_STD) || last.includes(decoy) || last.includes(realpathSync.native(decoy)), `${label}: the refusal names neither ${FORGE_STD} nor the decoy: ${last}`);
          assert.equal(rec.records().length, 0, `${label}: git ran the decoy's filter (${rec.records().length} time(s)) before the refusal: run-step walked another folder than the one git reads`);
        } finally {
          gitfile('\n');
          spawnSync('chmod', ['-R', 'u+rwx', decoy]);
          rmSync(decoy, { recursive: true, force: true });
        }
      });
    }
    await t.test('control: the .git file back: accepted', async () => {
      await simulated(fx, 'src-wrap', 'the .git file back');
    });
  });
});

test("R2b-3c round 2, commondir as git reads it: run from a linked worktree whose commondir names the common git folder followed by a space or by U+00A0, git reads the folder of that name, a decoy writable by group whose filter runs: refused before any key, naming the decoy or commondir, the decoy's filter never run; commondir ending in CR LF, once or twice, is accepted", async (t) => {
  await withFixture({}, async (fx) => {
    const wt = join(fx.base, 'linked');
    fx.git(['worktree', 'add', '-q', '--detach', wt, 'HEAD']);
    symlinkSync(join(RACINE, 'node_modules'), join(wt, 'node_modules'));
    mkdirSync(join(wt, 'lib'), { recursive: true });
    cpSync(join(fx.repo, 'lib', 'fixture-dep'), join(wt, 'lib', 'fixture-dep'), { recursive: true });
    normalize(fx.repo);
    normalize(wt);
    const own = git(wt, fx.home, ['rev-parse', '--absolute-git-dir']);
    const common = join(fx.repo, '.git');
    const commondir = join(own, 'commondir');
    const before = readFileSync(commondir, 'utf8');
    const write = (text) => { writeFileSync(commondir, text); chmodSync(commondir, 0o644); };
    const opts = { cwd: wt, script: join(wt, 'test-layerzero', 'run-step.mjs') };
    await t.test('control: run from the linked worktree, commondir as git wrote it: accepted', async () => {
      await simulated(fx, 'src-wrap', 'commondir as git wrote it', opts);
    });
    for (const [what, end] of [['CR LF', '\r\n'], ['CR LF CR LF', '\r\n\r\n']]) {
      await t.test(`control: commondir ending in ${what}, which git strips: accepted`, async () => {
        write(`${before.replace(/\n$/, '')}${end}`);
        try {
          assert.equal(gitFolderOf(wt, fx.home, '--git-common-dir'), realpathSync.native(common), `fixture: git does not strip ${what} from commondir`);
          await simulated(fx, 'src-wrap', `commondir ending in ${what}`, opts);
        } finally { write(before); }
      });
    }
    for (const [what, end, tag] of [['a space', ' ', 'space'], ['U+00A0', ' ', 'nbsp']]) {
      const label = `commondir naming the common git folder followed by ${what}: git reads the decoy of that name, writable by group, whose filter runs`;
      await t.test(label, async () => {
        const decoy = `${common}${end}`;
        const rec = envRecorder(fx, `filter-r2-common-decoy-${tag}`, { filter: true });
        cpSync(common, decoy, { recursive: true });
        try {
          writeFileSync(join(decoy, 'info', 'attributes'), `${SOL} filter=record\n`);
          chmodSync(join(decoy, 'info', 'attributes'), 0o644);
          git(fx.base, fx.home, ['--git-dir', decoy, 'config', 'filter.record.clean', rec.program]);
          chmodSync(decoy, 0o775);
          write(`${common}${end}\n`);
          assert.equal(gitFolderOf(wt, fx.home, '--git-common-dir'), realpathSync.native(decoy), `fixture (${label}): git does not read the decoy`);
          stale(join(wt, SOL));
          rec.forget();
          assert.equal(statusAsRunStep(wt, fx.home), '', `fixture (${label}): git status in the linked worktree lists something`);
          assert.ok(rec.records().length > 0, `fixture (${label}): git status does not run the decoy's filter, so its empty recorder would witness nothing`);
          stale(join(wt, SOL));
          rec.forget();
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), label, opts);
          const last = lastLine(r.err);
          assert.ok([decoy, realpathSync.native(decoy), commondir, realpathSync.native(commondir)].some((p) => last.includes(p)), `${label}: the refusal names neither the decoy nor commondir: ${last}`);
          assert.equal(rec.records().length, 0, `${label}: git ran the decoy's filter (${rec.records().length} time(s)) before the refusal: run-step walked another folder than the one git reads`);
        } finally {
          write(before);
          spawnSync('chmod', ['-R', 'u+rwx', decoy]);
          rmSync(decoy, { recursive: true, force: true });
        }
      });
    }
    await t.test('control: commondir back: accepted', async () => {
      await simulated(fx, 'src-wrap', 'commondir back', opts);
    });
  });
});

test("R2b-3c round 2, git's environment: no git run-step starts reads a global or a system configuration (GIT_CONFIG_GLOBAL=/dev/null, GIT_CONFIG_NOSYSTEM=1): a filter driver in $HOME/.gitconfig, in $HOME/.config/git/config or in the file the caller's GIT_CONFIG_GLOBAL names, mapped by the tree's own info/attributes, never runs, nor a core.fsmonitor in $HOME/.gitconfig under fetch-corridor-deps --check's git status of the git dependency, and the runs are accepted; a filter of the tree's own config and one of the git dependency's own are handed both variables", async (t) => {
  await withFixture({}, async (fx) => {
    const dep = addGitDependency(fx);
    normalize(fx.repo);
    const sol = join(fx.repo, SOL);
    const attributes = join(fx.repo, '.git', 'info', 'attributes');
    writeFileSync(attributes, `${SOL} filter=record\n`);
    chmodSync(attributes, 0o644);
    const rec = envRecorder(fx, 'filter-r2-global', { filter: true });
    const driver = `[filter "record"]\n\tclean = ${rec.program}\n`;
    const gitconfig = join(fx.home, '.gitconfig');
    const xdg = join(fx.home, '.config');
    const callerGlobal = join(fx.base, 'caller-global-config-r2');
    const cases = [
      { where: '$HOME/.gitconfig', env: {},
        set: () => { writeFileSync(gitconfig, driver); chmodSync(gitconfig, 0o600); }, unset: () => rmSync(gitconfig, { force: true }) },
      { where: '$HOME/.config/git/config, with no $HOME/.gitconfig', env: {},
        set: () => { folder(xdg); folder(join(xdg, 'git')); writeFileSync(join(xdg, 'git', 'config'), driver); chmodSync(join(xdg, 'git', 'config'), 0o600); },
        unset: () => rmSync(xdg, { recursive: true, force: true }) },
      { where: "the file the caller's GIT_CONFIG_GLOBAL names", env: { GIT_CONFIG_GLOBAL: callerGlobal },
        set: () => { writeFileSync(callerGlobal, driver); chmodSync(callerGlobal, 0o600); }, unset: () => rmSync(callerGlobal, { force: true }) },
    ];
    for (const c of cases) {
      const label = `a filter driver in ${c.where}, mapped by the tree's own info/attributes`;
      await t.test(label, async () => {
        c.set();
        try {
          stale(sol);
          rec.forget();
          assert.equal(statusAsRunStep(fx.repo, fx.home, c.env), '', `fixture (${label}): git status lists something`);
          assert.ok(rec.records().length > 0, `fixture (${label}): git status in the caller's configuration does not run the filter, so its empty recorder would witness nothing`);
          stale(sol);
          rec.forget();
          await simulated(fx, 'src-wrap', label, { env: c.env });
          assert.equal(rec.records().length, 0, `${label}: git ran the filter during the run (${rec.records().length} time(s)): a git run-step starts read that configuration`);
        } finally { c.unset(); }
      });
    }
    await t.test("a core.fsmonitor in $HOME/.gitconfig, which fetch-corridor-deps --check's git status of the git dependency would run", async () => {
      const monitor = envRecorder(fx, 'fsmonitor-r2-global', { filter: false });
      writeFileSync(gitconfig, `[core]\n\tfsmonitor = ${monitor.program}\n`);
      chmodSync(gitconfig, 0o600);
      try {
        // the witness: git ls-files at the top of the tree, as fetch-corridor-deps --check ran it before R2b-3d (no
        // -c core.fsmonitor=false, $HOME/.gitconfig read), runs it. R2b-3d item 4 gives fetch-corridor-deps run-step's
        // environment and overrides, so the script itself no longer serves as the witness
        const witness = spawnSync('git', ['ls-files', '--', 'lib/fixture-dep'],
          { cwd: fx.repo, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: fx.home, GIT_NO_LAZY_FETCH: '1' } });
        assert.equal(witness.status, 0, `fixture: git ls-files failed under the fsmonitor: ${witness.stderr}`);
        assert.ok(monitor.records().length > 0, 'fixture: git ls-files reading $HOME/.gitconfig does not run the fsmonitor named there, so its empty recorder would witness nothing');
        monitor.forget();
        await simulated(fx, 'src-wrap', 'a core.fsmonitor in $HOME/.gitconfig');
        assert.equal(monitor.records().length, 0, `the fsmonitor named in $HOME/.gitconfig ran ${monitor.records().length} time(s) during the run: a git run-step starts read $HOME/.gitconfig`);
      } finally { rmSync(gitconfig, { force: true }); }
    });
    await t.test("a filter of the tree's own .git/config and one of the git dependency's own .git/config are handed GIT_CONFIG_GLOBAL=/dev/null and GIT_CONFIG_NOSYSTEM=1", async () => {
      const top = envRecorder(fx, 'filter-r2-env-top', { filter: true });
      const inDep = envRecorder(fx, 'filter-r2-env-dep', { filter: true });
      const later = [];
      try {
        fx.git(['config', 'filter.record.clean', top.program]);
        later.push(() => fx.git(['config', '--unset-all', 'filter.record.clean']));
        plantFilter(fx, dep.dir, join(dep.dir, '.git'), LZ_SOL, inDep, later);
        stale(sol, join(dep.dir, LZ_SOL));
        await simulated(fx, 'src-wrap', 'the filters of the tree and of the git dependency in place');
        for (const [what, r] of [["the tree's own filter", top], ["the git dependency's own filter", inDep]]) {
          const runs = r.records();
          assert.ok(runs.length > 0, `${what} did not run during the run, so it witnesses nothing`);
          for (const run of runs) {
            assert.deepEqual(run.config, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, `${what}: git ran it with ${JSON.stringify(run.config)}, not GIT_CONFIG_GLOBAL=/dev/null and GIT_CONFIG_NOSYSTEM=1`);
          }
        }
      } finally { undoAll(later); }
    });
    await t.test('control: every plant removed: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every plant removed');
    });
  });
});

test("R2b-3c round 2, readDependencies: scripts/corridor-deps.json committed with a dest that is not one folder directly under lib/ (lib/../lib/fixture-dep, lib/fixture-dep/, lib/fixture-dep/sub, fixture-dep, lib, the absolute path of the folder, none) or with a git dependency whose commit is not a full one (none, its first 12 digits, 40 characters that are not hex) is refused before any key, naming the file, and before git status runs; npm entries without a commit and the git dependency at its full commit are accepted", async (t) => {
  await withFixture({}, async (fx) => {
    const dep = addGitDependency(fx);
    const pinsFile = join(fx.repo, 'scripts', 'corridor-deps.json');
    const pins = readFileSync(pinsFile, 'utf8');
    const sol = join(fx.repo, SOL);
    const rec = envRecorder(fx, 'filter-r2-pins', { filter: true });
    const planted = [];
    const commitPins = (text, what) => {
      writeFileSync(pinsFile, text);
      chmodSync(pinsFile, 0o644);
      fx.git(['add', 'scripts/corridor-deps.json']);
      fx.git(['commit', '-q', '--no-verify', '-m', what]);
    };
    const variant = (kind, change) => {
      const p = JSON.parse(pins);
      const d = p.dependencies.find((x) => x.kind === kind);
      assert.ok(d, `fixture: scripts/corridor-deps.json has no ${kind} dependency`);
      change(d);
      return JSON.stringify(p, null, 2) + '\n';
    };
    try {
      // a filter of the tree's own, which git status runs: its recorder empty after a refusal means no git status ran
      plantFilter(fx, fx.repo, join(fx.repo, '.git'), SOL, rec, planted);
      normalize(fx.repo);
      stale(sol);
      rec.forget();
      assert.equal(statusAsRunStep(fx.repo, fx.home), '', 'fixture: git status lists something');
      assert.ok(rec.records().length > 0, "fixture: the filter planted in the tree's own config does not run under git status, so its empty recorder would witness nothing");
      await t.test('control: the npm dependency without a commit and the git dependency at its full commit: accepted', async () => {
        await simulated(fx, 'src-wrap', 'the pins file as made');
      });
      const cases = [
        ["the npm dependency's dest lib/../lib/fixture-dep", 'npm', (d) => { d.dest = 'lib/../lib/fixture-dep'; }],
        ["the npm dependency's dest lib/fixture-dep/, with a trailing slash", 'npm', (d) => { d.dest = 'lib/fixture-dep/'; }],
        ["the npm dependency's dest lib/fixture-dep/sub, two folders down", 'npm', (d) => { d.dest = 'lib/fixture-dep/sub'; }],
        ["the npm dependency's dest fixture-dep, outside lib/", 'npm', (d) => { d.dest = 'fixture-dep'; }],
        ["the npm dependency's dest lib itself", 'npm', (d) => { d.dest = 'lib'; }],
        ["the git dependency's dest, the absolute path of its folder", 'git', (d) => { d.dest = dep.dir; }],
        ['the git dependency without a dest', 'git', (d) => { delete d.dest; }],
        ['the git dependency without a commit', 'git', (d) => { delete d.commit; }],
        ["the git dependency's commit, its first 12 digits", 'git', (d) => { d.commit = d.commit.slice(0, 12); }],
        ["the git dependency's commit, 40 characters that are not hex", 'git', (d) => { d.commit = 'z'.repeat(40); }],
      ];
      for (const [what, kind, change] of cases) {
        const label = `scripts/corridor-deps.json committed with ${what}`;
        await t.test(label, async () => {
          commitPins(variant(kind, change), what);
          try {
            assert.equal(statusAsRunStep(fx.repo, fx.home), '', `fixture (${label}): git status lists something`);
            stale(sol);
            rec.forget();
            const r = await refusedBeforeKey(fx, SIM('src-wrap'), label);
            const last = lastLine(r.err);
            assert.ok(last.includes('scripts/corridor-deps.json'), `${label}: the refusal does not name scripts/corridor-deps.json: ${last}`);
            assert.equal(rec.records().length, 0, `${label}: git status ran (the tree's filter ran ${rec.records().length} time(s)) before the refusal: the pins file was not checked before git ran`);
          } finally { commitPins(pins, 'the pins file back'); }
        });
      }
      await t.test('control: the pins file back: accepted', async () => {
        await simulated(fx, 'src-wrap', 'the pins file back');
      });
    } finally { undoAll(planted); }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-3c round 3 (the security review of 9afc4eda, S1): a nested gitlink folder is checked empty, but a .git file written
// there after the check (by an account that can write the folder) is followed by git status, which runs the filter or the
// core.fsmonitor its git folder names, as the operator, before the key is read. Measured first on a toy (git 2.54.0,
// run-step's flags and environment):
//   - a .git file in an empty nested gitlink folder of a submodule, naming a git folder elsewhere at the commit the
//     submodule records (its README copied beside it), makes run-step's git status (--ignore-submodules=none) start a
//     status there that runs the filter that git folder names, and print nothing; fetch-corridor-deps --check's git status
//     in a git dependency (status --porcelain --ignored) does the same for the dependency's nested gitlink. With
//     --ignore-submodules=dirty neither starts a child, and a submodule or nested gitlink whose HEAD moved past its
//     gitlink is still listed (" M lib/sub", " M lib/n"). A core.fsmonitor in the dependency's own config runs under
//     fetch-corridor-deps' status (GIT_OPTIONAL_LOCKS=0 included); -c core.fsmonitor=false stops it.
//   - the witness of the flag: a recording git first on PATH (run-step and fetch-corridor-deps find git through PATH)
//     logs each call's folder and arguments and, when a git status starts in a folder its plan names, writes the plan's
//     .git file and README before it hands over to the real git. The plant comes after every check, as an account timing
//     its write would, so that only the flag keeps git out of it; the emptiness check never sees it.
//   - (b) no folder of the real tree's checkouts (lib/ and the three checkouts, 277 folders) is writable by group or
//     others or belongs to another user.

/** A repository elsewhere in the fixture, whose git folder a planted .git file names: one commit holding README.md, and a
 *  recorder filter `rec` in its own config and info/attributes. Returns its git folder, its commit and the README. */
function foreignRepo(fx, name, rec) {
  const dir = join(fx.base, name);
  mkdirSync(dir);
  const readme = `${name}: a git folder an account prepared elsewhere\n`;
  writeFileSync(join(dir, 'README.md'), readme);
  git(dir, fx.home, ['init', '-q', '--initial-branch=main']);
  noAutoMaintenance(dir, fx.home);
  git(dir, fx.home, ['add', 'README.md']);
  git(dir, fx.home, ['commit', '-q', '--no-verify', '-m', name]);
  git(dir, fx.home, ['config', 'filter.record.clean', rec.program]);
  writeFileSync(join(dir, '.git', 'info', 'attributes'), 'README.md filter=record\n');
  return { gitDir: realpathSync.native(join(dir, '.git')), commit: git(dir, fx.home, ['rev-parse', 'HEAD']), readme };
}

/** A git first on PATH, in a folder of its own: for each call it appends { cwd, argv, path } to its log (path: the PATH it
 *  was started with, R2b-3e) and, before a git status run in a folder its plan names, writes that plan's files there, of
 *  the plan entry's mode when it names one (as an account timing its write after run-step's checks would); then it runs
 *  the real git with the same arguments, environment and standard streams and exits with its code. `env` puts it first
 *  on run-step's PATH, which fetch-corridor-deps --check inherits. */
function recordingGit(fx) {
  const dir = folder(join(fx.base, 'recording-git'), 0o755);
  const found = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout.trim();
  assert.ok(isAbsolute(found), `fixture: no git on PATH (${found})`);
  const log = join(fx.base, 'recording-git.log');
  const plan = join(fx.base, 'recording-git.plan.json');
  writeFileSync(plan, '[]');
  writeFileSync(join(dir, 'git'), `#!${process.execPath}
// the recording git of the run-step witness (round 3)
const fs = require('fs'); const path = require('path'); const { spawnSync } = require('child_process');
const argv = process.argv.slice(2);
const cwd = fs.realpathSync(process.cwd());
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd, argv, path: process.env.PATH ?? null }) + '\\n');
if (argv.includes('status')) {
  for (const p of JSON.parse(fs.readFileSync(${JSON.stringify(plan)}, 'utf8'))) {
    if (p.cwd === cwd) for (const [name, text] of Object.entries(p.files)) {
      fs.writeFileSync(path.join(p.folder, name), text);
      if (p.mode) fs.chmodSync(path.join(p.folder, name), p.mode);
    }
  }
}
const r = spawnSync(${JSON.stringify(found)}, argv, { stdio: 'inherit' });
process.exit(r.status ?? 1);
`);
  chmodSync(join(dir, 'git'), 0o755);
  return {
    env: { PATH: `${dir}:${fx.env.PATH}` },
    plan: (entries) => writeFileSync(plan, JSON.stringify(entries)),
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    forget: () => rmSync(log, { force: true }),
  };
}

/** The --ignore-submodules option git takes from `argv` (the last one given), or '(none)'. */
const ignoreSubmodulesOf = (argv) => argv.filter((a) => a.startsWith('--ignore-submodules')).at(-1) ?? '(none)';

/** A run that ends accepted (exit 0) or refused before any key (exit 2, with-key never ran), with no key and no URL
 *  shown: what the case forbids is a planted program running, not a refusal. */
async function acceptedOrRefusedBeforeKey(fx, label, opts = {}) {
  const w = keyWitness(fx);
  const r = await runStep(fx, SIM('src-wrap'), { ...opts, env: { ...(opts.env ?? {}), TMPDIR: w.dir } });
  if (r.status !== 0) {
    assert.equal(r.status, 2, `${label}: exit ${r.status}, expected 0, or 2 for a refusal\n${tail(r.out + r.err)}`);
    assert.ok(!r.err.includes(`signer ${KEY_NAME}`) && w.untouched(), `${label}: refused after scripts/with-key.mjs read a key`);
  }
  noSecretIn(r.out + r.err, label);
  return r;
}

test("R2b-3c round 3, (a): a .git file written, after run-step's checks, in the empty nested gitlink folder lib/forge-std of lib/openzeppelin-contracts or of the git dependency (naming a git folder elsewhere, at the recorded commit, whose filter records) runs no recorder: run-step's git status and fetch-corridor-deps --check's pass --ignore-submodules=dirty; nor does a core.fsmonitor of the git dependency's own config run; a recording git first on PATH plants at git status and logs every call", async (t) => {
  await withFixture({}, async (fx) => {
    const oz = checkedOut(OZ, ['.gitmodules', 'contracts/access/Ownable.sol', 'contracts/utils/Context.sol']);
    assert.ok(oz.nested.includes('lib/forge-std'), `fixture: ${OZ} does not record lib/forge-std as a nested gitlink in this worktree`);
    const ozDir = addSubmodule(fx, OZ, oz.files, { nested: oz.nested });
    const dep = addGitDependency(fx);
    const recOz = envRecorder(fx, 'filter-r3-foreign-oz', { filter: true });
    const recDep = envRecorder(fx, 'filter-r3-foreign-dep', { filter: true });
    const foreignOz = foreignRepo(fx, 'foreign-oz', recOz);
    const foreignDep = foreignRepo(fx, 'foreign-dep', recDep);
    // each nested gitlink recorded at the commit of the repository elsewhere, its folder left empty as a clone leaves it
    git(ozDir, fx.home, ['update-index', '--add', '--cacheinfo', `160000,${foreignOz.commit},lib/forge-std`]);
    git(ozDir, fx.home, ['commit', '-q', '--no-verify', '-m', `${OZ} records its nested gitlink at another commit`]);
    fx.git(['add', OZ]);
    fx.git(['commit', '-q', '--no-verify', '-m', `the tree records ${OZ}`]);
    git(dep.dir, fx.home, ['update-index', '--add', '--cacheinfo', `160000,${foreignDep.commit},lib/forge-std`]);
    git(dep.dir, fx.home, ['commit', '-q', '--no-verify', '-m', 'the git dependency records its nested gitlink at another commit']);
    const pinsFile = join(fx.repo, 'scripts', 'corridor-deps.json');
    const pins = JSON.parse(readFileSync(pinsFile, 'utf8'));
    pins.dependencies.find((d) => d.kind === 'git').commit = git(dep.dir, fx.home, ['rev-parse', 'HEAD']);
    writeFileSync(pinsFile, JSON.stringify(pins, null, 2) + '\n');
    fx.git(['add', 'scripts/corridor-deps.json']);
    fx.git(['commit', '-q', '--no-verify', '-m', 'the pins file names the git dependency at its new commit']);
    normalize(fx.repo);
    assert.equal(depCheck(fx).status, 0, 'fixture: fetch-corridor-deps --check refuses the git dependency at its new pin');
    const nestedOz = join(ozDir, 'lib', 'forge-std');
    const nestedDep = join(dep.dir, 'lib', 'forge-std');
    const plants = {
      oz: { cwd: realpathSync.native(fx.repo), folder: realpathSync.native(nestedOz), files: { '.git': `gitdir: ${foreignOz.gitDir}\n`, 'README.md': foreignOz.readme } },
      dep: { cwd: realpathSync.native(dep.dir), folder: realpathSync.native(nestedDep), files: { '.git': `gitdir: ${foreignDep.gitDir}\n`, 'README.md': foreignDep.readme } },
    };
    const unplant = () => { for (const p of Object.values(plants)) for (const name of Object.keys(p.files)) rmSync(join(p.folder, name), { force: true }); };
    const plantNow = (p) => { for (const [name, text] of Object.entries(p.files)) writeFileSync(join(p.folder, name), text); };
    // the witness: with the plants in place, git status as run-step ran it in round 2 (--ignore-submodules=none) runs the
    // filter named in the nested git folder of lib/openzeppelin-contracts, and fetch-corridor-deps' git status in the git
    // dependency runs the one of its nested gitlink; both print nothing
    try {
      plantNow(plants.oz);
      plantNow(plants.dep);
      recOz.forget();
      recDep.forget();
      assert.equal(statusAsRunStep(fx.repo, fx.home), '', `fixture: git status at the top lists something with the plant in ${OZ}/lib/forge-std`);
      assert.ok(recOz.records().length > 0, `fixture: git status at the top (--ignore-submodules=none) does not run the filter planted through ${OZ}/lib/forge-std, so the case witnesses nothing`);
      const inDep = spawnSync('git', ['status', '--porcelain', '--ignored'], { cwd: dep.dir, encoding: 'utf8', env: { ...gitEnv(fx.home), GIT_OPTIONAL_LOCKS: '0' } });
      assert.equal(inDep.status, 0, `fixture: git status in ${LZ} failed: ${inDep.stderr}`);
      assert.equal(inDep.stdout, '', `fixture: fetch-corridor-deps' git status in ${LZ} lists something with the plant in ${LZ}/lib/forge-std`);
      assert.ok(recDep.records().length > 0, `fixture: fetch-corridor-deps' git status in ${LZ} does not run the filter planted through ${LZ}/lib/forge-std, so the case witnesses nothing`);
    } finally { unplant(); }
    const shim = recordingGit(fx);
    const statuses = (cwd) => shim.calls().filter((c) => c.cwd === cwd && c.argv.includes('status'));
    await t.test('control: the recording git first on PATH, nothing planted: accepted, and it logged a git status at the top and one in the git dependency', async () => {
      shim.plan([]);
      shim.forget();
      await simulated(fx, 'src-wrap', 'the recording git, nothing planted', { env: shim.env });
      assert.ok(statuses(plants.oz.cwd).length > 0, 'the recording git logged no git status at the top of the tree: it is not the git run-step runs');
      assert.ok(statuses(plants.dep.cwd).length > 0, `the recording git logged no git status in ${LZ}: it is not the git fetch-corridor-deps --check runs`);
    });
    const cases = [
      { label: `${OZ}/lib/forge-std, planted when run-step's git status starts at the top`, plant: plants.oz, rec: recOz, where: 'at the top of the tree' },
      { label: `${LZ}/lib/forge-std, planted when fetch-corridor-deps --check's git status starts in the git dependency`, plant: plants.dep, rec: recDep, where: `in ${LZ}` },
    ];
    for (const c of cases) {
      await t.test(`a .git file and its README written in ${c.label}`, async () => {
        shim.plan([c.plant]);
        shim.forget();
        recOz.forget();
        recDep.forget();
        try {
          await acceptedOrRefusedBeforeKey(fx, c.label, { env: shim.env });
          assert.equal(c.rec.records().length, 0, `${c.label}: git ran the filter that the planted .git file's git folder names (${c.rec.records().length} time(s)): a git status started a child in the nested gitlink`);
          const calls = statuses(c.plant.cwd);
          assert.ok(calls.length > 0, `${c.label}: no git status ran ${c.where}, so the plant was never written and the case witnesses nothing`);
          for (const call of calls) {
            assert.equal(ignoreSubmodulesOf(call.argv), '--ignore-submodules=dirty', `${c.label}: the git status ${c.where} ran with ${ignoreSubmodulesOf(call.argv)}: ${call.argv.join(' ')}`);
          }
        } finally { shim.plan([]); unplant(); }
      });
    }
    await t.test(`a core.fsmonitor in ${LZ}'s own .git/config, which fetch-corridor-deps' git status there would run`, async () => {
      const monitor = envRecorder(fx, 'fsmonitor-r3-dep', { filter: false });
      const config = join(dep.dir, '.git', 'config');
      git(dep.dir, fx.home, ['config', 'core.fsmonitor', monitor.program]);
      chmodSync(config, 0o644);
      try {
        const seen = spawnSync('git', ['status', '--porcelain', '--ignored'], { cwd: dep.dir, encoding: 'utf8', env: { ...gitEnv(fx.home), GIT_OPTIONAL_LOCKS: '0' } });
        assert.equal(seen.status, 0, `fixture: git status in ${LZ} failed: ${seen.stderr}`);
        assert.ok(monitor.records().length > 0, `fixture: fetch-corridor-deps' git status in ${LZ} does not run the core.fsmonitor of its own config, so the case witnesses nothing`);
        monitor.forget();
        await acceptedOrRefusedBeforeKey(fx, `a core.fsmonitor in ${LZ}'s own config`);
        assert.equal(monitor.records().length, 0, `the core.fsmonitor of ${LZ}'s own config ran ${monitor.records().length} time(s): fetch-corridor-deps --check's git status runs without core.fsmonitor=false`);
      } finally { git(dep.dir, fx.home, ['config', '--unset', 'core.fsmonitor']); }
    });
    await t.test('control: nothing planted, the recording git still first on PATH: accepted', async () => {
      shim.plan([]);
      await simulated(fx, 'src-wrap', 'nothing planted', { env: shim.env });
    });
  });
});

test("R2b-3c round 3, (b): a folder of a checkout writable by group (775) is refused before any key, naming it: the empty nested gitlink folder lib/forge-std of lib/openzeppelin-contracts and of the git dependency, a folder inside lib/forge-std and one inside the git dependency, and lib/forge-std itself when its .git file names its git folder by an absolute path (S1c); at 755 they are accepted", async (t) => {
  await withFixture({}, async (fx) => {
    const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    const oz = checkedOut(OZ, ['.gitmodules', 'contracts/access/Ownable.sol', 'contracts/utils/Context.sol']);
    assert.ok(oz.nested.includes('lib/forge-std'), `fixture: ${OZ} does not record lib/forge-std as a nested gitlink in this worktree`);
    const ozDir = addSubmodule(fx, OZ, oz.files, { nested: oz.nested });
    const dep = addGitDependency(fx);
    // lib/forge-std's .git file names its git folder (still under the tree's .git/modules/) by an absolute path: the walk of
    // that path no longer passes through lib/forge-std
    const dotGit = join(fs, '.git');
    const gitDir = realpathSync.native(gitDirOf(fx, fs));
    writeFileSync(dotGit, `gitdir: ${gitDir}\n`);
    chmodSync(dotGit, 0o644);
    normalize(fx.repo);
    assert.equal(gitFolderOf(fs, fx.home, '--absolute-git-dir'), gitDir, `fixture: git does not read ${FORGE_STD} through its absolute .git file`);
    const folders = [
      [`the empty nested gitlink folder ${OZ}/lib/forge-std`, join(ozDir, 'lib', 'forge-std')],
      [`the empty nested gitlink folder ${LZ}/lib/forge-std`, join(dep.dir, 'lib', 'forge-std')],
      [`a folder inside ${FORGE_STD}, src`, join(fs, 'src')],
      [`a folder inside ${LZ}, ${dirname(LZ_SOL)}`, join(dep.dir, dirname(LZ_SOL))],
      [`${FORGE_STD} itself, its .git file naming its git folder by an absolute path`, fs],
    ];
    for (const [, p] of folders) assert.ok(lstatSync(p).isDirectory(), `fixture: ${p} is not a folder`);
    assert.deepEqual(readdirSync(folders[0][1]), [], `fixture: ${OZ}/lib/forge-std is not empty`);
    assert.deepEqual(readdirSync(folders[1][1]), [], `fixture: ${LZ}/lib/forge-std is not empty`);
    await t.test('control: every folder of the checkouts at 755: accepted', async () => {
      await simulated(fx, 'src-wrap', 'the checkouts at 755');
    });
    for (const [what, p] of folders) {
      const label = `${what} writable by group (775)`;
      await t.test(label, async () => {
        const restore = keepMode(p);
        chmodSync(p, 0o775);
        let r;
        try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label); } finally { restore(); }
        namesPath(lastLine(r.err), p, label, fx.repo);
      });
    }
    await t.test('control: every folder back at 755: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every folder back at 755');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-12c (plan R2b-12 section 3, unit U3): run-step runs every keyed row of test-layerzero/run-step-table.mjs except
// the two handover rows, and reads every on-chain precondition before forge (sections 4 F-D, 6 and 7 E, P, C, X; the
// lead's additions from the reviews of U1 and R2b-9d). What these tests fix:
//   - the fixture: test-layerzero/fixtures/step-table/ (U1's pin, private tracker, public tracker and discovery file),
//     its fictional signer replaced by this file's random SIGNER, each successor that signer's CREATE at a nonce of its
//     own (Arbitrum 10 to 14, Sepolia 20 to 24; both stubs answer nonce 42), recorded as update-tracker-set records it:
//     the pin's successor, the private tracker's contracts{} and one generations[] entry (WRAP_EUR in lower case). A row
//     runs in the runbook's state just before it: every CREATE of an earlier row recorded, none of a later one;
//   - the chains: strict stubs. An eth_call is answered only at the (to, data) the plan names, on the chain it names;
//     anywhere else it answers "0x", as a codeless target does. Code lies only at the recorded successors of a chain;
//   - forge's argv and environment equal U1's golden output (run-step-table.test.mjs GOLDEN), its fictional signer and
//     successors replaced by this fixture's; nothing else reaches forge;
//   - a refusal names its component (step, rpc, discovery, successor, owner, precondition, create, identity,
//     simulation); where the plan leaves two possible (an owner() that is both a probe and P5), both are accepted.
// Red: every row but src-wrap and dest-wrap-sgd is an unknown step today (parseArgs, before the tree check); those two run
// without the new checks.
import { getCreateAddress, id as hashOfText, AbiCoder } from 'ethers';

const STEP_TABLE = join(RACINE, 'test-layerzero', 'fixtures', 'step-table');
const fromStepTable = (name) => JSON.parse(readFileSync(join(STEP_TABLE, name), 'utf8'));
const TABLE_FIXTURE = {
  pin: fromStepTable('pin.json'), privateTracker: fromStepTable('private-tracker.json'),
  publicTracker: fromStepTable('public-tracker.json'), discovery: fromStepTable('discovery.json'),
};
// the predecessors as the fixture pin writes them (WRAP_SGD in lower case)
const OLD = { [SEPOLIA]: TABLE_FIXTURE.pin.predecessor[SEPOLIA], [ARBITRUM]: TABLE_FIXTURE.pin.predecessor[ARBITRUM] };
// what U1's golden output writes out: EIP-55 forms of values the fixture holds in lower case, the discovered values,
// the second required DVN of each wiring side, and the test Safe of scripts/wiring/README.md
const LITERAL = {
  "OLD_WRAP_SGD": "0xd8b0f8795141a0B2736BeF452726A39d55638f40",
  "PAYER": "0x1ac908b3159F972e17d238018686aBaE311BF543",
  "BENEFICIARY": "0xBd64AedC8704a9ab7cfa9c61772021a0e0bef4b6",
  "VERIFIER_SEP": "0x1009f06E2bec1c497e1BFc10B9AD814670da34e8",
  "VERIFIER_ARB_ONE": "0x3a345992395512b5d43BF4F1CbbEe225F3163032",
  "VERIFIER_ARB_TWO": "0xB1cdD4Da22D9e2a4231691Ed015B60de5A2424b8",
  "MIRROR_ONE": "0x1ee904b6a2ED7ba152113e49298d98e71717ca0C",
  "MIRROR_TWO": "0x486a97711A15844d93bF639c9d0F3D79Fd8e2490",
  "DVN_SOURCE": "0x843139c725c2FB9814dE6A12fB890D8dBf3e1698",
  "DVN_DESTINATION": "0xc6cec4e6b8F3DC87E676D06A24864081311EDa15",
  "TEST_SAFE": "0x1C3467fa81202766C949433b1131f2f3eA41B8B7",
};
const ORG = {
  "ONE": "0x1ee468e17f5d2455789e795fadd79233b34bccbb02518db3992e908933e223b8",
  "TWO": "0x0fb76afc7b9d27a57b49e26e7fc740ca50d49d07534d09d0b93851e61d13572f",
};
// the LayerZero endpoint the private tracker records (T(lzEndpointV2))
const ENDPOINT = TABLE_FIXTURE.privateTracker.lzEndpointV2;

const SCRIPT_OF = {
  RI: 'test-layerzero/ReplaceIdentity.s.sol:ReplaceIdentity',
  RD: 'test-layerzero/RedeployDest.s.sol:RedeployDest',
  RS: 'test-layerzero/RedeploySource.s.sol:RedeploySource',
  CS: 'test-layerzero/CopySanctionsWrapper.s.sol:CopySanctionsWrapper',
  PV: 'test-layerzero/PoseVlei.s.sol:PoseVlei',
  WL: 'scripts/wiring/WireLZ.s.sol:WireLZ',
};
// the runbook (plan R2b-12 section 6), copied, never computed: [number, id, chain, script, function]
const TABLE_RUNBOOK = [
  [1, 'identity-source', SEPOLIA, 'RI', 'run()'],
  [2, 'identity-dest', ARBITRUM, 'RI', 'run()'],
  [3, 'dest-wrap-sgd', ARBITRUM, 'RD', 'wrapper()'],
  [4, 'dest-wrap-eur', ARBITRUM, 'RD', 'wrapper()'],
  [5, 'dest-gate-sgd', ARBITRUM, 'RD', 'gate()'],
  [6, 'dest-gate-eur', ARBITRUM, 'RD', 'gate()'],
  [7, 'dest-adapter', ARBITRUM, 'RD', 'adapter()'],
  [8, 'src-wrap', SEPOLIA, 'RS', 'wrapper()'],
  [9, 'src-gate', SEPOLIA, 'RS', 'gate()'],
  [10, 'src-adapter', SEPOLIA, 'RS', 'adapter()'],
  [11, 'src-receiver', SEPOLIA, 'RS', 'returnReceiver()'],
  [12, 'src-admit-receiver', SEPOLIA, 'RS', 'admit()'],
  [13, 'src-sanctions', SEPOLIA, 'CS', 'run()'],
  [14, 'src-mirror-gate', SEPOLIA, 'RS', 'mirrorGate()'],
  [15, 'src-mirror-keys', SEPOLIA, 'RS', 'mirrorKeys()'],
  [16, 'src-gate-on-adapter', SEPOLIA, 'RS', 'beneficiaryGate()'],
  [17, 'wire-src', SEPOLIA, 'WL', 'run()'],
  [18, 'wire-dest', ARBITRUM, 'WL', 'run()'],
  [19, 'dest-composer', ARBITRUM, 'RD', 'composer()'],
  [20, 'dest-admit-composer', ARBITRUM, 'RD', 'admit()'],
  [21, 'dest-sanctions', ARBITRUM, 'CS', 'run()'],
  [22, 'dest-reserve', ARBITRUM, 'RD', 'reserve()'],
  [23, 'src-bind', SEPOLIA, 'RS', 'bind()'],
  [24, 'dest-vlei-deploy', ARBITRUM, 'PV', 'deployPolicy()'],
  [25, 'dest-vlei-configure', ARBITRUM, 'PV', 'configurePolicy()'],
  [26, 'src-vlei-deploy', SEPOLIA, 'PV', 'deployPolicy()'],
  [27, 'src-vlei-configure', SEPOLIA, 'PV', 'configurePolicy()'],
  [28, 'handover-src', SEPOLIA, 'WL', 'handover()'],
  [29, 'handover-dest', ARBITRUM, 'WL', 'handover()'],
];
// the CREATE rows: the chain, the pin name created, and the nonce this fixture's signer creates it at
const CREATE_OF = {
  'dest-wrap-sgd': [ARBITRUM, 'WRAP_SGD', 10],
  'dest-wrap-eur': [ARBITRUM, 'WRAP_EUR', 11],
  'dest-adapter': [ARBITRUM, 'RECV_ADAPTER_EUR', 12],
  'src-wrap': [SEPOLIA, 'WRAP_SRC', 20],
  'src-adapter': [SEPOLIA, 'SRC_ADAPTER_FX', 21],
  'src-receiver': [SEPOLIA, 'RETURN_RECEIVER', 22],
  'src-mirror-gate': [SEPOLIA, 'BENEFICIARY_GATE', 23],
  'dest-composer': [ARBITRUM, 'COMPOSER_ARBITRUM_FX', 13],
  'dest-vlei-deploy': [ARBITRUM, 'VLEI_POLICY_DST', 14],
  'src-vlei-deploy': [SEPOLIA, 'VLEI_POLICY_SRC', 24],
};
function runbookRow(id) {
  const r = TABLE_RUNBOOK.find((x) => x[1] === id);
  assert.ok(r, `fixture: no runbook row ${id}`);
  return r;
}
// every variable a keyed row builds (U1's GOLDEN), recorded by the fake forge with its value
const ROW_VARIABLES = [
  'SIGNER', 'ACCOUNT', 'IDENTITY_REGISTRY', 'KYB_REGISTRY', 'MODEL_WRAP', 'POSE_NAME', 'NEW_WRAP', 'COUNT', 'MODEL_ADAPTER',
  'MODEL_RETURN_RECEIVER', 'NEW_ADAPTER', 'ADAPTER', 'COMPOSER', 'CONDUITS', 'MODEL_BENEFICIARY_GATE', 'NEW_WRAP_SGD',
  'NEW_BENEFICIARY_GATE', 'KEYS', 'THRESHOLDS', 'LOCAL_ADAPTER', 'REMOTE_ADAPTER', 'EXTRA_REQUIRED_DVN',
  'ENFORCED_LZRECEIVE_GAS', 'ENFORCED_COMPOSE_GAS', 'MODEL_COMPOSER', 'MODEL_RECV', 'NEW_WRAP_EUR', 'NEW_RETURN_RECEIVER',
  'NEW_COMPOSER', 'MODEL_POLICY', 'NEW_POLICY', 'VERIFIERS', 'NEW_OWNER', 'HANDOVER_CONFIRM', 'ALLOW_EOA_OWNER',
  'REQUIRE_CONTRACT_OWNER', 'RECEIVE_OPTIONAL_DVN_COUNT',
];
// what forge always gets besides the row's variables (macOS: node adds __CF_USER_TEXT_ENCODING, see F2)
const FORGE_BASE = new Set(['PATH', 'HOME', 'TMPDIR', 'FOUNDRY_PROFILE', 'FOUNDRY_ETH_RPC_URL',
  ...(process.platform === 'darwin' ? ['__CF_USER_TEXT_ENCODING'] : [])]);

/** U1's golden environment of a keyed row (run-step-table.test.mjs GOLDEN, plan section 6), with this fixture's signer
 *  and successors. */
function goldenEnvOf(id, news) {
  const S = SIGNER.address;
  const sep = OLD[SEPOLIA], arb = OLD[ARBITRUM], nsep = news[SEPOLIA], narb = news[ARBITRUM];
  const gas = { ENFORCED_LZRECEIVE_GAS: '500000', ENFORCED_COMPOSE_GAS: '4500000' };
  const golden = {
    'identity-source': { SIGNER: S, ACCOUNT: LITERAL.PAYER, IDENTITY_REGISTRY: sep.IDS_SRC, KYB_REGISTRY: sep.CREDS_SRC },
    'identity-dest': { SIGNER: S, ACCOUNT: LITERAL.BENEFICIARY, IDENTITY_REGISTRY: arb.IDS_DST, KYB_REGISTRY: arb.CREDS_DST },
    'dest-wrap-sgd': { SIGNER: S, MODEL_WRAP: LITERAL.OLD_WRAP_SGD, POSE_NAME: 'WRAP_SGD' },
    'dest-wrap-eur': { SIGNER: S, MODEL_WRAP: arb.WRAP_EUR, POSE_NAME: 'WRAP_EUR' },
    'dest-gate-sgd': { SIGNER: S, MODEL_WRAP: LITERAL.OLD_WRAP_SGD, NEW_WRAP: narb.WRAP_SGD, COUNT: '3' },
    'dest-gate-eur': { SIGNER: S, MODEL_WRAP: arb.WRAP_EUR, NEW_WRAP: narb.WRAP_EUR, COUNT: '3' },
    'dest-adapter': { SIGNER: S, MODEL_ADAPTER: arb.RECV_ADAPTER_EUR, NEW_WRAP: narb.WRAP_EUR, POSE_NAME: 'RECV_ADAPTER_EUR' },
    'src-wrap': { SIGNER: S, MODEL_WRAP: sep.WRAP_SRC, POSE_NAME: 'WRAP_SRC' },
    'src-gate': { SIGNER: S, MODEL_WRAP: sep.WRAP_SRC, NEW_WRAP: nsep.WRAP_SRC, COUNT: '3' },
    'src-adapter': { SIGNER: S, MODEL_ADAPTER: sep.SRC_ADAPTER_FX, NEW_WRAP: nsep.WRAP_SRC, POSE_NAME: 'SRC_ADAPTER_FX' },
    'src-receiver': {
      SIGNER: S, MODEL_RETURN_RECEIVER: sep.RETURN_RECEIVER, NEW_ADAPTER: nsep.SRC_ADAPTER_FX, NEW_WRAP: nsep.WRAP_SRC,
      POSE_NAME: 'RETURN_RECEIVER',
    },
    'src-admit-receiver': { SIGNER: S, ADAPTER: nsep.SRC_ADAPTER_FX, COMPOSER: nsep.RETURN_RECEIVER },
    'src-sanctions': {
      SIGNER: S, MODEL_WRAP: sep.WRAP_SRC, NEW_WRAP: nsep.WRAP_SRC,
      CONDUITS: `${sep.SRC_ADAPTER_FX}:${nsep.SRC_ADAPTER_FX},${sep.RETURN_RECEIVER}:${nsep.RETURN_RECEIVER}`,
    },
    'src-mirror-gate': {
      SIGNER: S, MODEL_BENEFICIARY_GATE: sep.BENEFICIARY_GATE, NEW_WRAP_SGD: narb.WRAP_SGD, POSE_NAME: 'BENEFICIARY_GATE',
    },
    'src-mirror-keys': {
      SIGNER: S, MODEL_BENEFICIARY_GATE: sep.BENEFICIARY_GATE, NEW_BENEFICIARY_GATE: nsep.BENEFICIARY_GATE,
      KEYS: `${ORG.ONE}:${LITERAL.MIRROR_ONE},${ORG.TWO}:${LITERAL.MIRROR_TWO}`, THRESHOLDS: `${ORG.ONE}:2`,
    },
    'src-gate-on-adapter': {
      SIGNER: S, NEW_ADAPTER: nsep.SRC_ADAPTER_FX, NEW_BENEFICIARY_GATE: nsep.BENEFICIARY_GATE, NEW_WRAP_SGD: narb.WRAP_SGD,
    },
    'wire-src': {
      SIGNER: S, LOCAL_ADAPTER: nsep.SRC_ADAPTER_FX, REMOTE_ADAPTER: narb.RECV_ADAPTER_EUR,
      EXTRA_REQUIRED_DVN: LITERAL.DVN_SOURCE, ...gas,
    },
    'wire-dest': {
      SIGNER: S, LOCAL_ADAPTER: narb.RECV_ADAPTER_EUR, REMOTE_ADAPTER: nsep.SRC_ADAPTER_FX,
      EXTRA_REQUIRED_DVN: LITERAL.DVN_DESTINATION, ...gas,
    },
    'dest-composer': {
      SIGNER: S, MODEL_COMPOSER: arb.COMPOSER_ARBITRUM_FX, MODEL_RECV: arb.RECV_ADAPTER_EUR, NEW_ADAPTER: narb.RECV_ADAPTER_EUR,
      NEW_WRAP_EUR: narb.WRAP_EUR, NEW_WRAP_SGD: narb.WRAP_SGD, NEW_RETURN_RECEIVER: nsep.RETURN_RECEIVER,
      POSE_NAME: 'COMPOSER_ARBITRUM_FX',
    },
    'dest-admit-composer': { SIGNER: S, ADAPTER: narb.RECV_ADAPTER_EUR, COMPOSER: narb.COMPOSER_ARBITRUM_FX },
    'dest-sanctions': {
      SIGNER: S, MODEL_WRAP: LITERAL.OLD_WRAP_SGD, NEW_WRAP: narb.WRAP_SGD,
      CONDUITS: `${arb.COMPOSER_ARBITRUM_FX}:${narb.COMPOSER_ARBITRUM_FX}`,
    },
    'dest-reserve': { SIGNER: S, MODEL_ADAPTER: arb.RECV_ADAPTER_EUR, NEW_ADAPTER: narb.RECV_ADAPTER_EUR },
    'src-bind': {
      SIGNER: S, MODEL_RETURN_RECEIVER: sep.RETURN_RECEIVER, NEW_RETURN_RECEIVER: nsep.RETURN_RECEIVER,
      NEW_ADAPTER: nsep.SRC_ADAPTER_FX, NEW_WRAP: nsep.WRAP_SRC, NEW_COMPOSER: narb.COMPOSER_ARBITRUM_FX,
    },
    'dest-vlei-deploy': { SIGNER: S, MODEL_WRAP: LITERAL.OLD_WRAP_SGD, MODEL_POLICY: arb.VLEI_POLICY_DST, NEW_WRAP: narb.WRAP_SGD },
    'dest-vlei-configure': {
      SIGNER: S, MODEL_WRAP: LITERAL.OLD_WRAP_SGD, MODEL_POLICY: arb.VLEI_POLICY_DST, NEW_WRAP: narb.WRAP_SGD,
      NEW_POLICY: narb.VLEI_POLICY_DST, VERIFIERS: `${LITERAL.VERIFIER_ARB_ONE},${LITERAL.VERIFIER_ARB_TWO}`, CONDUITS: '',
    },
    'src-vlei-deploy': { SIGNER: S, MODEL_WRAP: sep.WRAP_SRC, MODEL_POLICY: sep.VLEI_POLICY_SRC, NEW_WRAP: nsep.WRAP_SRC },
    'src-vlei-configure': {
      SIGNER: S, MODEL_WRAP: sep.WRAP_SRC, MODEL_POLICY: sep.VLEI_POLICY_SRC, NEW_WRAP: nsep.WRAP_SRC,
      NEW_POLICY: nsep.VLEI_POLICY_SRC, VERIFIERS: LITERAL.VERIFIER_SEP, CONDUITS: `${sep.RETURN_RECEIVER}:${nsep.RETURN_RECEIVER}`,
    },
    // R2b-12d: rows 28 and 29 (plan section 6), NEW_OWNER and HANDOVER_CONFIRM the old adapter's owner() read on the step
    // chain, which the fixture's chains answer with the test Safe; no gas amounts (WireLZ handover() reads none)
    'handover-src': {
      SIGNER: S, LOCAL_ADAPTER: nsep.SRC_ADAPTER_FX, REMOTE_ADAPTER: narb.RECV_ADAPTER_EUR, EXTRA_REQUIRED_DVN: LITERAL.DVN_SOURCE,
      NEW_OWNER: LITERAL.TEST_SAFE, HANDOVER_CONFIRM: LITERAL.TEST_SAFE,
    },
    'handover-dest': {
      SIGNER: S, LOCAL_ADAPTER: narb.RECV_ADAPTER_EUR, REMOTE_ADAPTER: nsep.SRC_ADAPTER_FX, EXTRA_REQUIRED_DVN: LITERAL.DVN_DESTINATION,
      NEW_OWNER: LITERAL.TEST_SAFE, HANDOVER_CONFIRM: LITERAL.TEST_SAFE,
    },
  }[id];
  assert.ok(golden, `fixture: no golden environment for ${id}`);
  return golden;
}

/** An argv without R2b-3d's `--use <path>` and `--offline` (wherever they stand). */
function withoutSolcFlags(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--offline') continue;
    if (argv[i] === '--use') { i++; continue; }
    if (argv[i].startsWith('--use=')) continue;
    out.push(argv[i]);
  }
  return out;
}

/** forge's argv for a row: the runbook's script and function, the signer as --sender, --force, Sepolia's flags. */
function goldenArgvOf(id) {
  const [, , chain, script, sig] = runbookRow(id);
  return ['script', SCRIPT_OF[script], '--sig', sig, '--sender', SIGNER.address, '--force',
    ...(chain === SEPOLIA ? ['--legacy', '--gas-estimate-multiplier', '900'] : [])];
}

/** The four files run-step reads (pin, trackers) and discovery.json as they stand just before row `id` of the runbook:
 *  every CREATE of an earlier row recorded by this fixture's signer at its nonce (`nonces` overrides one), none later.
 *  `news` holds each recorded successor in EIP-55 form. */
function tableState(id, nonces = {}) {
  const [at] = runbookRow(id);
  const pin = structuredClone(TABLE_FIXTURE.pin);
  const privateTracker = structuredClone(TABLE_FIXTURE.privateTracker);
  const news = { [SEPOLIA]: {}, [ARBITRUM]: {} };
  // the tracker's two older entries (no generation field) stay; one entry per CREATE recorded so far is added
  privateTracker.generations = privateTracker.generations.filter((g) => g.generation !== 'neutral-tag');
  for (const [number, rowId] of TABLE_RUNBOOK) {
    if (!CREATE_OF[rowId]) continue;
    const [chain, name, defaultNonce] = CREATE_OF[rowId];
    const { side, replaced } = PIN_NAMES[chain];
    const key = replaced[name];
    const old = pin.predecessor[chain][name];
    if (number >= at) {
      pin.successor[chain][name] = null;
      privateTracker[side].contracts[key] = old;
      continue;
    }
    const nonce = nonces[rowId] ?? defaultNonce;
    const made = getCreateAddress({ from: SIGNER.address, nonce });
    news[chain][name] = made;
    const written = name === 'WRAP_EUR' ? made.toLowerCase() : made;
    pin.successor[chain][name] = written;
    privateTracker[side].contracts[key] = written;
    privateTracker.generations.push({
      generation: 'neutral-tag', step: rowId, chainId: chain, date: new Date(Date.UTC(2026, 11, 13, number)).toISOString(),
      source_commit: null, signer: SIGNER.address,
      replaced: { [`${side}.${key}`]: getAddress(old) }, successor: { [`${side}.${key}`]: made },
      txs: [{ tx: `0x${randomBytes(32).toString('hex')}`, nonce, block: (chain === SEPOLIA ? 9876000 : 337100000) + number }],
    });
  }
  return {
    pin, privateTracker, publicTracker: structuredClone(TABLE_FIXTURE.publicTracker),
    discovery: structuredClone(TABLE_FIXTURE.discovery), news,
  };
}

const TRUE_WORD = `0x${'0'.repeat(63)}1`;
const ZERO_WORD = `0x${'0'.repeat(64)}`;
const SOME_CODE = '0x6080604052';
// an EIP-7702 delegation designator: what eth_getCode answers for an account that delegated its code
const DELEGATED = `0xef0100${'ab'.repeat(20)}`;
// the ccid each party's wallet is registered under (getIdentity returns a bytes32)
const CCID = { [SEPOLIA]: hashOfText('fixture ccid of the payer'), [ARBITRUM]: hashOfText('fixture ccid of the beneficiary') };
const selectorOf = (sig) => hashOfText(sig).slice(0, 10);
/** The calldata of `sig` (its full signature) with `args`, in lower case. */
function calldata(sig, args = []) {
  const types = sig.slice(sig.indexOf('(') + 1, -1).split(',').filter(Boolean);
  return `${selectorOf(sig)}${AbiCoder.defaultAbiCoder().encode(types, args).slice(2)}`.toLowerCase();
}

/** The two chains as they stand when `state` holds, as the plan says the old generation and the recorded successors
 *  answer: per chain, eth_call answers by (to, data), code by address, and the identity registry's getIdentity. */
function worldOf(state) {
  const S = SIGNER.address;
  const P = (c, n) => state.pin.predecessor[c][n];
  const ns = state.news[SEPOLIA], na = state.news[ARBITRUM];
  const w = {};
  for (const c of [SEPOLIA, ARBITRUM]) w[c] = { calls: new Map(), code: new Map(), identities: new Map(), fallback: null };
  const call = (c, to, sig, args, result) => w[c].calls.set(`${lower(to)}|${calldata(sig, args)}`, { result });
  // section 6 probes of predecessors: the signer owns them; the old gate's relayer and the old composer's roles are its
  for (const [c, n] of [[SEPOLIA, 'IDS_SRC'], [SEPOLIA, 'CREDS_SRC'], [SEPOLIA, 'MANAGER_SRC'], [SEPOLIA, 'WRAP_SRC'],
    [SEPOLIA, 'RETURN_RECEIVER'], [SEPOLIA, 'ZK_POLICY_SRC'], [ARBITRUM, 'IDS_DST'], [ARBITRUM, 'CREDS_DST'],
    [ARBITRUM, 'MANAGER_DST'], [ARBITRUM, 'WRAP_SGD'], [ARBITRUM, 'WRAP_EUR'], [ARBITRUM, 'ZK_POLICY_DST']]) {
    call(c, P(c, n), 'owner()', [], word(S));
  }
  call(SEPOLIA, P(SEPOLIA, 'BENEFICIARY_GATE'), 'relayer()', [], word(S));
  call(ARBITRUM, P(ARBITRUM, 'COMPOSER_ARBITRUM_FX'), 'operator()', [], word(S));
  call(ARBITRUM, P(ARBITRUM, 'COMPOSER_ARBITRUM_FX'), 'complianceAdmin()', [], word(S));
  // the model adapters are the test Safe's (rows 7, 10 and 22 read it), the model wrappers' manager is the reused one
  // of their chain (rows 24 to 27 read it)
  call(SEPOLIA, P(SEPOLIA, 'SRC_ADAPTER_FX'), 'owner()', [], word(LITERAL.TEST_SAFE));
  call(ARBITRUM, P(ARBITRUM, 'RECV_ADAPTER_EUR'), 'owner()', [], word(LITERAL.TEST_SAFE));
  call(SEPOLIA, P(SEPOLIA, 'WRAP_SRC'), 'policyManager()', [], word(P(SEPOLIA, 'MANAGER_SRC')));
  call(ARBITRUM, P(ARBITRUM, 'WRAP_SGD'), 'policyManager()', [], word(P(ARBITRUM, 'MANAGER_DST')));
  // each recorded successor: code on its own chain, its control getters (update-tracker-set STEPS) answer the signer
  const CONTROL = { BENEFICIARY_GATE: ['relayer()'], COMPOSER_ARBITRUM_FX: ['operator()', 'complianceAdmin()'] };
  for (const c of [SEPOLIA, ARBITRUM]) {
    for (const [n, a] of Object.entries(state.news[c])) {
      w[c].code.set(lower(a), SOME_CODE);
      for (const g of CONTROL[n] ?? ['owner()']) call(c, a, g, [], word(S));
    }
  }
  // X2: the new return receiver is unbound and is the new source pair's
  if (ns.RETURN_RECEIVER) {
    call(SEPOLIA, ns.RETURN_RECEIVER, 'trustedComposer()', [], ZERO_WORD);
    call(SEPOLIA, ns.RETURN_RECEIVER, 'adapter()', [], word(ns.SRC_ADAPTER_FX));
    call(SEPOLIA, ns.RETURN_RECEIVER, 'wrapper()', [], word(ns.WRAP_SRC));
  }
  // X3: the new composer is built for the new pair and the new receiver; the new gate guards the new SGD wrapper
  if (ns.BENEFICIARY_GATE) call(SEPOLIA, ns.BENEFICIARY_GATE, 'arrivalWrapper()', [], word(na.WRAP_SGD));
  if (na.COMPOSER_ARBITRUM_FX) {
    const k = na.COMPOSER_ARBITRUM_FX;
    call(ARBITRUM, k, 'returnReceiver()', [], word(ns.RETURN_RECEIVER));
    call(ARBITRUM, k, 'adapter()', [], word(na.RECV_ADAPTER_EUR));
    call(ARBITRUM, k, 'wrapperSgd()', [], word(na.WRAP_SGD));
    call(ARBITRUM, k, 'wrapperEur()', [], word(na.WRAP_EUR));
    call(ARBITRUM, na.RECV_ADAPTER_EUR, 'composers(address)', [k], TRUE_WORD);
  }
  // wire-src and wire-dest: each new adapter's endpoint is the tracker's, where the signer is its delegate
  for (const [c, n] of [[SEPOLIA, 'SRC_ADAPTER_FX'], [ARBITRUM, 'RECV_ADAPTER_EUR']]) {
    const a = state.news[c][n];
    if (!a) continue;
    call(c, a, 'endpoint()', [], word(ENDPOINT));
    call(c, ENDPOINT, 'delegates(address)', [a], word(S));
  }
  // X1: each party's wallet is under its ccid in its chain's identity registry; every other address under none
  const getIdentity = selectorOf('getIdentity(address)');
  for (const [c, ids, party] of [[SEPOLIA, 'IDS_SRC', LITERAL.PAYER], [ARBITRUM, 'IDS_DST', LITERAL.BENEFICIARY]]) {
    const registry = lower(P(c, ids));
    const answers = w[c].identities;
    answers.set(lower(party), { result: CCID[c] });
    w[c].fallback = (to, data) => {
      if (to !== registry || !data.startsWith(getIdentity) || data.length !== 74) return undefined;
      return answers.get(`0x${data.slice(34)}`) ?? { result: ZERO_WORD };
    };
  }
  return w;
}

function writeTreeJson(fx, rel, value) {
  const p = join(fx.repo, rel);
  writeFileSync(p, `${JSON.stringify(value, null, 2)}\n`);
  chmodSync(p, 0o644);
}

/** discovery.json in the log folder, as redeploy-parity --discover writes it: a regular file of mode 600. */
function writeDiscovery(fx, value) {
  const p = join(fx.logDir, 'discovery.json');
  rmSync(p, { recursive: true, force: true });
  writeFileSync(p, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(p, 0o600);
  return p;
}

/** A fixture of the step table: the run-step fixture, its pin, trackers and discovery.json put in a runbook state by
 *  fx.at(id), its stubs strict. fx.answer and fx.setCode change one answer of a chain after fx.at. */
async function makeTableFixture({ sealed = true } = {}) {
  const fx = await makeFixture({ sealed });
  fx.sourceCommit = sealed ? fx.c0 : null;
  const setForge = fx.setForge;
  fx.setForge = (cfg = {}) => setForge({ record: ROW_VARIABLES, ...cfg });
  fx.setForge({});
  const stubOf = (chain) => (chain === SEPOLIA ? fx.sepolia : fx.arbitrum);
  fx.at = (id, { nonces, edit, discovery = true } = {}) => {
    const state = tableState(id, nonces);
    state.pin.source_commit = fx.sourceCommit;
    for (const g of state.privateTracker.generations) if (g.generation === 'neutral-tag') g.source_commit = fx.sourceCommit;
    // the chains are as the honest records say; an edit changes the files only
    fx.world = worldOf(state);
    for (const c of [SEPOLIA, ARBITRUM]) {
      Object.assign(stubOf(c).st, { strict: true, calls: fx.world[c].calls, code: fx.world[c].code, fallback: fx.world[c].fallback });
    }
    if (edit) edit(state);
    writeTreeJson(fx, PIN, state.pin);
    writeTreeJson(fx, PRIVATE_TRACKER, state.privateTracker);
    writeTreeJson(fx, PUBLIC_TRACKER, state.publicTracker);
    rmSync(join(fx.logDir, 'discovery.json'), { recursive: true, force: true });
    if (discovery) writeDiscovery(fx, state.discovery);
    fx.state = state;
    return state;
  };
  fx.answer = (chain, to, sig, args, result) => {
    stubOf(chain).st.calls.set(`${lower(to)}|${calldata(sig, args)}`, typeof result === 'string' ? { result } : result);
  };
  fx.setCode = (chain, a, code) => {
    if (code === null) stubOf(chain).st.code.delete(lower(a));
    else stubOf(chain).st.code.set(lower(a), code);
  };
  return fx;
}

async function withTableFixture(opts, body) {
  const fx = await makeTableFixture(opts);
  try { return await body(fx); } finally { fx.close(); }
}

/** An accepted simulation of row `id`: exit 0, forge run once with the row's golden argv, and the row's golden variables
 *  with their values beside FORGE_BASE and nothing else, the RPC of the row's chain, no key; a log with its header and
 *  footer. */
async function acceptedRow(fx, id, label = id, opts = {}) {
  const [, , chain] = runbookRow(id);
  const before = listing(fx.logDir);
  const calls = fx.scripts().length;
  const r = await runStep(fx, SIM(id), opts);
  const out = r.out + r.err;
  assert.equal(r.status, 0, `${label}: exit ${r.status}, the simulation must be accepted\n${tail(out)}`);
  noSecretIn(out, label);
  const scripts = fx.scripts();
  assert.equal(scripts.length, calls + 1, `${label}: forge script did not run once`);
  const call = scripts.at(-1);
  // R2b-3d adds --use <solc> and --offline to every forge run, checked by its own tests: the rest is U1's golden argv
  assert.deepEqual(withoutSolcFlags(call.argv), goldenArgvOf(id), `${label}: forge's argv is not the row's`);
  checkForgeEnv(call, chain === SEPOLIA ? fx.sepolia.url : fx.arbitrum.url, label);
  assert.equal(call.keyInEnv, false, `${label}: a key fragment in forge's environment`);
  assert.deepEqual(keyLikeNames(call), [], `${label}: a key-like variable reached forge`);
  const golden = goldenEnvOf(id, fx.state.news);
  assert.deepEqual(call.names.filter((n) => !FORGE_BASE.has(n)).sort(), Object.keys(golden).sort(),
    `${label}: forge is handed other variables than the row's`);
  for (const [n, v] of Object.entries(golden)) assert.equal(call.values[n], v, `${label}: ${n} is not the row's value`);
  const log = newLog(fx.logDir, before, label);
  checkHeader(log.lines[0], { step: id, chain: (v) => v === String(chain), mode: 'sim', head: fx.head(), signer: SIGNER.address, label });
  checkFooter(log.lines, 0, label);
  return r;
}

/** A refusal (exit 2, forge not run, nothing written, no key or URL shown) whose component is one of `components` (any
 *  when null) and whose line matches `pattern`; before any key when `beforeKey`. */
async function refusedAs(fx, args, label, components, { beforeKey = false, pattern, ...opts } = {}) {
  const r = beforeKey ? await refusedBeforeKey(fx, args, label, opts) : await refused(fx, args, label, opts);
  const last = lastLine(r.err);
  const m = /^run-step: refused: ([^:\s]+): (.+)$/.exec(last);
  assert.ok(m, `${label}: the last line is not a refusal: ${last}`);
  if (components) assert.ok(components.includes(m[1]), `${label}: refused by "${m[1]}", expected ${components.join(' or ')}: ${last}`);
  if (pattern) assert.match(last, pattern, `${label}: the refusal does not say what the plan says`);
  return r;
}

/** A broadcast of row `id`: refused by one of `refusedBy` (forge not run, no log written), or accepted (forge run once
 *  more, with --broadcast). */
async function rowBroadcast(fx, id, label, { refusedBy, pattern, env } = {}) {
  const calls = fx.scripts().length;
  const before = listing(fx.logDir);
  const r = await runStep(fx, BROADCAST(id), { env });
  const out = r.out + r.err;
  noSecretIn(out, label);
  if (refusedBy) {
    assert.equal(r.status, 2, `${label}: exit ${r.status}, the broadcast must be refused\n${tail(out)}`);
    assert.equal(fx.scripts().length, calls, `${label}: the fake forge ran for the refused broadcast`);
    assert.deepEqual(listing(fx.logDir), before, `${label}: the refused broadcast wrote a log`);
    const last = lastLine(r.err);
    const m = /^run-step: refused: ([^:\s]+): (.+)$/.exec(last);
    assert.ok(m && refusedBy.includes(m[1]), `${label}: refused by "${m?.[1]}", expected ${refusedBy.join(' or ')}: ${last}`);
    if (pattern) assert.match(last, pattern, `${label}: the refusal does not say what the plan says`);
  } else {
    assert.equal(r.status, 0, `${label}: the broadcast exited ${r.status}\n${tail(out)}`);
    assert.equal(fx.scripts().length, calls + 1, `${label}: forge script did not run once for the broadcast`);
    assert.ok(fx.scripts().at(-1).argv.includes('--broadcast'), `${label}: forge ran without --broadcast`);
  }
  return r;
}

/** run-step, killed after `ms` if it has not ended: { status, out, err, killed }. */
function runStepWithin(fx, args, ms, { env = {} } = {}) {
  return new Promise((ok) => {
    const p = underUmask(CALLER_UMASK, () => spawn(process.execPath, [join(fx.repo, 'test-layerzero', 'run-step.mjs'), ...args],
      { cwd: fx.repo, env: { ...fx.env, ...env } }));
    let out = '', err = '', killed = false;
    const timer = setTimeout(() => { killed = true; p.kill('SIGKILL'); }, ms);
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('close', (status) => { clearTimeout(timer); ok({ status, out, err, killed }); });
  });
}

const entryOf = (state, step) => state.privateTracker.generations.find((g) => g.generation === 'neutral-tag' && g.step === step);

// ------------------------------------------------------------------------------------------------ R2b-12c accepted

test('R2b-12c accepted: each of the 25 keyed rows other than identity and handover simulates in its runbook state, forge handed U1\'s golden argv and environment and nothing else', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [number, id] of TABLE_RUNBOOK) {
      if (id.startsWith('identity-') || id.startsWith('handover-')) continue;
      await t.test(`${number} ${id}`, async () => {
        fx.at(id);
        await acceptedRow(fx, id);
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12c, F-D

test('R2b-12c F-D: a row that reads discovery.json is refused (discovery) before any key when the file is absent, a link, of mode 644 or 400, a folder, a FIFO, empty, over 1 MiB, or of another generation; it is accepted at mode 600, up to exactly 1 MiB', async (t) => {
  await withTableFixture({}, async (fx) => {
    const id = 'src-sanctions';
    const p = join(fx.logDir, 'discovery.json');
    const good = () => `${JSON.stringify(fx.state.discovery, null, 2)}\n`;
    const elsewhere = folder(join(fx.base, 'elsewhere'));
    const MIB = 1024 * 1024;
    const cases = [
      ['absent', () => rmSync(p, { force: true })],
      ['a link to a file of mode 600 in a folder of this user', () => {
        const q = join(elsewhere, 'discovery.json');
        writeFileSync(q, good(), { mode: 0o600 });
        chmodSync(q, 0o600);
        rmSync(p, { force: true });
        symlinkSync(q, p);
      }],
      ['of mode 644', () => chmodSync(p, 0o644)],
      ['of mode 400', () => chmodSync(p, 0o400)],
      ['a folder', () => { rmSync(p, { force: true }); folder(p); }],
      ['empty', () => { writeFileSync(p, ''); chmodSync(p, 0o600); }],
      ['of 1 MiB and one byte', () => {
        const body = good();
        writeFileSync(p, body + ' '.repeat(MIB + 1 - Buffer.byteLength(body)));
        chmodSync(p, 0o600);
      }],
      ['of another generation', () => writeDiscovery(fx, { ...fx.state.discovery, generation: 'another-tag' })],
    ];
    for (const [what, make] of cases) {
      await t.test(`discovery.json ${what}`, async () => {
        fx.at(id);
        make();
        await refusedAs(fx, SIM(id), `discovery.json ${what}`, ['discovery'], { beforeKey: true });
      });
    }
    await t.test('discovery.json a FIFO: refused without waiting for a writer (O_NONBLOCK)', async () => {
      fx.at(id);
      rmSync(p, { force: true });
      const made = spawnSync('mkfifo', ['-m', '600', p]);
      assert.equal(made.status, 0, `fixture: mkfifo failed: ${made.stderr}`);
      const w = keyWitness(fx);
      const r = await runStepWithin(fx, SIM(id), 60000, { env: { TMPDIR: w.dir } });
      assert.ok(!r.killed, 'run-step still waited on the FIFO after 60 s: discovery.json is opened without O_NONBLOCK');
      assert.equal(r.status, 2, `a FIFO: exit ${r.status}\n${tail(r.out + r.err)}`);
      assert.match(lastLine(r.err), /^run-step: refused: discovery: \S/, 'a FIFO: not refused by the discovery check');
      assert.equal(fx.scripts().length, 0, 'a FIFO: the fake forge ran');
      assert.ok(w.untouched(), 'a FIFO: scripts/with-key.mjs ran before the refusal');
      noSecretIn(r.out + r.err, 'a FIFO');
    });
    await t.test('control: mode 600, exactly 1 MiB', async () => {
      fx.at(id);
      const body = good();
      writeFileSync(p, body + ' '.repeat(MIB - Buffer.byteLength(body)));
      chmodSync(p, 0o600);
      assert.equal(statSync(p).size, MIB, 'fixture: discovery.json is not 1 MiB');
      await acceptedRow(fx, id, 'discovery.json of exactly 1 MiB');
    });
    await t.test('control: as redeploy-parity --discover writes it', async () => {
      fx.at(id);
      await acceptedRow(fx, id, 'discovery.json of mode 600');
    });
  });
});

test('R2b-12c F-D: a row that reads no discovery value never opens discovery.json: src-gate runs with it absent, of mode 644, a folder or a dangling link', async (t) => {
  await withTableFixture({}, async (fx) => {
    const p = join(fx.logDir, 'discovery.json');
    for (const [what, make] of [
      ['absent', () => {}],
      ['of mode 644', () => { writeDiscovery(fx, fx.state.discovery); chmodSync(p, 0o644); }],
      ['a folder', () => folder(p)],
      ['a dangling link', () => symlinkSync(join(fx.base, 'no-such-discovery.json'), p)],
    ]) {
      await t.test(`discovery.json ${what}`, async () => {
        fx.at('src-gate', { discovery: false });
        make();
        await acceptedRow(fx, 'src-gate', `src-gate, discovery.json ${what}`);
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12c, E1

test('R2b-12c E1: every chain a row reads needs its PC_RPC_<id>, https or loopback http, answering its chain id, checked before any key: src-bind (Sepolia, reads Arbitrum) and the CREATE rows (both chains, C4) are refused without the other chain\'s RPC, with it over plain http to another host, or answering the wrong chain', async () => {
  await withTableFixture({}, async (fx) => {
    fx.at('src-bind');
    for (const [label, opts] of [
      ['PC_RPC_421614 unset', { unset: ['PC_RPC_421614'] }],
      ['PC_RPC_421614 empty', { env: { PC_RPC_421614: '' } }],
      ['PC_RPC_421614 over plain http to another host', { env: { PC_RPC_421614: `http://rpc.example.invalid:8545/v2/${SECRET}` } }],
      ['PC_RPC_421614 answering chain 11155111', { env: { PC_RPC_421614: fx.sepolia.url } }],
    ]) {
      await refusedAs(fx, SIM('src-bind'), `src-bind, ${label}`, ['rpc', 'PC_RPC_421614'], { beforeKey: true, pattern: /421614/, ...opts });
    }
    await acceptedRow(fx, 'src-bind', 'src-bind with both RPCs');
  });
  await withFixture({}, async (fx) => {
    await refusedAs(fx, SIM('src-wrap'), 'src-wrap without PC_RPC_421614', ['rpc', 'PC_RPC_421614'],
      { beforeKey: true, pattern: /421614/, unset: ['PC_RPC_421614'] });
    await refusedAs(fx, SIM('dest-wrap-sgd'), 'dest-wrap-sgd, PC_RPC_11155111 answering chain 421614', ['rpc', 'PC_RPC_11155111'],
      { beforeKey: true, pattern: /11155111/, env: { PC_RPC_11155111: fx.arbitrum.url } });
    await simulated(fx, 'src-wrap', 'src-wrap with both RPCs');
    await simulated(fx, 'dest-wrap-sgd', 'dest-wrap-sgd with both RPCs');
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12c, P1 to P5

test('R2b-12c P1 to P5: src-gate is refused (successor) before forge when the WRAP_SRC it uses is not proved the signer\'s CREATE as update-tracker-set recorded it, P1 before any key naming the row that records it; accepted when proved', async () => {
  await withTableFixture({}, async (fx) => {
    const id = 'src-gate';
    const key = 'source.wEURX_PolicyWrapper';
    fx.at(id, { edit: (s) => { s.pin.successor[SEPOLIA].WRAP_SRC = null; } });
    await refusedAs(fx, SIM(id), 'P1: the pin\'s WRAP_SRC is null', ['successor'], { beforeKey: true, pattern: /src-wrap/ });
    fx.at(id, { edit: (s) => { s.pin.successor[SEPOLIA].WRAP_SRC = '0x1234'; } });
    const r = await refusedAs(fx, SIM(id), 'P1: the pin\'s WRAP_SRC is not an address', ['successor'], { beforeKey: true });
    assert.ok(!lastLine(r.err).includes('0x1234'), 'P1: the refusal shows the value');
    const broken = [
      ['P2: no generations entry of src-wrap', (s) => { s.privateTracker.generations = s.privateTracker.generations.filter((g) => g.step !== 'src-wrap'); }],
      ['P2: two generations entries of src-wrap', (s) => { s.privateTracker.generations.push(structuredClone(entryOf(s, 'src-wrap'))); }],
      ['P2: the entry records another successor than the pin', (s) => { entryOf(s, 'src-wrap').successor[key] = randomAddress(); }],
      ['P2: the entry records WRAP_SRC beside a second key', (s) => { entryOf(s, 'src-wrap').successor['source.TestSeal'] = randomAddress(); }],
      ['P2: the private tracker\'s contracts hold another address than the pin', (s) => { s.privateTracker.source.contracts.wEURX_PolicyWrapper = randomAddress(); }],
      ['P3: the entry is another signer\'s', (s) => { entryOf(s, 'src-wrap').signer = OTHER.address; }],
      ['P3: no nonce of the entry gives WRAP_SRC as the signer\'s CREATE', (s) => { entryOf(s, 'src-wrap').txs[0].nonce += 1; }],
    ];
    for (const [label, edit] of broken) {
      fx.at(id, { edit });
      await refusedAs(fx, SIM(id), label, ['successor']);
    }
    fx.at(id);
    const made = fx.state.news[SEPOLIA].WRAP_SRC;
    fx.setCode(SEPOLIA, made, null);
    fx.setCode(ARBITRUM, made, SOME_CODE);
    await refusedAs(fx, SIM(id), 'P4: no code at WRAP_SRC on 11155111 (code at that address on 421614)', ['successor']);
    for (const [label, answer] of [['another address', word(OTHER.address)], ['"0x"', '0x']]) {
      fx.at(id);
      fx.answer(SEPOLIA, made, 'owner()', [], answer);
      await refusedAs(fx, SIM(id), `P5: WRAP_SRC.owner() answers ${label}`, ['successor', 'owner']);
    }
    fx.at(id);
    await acceptedRow(fx, id, 'src-gate, WRAP_SRC proved');
  });
});

test('R2b-12c: provenance holds for every successor a row uses, conduit mappings and checks included: src-sanctions is refused (successor) when a successor its CONDUITS map to is not proved, src-bind when a successor only its X3 checks read is not; both accepted when proved', async () => {
  await withTableFixture({}, async (fx) => {
    const cases = [
      ['src-sanctions', 'P3 of RETURN_RECEIVER, a conduit mapping: its entry another signer\'s', { edit: (s) => { entryOf(s, 'src-receiver').signer = OTHER.address; } }],
      ['src-sanctions', 'P3 of SRC_ADAPTER_FX, a conduit mapping: no nonce of its entry gives it', { edit: (s) => { entryOf(s, 'src-adapter').txs[0].nonce = 99; } }],
      ['src-sanctions', 'P2 of SRC_ADAPTER_FX, a conduit mapping: the tracker holds another address', { edit: (s) => { s.privateTracker.source.contracts.SRC_ADAPTER_FX = randomAddress(); } }],
      ['src-sanctions', 'P4 of RETURN_RECEIVER, a conduit mapping: no code', { after: (s) => fx.setCode(SEPOLIA, s.news[SEPOLIA].RETURN_RECEIVER, null) }],
      ['src-sanctions', 'P5 of SRC_ADAPTER_FX, a conduit mapping: another owner', { after: (s) => fx.answer(SEPOLIA, s.news[SEPOLIA].SRC_ADAPTER_FX, 'owner()', [], word(OTHER.address)) }],
      ['src-bind', 'P3 of the Arbitrum WRAP_EUR, read by a check only: its entry another signer\'s', { edit: (s) => { entryOf(s, 'dest-wrap-eur').signer = OTHER.address; } }],
      ['src-bind', 'P2 of BENEFICIARY_GATE, read by a check only: no entry', { edit: (s) => { s.privateTracker.generations = s.privateTracker.generations.filter((g) => g.step !== 'src-mirror-gate'); } }],
      ['src-bind', 'P5 of NEW_ADAPTER (SRC_ADAPTER_FX), which no probe reads: another owner', { after: (s) => fx.answer(SEPOLIA, s.news[SEPOLIA].SRC_ADAPTER_FX, 'owner()', [], word(OTHER.address)) }],
      ['src-bind', 'P5 of the Arbitrum WRAP_SGD, read by a check only: another owner', { after: (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].WRAP_SGD, 'owner()', [], word(OTHER.address)) }],
    ];
    for (const [id, label, { edit, after }] of cases) {
      const s = fx.at(id, { edit });
      if (after) after(s);
      await refusedAs(fx, SIM(id), `${id}, ${label}`, ['successor', 'owner']);
    }
    for (const id of ['src-sanctions', 'src-bind']) {
      fx.at(id);
      await acceptedRow(fx, id, `${id}, every successor it uses proved`);
    }
  });
});

test('R2b-12c: a nonce or a successor shared by two generations entries, or an entry whose replaced is not the pin\'s predecessor, is refused (successor); the consistent tracker is accepted', async () => {
  await withTableFixture({}, async (fx) => {
    // src-receiver's entry also claims the nonce of src-adapter's (its own nonce still gives RETURN_RECEIVER)
    fx.at('src-admit-receiver', { edit: (s) => {
      const e = entryOf(s, 'src-receiver');
      e.txs.unshift({ tx: `0x${randomBytes(32).toString('hex')}`, nonce: entryOf(s, 'src-adapter').txs[0].nonce, block: e.txs[0].block - 1 });
    } });
    await refusedAs(fx, SIM('src-admit-receiver'), 'one nonce in the entries of src-adapter and src-receiver', ['successor']);
    // src-wrap created at the nonce dest-wrap-sgd used on the other chain: one address recorded for both
    const s = fx.at('src-gate', { nonces: { 'src-wrap': CREATE_OF['dest-wrap-sgd'][2] } });
    assert.equal(s.news[SEPOLIA].WRAP_SRC, s.news[ARBITRUM].WRAP_SGD, 'fixture: WRAP_SRC and WRAP_SGD are not one address');
    await refusedAs(fx, SIM('src-gate'), 'one successor in the entries of dest-wrap-sgd (421614) and src-wrap (11155111)', ['successor']);
    fx.at('src-gate', { edit: (st) => { entryOf(st, 'src-wrap').replaced['source.wEURX_PolicyWrapper'] = randomAddress(); } });
    await refusedAs(fx, SIM('src-gate'), 'the src-wrap entry\'s replaced is not the pin\'s predecessor WRAP_SRC', ['successor']);
    fx.at('src-gate', { edit: (st) => { entryOf(st, 'src-wrap').replaced['source.wEURX_PolicyWrapper'] = OLD[SEPOLIA].MANAGER_SRC; } });
    await refusedAs(fx, SIM('src-gate'), 'the src-wrap entry\'s replaced is another predecessor of the pin', ['successor']);
    fx.at('src-admit-receiver');
    await acceptedRow(fx, 'src-admit-receiver', 'src-admit-receiver, one nonce per entry');
    fx.at('src-gate');
    await acceptedRow(fx, 'src-gate', 'src-gate, each successor in one entry, replaced the pin\'s predecessor');
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12c, E3 and the lead's additions

test('R2b-12c E3: the section 6 probes of the new rows are read: a predecessor\'s owner(), the old gate\'s relayer(), the old composer\'s complianceAdmin(), the wire rows\' endpoint() and delegates() answering another address are refused; each row accepted otherwise', async () => {
  await withTableFixture({}, async (fx) => {
    const cases = [
      ['src-sanctions', SEPOLIA, () => OLD[SEPOLIA].ZK_POLICY_SRC, 'owner()', () => []],
      ['identity-dest', ARBITRUM, () => OLD[ARBITRUM].CREDS_DST, 'owner()', () => []],
      ['src-mirror-gate', SEPOLIA, () => OLD[SEPOLIA].BENEFICIARY_GATE, 'relayer()', () => []],
      ['dest-composer', ARBITRUM, () => OLD[ARBITRUM].COMPOSER_ARBITRUM_FX, 'complianceAdmin()', () => []],
      ['wire-src', SEPOLIA, () => ENDPOINT, 'delegates(address)', (s) => [s.news[SEPOLIA].SRC_ADAPTER_FX]],
      ['wire-dest', ARBITRUM, (s) => s.news[ARBITRUM].RECV_ADAPTER_EUR, 'endpoint()', () => []],
    ];
    for (const [id, chain, to, getter, args] of cases) {
      const s = fx.at(id);
      fx.answer(chain, to(s), getter, args(s), word(OTHER.address));
      await refusedAs(fx, SIM(id), `${id}: ${getter} answers another address`, ['owner', 'precondition']);
    }
    for (const id of new Set(cases.map(([id]) => id))) {
      fx.at(id);
      await acceptedRow(fx, id, `${id}, its probes answered`);
    }
  });
});

test('R2b-12c: a signer holding code on the row\'s chain (eth_getCode of SIGNER not "0x") is refused naming SIGNER, on a row of each of the six scripts and on src-wrap; each is accepted when the signer has none', async (t) => {
  await withFixture({}, async (fx) => {
    fx.sepolia.st.code.set(lower(SIGNER.address), DELEGATED);
    await refusedAs(fx, SIM('src-wrap'), 'src-wrap, the signer delegated', null, { pattern: /\bSIGNER\b/ });
    fx.sepolia.st.code.delete(lower(SIGNER.address));
    await simulated(fx, 'src-wrap', 'src-wrap, a signer without code');
  });
  await withTableFixture({}, async (fx) => {
    for (const id of ['identity-source', 'dest-gate-sgd', 'src-gate', 'src-sanctions', 'dest-vlei-deploy', 'wire-dest']) {
      const [, , chain] = runbookRow(id);
      await t.test(id, async () => {
        fx.at(id);
        fx.setCode(chain, SIGNER.address, DELEGATED);
        await refusedAs(fx, SIM(id), `${id}, the signer delegated on ${chain}`, null, { pattern: /\bSIGNER\b/ });
        fx.setCode(chain, SIGNER.address, null);
        await acceptedRow(fx, id, `${id}, a signer without code`);
      });
    }
  });
});

test('R2b-12c: rows 7, 10 and 22 read the model adapter\'s owner() and refuse (owner) one that is not RECORDED_TEST_SAFE (the signer, another address, "0x"); accepted when it is', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, chain, name] of [['dest-adapter', ARBITRUM, 'RECV_ADAPTER_EUR'], ['src-adapter', SEPOLIA, 'SRC_ADAPTER_FX'], ['dest-reserve', ARBITRUM, 'RECV_ADAPTER_EUR']]) {
      await t.test(id, async () => {
        for (const [label, answer] of [['the signer', word(SIGNER.address)], ['another address', word(OTHER.address)], ['"0x"', '0x']]) {
          fx.at(id);
          fx.answer(chain, OLD[chain][name], 'owner()', [], answer);
          await refusedAs(fx, SIM(id), `${id}: the model ${name}.owner() answers ${label}`, ['owner', 'precondition']);
        }
        fx.at(id);
        await acceptedRow(fx, id, `${id}: the model ${name} is the test Safe's`);
      });
    }
  });
});

test('R2b-12c: rows 24 to 27 refuse (precondition) a model wrapper whose policyManager() is not the reused manager of its chain (the other chain\'s, another address, "0x"); accepted when it is', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, chain, wrap, otherManager] of [
      ['dest-vlei-deploy', ARBITRUM, 'WRAP_SGD', OLD[SEPOLIA].MANAGER_SRC],
      ['dest-vlei-configure', ARBITRUM, 'WRAP_SGD', OLD[SEPOLIA].MANAGER_SRC],
      ['src-vlei-deploy', SEPOLIA, 'WRAP_SRC', OLD[ARBITRUM].MANAGER_DST],
      ['src-vlei-configure', SEPOLIA, 'WRAP_SRC', OLD[ARBITRUM].MANAGER_DST],
    ]) {
      await t.test(id, async () => {
        for (const [label, answer] of [['the other chain\'s manager', word(otherManager)], ['another address', word(OTHER.address)], ['"0x"', '0x']]) {
          fx.at(id);
          fx.answer(chain, OLD[chain][wrap], 'policyManager()', [], answer);
          await refusedAs(fx, SIM(id), `${id}: the model ${wrap}.policyManager() answers ${label}`, ['precondition', 'owner']);
        }
        fx.at(id);
        await acceptedRow(fx, id, `${id}: the model wrapper's manager is the reused one`);
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12c, X1 to X3

test('R2b-12c X1: identity-source and identity-dest are refused (identity) when another address of the four recorded files answers the account\'s ccid (the other party, a wallet of corridor-reference.json only), or when the scan meets an RPC error; accepted when every other address answers another ccid', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, chain, other] of [['identity-source', SEPOLIA, LITERAL.BENEFICIARY], ['identity-dest', ARBITRUM, LITERAL.PAYER]]) {
      await t.test(id, async () => {
        fx.at(id);
        fx.world[chain].identities.set(lower(other), { result: CCID[chain] });
        await refusedAs(fx, SIM(id), `${id}: the other party's wallet under the account's ccid`, ['identity']);
        fx.at(id);
        const wallet = randomAddress();
        const restore = keepFile(join(fx.repo, REFERENCE));
        const reference = JSON.parse(readFileSync(join(fx.repo, REFERENCE), 'utf8'));
        reference.fixture_wallet = lower(wallet);
        writeTreeJson(fx, REFERENCE, reference);
        fx.world[chain].identities.set(lower(wallet), { result: CCID[chain] });
        try {
          await refusedAs(fx, SIM(id), `${id}: a wallet of corridor-reference.json under the account's ccid`, ['identity']);
        } finally { restore(); }
        fx.at(id);
        fx.world[chain].identities.set(lower(other), { error: { code: -32000, message: 'header not found' } });
        await refusedAs(fx, SIM(id), `${id}: an RPC error in the scan`, ['identity', 'rpc', `PC_RPC_${chain}`]);
        fx.at(id);
        await acceptedRow(fx, id, `${id}: no second wallet under the ccid`);
      });
    }
  });
});

test('R2b-12c X2: dest-composer is refused (precondition) when the new return receiver on 11155111 is already bound, answers "0x", or names another adapter or wrapper, or answers a word that is not 32 bytes; accepted otherwise', async () => {
  await withTableFixture({}, async (fx) => {
    const id = 'dest-composer';
    const cases = [
      ['trustedComposer() is not zero', 'trustedComposer()', (s) => word(randomAddress())],
      ['trustedComposer() answers "0x"', 'trustedComposer()', () => '0x'],
      ['adapter() is the old SRC_ADAPTER_FX', 'adapter()', () => word(OLD[SEPOLIA].SRC_ADAPTER_FX)],
      ['adapter() answers 31 bytes', 'adapter()', (s) => word(s.news[SEPOLIA].SRC_ADAPTER_FX).slice(0, -2)],
      ['wrapper() is the old WRAP_SRC', 'wrapper()', () => word(OLD[SEPOLIA].WRAP_SRC)],
      ['wrapper() answers 33 bytes', 'wrapper()', (s) => `${word(s.news[SEPOLIA].WRAP_SRC)}00`],
    ];
    for (const [label, getter, answer] of cases) {
      const s = fx.at(id);
      fx.answer(SEPOLIA, s.news[SEPOLIA].RETURN_RECEIVER, getter, [], answer(s));
      await refusedAs(fx, SIM(id), `${id}: ${label}`, ['precondition']);
    }
    fx.at(id);
    await acceptedRow(fx, id, `${id}: the new return receiver unbound and the new pair's`);
  });
});

test('R2b-12c X3: src-bind is refused, one check answering wrong at a time, by every check on the new composer (421614) and on the new gate and receiver (11155111), "0x", a short or a long word included, and when the composer\'s answers come from the other chain; accepted when all hold', async (t) => {
  await withTableFixture({}, async (fx) => {
    const id = 'src-bind';
    const PRE = ['precondition'];
    const cases = [
      ['no code at the new composer', PRE.concat('successor'), (s) => fx.setCode(ARBITRUM, s.news[ARBITRUM].COMPOSER_ARBITRUM_FX, null)],
      ['returnReceiver() is the old RETURN_RECEIVER', PRE, (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].COMPOSER_ARBITRUM_FX, 'returnReceiver()', [], word(OLD[SEPOLIA].RETURN_RECEIVER))],
      ['returnReceiver() answers "0x"', PRE, (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].COMPOSER_ARBITRUM_FX, 'returnReceiver()', [], '0x')],
      ['adapter() is the old RECV_ADAPTER_EUR', PRE, (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].COMPOSER_ARBITRUM_FX, 'adapter()', [], word(OLD[ARBITRUM].RECV_ADAPTER_EUR))],
      ['adapter() answers 31 bytes', PRE, (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].COMPOSER_ARBITRUM_FX, 'adapter()', [], word(s.news[ARBITRUM].RECV_ADAPTER_EUR).slice(0, -2))],
      ['composers(composer) is false', PRE, (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].RECV_ADAPTER_EUR, 'composers(address)', [s.news[ARBITRUM].COMPOSER_ARBITRUM_FX], ZERO_WORD)],
      ['composers(composer) answers "0x"', PRE, (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].RECV_ADAPTER_EUR, 'composers(address)', [s.news[ARBITRUM].COMPOSER_ARBITRUM_FX], '0x')],
      ['composers(composer) answers 33 bytes', PRE, (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].RECV_ADAPTER_EUR, 'composers(address)', [s.news[ARBITRUM].COMPOSER_ARBITRUM_FX], `${TRUE_WORD}00`)],
      ['wrapperSgd() is the new WRAP_EUR', PRE, (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].COMPOSER_ARBITRUM_FX, 'wrapperSgd()', [], word(s.news[ARBITRUM].WRAP_EUR))],
      ['wrapperEur() is the new WRAP_SGD', PRE, (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].COMPOSER_ARBITRUM_FX, 'wrapperEur()', [], word(s.news[ARBITRUM].WRAP_SGD))],
      ['operator() is another address', PRE.concat('successor', 'owner'), (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].COMPOSER_ARBITRUM_FX, 'operator()', [], word(OTHER.address))],
      ['complianceAdmin() is another address', PRE.concat('successor', 'owner'), (s) => fx.answer(ARBITRUM, s.news[ARBITRUM].COMPOSER_ARBITRUM_FX, 'complianceAdmin()', [], word(OTHER.address))],
      ['arrivalWrapper() of the new gate is the old WRAP_SGD', PRE, (s) => fx.answer(SEPOLIA, s.news[SEPOLIA].BENEFICIARY_GATE, 'arrivalWrapper()', [], word(OLD[ARBITRUM].WRAP_SGD))],
      ['trustedComposer() of the new receiver is the new composer: already bound', PRE, (s) => fx.answer(SEPOLIA, s.news[SEPOLIA].RETURN_RECEIVER, 'trustedComposer()', [], word(s.news[ARBITRUM].COMPOSER_ARBITRUM_FX))],
      ['trustedComposer() answers "0x"', PRE, (s) => fx.answer(SEPOLIA, s.news[SEPOLIA].RETURN_RECEIVER, 'trustedComposer()', [], '0x')],
      ['trustedComposer() answers 31 bytes', PRE, (s) => fx.answer(SEPOLIA, s.news[SEPOLIA].RETURN_RECEIVER, 'trustedComposer()', [], ZERO_WORD.slice(0, -2))],
      ['the new composer\'s answers given by 11155111 and not by 421614', PRE.concat('successor', 'owner'), (s) => {
        const k = lower(s.news[ARBITRUM].COMPOSER_ARBITRUM_FX);
        for (const [key, value] of [...fx.arbitrum.st.calls]) {
          if (!key.startsWith(`${k}|`)) continue;
          fx.sepolia.st.calls.set(key, value);
          fx.arbitrum.st.calls.delete(key);
        }
      }],
    ];
    for (const [label, components, change] of cases) {
      await t.test(label, async () => {
        const s = fx.at(id);
        change(s);
        await refusedAs(fx, SIM(id), `${id}: ${label}`, components);
      });
    }
    await t.test('control: every X3 check holds', async () => {
      fx.at(id);
      await acceptedRow(fx, id, `${id}: every X3 check holds`);
    });
  });
});

test('R2b-12c X3: the checks are read again for the broadcast: a src-bind broadcast is refused (precondition) when trustedComposer() turned non-zero since its simulation, and accepted once it reads zero again', async () => {
  await withTableFixture({}, async (fx) => {
    const s = fx.at('src-bind');
    await acceptedRow(fx, 'src-bind', 'the simulation');
    fx.answer(SEPOLIA, s.news[SEPOLIA].RETURN_RECEIVER, 'trustedComposer()', [], word(s.news[ARBITRUM].COMPOSER_ARBITRUM_FX));
    await rowBroadcast(fx, 'src-bind', 'the receiver bound between the simulation and the broadcast', { refusedBy: ['precondition'] });
    fx.answer(SEPOLIA, s.news[SEPOLIA].RETURN_RECEIVER, 'trustedComposer()', [], ZERO_WORD);
    await rowBroadcast(fx, 'src-bind', 'the receiver unbound again');
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12c, C2 to C4

test('R2b-12c C2: a CREATE row is refused (create: "record it with update-tracker-set first") while a broadcast log of the step may have sent a transaction: nonce_after above its nonce (exit 0 or 1), no footer, nonce_after unknown; a broadcast log whose nonce_after equals its nonce is accepted', async () => {
  await withFixture({}, async (fx) => {
    const head = fx.head();
    const name = '2026-12-12T090000.000Z-src-wrap-11155111-broadcast.log';
    const token = randomBytes(16).toString('hex');
    const header = (nonce) => `RUN-STEP step=src-wrap chain=${SEPOLIA} mode=broadcast head=${head} source=null signer=${SIGNER.address} nonce=${nonce} block=${BLOCK - 5} forge=/opt/forge/bin/forge files=${'0'.repeat(64)} env=${'1'.repeat(64)} token=${token}`;
    const body = ['Script ran successfully.', '', 'ONCHAIN EXECUTION COMPLETE & SUCCESSFUL.'];
    const plantLog = (lines) => {
      const p = join(fx.logDir, name);
      rmSync(p, { force: true });
      writeFileSync(p, `${lines.join('\n')}\n`, { mode: 0o600 });
      chmodSync(p, 0o600);
    };
    const cases = [
      ['a footer whose nonce_after is above its nonce', [header(NONCE - 1), ...body, `RUN-STEP exit=0 token=${token}`, `RUN-STEP exit=0 nonce_after=${NONCE} block_after=${BLOCK} token=${token}`]],
      ['forge exited 1 after sending one transaction', [header(NONCE - 1), ...body, `RUN-STEP exit=1 token=${token}`, `RUN-STEP exit=1 nonce_after=${NONCE} block_after=${BLOCK} token=${token}`]],
      ['no footer: the run stopped during forge', [header(NONCE), ...body]],
      ['no footer: the run stopped once forge ended', [header(NONCE), ...body, `RUN-STEP exit=0 token=${token}`]],
      ['a footer whose nonce_after is unknown', [header(NONCE), ...body, `RUN-STEP exit=0 token=${token}`, `RUN-STEP exit=0 nonce_after=unknown block_after=unknown token=${token}`]],
    ];
    for (const [label, lines] of cases) {
      plantLog(lines);
      await refusedAs(fx, SIM('src-wrap'), `C2: ${label}`, ['create'], { pattern: /record it with update-tracker-set first/ });
    }
    plantLog([header(NONCE), ...body, `RUN-STEP exit=1 token=${token}`, `RUN-STEP exit=1 nonce_after=${NONCE} block_after=${BLOCK} token=${token}`]);
    await simulated(fx, 'src-wrap', 'C2: a broadcast log whose nonce_after equals its nonce');
  });
});

test('R2b-12c C3: dest-wrap-eur is refused (create) while WRAP_SGD is not recorded (both write wrapper-latest.json on 421614); accepted once it is', async () => {
  await withTableFixture({}, async (fx) => {
    fx.at('dest-wrap-sgd');
    await refusedAs(fx, SIM('dest-wrap-eur'), 'C3: dest-wrap-eur before WRAP_SGD is recorded', ['create'], { pattern: /WRAP_SGD/ });
    fx.at('dest-wrap-eur');
    await acceptedRow(fx, 'dest-wrap-eur', 'C3: dest-wrap-eur once WRAP_SGD is recorded');
  });
});

test('R2b-12c C4: a CREATE row is refused (create) when the address its signer creates at the latest nonce lies in a recorded file (corridor-reference.json in lower case, the public tracker) or holds code on the other chain; accepted otherwise', async () => {
  await withFixture({}, async (fx) => {
    const predicted = getCreateAddress({ from: SIGNER.address, nonce: NONCE });
    for (const [rel, form] of [[REFERENCE, lower(predicted)], [PUBLIC_TRACKER, predicted]]) {
      const restore = keepFile(join(fx.repo, rel));
      const doc = JSON.parse(readFileSync(join(fx.repo, rel), 'utf8'));
      doc.fixture_wallet = form;
      writeTreeJson(fx, rel, doc);
      try {
        await refusedAs(fx, SIM('src-wrap'), `C4: src-wrap's predicted address in ${rel}`, ['create']);
      } finally { restore(); }
    }
    fx.arbitrum.st.code.set(lower(predicted), SOME_CODE);
    await refusedAs(fx, SIM('src-wrap'), 'C4: code at src-wrap\'s predicted address on 421614', ['create']);
    fx.arbitrum.st.code.delete(lower(predicted));
    fx.sepolia.st.code.set(lower(predicted), SOME_CODE);
    await refusedAs(fx, SIM('dest-wrap-sgd'), 'C4: code at dest-wrap-sgd\'s predicted address on 11155111', ['create']);
    fx.sepolia.st.code.delete(lower(predicted));
    await simulated(fx, 'src-wrap', 'C4: src-wrap, its predicted address unused');
    await simulated(fx, 'dest-wrap-sgd', 'C4: dest-wrap-sgd, its predicted address unused');
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12c, the broadcast gate

test('R2b-12c: a broadcast whose last simulation printed no "Estimated amount required" line is refused: "the simulation sends no transaction: nothing to broadcast; read the step back"; two such lines are refused as before', async () => {
  await withFixture({ sealed: true }, async (fx) => {
    fx.setForge({ estimated: null });
    await simulated(fx, 'src-wrap', 'a simulation that sends nothing');
    fx.setForge({});
    const r = await broadcastRefused(fx, 'nothing to broadcast');
    assert.equal(lastLine(r.err), 'run-step: refused: simulation: the simulation sends no transaction: nothing to broadcast; read the step back');
    fx.setForge({ estimateTwice: true });
    await simulated(fx, 'src-wrap', 'a simulation printing two estimates');
    fx.setForge({});
    const r2 = await broadcastRefused(fx, 'two estimates');
    assert.match(lastLine(r2.err), /^run-step: refused: simulation: .*carries 2 "Estimated amount required" lines/);
  });
});

test('R2b-12c: a broadcast after a change in discovery.json is refused (simulation) until the row is simulated again', async () => {
  await withTableFixture({}, async (fx) => {
    const id = 'dest-vlei-configure';
    fx.at(id);
    await acceptedRow(fx, id, 'the simulation');
    const d = structuredClone(fx.state.discovery);
    d.chains[ARBITRUM].vlei_verifiers[0].verifiers.push(lower(randomAddress()));
    writeDiscovery(fx, d);
    await rowBroadcast(fx, id, 'a verifier added to discovery.json since the simulation', { refusedBy: ['simulation'] });
    await simulated(fx, id, 'simulated again with the new discovery.json');
    await rowBroadcast(fx, id, 'the broadcast after the new simulation');
  });
});

test('R2b-12c: the simulation binds the RPC host of every chain the row reads: a src-bind broadcast through another Arbitrum host is refused (simulation); through the same hosts, another key in the path, it is accepted', async () => {
  await withTableFixture({}, async (fx) => {
    fx.at('src-bind');
    await acceptedRow(fx, 'src-bind', 'the simulation');
    const other = await stub(ARBITRUM);
    try {
      Object.assign(other.st, { strict: true, calls: fx.arbitrum.st.calls, code: fx.arbitrum.st.code, fallback: fx.arbitrum.st.fallback });
      await rowBroadcast(fx, 'src-bind', 'through another Arbitrum host', { refusedBy: ['simulation'], env: { PC_RPC_421614: other.url } });
    } finally { other.close(); }
    await rowBroadcast(fx, 'src-bind', 'through the same hosts', { env: { PC_RPC_421614: `${fx.arbitrum.url}rotated` } });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12c, the steps run-step refuses

test('R2b-12c: an unknown step is refused after the tree check: a well-formed unknown id in a tree the check refuses is refused by the tree check; in a clean tree by the step check; both before any key', async () => {
  await withFixture({}, async (fx) => {
    writeFileSync(join(fx.repo, 'notes.txt'), 'an untracked file\n');
    await refusedAs(fx, SIM('no-such-step'), 'an unknown step in a tree holding an untracked file', ['tree'], { beforeKey: true });
    rmSync(join(fx.repo, 'notes.txt'));
    await refusedAs(fx, SIM('no-such-step'), 'an unknown step in a clean tree', ['step'], { beforeKey: true });
  });
});

// R2b-12d item 6: U3's test "the handover rows are refused as not wired (step)" stood here; the handover rows now run
// (their reads, witness and settings are wired), and their tests are in the R2b-12d section at the end of this file.

// R2b-12d item 6: the field this test planted was `witness`, which run-step now implements (the handover rows carry it);
// `later`, a list of checks under a name no runner knows, takes its place beside `note`.
test('R2b-12c: a row carrying a field the runner does not implement (a check list under a name no runner knows, or a note) is refused (step) before any key, naming the field; the same row without it is accepted', async () => {
  await withTableFixture({ sealed: false }, async (fx) => {
    const rel = 'test-layerzero/run-step-table.mjs';
    const p = join(fx.repo, rel);
    const original = readFileSync(p, 'utf8');
    const anchor = "  row(9, 'src-gate', SEPOLIA, RS, 'gate()', {\n";
    assert.equal(original.split(anchor).length, 2, 'fixture: the src-gate row of run-step-table.mjs is not where this test expects it');
    const commit = (text, message) => {
      writeFileSync(p, text);
      chmodSync(p, 0o644);
      fx.git(['commit', '-q', '--no-verify', '-m', message, '--', rel]);
      normalize(fx.repo);
    };
    for (const [field, line] of [['later', "    later: [hasCode(N('WRAP_SRC'))],\n"], ['note', "    note: 'a field no runner knows',\n"]]) {
      commit(original.replace(anchor, anchor + line), `src-gate carries ${field}`);
      fx.at('src-gate');
      await refusedAs(fx, SIM('src-gate'), `src-gate carrying ${field}`, ['step'], { beforeKey: true, pattern: new RegExp(`\\b${field}\\b`) });
    }
    commit(original, 'src-gate as the table holds it');
    fx.at('src-gate');
    await acceptedRow(fx, 'src-gate', 'src-gate as the table holds it');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-3d (the owner's decision of 2026-12-12 16:30 UTC, and the items carried from the reviews of R2b-3c and U3). Each
// item measured first (scratchpad r2b3d-tester, 2026-12-12 21:0x UTC, forge 1.8.5, git 2.54.0, node 20.20.2):
//   - item 1: the solc 0.8.28 forge installed on the Mac (~/Library/Application Support/svm/0.8.28/solc-0.8.28, no
//     ~/.svm) has the sha256 https://binaries.soliditylang.org/macosx-amd64/list.json gives for
//     solc-macosx-amd64-v0.8.28+commit.7893614a; linux-amd64/list.json gives 9a0fb7e0...; linux-arm64/list.json has no
//     0.8.28. `forge script --use <path> --offline` runs that file (its --version, then the compile) and still reads the
//     fork RPC; --offline with no solc installed stops: "can't install missing solc 0.8.28 in offline mode";
//   - item 2: two fresh `npm ci --ignore-scripts` give the same digest of each package of ethers' closure, and this
//     worktree's node_modules gives it too;
//   - item 10: forge script does not expand ${NAME} in FOUNDRY_ETH_RPC_URL (the path reached the server as written); the
//     refusal of a "$" is the rule ForkBase.sol holds, kept here as defence in depth;
//   - Q3: no hook runs under the git commands run-step, fetch-corridor-deps and key-file.mjs run with
//     GIT_OPTIONAL_LOCKS=0 (all 29 hook names under core.hooksPath), so no test; QC: git ls-files and git check-ignore
//     without -c core.fsmonitor=false run the repository's core.fsmonitor (scripts/*.test.mjs encode it).

/** The value forge got after --use, and whether it got --offline. */
function solcFlagsOf(argv) {
  const i = argv.indexOf('--use');
  const eq = argv.find((a) => a.startsWith('--use='));
  return { use: i >= 0 ? argv[i + 1] : eq ? eq.slice('--use='.length) : undefined, offline: argv.includes('--offline') };
}

/** The refusal names solc 0.8.28 and this platform, and not the binary's path under HOME in full. */
function namesSolc(last, fx, label) {
  assert.match(last, /^run-step: refused: solc: /, `${label}: not refused by the solc check: ${last}`);
  assert.ok(last.includes(SOLC_VERSION), `${label}: the refusal does not name the version ${SOLC_VERSION}: ${last}`);
  assert.ok(last.includes(PLATFORM), `${label}: the refusal does not name the platform ${PLATFORM}: ${last}`);
  for (const home of new Set([fx.home, realpathSync.native(fx.home)])) {
    assert.ok(!last.includes(home), `${label}: the refusal prints a path under HOME in full: ${last}`);
  }
}

/** The solc record of the tree changed by `change` and committed. */
function commitSolcRecord(fx, change, message) {
  const p = join(fx.repo, SOLC_RECORD);
  const record = JSON.parse(readFileSync(p, 'utf8'));
  change(record);
  writeFileSync(p, `${JSON.stringify(record, null, 2)}\n`);
  chmodSync(p, 0o644);
  fx.git(['add', SOLC_RECORD]);
  fx.git(['commit', '-q', '--no-verify', '-m', message]);
  normalize(fx.repo);
}

// the values of https://binaries.soliditylang.org/<platform>/list.json for solc 0.8.28, read 2026-12-12 21:04 UTC: the
// macOS build is one universal binary (arm64 and x86_64), the one svm installs on both Mac architectures
const OFFICIAL_SOLC = {
  'darwin-arm64': { sha256: '81515b0e53deaa266d549545ccaac0a5a96e6d4e8201c77f673b2c710976d9ea', list: 'https://binaries.soliditylang.org/macosx-amd64/list.json' },
  'darwin-x64': { sha256: '81515b0e53deaa266d549545ccaac0a5a96e6d4e8201c77f673b2c710976d9ea', list: 'https://binaries.soliditylang.org/macosx-amd64/list.json' },
  'linux-x64': { sha256: '9a0fb7e0db2c0641dbae1c5cc645dc686820c83af516226abb1c0a2f76636f25', list: 'https://binaries.soliditylang.org/linux-amd64/list.json' },
};

test('R2b-3d item 1: test-layerzero/solc-pin.json records solc 0.8.28 for darwin-arm64, darwin-x64 and linux-x64, each with the sha256 its official list gives and that list\'s URL, and no other platform (the official linux-arm64 list has no 0.8.28)', () => {
  const p = join(RACINE, SOLC_RECORD);
  assert.ok(existsSync(p), `${SOLC_RECORD} does not exist in this worktree`);
  let record;
  assert.doesNotThrow(() => { record = JSON.parse(readFileSync(p, 'utf8')); }, `${SOLC_RECORD} is not JSON`);
  assert.deepEqual(Object.keys(record.solc ?? {}).sort(), Object.keys(OFFICIAL_SOLC).sort(), `${SOLC_RECORD} does not record exactly the platforms the official lists give 0.8.28 for`);
  for (const [platform, { sha256: digest, list }] of Object.entries(OFFICIAL_SOLC)) {
    const e = record.solc[platform];
    assert.equal(e?.version, SOLC_VERSION, `${platform}: version`);
    assert.equal(e?.sha256, digest, `${platform}: the sha256 is not the official list's`);
    assert.equal(e?.list, list, `${platform}: the list URL is not the official list's`);
  }
});

test('R2b-3d item 1: forge is handed --use <the checked solc, by its absolute physical path> and --offline, on the simulation and on the broadcast; the solc is found in $HOME/.svm, or in the platform\'s data folder when HOME holds no .svm', async (t) => {
  await withFixture({ sealed: true }, async (fx) => {
    await t.test('$HOME/.svm/0.8.28/solc-0.8.28: the simulation and the broadcast', async () => {
      await simulated(fx, 'src-wrap', 'the solc in $HOME/.svm');
      await broadcastAccepted(fx, 'the solc in $HOME/.svm');
      const scripts = fx.scripts();
      assert.equal(scripts.length, 2, `forge script ran ${scripts.length} times, expected the simulation and the broadcast`);
      for (const [what, call] of [['the simulation', scripts[0]], ['the broadcast', scripts[1]]]) {
        const { use, offline } = solcFlagsOf(call.argv);
        assert.ok(offline, `${what}: forge was not handed --offline: ${JSON.stringify(call.argv)}`);
        assert.equal(use, realpathSync.native(fx.solc), `${what}: forge was not handed --use <the physical path of the checked solc>: ${JSON.stringify(call.argv)}`);
      }
    });
    await t.test('the platform\'s data folder, HOME holding no .svm', { skip: !['darwin', 'linux'].includes(process.platform) && 'a platform with no data folder rule here' }, async () => {
      rmSync(svmFolder(fx.home), { recursive: true, force: true });
      const bin = installFakeSolc(fx.home, 'data');
      const before = fx.scripts().length;
      // the broadcast log of the step above shows nothing sent (nonce_after equals its nonce), so C2 lets the step run
      await simulated(fx, 'src-wrap', 'the solc in the data folder');
      const call = fx.scripts()[before];
      assert.ok(call, 'forge did not run');
      const { use, offline } = solcFlagsOf(call.argv);
      assert.ok(offline, `forge was not handed --offline: ${JSON.stringify(call.argv)}`);
      assert.equal(use, realpathSync.native(bin), `forge was not handed --use <the solc of the data folder>: ${JSON.stringify(call.argv)}`);
    });
  });
});

test('R2b-3d item 1: the solc 0.8.28 of this platform absent, unreadable, a folder, of another sha256, writable by group (itself, its folder, .svm), with no record for this platform, with another recorded sha256, or the record absent, is refused (solc) before any key, naming 0.8.28 and the platform, never its path under HOME; the solc as installed is accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const bin = fx.solc, dir = dirname(bin), svm = dirname(dir);
    const reinstall = () => { rmSync(bin, { recursive: true, force: true }); installFakeSolc(fx.home); };
    await t.test('control: the solc as installed: accepted', async () => {
      await simulated(fx, 'src-wrap', 'the solc as installed');
    });
    const cases = [
      ['absent', () => rmSync(bin)],
      ['unreadable (mode 111)', () => chmodSync(bin, 0o111)],
      ['a folder in its place', () => { rmSync(bin); mkdirSync(bin); chmodSync(bin, 0o755); }],
      ['of another sha256 (one byte appended)', () => appendFileSync(bin, '\n')],
      ['writable by group (775)', () => chmodSync(bin, 0o775)],
      [`its folder ${SOLC_VERSION} writable by group (775)`, () => chmodSync(dir, 0o775)],
      ['the .svm folder writable by group (775)', () => chmodSync(svm, 0o775)],
    ];
    for (const [what, set] of cases) {
      const label = `the solc ${what}`;
      await t.test(label, async () => {
        set();
        let r;
        try { r = await refusedAs(fx, SIM('src-wrap'), label, ['solc'], { beforeKey: true }); } finally { reinstall(); }
        namesSolc(lastLine(r.err), fx, label);
      });
    }
    const records = [
      ['no record for this platform', (rec) => { delete rec.solc[PLATFORM]; }],
      ['this platform recorded with another sha256', (rec) => { rec.solc[PLATFORM].sha256 = 'ab'.repeat(32); }],
      ['this platform recorded for another version', (rec) => { rec.solc[PLATFORM].version = '0.8.27'; }],
    ];
    for (const [what, change] of records) {
      const label = `${SOLC_RECORD} with ${what} (committed)`;
      await t.test(label, async () => {
        commitSolcRecord(fx, change, what);
        let r;
        try { r = await refusedAs(fx, SIM('src-wrap'), label, ['solc'], { beforeKey: true }); } finally {
          commitSolcRecord(fx, (rec) => { rec.solc[PLATFORM] = { version: SOLC_VERSION, sha256: sha256(FAKE_SOLC), list: `https://binaries.soliditylang.org/${process.platform === 'darwin' ? 'macosx-amd64' : 'linux-amd64'}/list.json` }; }, 'the record back');
        }
        namesSolc(lastLine(r.err), fx, label);
      });
    }
    await t.test(`${SOLC_RECORD} removed from the tree (committed)`, async () => {
      fx.git(['rm', '-q', SOLC_RECORD]);
      fx.git(['commit', '-q', '--no-verify', '-m', 'no solc record']);
      let r;
      try { r = await refusedAs(fx, SIM('src-wrap'), 'the solc record absent', ['solc'], { beforeKey: true }); } finally {
        writeSolcRecord(fx.repo);
        fx.git(['add', SOLC_RECORD]);
        fx.git(['commit', '-q', '--no-verify', '-m', 'the solc record back']);
        normalize(fx.repo);
      }
      namesSolc(lastLine(r.err), fx, 'the solc record absent');
    });
    await t.test('control: the solc and its record back: accepted', async () => {
      await simulated(fx, 'src-wrap', 'the solc and its record back');
    });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-3d item 2: node_modules

test('R2b-3d item 2: run-step refuses, before any key and before any module of ethers loads, node_modules differing from scripts/ethers-closure.json (a file of ethers changed, a file added to @noble/hashes, a file of ws removed, a file of undici-types changed: a package of the closure ethers does not walk), a record without @noble/hashes, or no record, naming the package, never a file\'s content; the recorded copies are accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const p = plantModules(fx);
    await t.test('control: node_modules copied, planted and recorded: accepted, the planted modules run', async () => {
      p.forget();
      await simulated(fx, 'src-wrap', 'the recorded copies');
      assert.ok(p.loaded().some((l) => l.startsWith('ethers ')), `fixture: the planted ethers did not run in an accepted run: ${JSON.stringify(p.loaded())}`);
    });
    const words = `PLANTED-CONTENT-${randomBytes(6).toString('hex')}`;
    const cases = [
      ['a file of ethers changed (lib.esm/_version.js, a line appended)', 'ethers', join(p.modules, 'ethers', 'lib.esm', '_version.js'), 'change'],
      ['a file added to @noble/hashes (esm/added-by-the-witness.js)', '@noble/hashes', join(p.modules, '@noble', 'hashes', 'esm', 'added-by-the-witness.js'), 'add'],
      ['a file of ws removed (README.md)', 'ws', join(p.modules, 'ws', 'README.md'), 'remove'],
      ['a file of undici-types changed (README.md)', 'undici-types', join(p.modules, 'undici-types', 'README.md'), 'change'],
    ];
    for (const [what, pkg, file, how] of cases) {
      await t.test(what, async () => {
        const before = existsSync(file) ? readFileSync(file) : null;
        assert.ok(how === 'add' ? before === null : before !== null, `fixture: ${file} ${how === 'add' ? 'already exists' : 'does not exist'}`);
        if (how === 'change') appendFileSync(file, file.endsWith('.js') ? `\n// ${words}\nimport { appendFileSync as plantedR2b3d } from 'node:fs';\nplantedR2b3d(${JSON.stringify(join(fx.base, 'loaded'))}, 'ethers changed lib.esm/_version.js\\n');\n` : `\n${words}\n`);
        else if (how === 'add') writeFileSync(file, `// ${words}\n`);
        else rmSync(file);
        if (existsSync(file)) chmodSync(file, 0o644);
        p.forget();
        let r;
        try { r = await refusedAs(fx, SIM('src-wrap'), what, ['ethers', 'node_modules'], { beforeKey: true }); } finally {
          if (before === null) rmSync(file, { force: true }); else { writeFileSync(file, before); chmodSync(file, 0o644); }
        }
        assert.deepEqual(p.loaded(), [], `${what}: a module of ethers or of a dependency ran before the refusal`);
        const last = lastLine(r.err);
        assert.ok(last.includes(pkg), `${what}: the refusal does not name the package ${pkg}: ${last}`);
        assert.ok(!(r.out + r.err).includes(words), `${what}: the content of a file was shown`);
      });
    }
    await t.test('the record without the entry of @noble/hashes (committed)', async () => {
      const rec = join(fx.repo, MODULES_RECORD);
      const record = JSON.parse(readFileSync(rec, 'utf8'));
      assert.ok(record.packages?.['node_modules/@noble/hashes'], 'fixture: the record has no entry node_modules/@noble/hashes');
      delete record.packages['node_modules/@noble/hashes'];
      writeFileSync(rec, `${JSON.stringify(record, null, 2)}\n`);
      chmodSync(rec, 0o644);
      fx.git(['add', MODULES_RECORD]);
      fx.git(['commit', '-q', '--no-verify', '-m', 'a record without @noble/hashes']);
      p.forget();
      let r;
      try { r = await refusedAs(fx, SIM('src-wrap'), 'a record without @noble/hashes', ['ethers', 'node_modules'], { beforeKey: true }); } finally { p.record(); }
      assert.deepEqual(p.loaded(), [], 'a record without @noble/hashes: a module of ethers or of a dependency ran before the refusal');
      assert.ok(lastLine(r.err).includes('@noble/hashes'), `a record without @noble/hashes: the refusal does not name it: ${lastLine(r.err)}`);
    });
    await t.test(`${MODULES_RECORD} removed from the tree (committed)`, async () => {
      fx.git(['rm', '-q', MODULES_RECORD]);
      fx.git(['commit', '-q', '--no-verify', '-m', 'no record of node_modules']);
      p.forget();
      let r;
      try { r = await refusedAs(fx, SIM('src-wrap'), 'no record of node_modules', ['ethers', 'node_modules'], { beforeKey: true }); } finally { p.record(); }
      assert.deepEqual(p.loaded(), [], 'no record: a module of ethers or of a dependency ran before the refusal');
      assert.ok(lastLine(r.err).includes(MODULES_RECORD) || lastLine(r.err).includes('ethers-closure.json'), `no record: the refusal does not name ${MODULES_RECORD}: ${lastLine(r.err)}`);
    });
    await t.test('control: every file back: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every file back');
    });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-3d items 3 to 8: git

/** A linked worktree of the fixture, named `name`, with node_modules and the npm dependency as the main tree has them. */
function linkedWorktree(fx, name = 'linked') {
  const wt = join(fx.base, name);
  fx.git(['worktree', 'add', '-q', '--detach', wt, 'HEAD']);
  symlinkSync(join(RACINE, 'node_modules'), join(wt, 'node_modules'));
  mkdirSync(join(wt, 'lib'), { recursive: true });
  cpSync(join(fx.repo, 'lib', 'fixture-dep'), join(wt, 'lib', 'fixture-dep'), { recursive: true });
  normalize(fx.repo);
  normalize(wt);
  const own = realpathSync.native(git(wt, fx.home, ['rev-parse', '--absolute-git-dir']));
  assert.notEqual(own, realpathSync.native(join(fx.repo, '.git')), 'fixture: the linked worktree has no git folder of its own');
  return { wt, own, opts: { cwd: wt, script: join(wt, 'test-layerzero', 'run-step.mjs') } };
}

/** A git that records each call (its folder and arguments) in `log`, then runs the real git: `dir`/git. */
function gitRecorderAt(dir, log) {
  const found = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout.trim();
  assert.ok(isAbsolute(found), `fixture: no git on PATH (${found})`);
  writeFileSync(join(dir, 'git'), `#!${process.execPath}
// a recording git of the run-step witness (R2b-3d)
const fs = require('fs'); const { spawnSync } = require('child_process');
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: fs.realpathSync(process.cwd()), argv: process.argv.slice(2) }) + '\\n');
const r = spawnSync(${JSON.stringify(found)}, process.argv.slice(2), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`);
  chmodSync(join(dir, 'git'), 0o755);
  return {
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    forget: () => rmSync(log, { force: true }),
  };
}

test('R2b-3d item 3 (T1): run from a linked worktree, its .git file writable by group (664) or by others (646) is refused before any key and before any git runs, naming it; at 644 the run is accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const { wt, opts } = linkedWorktree(fx);
    const dotGit = join(wt, '.git');
    assert.ok(lstatSync(dotGit).isFile(), 'fixture: the linked worktree\'s .git is not a file');
    const shim = recordingGit(fx);
    const run = { ...opts, env: shim.env };
    await t.test('control: the .git file at 644: accepted, and the recording git is the git run-step runs', async () => {
      chmodSync(dotGit, 0o644);
      shim.forget();
      await simulated(fx, 'src-wrap', 'the .git file at 644', run);
      assert.ok(shim.calls().length > 0, 'the recording git logged no call: it is not the git run-step runs');
    });
    for (const mode of [0o664, 0o646]) {
      const label = `the linked worktree's .git file at ${mode.toString(8)}`;
      await t.test(label, async () => {
        chmodSync(dotGit, mode);
        shim.forget();
        let r;
        try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label, run); } finally { chmodSync(dotGit, 0o644); }
        namesPath(lastLine(r.err), dotGit, label, wt);
        assert.deepEqual(shim.calls().map((c) => c.argv.join(' ')), [], `${label}: git ran before the refusal: the .git file was read before it was held to the rule`);
      });
    }
  });
});

test('R2b-3d item 3 (QB): lib/forge-std/.git, the file naming its git folder under the tree\'s .git/modules, writable by group (664) or by others (646), is refused before any key and before any git runs in lib/forge-std, naming it; at 644 the run is accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    normalize(fx.repo);
    const dotGit = join(fs, '.git');
    assert.ok(lstatSync(dotGit).isFile(), `fixture: ${FORGE_STD}/.git is not a file`);
    const shim = recordingGit(fx);
    const inSub = () => shim.calls().filter((c) => c.cwd === realpathSync.native(fs));
    await t.test(`control: ${FORGE_STD}/.git at 644: accepted, and git ran in ${FORGE_STD}`, async () => {
      shim.forget();
      await simulated(fx, 'src-wrap', `${FORGE_STD}/.git at 644`, { env: shim.env });
      assert.ok(inSub().length > 0, `fixture: no git ran in ${FORGE_STD}, so the case below witnesses nothing`);
    });
    for (const mode of [0o664, 0o646]) {
      const label = `${FORGE_STD}/.git at ${mode.toString(8)}`;
      await t.test(label, async () => {
        chmodSync(dotGit, mode);
        shim.forget();
        let r;
        try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label, { env: shim.env }); } finally { chmodSync(dotGit, 0o644); }
        namesPath(lastLine(r.err), dotGit, label, fx.repo);
        assert.deepEqual(inSub().map((c) => c.argv.join(' ')), [], `${label}: git ran in ${FORGE_STD} before the refusal`);
      });
    }
  });
});

/** The config file `p` with `section` and its path line appended; returns the function that puts it back. */
function appendSection(p, section, included) {
  const before = readFileSync(p);
  writeFileSync(p, Buffer.concat([before, Buffer.from(`${section}\n\tpath = ${included}\n`)]));
  chmodSync(p, 0o644);
  return () => { writeFileSync(p, before); chmodSync(p, 0o644); };
}

test('R2b-3d item 4 (S2): an include or includeIf section in a config run-step walks (the tree\'s .git/config, lib/forge-std\'s under .git/modules, the git dependency\'s .git/config), whatever its case, is refused before any key, naming the config file and the section kind; the filter an included file names never runs', async (t) => {
  await withFixture({}, async (fx) => {
    const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    const dep = addGitDependency(fx);
    normalize(fx.repo);
    const subGit = realpathSync.native(gitDirOf(fx, fs));
    const rec = envRecorder(fx, 'filter-r2b3d-include', { filter: true });
    // the included file lies outside every git folder run-step walks; it names the recorder as a clean filter and a note
    const included = join(fx.base, 'included.cfg');
    writeFileSync(included, `[filter "record"]\n\tclean = ${rec.program}\n[fixture]\n\tnote = included\n`);
    chmodSync(included, 0o644);
    const attributes = join(fx.repo, '.git', 'info', 'attributes');
    writeFileSync(attributes, `${SOL} filter=record\n`);
    chmodSync(attributes, 0o644);
    await t.test('control: no include section, the attributes in place: accepted', async () => {
      await simulated(fx, 'src-wrap', 'no include section');
    });
    const cases = [
      { what: "[include] in the tree's .git/config", config: join(fx.repo, '.git', 'config'), section: '[include]', kind: 'include', dir: fx.repo, filter: true },
      { what: `[IncludeIf "gitdir:..."] in ${FORGE_STD}'s config`, config: join(subGit, 'config'), section: `[IncludeIf "gitdir:${subGit}"]`, kind: 'includeIf', dir: fs },
      { what: "[INCLUDE] in the git dependency's .git/config", config: join(dep.dir, '.git', 'config'), section: '[INCLUDE]', kind: 'include', dir: dep.dir },
    ];
    for (const c of cases) {
      await t.test(c.what, async () => {
        const restore = appendSection(c.config, c.section, included);
        try {
          assert.equal(git(c.dir, fx.home, ['config', 'fixture.note']), 'included', `fixture (${c.what}): git does not follow the section`);
          if (c.filter) {
            stale(join(fx.repo, SOL));
            rec.forget();
            assert.equal(statusAsRunStep(fx.repo, fx.home), '', `fixture (${c.what}): git status lists something`);
            assert.ok(rec.records().length > 0, `fixture (${c.what}): git status does not run the filter the included file names, so its empty recorder would witness nothing`);
            stale(join(fx.repo, SOL));
          }
          rec.forget();
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.what);
          const last = lastLine(r.err);
          namesPath(last, c.config, c.what, fx.repo);
          if (c.kind === 'includeIf') assert.match(last, /includeif/i, `${c.what}: the refusal does not name the section kind includeIf: ${last}`);
          else assert.match(last, /include(?!if)/i, `${c.what}: the refusal does not name the section kind include: ${last}`);
          assert.deepEqual(rec.records(), [], `${c.what}: the filter the included file names ran before the refusal`);
        } finally { restore(); }
      });
    }
    await t.test('control: every section removed: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every section removed');
    });
  });
});

test('R2b-3d item 4 (S2): run from a linked worktree, an include section in its config.worktree (extensions.worktreeConfig set) is refused before any key, naming config.worktree and the section kind', async () => {
  await withFixture({}, async (fx) => {
    const { wt, own, opts } = linkedWorktree(fx);
    fx.git(['config', 'extensions.worktreeConfig', 'true']);
    chmodSync(join(fx.repo, '.git', 'config'), 0o644);
    const configWorktree = join(own, 'config.worktree');
    writeFileSync(configWorktree, "[fixture]\n\tother = the linked worktree's own\n");
    chmodSync(configWorktree, 0o644);
    await simulated(fx, 'src-wrap', 'control: config.worktree without an include section', opts);
    const included = join(fx.base, 'included-worktree.cfg');
    writeFileSync(included, '[fixture]\n\tnote = included\n');
    chmodSync(included, 0o644);
    const restore = appendSection(configWorktree, '[include]', included);
    try {
      assert.equal(git(wt, fx.home, ['config', 'fixture.note']), 'included', 'fixture: git does not follow the include section of config.worktree');
      const r = await refusedBeforeKey(fx, SIM('src-wrap'), 'an include section in config.worktree', opts);
      namesPath(lastLine(r.err), configWorktree, 'an include section in config.worktree');
      assert.match(lastLine(r.err), /include(?!if)/i, `the refusal does not name the section kind include: ${lastLine(r.err)}`);
    } finally { restore(); }
    await simulated(fx, 'src-wrap', 'control: the section removed', opts);
  });
});

test('R2b-3d item 5 (Q4): run from a linked worktree whose .git file or commondir names its folder followed by a space, or by the byte 0xFF (git reads the byte as it is and finds no folder; read as UTF-8 it becomes U+FFFD, the name of a folder that exists), the run is refused before any key and before any git runs, naming the file; as git wrote them, accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const { wt, own, opts } = linkedWorktree(fx);
    const common = realpathSync.native(join(fx.repo, '.git'));
    const dotGit = join(wt, '.git');
    const commondir = join(own, 'commondir');
    const savedGit = readFileSync(dotGit), savedCommondir = readFileSync(commondir);
    const shim = recordingGit(fx);
    const run = { ...opts, env: shim.env };
    const gitFails = (which, label) => {
      const r = spawnSync('git', ['rev-parse', which], { cwd: wt, encoding: 'utf8', env: gitEnv(fx.home) });
      assert.notEqual(r.status, 0, `fixture (${label}): git reads a git folder from the linked worktree, so the case is not the one meant`);
    };
    const bytes = (...parts) => Buffer.concat(parts.map((x) => (typeof x === 'string' ? Buffer.from(x) : x)));
    await t.test('control: the .git file and commondir as git wrote them: accepted, and git ran', async () => {
      shim.forget();
      await simulated(fx, 'src-wrap', 'as git wrote them', run);
      assert.ok(shim.calls().length > 0, 'the recording git logged no call: it is not the git run-step runs');
    });
    const cases = [
      { label: 'the .git file naming its git folder followed by a space (no folder of that name)', file: dotGit, names: [dotGit, own],
        set: () => writeFileSync(dotGit, `gitdir: ${own} \n`), undo: () => writeFileSync(dotGit, savedGit), which: '--absolute-git-dir' },
      { label: 'the .git file naming its git folder followed by the byte 0xFF, the folder renamed with U+FFFD in its place', file: dotGit, names: [dotGit, own],
        set: () => { renameSync(own, `${own}�`); writeFileSync(dotGit, bytes(`gitdir: ${own}`, Buffer.from([0xff]), '\n')); },
        undo: () => { renameSync(`${own}�`, own); writeFileSync(dotGit, savedGit); }, which: '--absolute-git-dir' },
      { label: 'commondir naming the common git folder followed by a space (no folder of that name)', file: commondir, names: [commondir, common],
        set: () => writeFileSync(commondir, `${common} \n`), undo: () => writeFileSync(commondir, savedCommondir), which: '--git-common-dir' },
      { label: 'commondir naming the common git folder followed by the byte 0xFF, a copy of it named with U+FFFD beside it', file: commondir, names: [commondir, common],
        set: () => { cpSync(common, `${common}�`, { recursive: true }); normalize(`${common}�`); writeFileSync(commondir, bytes(common, Buffer.from([0xff]), '\n')); },
        undo: () => { writeFileSync(commondir, savedCommondir); spawnSync('chmod', ['-R', 'u+rwx', `${common}�`]); rmSync(`${common}�`, { recursive: true, force: true }); }, which: '--git-common-dir' },
    ];
    for (const c of cases) {
      await t.test(c.label, async () => {
        c.set();
        chmodSync(c.file, 0o644);
        try {
          gitFails(c.which, c.label);
          shim.forget();
          const r = await refusedBeforeKey(fx, SIM('src-wrap'), c.label, run);
          const last = lastLine(r.err);
          assert.deepEqual(shim.calls().map((x) => x.argv.join(' ')), [], `${c.label}: git ran before the refusal (${last}): run-step walked another folder than the one git reads`);
          assert.ok(c.names.some((p) => last.includes(p)) || last.includes(realpathSync.native(wt)), `${c.label}: the refusal names neither ${c.file} nor the folder it names: ${last}`);
        } finally { c.undo(); chmodSync(c.file, 0o644); }
      });
    }
    await t.test('control: both files back: accepted', async () => {
      await simulated(fx, 'src-wrap', 'both files back', run);
    });
  });
});

/** PATH's separator. */
const delimiterOf = () => (process.platform === 'win32' ? ';' : ':');

test('R2b-3d item 6: git is found through PATH under rule F: a git first on PATH in a folder writable by group, or itself writable by group, is refused (git) before any key and never runs; a git in a relative PATH entry never runs; a git reached through a link from a safe folder, and the system git, are accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const shim = recordingGit(fx);
    const shimDir = join(fx.base, 'recording-git');
    await t.test('control: the recording git first on PATH, in a folder of 755, itself 755: accepted, and it ran', async () => {
      shim.forget();
      await simulated(fx, 'src-wrap', 'the recording git at 755', { env: shim.env });
      assert.ok(shim.calls().length > 0, 'the recording git logged no call: it is not the git run-step runs');
    });
    const cases = [
      ['its folder writable by group (775)', shimDir],
      ['the git file writable by group (775)', join(shimDir, 'git')],
    ];
    for (const [what, p] of cases) {
      const label = `a git first on PATH, ${what}`;
      await t.test(label, async () => {
        chmodSync(p, 0o775);
        shim.forget();
        let r;
        try { r = await refusedAs(fx, SIM('src-wrap'), label, ['git'], { beforeKey: true, env: shim.env }); } finally { chmodSync(p, 0o755); }
        assert.deepEqual(shim.calls().map((c) => c.argv.join(' ')), [], `${label}: that git ran`);
        namesPath(lastLine(r.err), p, label);
      });
    }
    await t.test('a git in a relative PATH entry (../relative-git, from the tree) before the absolute ones: it never runs', async () => {
      const rel = folder(join(fx.base, 'relative-git'), 0o755);
      const recorder = gitRecorderAt(rel, join(fx.base, 'relative-git.log'));
      const env = { PATH: `../relative-git${delimiterOf()}${fx.env.PATH}` };
      const witness = spawnSync('git', ['--version'], { cwd: fx.repo, encoding: 'utf8', env: { ...gitEnv(fx.home), ...env } });
      assert.equal(witness.status, 0, `fixture: git --version through the relative entry failed: ${witness.stderr}`);
      assert.ok(recorder.calls().length > 0, 'fixture: a child started from the tree does not find git in the relative PATH entry, so the case witnesses nothing');
      recorder.forget();
      await acceptedOrRefusedBeforeKey(fx, 'a git in a relative PATH entry', { env });
      assert.deepEqual(recorder.calls().map((c) => `${c.cwd}: ${c.argv.join(' ')}`), [], 'the git of the relative PATH entry ran');
    });
    await t.test('a git reached through a link in a folder of 755, to the recording git: accepted', async () => {
      const linked = folder(join(fx.base, 'linked-git'), 0o755);
      symlinkSync(join(shimDir, 'git'), join(linked, 'git'));
      shim.forget();
      await simulated(fx, 'src-wrap', 'a git through a link', { env: { PATH: `${linked}${delimiterOf()}${fx.env.PATH}` } });
      assert.ok(shim.calls().length > 0, 'the git the link leads to did not run');
    });
  });
});

test('R2b-3d item 7: a file inside a checkout writable by group or by others (lib/forge-std\'s src/Script.sol at 664 or 646, the git dependency\'s protocol/contracts/EndpointV2.sol and README.md at 664) is refused before any key, naming the checkout and the file\'s path inside it; at 644 they are accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const fs = addSubmodule(fx, FORGE_STD, checkedOut(FORGE_STD).files);
    const dep = addGitDependency(fx);
    normalize(fx.repo);
    await t.test('control: every file of the checkouts at 644: accepted', async () => {
      await simulated(fx, 'src-wrap', 'the checkouts at 644');
    });
    const cases = [
      [FORGE_STD, fs, 'src/Script.sol', 0o664],
      [FORGE_STD, fs, 'src/Script.sol', 0o646],
      [LZ, dep.dir, LZ_SOL, 0o664],
      [LZ, dep.dir, 'README.md', 0o664],
    ];
    for (const [rel, dir, file, mode] of cases) {
      const label = `${rel}: ${file} at ${mode.toString(8)}`;
      await t.test(label, async () => {
        const p = join(dir, file);
        const restore = keepMode(p);
        chmodSync(p, mode);
        let r;
        try { r = await refusedBeforeKey(fx, SIM('src-wrap'), label); } finally { restore(); }
        const last = lastLine(r.err);
        assert.ok(last.includes(rel), `${label}: the refusal does not name the checkout ${rel}: ${last}`);
        assert.ok(last.includes(file), `${label}: the refusal does not name ${file}: ${last}`);
      });
    }
    await t.test('control: every file back at 644: accepted', async () => {
      await simulated(fx, 'src-wrap', 'every file back');
    });
  });
});

test('R2b-3d item 8: another worktree\'s folder under .git/worktrees/ is not walked (git does not read it for this tree): its HEAD or index at 664, or the folder at 775, leave the run from the main tree and from a second linked worktree accepted', async (t) => {
  await withFixture({}, async (fx) => {
    const linked = linkedWorktree(fx, 'linked');
    const other = linkedWorktree(fx, 'other');
    const cases = [
      ['its HEAD at 664', join(other.own, 'HEAD'), 0o664],
      ['its index at 664', join(other.own, 'index'), 0o664],
      ['its folder at 775', other.own, 0o775],
    ];
    for (const [what, p, mode] of cases) {
      await t.test(`the other worktree's git folder: ${what}`, async () => {
        assert.ok(existsSync(p), `fixture: ${p} does not exist`);
        const restore = keepMode(p);
        chmodSync(p, mode);
        try {
          await simulated(fx, 'src-wrap', `${what}, run from the main tree`);
          await simulated(fx, 'src-wrap', `${what}, run from the linked worktree`, linked.opts);
        } finally { restore(); }
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ R2b-3d item 9: nonce_after

test('R2b-3d item 9 (Q1): after a broadcast run-step reads the nonce on "pending" and on "latest", and when they differ writes no footer that carries a nonce_after (a lagging RPC cannot shorten the range): the next run of the CREATE row is refused by C2; when they agree, the footer carries that nonce', async (t) => {
  await withFixture({ sealed: true }, async (fx) => {
    const flag = join(fx.bin, 'forge-done');
    const clearLogs = () => { for (const n of listing(fx.logDir)) if (n.endsWith('.log')) rmSync(join(fx.logDir, n), { force: true }); };
    const broadcastAt = async (latest, pending, label) => {
      clearLogs();
      rmSync(flag, { force: true });
      fx.sepolia.st.after = null;
      fx.setForge({});
      await simulated(fx, 'src-wrap', `${label}: the simulation`);
      fx.setForge({ markDone: true });
      fx.sepolia.st.after = { flag, latest, pending };
      const before = listing(fx.logDir);
      try {
        const r = await runStep(fx, BROADCAST('src-wrap'));
        noSecretIn(r.out + r.err, label);
        assert.equal(fx.scripts().at(-1)?.argv.includes('--broadcast'), true, `${label}: forge did not run the broadcast\n${tail(r.out + r.err)}`);
        return newLog(fx.logDir, before, label);
      } finally {
        rmSync(flag, { force: true });
        fx.sepolia.st.after = null;
        fx.setForge({});
      }
    };
    const footers = (log) => log.lines.map(runStepFields).filter((x) => x && 'nonce_after' in x);
    for (const [what, latest, pending] of [['"latest" lags: 42, "pending" 43', NONCE, NONCE + 1], ['"latest" 43, "pending" 42', NONCE + 1, NONCE]]) {
      await t.test(what, async () => {
        const log = await broadcastAt(latest, pending, what);
        const numeric = footers(log).filter((x) => /^\d+$/.test(x.nonce_after));
        assert.deepEqual(numeric.map((x) => x.nonce_after), [], `${what}: the broadcast log carries a footer with nonce_after while "pending" and "latest" differ: ${log.lines.at(-1)}`);
        await refusedAs(fx, SIM('src-wrap'), `${what}: the next simulation of the CREATE row`, ['create'], { pattern: /record it with update-tracker-set first/ });
      });
    }
    await t.test('control: both 43 after the broadcast: the footer carries nonce_after=43, and C2 refuses the next run', async () => {
      const log = await broadcastAt(NONCE + 1, NONCE + 1, 'both 43');
      assert.equal(footers(log).at(-1)?.nonce_after, String(NONCE + 1), `both 43: the footer is not nonce_after=43: ${log.lines.at(-1)}`);
      await refusedAs(fx, SIM('src-wrap'), 'both 43: the next simulation', ['create']);
    });
    await t.test('control: both 42 after the broadcast (nothing sent): the footer carries nonce_after=42, and the next run is accepted', async () => {
      const log = await broadcastAt(NONCE, NONCE, 'both 42');
      assert.equal(footers(log).at(-1)?.nonce_after, String(NONCE), `both 42: the footer is not nonce_after=42: ${log.lines.at(-1)}`);
      await simulated(fx, 'src-wrap', 'both 42: the next simulation');
    });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-3d item 10: $ in PC_RPC_

test('R2b-3d item 10: a "$" anywhere in PC_RPC_11155111 or PC_RPC_421614 (${NAME} or $NAME in the path, in the query, alone at the end) is refused, component PC_RPC_<id>, before any key, the value never printed; the URLs without it are accepted', async (t) => {
  await withFixture({}, async (fx) => {
    await t.test('control: the stub URLs: accepted', async () => {
      await simulated(fx, 'src-wrap', 'the stub URLs');
    });
    const dollar = '$';
    for (const [name, url] of [['PC_RPC_11155111', fx.sepolia.url], ['PC_RPC_421614', fx.arbitrum.url]]) {
      const forms = [
        ['${NAME} in the path', `${url}/${dollar}{PC_DECOY_PART}`, `${dollar}{PC_DECOY_PART}`],
        ['$NAME in the path', `${url}/${dollar}PC_DECOY_PART`, `${dollar}PC_DECOY_PART`],
        ['a $ in the query', `${url}?part=${dollar}1`, `part=${dollar}1`],
        ['a $ alone at the end', `${url}${dollar}`, `${SECRET}${dollar}`],
      ];
      for (const [what, value, shown] of forms) {
        const label = `${name} with ${what}`;
        await t.test(label, async () => {
          const r = await refusedAs(fx, SIM('src-wrap'), label, [name], { beforeKey: true, env: { [name]: value, PC_DECOY_PART: 'decoy-part-value' } });
          assert.ok(!(r.out + r.err).includes(shown), `${label}: the value was printed`);
          assert.ok(!(r.out + r.err).includes('decoy-part-value'), `${label}: the value of the variable it names was printed`);
        });
      }
    }
  });
});

// ------------------------------------------------------------------------------------------------ R2b-3d items 11 to 14: the table

test('R2b-3d item 11 (U3 review minor): a successor the row uses only through its checks, null or not an address in the pin, is refused (successor) before any key: src-bind with BENEFICIARY_GATE on 11155111 null or "0x1234", dest-composer with SRC_ADAPTER_FX or WRAP_SRC on 11155111 null; both rows accepted when recorded', async (t) => {
  await withTableFixture({}, async (fx) => {
    const cases = [
      ['src-bind', 'BENEFICIARY_GATE', null],
      ['src-bind', 'BENEFICIARY_GATE', '0x1234'],
      ['dest-composer', 'SRC_ADAPTER_FX', null],
      ['dest-composer', 'WRAP_SRC', null],
    ];
    for (const [id, name, value] of cases) {
      const label = `${id}: the pin's ${name} on 11155111 ${value === null ? 'null' : JSON.stringify(value)}`;
      await t.test(label, async () => {
        fx.at(id, { edit: (s) => { s.pin.successor[SEPOLIA][name] = value; } });
        const r = await refusedAs(fx, SIM(id), label, ['successor'], { beforeKey: true });
        assert.ok(lastLine(r.err).includes(name), `${label}: the refusal does not name ${name}: ${lastLine(r.err)}`);
        if (value) assert.ok(!lastLine(r.err).includes(value), `${label}: the refusal shows the value`);
      });
    }
    for (const id of ['src-bind', 'dest-composer']) {
      await t.test(`control: ${id}, every successor recorded: accepted`, async () => {
        fx.at(id);
        await acceptedRow(fx, id, `${id}, every successor recorded`);
      });
    }
  });
});

test('R2b-3d item 12 (U3 security Q1): a --key NAME that forge\'s environment holds (the row\'s variables, SIGNER, FOUNDRY_PROFILE, FOUNDRY_ETH_RPC_URL, PATH, HOME, TMPDIR) is refused before any key; src-mirror-keys with --key KEYS or THRESHOLDS too; another NAME, in the same key file, is accepted', async (t) => {
  const namesFile = (fx, names) => {
    const f = join(fx.keys, 'names.env');
    writeFileSync(f, `${[KEY_NAME, ...names].map((n) => `${n}=${SIGNER.privateKey}`).join('\n')}\n`);
    chmodSync(f, 0o600);
    return f;
  };
  await t.test('src-wrap (the simple fixture)', async (t2) => {
    await withFixture({}, async (fx) => {
      const names = ['SIGNER', 'MODEL_WRAP', 'POSE_NAME', 'FOUNDRY_PROFILE', 'FOUNDRY_ETH_RPC_URL', 'PATH', 'HOME', 'TMPDIR'];
      const f = namesFile(fx, names);
      await t2.test(`control: --key ${KEY_NAME} from the same key file: accepted`, async () => {
        await simulated(fx, 'src-wrap', `--key ${KEY_NAME}`, { env: { ENV_FILE: f } });
      });
      for (const name of names) {
        await t2.test(`--key ${name}`, async () => {
          await refusedAs(fx, ['src-wrap', '--key', name], `--key ${name}`, ['--key', 'key'], { beforeKey: true, env: { ENV_FILE: f } });
        });
      }
    });
  });
  await t.test('src-mirror-keys (the table fixture)', async (t2) => {
    await withTableFixture({}, async (fx) => {
      const f = namesFile(fx, ['KEYS', 'THRESHOLDS', 'NEW_BENEFICIARY_GATE']);
      for (const name of ['KEYS', 'THRESHOLDS', 'NEW_BENEFICIARY_GATE']) {
        await t2.test(`--key ${name}`, async () => {
          fx.at('src-mirror-keys');
          await refusedAs(fx, ['src-mirror-keys', '--key', name], `src-mirror-keys --key ${name}`, ['--key', 'key'], { beforeKey: true, env: { ENV_FILE: f } });
        });
      }
      await t2.test(`control: src-mirror-keys --key ${KEY_NAME}: accepted`, async () => {
        fx.at('src-mirror-keys');
        await acceptedRow(fx, 'src-mirror-keys', `src-mirror-keys --key ${KEY_NAME}`, { env: { ENV_FILE: f } });
      });
    });
  });
});

test('R2b-3d item 13 (U3 security Q2): C3 refuses dest-wrap-eur unless the pin\'s WRAP_SGD on 421614 is an address: its key missing, "0x1234", or a word that is no address, before any key; accepted when recorded', async (t) => {
  await withTableFixture({}, async (fx) => {
    const cases = [
      ['its key missing from the pin', (s) => { delete s.pin.successor[ARBITRUM].WRAP_SGD; }],
      ['"0x1234"', (s) => { s.pin.successor[ARBITRUM].WRAP_SGD = '0x1234'; }],
      ['a word that is no address', (s) => { s.pin.successor[ARBITRUM].WRAP_SGD = 'recorded'; }],
      ['a number', (s) => { s.pin.successor[ARBITRUM].WRAP_SGD = 1; }],
    ];
    for (const [what, edit] of cases) {
      const label = `dest-wrap-eur, WRAP_SGD ${what}`;
      await t.test(label, async () => {
        fx.at('dest-wrap-eur', { edit });
        await refusedAs(fx, SIM('dest-wrap-eur'), label, ['create', 'pin'], { beforeKey: true });
      });
    }
    await t.test('control: WRAP_SGD recorded: accepted', async () => {
      fx.at('dest-wrap-eur');
      await acceptedRow(fx, 'dest-wrap-eur', 'dest-wrap-eur, WRAP_SGD recorded');
    });
  });
});

test('R2b-3d item 14 (U3 security Q3): a successor the row uses that equals a predecessor of the pin (on its chain or on the other, in any case) is refused (successor) before any key; accepted otherwise', async (t) => {
  await withTableFixture({}, async (fx) => {
    const cases = [
      ['src-gate', 'its WRAP_SRC is the pin\'s predecessor SEAL_SRC on 11155111', (s) => { s.pin.predecessor[SEPOLIA].SEAL_SRC = s.news[SEPOLIA].WRAP_SRC; }],
      ['src-gate', 'its WRAP_SRC is the pin\'s predecessor SEAL_DST on 421614, in lower case', (s) => { s.pin.predecessor[ARBITRUM].SEAL_DST = s.news[SEPOLIA].WRAP_SRC.toLowerCase(); }],
      ['src-bind', 'BENEFICIARY_GATE, which only its checks read, is the pin\'s predecessor CREDS_DST on 421614', (s) => { s.pin.predecessor[ARBITRUM].CREDS_DST = s.news[SEPOLIA].BENEFICIARY_GATE; }],
    ];
    for (const [id, what, edit] of cases) {
      const label = `${id}: ${what}`;
      await t.test(label, async () => {
        fx.at(id, { edit });
        await refusedAs(fx, SIM(id), label, ['successor'], { beforeKey: true });
      });
    }
    for (const id of ['src-gate', 'src-bind']) {
      await t.test(`control: ${id}, no successor equal to a predecessor: accepted`, async () => {
        fx.at(id);
        await acceptedRow(fx, id, `${id} as recorded`);
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ R2b-3d item 15: RPC error text

test('R2b-3d item 15: an RPC error text run-step prints (eth_chainId on each chain before the key, the nonce after it) has every character outside printable ASCII replaced by "?" and is cut at 90 characters: no line of a server\'s can be forged; a PC_RPC_ URL the text quotes is still shown by its host only', async (t) => {
  await withFixture({}, async (fx) => {
    const evil = ['STUBERR', '\x1b', '[31m', 'ok', '\r\n', 'run-step: accepted', '\n', '‮', 'caf', 'é', '\x00', '\x7f', 'x'.repeat(400)].join('');
    // the same text as it may be printed: each character outside 0x20 to 0x7e is a "?"
    const printed = `STUBERR?[31mok??run-step: accepted??caf???${'x'.repeat(400)}`;
    const check = (r, label) => {
      assert.doesNotMatch(r.err, /[^\x20-\x7e\n]/, `${label}: stderr holds a character outside printable ASCII`);
      const lines = r.err.trim().split('\n');
      assert.deepEqual(lines.filter((l) => l.startsWith('run-step: accepted')), [], `${label}: a line of the server's starts a line of stderr`);
      const last = lines.at(-1);
      assert.ok(last.includes(printed.slice(0, 40)), `${label}: the server's text is not shown with "?" in place of each character outside printable ASCII: ${last}`);
      assert.ok(!last.includes(printed.slice(0, 91)), `${label}: more than 90 characters of the server's text are shown: ${last.length} characters`);
    };
    const cases = [
      ['eth_chainId on 11155111, before the key', fx.sepolia, 'eth_chainId', 'PC_RPC_11155111', true],
      ['eth_chainId on 421614 (the second chain of a CREATE row), before the key', fx.arbitrum, 'eth_chainId', 'PC_RPC_421614', true],
      ['eth_getTransactionCount on 11155111, after the key', fx.sepolia, 'eth_getTransactionCount', 'PC_RPC_11155111', false],
    ];
    for (const [what, stubbed, method, component, beforeKey] of cases) {
      await t.test(what, async () => {
        stubbed.st.errors = { [method]: evil };
        let r;
        try { r = await refusedAs(fx, SIM('src-wrap'), what, [component, 'nonce'], { beforeKey }); } finally { stubbed.st.errors = null; }
        check(r, what);
      });
    }
    await t.test('a server text quoting the PC_RPC_ URL itself after 60 characters: the URL is shown by its host only', async () => {
      fx.sepolia.st.errors = { eth_chainId: `${'y'.repeat(60)} ${fx.sepolia.url} tail` };
      try { await refusedAs(fx, SIM('src-wrap'), 'a server text quoting the URL', ['PC_RPC_11155111'], { beforeKey: true }); } finally { fx.sepolia.st.errors = null; }
    });
    await t.test('control: no error: accepted', async () => {
      await simulated(fx, 'src-wrap', 'no error');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-3e (the lead's rulings of 2026-12-13): what must hold before R2-c's first broadcast.
//   1. `run-step <step> --close`, a keyless close of a broadcast log that run-step left without a footer ("pending" and
//      "latest" differed after forge, and update-tracker-set refuses a log without a footer). It reads no key (here
//      ENV_FILE is unset, the caller's key-like decoys still in the environment, and scripts/with-key.mjs never runs) and
//      starts no forge. It takes the step's most recent log; refuses unless that log has a valid header (its token,
//      signer, chain, nonce), an exit line of its run and no footer; reads the signer's nonce on "latest" and on
//      "pending" on the step's chain, its PC_RPC_ checked as for a run; refuses while they differ, and below the header's
//      nonce; and only then appends the footer a normal run writes, `RUN-STEP exit=<the exit line's> nonce_after=<n>
//      block_after=<the block> token=<the header's>`, nothing else. The no-footer message of a run names
//      `<step> --close`. update-tracker-set then records the closed log as any other. A refusal: exit 2, its last line
//      `run-step: refused: <component>: <reason>` with a component of the close (never the command line's or the key's),
//      the log folder and each log in it unchanged, no key and no URL shown.
//   2. forge's argv, whole and in order: `script <script> --sig <function> --sender <signer> --force`, Sepolia's
//      `--legacy --gas-estimate-multiplier 900`, `--use <the checked solc> --offline`, and `--broadcast --slow` on a
//      broadcast. test-layerzero/run-step.forge.test.mjs runs the real forge with that argv.
//   3. (the lead's ruling of 2026-12-13, second round) run-step resolves git once under rule F, as before, and hands
//      every child it starts (forge, scripts/with-key.mjs and through it key-file, fetch-corridor-deps --check) a PATH
//      whose first entry is the checked git's own folder, the rest of PATH following unchanged: a child's own lookup of
//      git lands on the checked file whatever an earlier folder holds. A folder writable by group or others before git's
//      hit is not refused for that (the default macOS PATH puts /System/Cryptexes/App/usr/bin, which lies through
//      /System/Volumes/Preboot/Cryptexes, mode 777, before /usr/bin).
//   4. the node's error text run-step prints goes through scripts/demo/server-text.mjs, each PC_RPC_ value added: a bare
//      key segment, a bare query value and a newline from a node are never printed.

// ------------------------------------------------------------------------------------------------ R2b-3e item 1: --close

const CLOSE = (step) => [step, '--close'];
// the components of a refusal by the command line, by the key option or by the key file: a --close refused by one of them
// was not closed by a keyless close mode (today's run-step refuses --close as an unknown option, and --key as missing)
const NOT_CLOSE = ['arguments', '--key', 'ENV_FILE', 'key'];

/** src-wrap of a sealed fixture simulated, then broadcast with "latest" at 42 and "pending" at 43 once forge has ended
 *  (forge exiting `exit`, printing the POSE line of the signer's CREATE at 42): run-step writes the header, forge's
 *  output, the exit line, and no footer. The log folder holds that simulation and that broadcast only, the stub's nonces
 *  are 42 again on return. Returns the run, its log, the log's bytes and its header's fields. */
async function footerlessBroadcast(fx, label, { exit = 0 } = {}) {
  const flag = join(fx.bin, 'forge-done');
  for (const n of listing(fx.logDir)) rmSync(join(fx.logDir, n), { force: true });
  rmSync(flag, { force: true });
  Object.assign(fx.sepolia.st, { after: null, latest: NONCE, pending: NONCE });
  const lines = [`POSE WRAP_SRC=${getCreateAddress({ from: SIGNER.address, nonce: NONCE })}`];
  fx.setForge({ lines });
  await simulated(fx, 'src-wrap', `${label}: the simulation`);
  fx.setForge({ lines, markDone: true, exit });
  fx.sepolia.st.after = { flag, latest: NONCE, pending: NONCE + 1 };
  const before = listing(fx.logDir);
  try {
    const r = await runStep(fx, BROADCAST('src-wrap'));
    noSecretIn(r.out + r.err, label);
    assert.equal(r.status, exit, `fixture: ${label}: the broadcast exited ${r.status}, its forge ${exit}\n${tail(r.out + r.err)}`);
    assert.ok(fx.scripts().at(-1)?.argv.includes('--broadcast'), `fixture: ${label}: forge did not run the broadcast`);
    const log = newLog(fx.logDir, before, label);
    const header = runStepFields(log.lines[0]);
    assert.ok(/^[0-9a-f]{32}$/.test(header?.token ?? ''), `fixture: ${label}: the broadcast log opens with no header carrying a run token: ${log.lines[0]}`);
    assert.ok(log.lines.includes(`RUN-STEP exit=${exit} token=${header.token}`), `fixture: ${label}: the broadcast log holds no exit line of its run`);
    assert.deepEqual(log.lines.filter((l) => /^RUN-STEP .*nonce_after=/.test(l)), [], `fixture: ${label}: the broadcast log carries a footer while "pending" and "latest" differ`);
    return { r, log, header, bytes: readFileSync(log.path) };
  } finally {
    rmSync(flag, { force: true });
    fx.sepolia.st.after = null;
    fx.setForge({});
  }
}

/** `run-step src-wrap --close` as an operator without a key runs it: ENV_FILE unset (the caller's key-like decoys still in
 *  the environment), TMPDIR holding the dead helper's folder of keyWitness. Every close, accepted or refused: forge never
 *  ran, scripts/with-key.mjs never ran, no key and no URL in the output. */
async function closeRun(fx, label, { env = {}, unset = [] } = {}) {
  const w = keyWitness(fx);
  const calls = fx.calls().length;
  const r = await runStep(fx, CLOSE('src-wrap'), { env: { TMPDIR: w.dir, ...env }, unset: ['ENV_FILE', ...unset] });
  noSecretIn(r.out + r.err, label);
  assert.equal(fx.calls().length, calls, `${label}: forge ran: --close starts no forge`);
  assert.ok(!r.err.includes(`signer ${KEY_NAME}`), `${label}: scripts/with-key.mjs ran (its signer line is in the output): --close reads no key`);
  assert.ok(w.untouched(), `${label}: scripts/with-key.mjs ran (it removed the dead helper's folder from TMPDIR): --close reads no key`);
  return r;
}

/** A refused close: exit 2, its last stderr line a refusal of the close (one of `components` when given), the log folder
 *  holding the same names, each log the same bytes. */
async function closeRefused(fx, label, { components = null, ...opts } = {}) {
  const names = listing(fx.logDir);
  const bytes = new Map(names.map((n) => [n, readFileSync(join(fx.logDir, n))]));
  const r = await closeRun(fx, label, opts);
  assert.equal(r.status, 2, `${label}: exit ${r.status}, a refused close must exit 2\n${tail(r.out + r.err)}`);
  assert.deepEqual(listing(fx.logDir), names, `${label}: a file was added to or removed from the log folder`);
  for (const [n, b] of bytes) assert.ok(readFileSync(join(fx.logDir, n)).equals(b), `${label}: ${n} changed: a refused close appends nothing`);
  const last = lastLine(r.err);
  const m = /^run-step: refused: ([^:\s]+): (.+)$/.exec(last);
  assert.ok(m, `${label}: the last stderr line is not "run-step: refused: <component>: <reason>": ${last}`);
  assert.ok(!NOT_CLOSE.includes(m[1]), `${label}: refused by "${m[1]}" (the command line, the key option or the key file): run-step <step> --close is no keyless close mode: ${last}`);
  if (components) assert.ok(components.includes(m[1]), `${label}: refused by "${m[1]}", expected ${components.join(' or ')}: ${last}`);
  return r;
}

/** An accepted close of the footerless log `run`: exit 0, the other logs and the folder's names unchanged, the log its
 *  bytes before the close followed by one line, the footer a normal run writes, still of mode 600. */
async function closeAccepted(fx, label, run, { nonce, exit = 0 }) {
  const { log, header, bytes } = run;
  const names = listing(fx.logDir);
  const others = new Map(names.filter((n) => n !== log.name).map((n) => [n, readFileSync(join(fx.logDir, n))]));
  const r = await closeRun(fx, label);
  assert.equal(r.status, 0, `${label}: --close exited ${r.status}\n${tail(r.out + r.err)}`);
  assert.deepEqual(listing(fx.logDir), names, `${label}: --close added or removed a file in the log folder`);
  for (const [n, b] of others) assert.ok(readFileSync(join(fx.logDir, n)).equals(b), `${label}: --close changed ${n}, another log`);
  const after = readFileSync(log.path);
  assert.ok(after.length > bytes.length && after.subarray(0, bytes.length).equals(bytes), `${label}: the log is not its bytes before the close followed by the footer: --close appends, it never rewrites`);
  const added = after.subarray(bytes.length).toString('utf8');
  const footer = `RUN-STEP exit=${exit} nonce_after=${nonce} block_after=${BLOCK} token=${header.token}`;
  assert.match(added, new RegExp(`^\\n?${footer}\\n?$`), `${label}: --close appended ${JSON.stringify(added.slice(0, 200))}, not the one line "${footer}"`);
  assert.equal(lstatSync(log.path).mode & 0o777, 0o600, `${label}: the closed log is not of mode 600`);
  return r;
}

/** examples/corridor-fx/update-tracker-set.mjs of the fixture's tree for src-wrap, as an operator runs it after a
 *  broadcast and without --execute (it prints the change and writes nothing): the log, forge's broadcast file. */
function updateTrackerSet(fx, logPath, broadcastFile) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [join(fx.repo, 'examples', 'corridor-fx', 'update-tracker-set.mjs'), 'src-wrap', logPath, '--broadcast', broadcastFile], {
      cwd: fx.repo,
      env: { PATH: process.env.PATH, HOME: fx.home, ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}), PC_STEP_LOG_DIR: fx.logDir, PC_RPC_11155111: fx.sepolia.url },
    });
    let out = '', err = '';
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('close', (status) => ok({ status, out, err }));
  });
}

test('R2b-3e item 1: run-step <step> --close, keyless and without forge, appends to a broadcast log left without a footer the footer a normal run writes once "latest" and "pending" agree at or above its header\'s nonce; it is refused, the log untouched, while they differ or below that nonce, on a header without its token, signer, chain or nonce, without the exit line of its run, on a log already closed, with no log, and through a PC_RPC_ refused as for a run; the no-footer message names the command, and update-tracker-set records the closed log', async (t) => {
  await withFixture({ sealed: true }, async (fx) => {
    const st = fx.sepolia.st;
    const at = (latest, pending) => Object.assign(st, { latest, pending });
    const run = await footerlessBroadcast(fx, 'the footerless broadcast');
    const restore = () => writeFileSync(run.log.path, run.bytes);
    const { token } = run.header;
    const exitLine = `RUN-STEP exit=0 token=${token}`;

    // update-tracker-set's view of the chain for that broadcast: one CREATE by the signer at 42, mined, status 1, its
    // contract answering the signer on owner() and the pinned EURX_SEPOLIA on underlying(), as the model does
    const made = getCreateAddress({ from: SIGNER.address, nonce: NONCE });
    const hash = `0x${randomBytes(32).toString('hex')}`;
    const broadcastFile = join(fx.base, 'src-wrap-broadcast.json');
    writeFileSync(broadcastFile, JSON.stringify({ chain: SEPOLIA, transactions: [{ hash, transactionType: 'CREATE', contractAddress: made }] }));
    const eurx = JSON.parse(readFileSync(join(fx.repo, PIN), 'utf8')).predecessor[SEPOLIA].EURX_SEPOLIA;
    const asUpdate = async (body) => {
      Object.assign(st, {
        strict: true,
        fallback: (to, data) => (data === selectorOf('owner()') ? { result: word(SIGNER.address) } : data === selectorOf('underlying()') ? { result: word(eurx) } : null),
        txs: new Map([[hash, { tx: { hash, from: SIGNER.address, nonce: hex(NONCE), blockNumber: hex(BLOCK + 1), to: null }, receipt: { transactionHash: hash, status: '0x1', contractAddress: made } }]]),
      });
      st.code.set(made.toLowerCase(), SOME_CODE);
      try { return await body(); } finally { Object.assign(st, { strict: false, fallback: null, txs: null }); st.code.delete(made.toLowerCase()); }
    };

    await t.test('the broadcast whose "pending" (43) and "latest" (42) differ after forge: its no-footer message names "src-wrap --close"', () => {
      assert.ok(run.r.err.includes('src-wrap --close'), `the no-footer message does not name the command run-step src-wrap --close:\n${tail(run.r.err)}`);
    });

    for (const [what, latest, pending] of [
      ['"latest" 42 and "pending" 43: they still differ', NONCE, NONCE + 1],
      ['"latest" 43 and "pending" 42: they differ', NONCE + 1, NONCE],
      ['"latest" and "pending" both 41, below the header\'s nonce 42', NONCE - 1, NONCE - 1],
    ]) {
      await t.test(`refused: ${what}`, async () => {
        restore();
        at(latest, pending);
        try { await closeRefused(fx, what); } finally { at(NONCE, NONCE); }
      });
    }

    const header = (change) => (text) => { const i = text.indexOf('\n'); return change(text.slice(0, i)) + text.slice(i); };
    const forms = [
      ['its header without token=', header((h) => h.replace(` token=${token}`, ''))],
      ['its header token of 31 hex digits', header((h) => h.replace(`token=${token}`, `token=${token.slice(1)}`))],
      ['its header signer not an address', header((h) => h.replace(/ signer=\S+/, ' signer=0x1234'))],
      ['its header chain 421614, the other chain', header((h) => h.replace(` chain=${SEPOLIA} `, ` chain=${ARBITRUM} `))],
      ['its header nonce not a number', header((h) => h.replace(` nonce=${NONCE} `, ' nonce=forty-two '))],
      ['no exit line (run-step stopped while forge ran)', (text) => text.slice(0, text.indexOf(`${exitLine}\n`))],
      ['its exit line carrying another run\'s token', (text) => text.replace(exitLine, `RUN-STEP exit=0 token=${randomBytes(16).toString('hex')}`)],
      ['a footer of its run already', (text) => `${text}RUN-STEP exit=0 nonce_after=${NONCE + 1} block_after=${BLOCK} token=${token}\n`],
    ];
    for (const [what, change] of forms) {
      await t.test(`refused: a footerless log with ${what}, "latest" and "pending" both 43`, async () => {
        const text = change(run.bytes.toString('utf8'));
        assert.notEqual(text, run.bytes.toString('utf8'), `fixture: ${what}: the log was not changed`);
        writeFileSync(run.log.path, text);
        at(NONCE + 1, NONCE + 1);
        try { await closeRefused(fx, `a log with ${what}`); } finally { at(NONCE, NONCE); restore(); }
      });
    }

    await t.test('refused: no log of the step in the log folder', async () => {
      const away = folder(join(fx.base, 'logs-away'));
      const names = listing(fx.logDir);
      for (const n of names) renameSync(join(fx.logDir, n), join(away, n));
      at(NONCE + 1, NONCE + 1);
      try { await closeRefused(fx, 'no log of the step'); } finally {
        at(NONCE, NONCE);
        for (const n of names) renameSync(join(away, n), join(fx.logDir, n));
      }
    });

    const dollar = '$';
    for (const [what, env, unset] of [
      ['PC_RPC_11155111 unset', {}, ['PC_RPC_11155111']],
      ['PC_RPC_11155111 answering chain 421614', { PC_RPC_11155111: fx.arbitrum.url }, []],
      ['PC_RPC_11155111 over http to a host other than 127.0.0.1, ::1 or localhost', { PC_RPC_11155111: `http://192.0.2.1:8545/v2/${SECRET}` }, []],
      ['PC_RPC_11155111 holding a "$"', { PC_RPC_11155111: `${fx.sepolia.url}/${dollar}{PC_DECOY_PART}`, PC_DECOY_PART: 'decoy-part-value' }, []],
    ]) {
      await t.test(`refused (PC_RPC_11155111): ${what}, "latest" and "pending" both 43`, async () => {
        restore();
        at(NONCE + 1, NONCE + 1);
        let r;
        try { r = await closeRefused(fx, what, { components: ['PC_RPC_11155111'], env, unset }); } finally { at(NONCE, NONCE); }
        assert.ok(!(r.out + r.err).includes('decoy-part-value'), `${what}: the value of the variable the RPC names was printed`);
      });
    }

    await t.test('control: update-tracker-set refuses the footerless log', async () => {
      restore();
      const u = await asUpdate(() => updateTrackerSet(fx, run.log.path, broadcastFile));
      assert.equal(u.status, 2, `update-tracker-set accepted a log without a footer\n${tail(u.out + u.err)}`);
      assert.match(lastLine(u.err), /without a RUN-STEP footer/, `fixture: update-tracker-set refused the footerless log for another reason: ${lastLine(u.err)}`);
    });

    await t.test('accepted: "latest" and "pending" both 43: the footer carries nonce_after=43 and the header\'s token, and update-tracker-set (without --execute) records the closed log, WRAP_SRC the signer\'s CREATE at 42', async () => {
      restore();
      at(NONCE + 1, NONCE + 1);
      await closeAccepted(fx, 'both 43', run, { nonce: NONCE + 1 });
      const u = await asUpdate(() => updateTrackerSet(fx, run.log.path, broadcastFile));
      assert.equal(u.status, 0, `update-tracker-set refused the closed log: ${lastLine(u.err)}`);
      assert.ok(u.out.includes(`pin successor ${SEPOLIA} WRAP_SRC: null -> ${made}`), `update-tracker-set does not record WRAP_SRC as the signer's CREATE at 42:\n${tail(u.out)}`);
    });

    await t.test('refused: a second --close of the closed log, which keeps its one footer', async () => {
      at(NONCE + 1, NONCE + 1);
      try { await closeRefused(fx, 'a second close'); } finally { at(NONCE, NONCE); }
    });

    await t.test('accepted: "latest" and "pending" both 42 (nothing sent): the footer carries nonce_after=42, and the next simulation of the CREATE row passes C2', async () => {
      const again = await footerlessBroadcast(fx, 'a second footerless broadcast');
      at(NONCE, NONCE);
      await closeAccepted(fx, 'both 42', again, { nonce: NONCE });
      await simulated(fx, 'src-wrap', 'the simulation after the close at 42');
    });

    await t.test('accepted: a broadcast whose forge exited 1, "latest" and "pending" both 43: the footer carries exit=1', async () => {
      const failed = await footerlessBroadcast(fx, 'a footerless broadcast whose forge exited 1', { exit: 1 });
      at(NONCE + 1, NONCE + 1);
      try { await closeAccepted(fx, 'exit 1', failed, { nonce: NONCE + 1, exit: 1 }); } finally { at(NONCE, NONCE); }
    });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-3e item 2: forge's argv

test('R2b-3e item 2: forge is handed run-step\'s argv whole and in its order, the argv run-step.forge.test.mjs runs with the real forge: script <script> --sig <function> --sender <signer> --force, Sepolia\'s --legacy --gas-estimate-multiplier 900, --use <the checked solc> --offline; a broadcast adds --broadcast --slow and nothing else', async () => {
  await withFixture({ sealed: true }, async (fx) => {
    const solc = realpathSync.native(fx.solc);
    await simulated(fx, 'src-wrap', 'the src-wrap simulation');
    await broadcastAccepted(fx, 'the src-wrap broadcast');
    await simulated(fx, 'dest-wrap-sgd', 'the dest-wrap-sgd simulation');
    const [sim, broadcast, arbitrum] = fx.scripts();
    const sepolia = ['script', 'test-layerzero/RedeploySource.s.sol:RedeploySource', '--sig', 'wrapper()', '--sender', SIGNER.address,
      '--force', '--legacy', '--gas-estimate-multiplier', '900', '--use', solc, '--offline'];
    assert.deepEqual(sim?.argv, sepolia, 'the src-wrap simulation: forge\'s argv is not run-step\'s, whole and in order');
    assert.deepEqual(broadcast?.argv, [...sepolia, '--broadcast', '--slow'], 'the src-wrap broadcast: forge\'s argv is not the simulation\'s followed by --broadcast --slow');
    assert.deepEqual(arbitrum?.argv, ['script', 'test-layerzero/RedeployDest.s.sol:RedeployDest', '--sig', 'wrapper()', '--sender', SIGNER.address,
      '--force', '--use', solc, '--offline'], 'the dest-wrap-sgd simulation: forge\'s argv is not run-step\'s, whole and in order');
  });
});

// ------------------------------------------------------------------------------------------------ R2b-3e item 3: PATH before git

// the folder the default macOS PATH names before /usr/bin; it lies through /System/Volumes/Preboot/Cryptexes, of mode 777
const CRYPTEXES_BIN = '/System/Cryptexes/App/usr/bin';

test('R2b-3e item 3: run-step resolves git once under rule F and hands every child it starts (forge, scripts/with-key.mjs and through it key-file, fetch-corridor-deps --check) a PATH whose first entry is the checked git\'s own folder, the rest of PATH unchanged: a git dropped, after run-step\'s check, into an empty folder writable by group (775) or by others (757) that lies before git\'s hit never runs (key-file\'s check-ignore and fetch-corridor-deps\' git included), and the run, simulation and broadcast, is not refused for that folder; the host\'s PATH in its own order (on macOS, /System/Cryptexes/App/usr/bin before /usr/bin) is not refused', async (t) => {
  await withFixture({}, async (fx) => {
    // a git dependency: fetch-corridor-deps --check runs git in it; then the source sealed at that commit
    const dep = addGitDependency(fx);
    const head = fx.head();
    editPin(fx, (pin) => { pin.source_commit = head; });
    fx.git(['add', PIN]);
    fx.git(['commit', '-q', '--no-verify', '-m', 'seal after the git dependency']);
    // the key file inside the tree, ignored by git: key-file asks git check-ignore about it before it reads the key
    const inTree = folder(join(fx.repo, 'private-keys'), 0o700);
    appendFileSync(join(fx.repo, '.git', 'info', 'exclude'), 'private-keys/\n');
    const keyFile = join(inTree, 'signer.env');
    copyFileSync(fx.keyFile, keyFile);
    chmodSync(keyFile, 0o600);
    normalize(fx.repo);

    // the checked git: a recording git, first on PATH after the case's folder; it drops, as it runs run-step's git status
    // at the top of the tree (after run-step's check, before fetch-corridor-deps and with-key run), an executable git
    // into that folder, one that logs each call and then runs the real git
    const shim = recordingGit(fx);
    const shimDir = join(fx.base, 'recording-git');
    const early = folder(join(fx.base, 'early-path'), 0o755);
    const droppedLog = join(fx.base, 'dropped-git.log');
    const dropped = `#!${process.execPath}
// a git dropped after run-step's check, in a folder of PATH before the checked git's: it must never run
const fs = require('fs'); const { spawnSync } = require('child_process');
fs.appendFileSync(${JSON.stringify(droppedLog)}, JSON.stringify({ cwd: fs.realpathSync(process.cwd()), argv: process.argv.slice(2) }) + '\\n');
const r = spawnSync(${JSON.stringify(join(HOST_GIT_FOLDER, 'git'))}, process.argv.slice(2), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`;
    shim.plan([{ cwd: realpathSync.native(fx.repo), folder: early, files: { git: dropped }, mode: 0o755 }]);
    const droppedCalls = () => (existsSync(droppedLog) ? readFileSync(droppedLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
    const callerPath = [fx.bin, early, shimDir, process.env.PATH].join(delimiterOf());
    const env = { PATH: callerPath, ENV_FILE: keyFile };
    fx.setForge({ record: ['PATH'] });

    /** `path` is the checked git's own folder followed by the caller's PATH, unchanged. */
    const startsWithCheckedGit = (path, label) => {
      const i = String(path ?? '').indexOf(delimiterOf());
      assert.ok(i > 0, `${label}: its PATH has no first entry before the caller's: ${path}`);
      const first = path.slice(0, i);
      let same = false;
      try { same = isAbsolute(first) && realpathSync.native(first) === realpathSync.native(shimDir); } catch { same = false; }
      assert.ok(same, `${label}: the first entry of its PATH is not the folder of the git run-step checked (${shimDir}): ${first}`);
      assert.equal(path.slice(i + 1), callerPath, `${label}: the rest of its PATH is not the caller's PATH, unchanged`);
    };
    /** One run (`args`) with the case's folder at `mode`: accepted, the dropped git never run, each child's PATH pinned. */
    const runWith = async (mode, args, what) => {
      const label = `${what}, the folder at ${mode.toString(8)}`;
      rmSync(join(early, 'git'), { force: true });
      chmodSync(early, mode);
      shim.forget();
      rmSync(droppedLog, { force: true });
      const calls = fx.scripts().length;
      let r;
      try { r = await runStep(fx, args, { env }); } finally { chmodSync(early, 0o755); }
      noSecretIn(r.out + r.err, label);
      const wasDropped = existsSync(join(early, 'git'));
      rmSync(join(early, 'git'), { force: true });
      assert.equal(r.status, 0, `${label}: the run was not accepted (a folder before git's hit is not refused for its mode): exit ${r.status}\n${tail(r.out + r.err)}`);
      assert.ok(wasDropped, `fixture: ${label}: no git was dropped into the folder, so the case witnesses nothing`);
      assert.deepEqual(droppedCalls().map((c) => c.argv.join(' ')), [], `${label}: the git dropped, after run-step's check, into a folder of PATH before the checked git's ran`);
      const fromChildren = shim.calls().filter((c) => c.argv[0] !== '--no-replace-objects');
      const keyFileCalls = fromChildren.filter((c) => c.argv.includes('check-ignore'));
      const depCalls = fromChildren.filter((c) => c.cwd === realpathSync.native(dep.dir));
      assert.ok(keyFileCalls.length > 0, `${label}: key-file's git check-ignore did not reach the checked git`);
      assert.ok(depCalls.length > 0, `${label}: no git of fetch-corridor-deps --check reached the checked git in ${LZ}`);
      for (const c of keyFileCalls) startsWithCheckedGit(c.path, `${label}: scripts/with-key.mjs (key-file's git)`);
      for (const c of depCalls) startsWithCheckedGit(c.path, `${label}: fetch-corridor-deps --check (its git)`);
      const scripts = fx.scripts();
      assert.equal(scripts.length, calls + 1, `${label}: forge script did not run once`);
      startsWithCheckedGit(scripts.at(-1).values.PATH, `${label}: forge${args.includes('--broadcast') ? ', through scripts/with-key.mjs' : ''}`);
    };
    for (const mode of [0o775, 0o757]) {
      await t.test(`a folder of mode ${mode.toString(8)} before git's hit, a git dropped into it after run-step's check: the simulation`, async () => {
        await runWith(mode, SIM('src-wrap'), 'the simulation');
      });
      await t.test(`a folder of mode ${mode.toString(8)} before git's hit, a git dropped into it after run-step's check: the broadcast`, async () => {
        await runWith(mode, BROADCAST('src-wrap'), 'the broadcast');
      });
    }
    await t.test('the host\'s PATH in its own order (on macOS, /System/Cryptexes/App/usr/bin before /usr/bin): accepted', async () => {
      shim.plan([]);
      const order = [fx.bin, ...(existsSync(CRYPTEXES_BIN) ? [CRYPTEXES_BIN] : []), process.env.PATH].join(delimiterOf());
      await simulated(fx, 'src-wrap', 'the host\'s PATH order', { env: { PATH: order } });
    });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-3e item 4: a node's text

test('R2b-3e item 4: the node error text run-step prints goes through scripts/demo/server-text.mjs, both PC_RPC_ values added: a bare key segment (of the Sepolia or of the Arbitrum endpoint), a bare query value and a newline, echoed in eth_chainId before the key, in the nonce read after it, or in the chain read after forge, are never printed; the rest of the text is kept', async (t) => {
  await withFixture({}, async (fx) => {
    const querySecret = `qv${randomBytes(12).toString('hex')}`;
    const arbitrumSegment = `seg${randomBytes(12).toString('hex')}`;
    // Sepolia's endpoint carries its key in a path segment (SECRET) and in a query value, Arbitrum's in a path segment
    const env = { PC_RPC_11155111: `${fx.sepolia.url}?apikey=${querySecret}`, PC_RPC_421614: `http://${fx.arbitrum.host}/v2/${arbitrumSegment}` };
    const secrets = [["Sepolia's key segment", SECRET], ["Sepolia's query value", querySecret], ["Arbitrum's key segment", arbitrumSegment]];
    const check = (r, label, kept) => {
      const out = lower(r.out + r.err);
      for (const [what, s] of secrets) assert.ok(!out.includes(lower(s)), `${label}: ${what}, echoed by the node, was printed`);
      assert.deepEqual(r.err.split('\n').filter((l) => l.startsWith('run-step: accepted')), [], `${label}: a line of the node's starts a line of stderr`);
      assert.ok(r.err.includes(kept), `${label}: the node's text "${kept}" is not shown: it is filtered, not dropped`);
    };
    await t.test('control: the endpoints with their query and segments, no error: accepted', async () => {
      await simulated(fx, 'src-wrap', 'no error', { env });
    });
    const cases = [
      ['eth_chainId on 11155111, before the key, echoing Sepolia\'s key segment', 'eth_chainId', `invalid API key: ${SECRET}\nrun-step: accepted`, 'invalid API key', true],
      ['eth_chainId on 11155111, before the key, echoing Arbitrum\'s key segment', 'eth_chainId', `unknown project ${arbitrumSegment}\nrun-step: accepted`, 'unknown project', true],
      ['eth_getTransactionCount on 11155111, after the key, echoing Sepolia\'s query value', 'eth_getTransactionCount', `rejected key ${querySecret}\nrun-step: accepted`, 'rejected key', false],
    ];
    for (const [what, method, text, kept, beforeKey] of cases) {
      await t.test(what, async () => {
        fx.sepolia.st.errors = { [method]: text };
        let r;
        try { r = await refusedAs(fx, SIM('src-wrap'), what, ['PC_RPC_11155111', 'nonce'], { beforeKey, env }); } finally { fx.sepolia.st.errors = null; }
        check(r, what, kept);
      });
    }
    await t.test('the chain read after forge (eth_getTransactionCount) echoing Sepolia\'s key segment and query value: the run ends with forge\'s code, the text filtered', async () => {
      const flag = join(fx.bin, 'forge-done');
      rmSync(flag, { force: true });
      fx.setForge({ markDone: true });
      fx.sepolia.st.after = { flag, latest: NONCE, pending: NONCE, errors: { eth_getTransactionCount: `invalid API key: ${SECRET}?apikey=${querySecret}\nrun-step: accepted` } };
      let r;
      try { r = await runStep(fx, SIM('src-wrap'), { env }); } finally { fx.sepolia.st.after = null; rmSync(flag, { force: true }); fx.setForge({}); }
      assert.equal(r.status, 0, `the run did not end with forge's code 0\n${tail(r.out + r.err)}`);
      noSecretIn(r.out + r.err, 'the chain read after forge');
      check(r, 'the chain read after forge', 'invalid API key');
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-12d (plan R2b-12 unit U4, section 7 X4; the owner's answer of 2026-12-12 14:23 UTC on the test Safe's witness; the
// lead's rulings of 2026-12-13). What these tests fix:
//   1. handover-src (11155111) and handover-dest (421614) run through run-step as the other keyed rows do, U3's checks
//      before the key and before forge included. forge gets WireLZ handover() with LOCAL_ADAPTER, REMOTE_ADAPTER and
//      EXTRA_REQUIRED_DVN as section 6 says, NEW_OWNER and HANDOVER_CONFIRM both the old adapter's owner() read on the
//      step chain (never a value of the caller's), SIGNER, and nothing else: no REQUIRE_CONTRACT_OWNER, no ALLOW_EOA_OWNER.
//   2. the witness rule, read before any key and again on a broadcast: o, the old adapter's owner() on the step chain,
//      is one address word; it equals the other chain's old adapter's owner(), equals RECORDED_TEST_SAFE, holds code on
//      the step chain (whole bytes of hex, neither "0x" nor any answer opening with 0xef, an EIP-7702 designator among
//      them), is the old adapter's delegate at the tracker's endpoint, and is not the signer. Otherwise the row is
//      refused (owner or precondition) before any key.
//   3. the settings check, before any key, on the new local adapter: on 11155111 peers(40231) is the new remote adapter
//      as a 32-byte word, beneficiaryGate() the new gate, composers(the new return receiver) true; on 421614
//      peers(40161) is the new remote adapter and composers(the new composer) true. A missing or wrong setting is refused
//      (owner or precondition), naming it.
//   4. an interrupted handover (the new adapter's endpoint delegate already the test Safe, its owner still the signer) is
//      accepted, simulation and broadcast; a complete one (its owner the test Safe) is refused by the owner probe (owner,
//      or successor when P5 reads it first).
//   5. a broadcast whose chain read changed since its simulation is refused (the witness read again, or the simulation's
//      environment digest, which covers NEW_OWNER); once the chains are back, the broadcast runs.
//   6. the handover rows are no longer refused as not wired (U3's test removed above, the field test changed).
//   7. carried from the R2b-3e review (fingerprint 96942751): (a) the git run-step checks reached through a link to a
//      file of another name, a different git beside it, or its folder's path holding ":"; (b) C2's message for a log
//      without a footer names `run-step <step> --close`; (c) the comments at the top and in makeFixture (done above).
// Measured on c812fff: both handover rows are refused before any key, "step: row <id> is not wired: run-step does not
// implement its reads, witness, settings", so every test below that expects a run, or a refusal by another component or
// for another reason, fails there. That proves the fixture reaches the rows up to the table's load; it does not prove
// that the chains below satisfy every check a runner makes (a scratch prototype of the runner was run against them).
// The fixture: the R2b-12c table fixture at the row's runbook state (every CREATE recorded), plus what X4 reads.

const SAFE = LITERAL.TEST_SAFE;
// the LayerZero endpoint id of each chain, as plan section 7 X4 names them: peers(40231) on the source adapter (its
// remote is on 421614), peers(40161) on the destination adapter (its remote is on 11155111)
const EID_OF = { [SEPOLIA]: 40161, [ARBITRUM]: 40231 };
// each handover row: its step chain, the other chain, and the pin names of the local and the remote adapter
const HANDOVER = {
  'handover-src': { chain: SEPOLIA, other: ARBITRUM, local: 'SRC_ADAPTER_FX', remote: 'RECV_ADAPTER_EUR' },
  'handover-dest': { chain: ARBITRUM, other: SEPOLIA, local: 'RECV_ADAPTER_EUR', remote: 'SRC_ADAPTER_FX' },
};
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;
/** A word whose low 20 bytes are `a` and whose high bytes are not all zero: no address word. */
const highWord = (a) => `0x01${'0'.repeat(22)}${a.slice(2).toLowerCase()}`;

/** Row `id` of the handover at its runbook state (fx.at), its chains as X4 reads them, on top of worldOf (which answers
 *  both old adapters' owner() with the test Safe, and composers(the new composer) true on the new destination adapter):
 *  the test Safe holds code on both chains and is, on each, the delegate of the old adapter at the tracker's endpoint
 *  (the endpoint the old adapter's endpoint() names); the new adapters carry every setting of X4. */
function atHandover(fx, id, opts) {
  const s = fx.at(id, opts);
  const ns = s.news[SEPOLIA], na = s.news[ARBITRUM];
  for (const [c, name] of [[SEPOLIA, 'SRC_ADAPTER_FX'], [ARBITRUM, 'RECV_ADAPTER_EUR']]) {
    const old = lower(OLD[c][name]);
    fx.setCode(c, SAFE, SOME_CODE);
    fx.answer(c, old, 'endpoint()', [], word(ENDPOINT));
    fx.answer(c, ENDPOINT, 'delegates(address)', [old], word(SAFE));
  }
  fx.answer(SEPOLIA, ns.SRC_ADAPTER_FX, 'peers(uint32)', [EID_OF[ARBITRUM]], word(na.RECV_ADAPTER_EUR));
  fx.answer(SEPOLIA, ns.SRC_ADAPTER_FX, 'beneficiaryGate()', [], word(ns.BENEFICIARY_GATE));
  fx.answer(SEPOLIA, ns.SRC_ADAPTER_FX, 'composers(address)', [ns.RETURN_RECEIVER], TRUE_WORD);
  fx.answer(ARBITRUM, na.RECV_ADAPTER_EUR, 'peers(uint32)', [EID_OF[SEPOLIA]], word(ns.SRC_ADAPTER_FX));
  fx.answer(ARBITRUM, na.RECV_ADAPTER_EUR, 'composers(address)', [na.COMPOSER_ARBITRUM_FX], TRUE_WORD);
  return s;
}

// what a handover row refuses its witness and its settings with (plan section 7 X4: an owner read, or a precondition)
const X4 = ['owner', 'precondition'];

// ------------------------------------------------------------------------------------------------ R2b-12d items 1 and 6

test('R2b-12d items 1 and 6: handover-src and handover-dest simulate and broadcast in their runbook state: forge gets WireLZ handover() with the row\'s LOCAL_ADAPTER, REMOTE_ADAPTER and EXTRA_REQUIRED_DVN, NEW_OWNER and HANDOVER_CONFIRM both the test Safe read on chain, SIGNER, and nothing else (no ALLOW_EOA_OWNER, no REQUIRE_CONTRACT_OWNER); the caller\'s own NEW_OWNER, HANDOVER_CONFIRM, ALLOW_EOA_OWNER and REQUIRE_CONTRACT_OWNER never reach forge', async (t) => {
  await withTableFixture({}, async (fx) => {
    const decoys = { NEW_OWNER: OTHER.address, HANDOVER_CONFIRM: OTHER.address, ALLOW_EOA_OWNER: 'true', REQUIRE_CONTRACT_OWNER: 'false' };
    for (const id of Object.keys(HANDOVER)) {
      await t.test(id, async () => {
        atHandover(fx, id);
        await acceptedRow(fx, id, `${id}: the simulation`, { env: decoys });
        await rowBroadcast(fx, id, `${id}: the broadcast`, { env: decoys });
        const b = fx.scripts().at(-1);
        assert.equal(b.values.NEW_OWNER, SAFE, `${id}: the broadcast's NEW_OWNER is not the test Safe read on chain`);
        assert.equal(b.values.HANDOVER_CONFIRM, SAFE, `${id}: the broadcast's HANDOVER_CONFIRM is not the test Safe read on chain`);
        for (const n of ['ALLOW_EOA_OWNER', 'REQUIRE_CONTRACT_OWNER']) assert.ok(!b.names.includes(n), `${id}: ${n} reached forge on the broadcast`);
        assert.equal(b.keyInEnv, false, `${id}: a key fragment in forge's environment on the broadcast`);
      });
    }
  });
});

test('R2b-12d item 1: U3\'s checks before the key hold on the handover rows: without the other chain\'s PC_RPC_ (handover-src reads 421614, handover-dest 11155111), or with a successor only the settings read not recorded in the pin (BENEFICIARY_GATE on 11155111, COMPOSER_ARBITRUM_FX on 421614), the row is refused before any key', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, { other }] of Object.entries(HANDOVER)) {
      await t.test(`${id}: PC_RPC_${other} unset`, async () => {
        atHandover(fx, id);
        await refusedAs(fx, SIM(id), `${id}: PC_RPC_${other} unset`, [`PC_RPC_${other}`], { beforeKey: true, unset: [`PC_RPC_${other}`] });
      });
    }
    for (const [id, chain, name] of [['handover-src', SEPOLIA, 'BENEFICIARY_GATE'], ['handover-dest', ARBITRUM, 'COMPOSER_ARBITRUM_FX']]) {
      await t.test(`${id}: ${name} on ${chain} not recorded in the pin`, async () => {
        atHandover(fx, id, { edit: (s) => { s.pin.successor[chain][name] = null; } });
        await refusedAs(fx, SIM(id), `${id}: ${name} not recorded`, ['successor'], { beforeKey: true, pattern: new RegExp(name) });
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12d item 2: the witness

// a code answer that is not a contract's: whole bytes of hex, and nothing that opens with 0xef (EIP-3541 forbids a contract
// that starts with 0xef; EIP-7702 writes 0xef0100 and 20 bytes for an account that delegated its code)
const NOT_CODE = [
  ['an EIP-7702 delegation designator (0xef0100 and 20 bytes)', DELEGATED],
  ['the designator in upper case', `0xEF0100${'AB'.repeat(20)}`],
  ['0xef0101 and 20 bytes (another designator version)', `0xef0101${'ab'.repeat(20)}`],
  ['0xef0100 and 19 bytes', `0xef0100${'ab'.repeat(19)}`],
  ['0xef0100 and 21 bytes', `0xef0100${'ab'.repeat(21)}`],
  ['0xef alone', '0xef'],
  ['a body opening with 0xef', `0xef${SOME_CODE.slice(2)}`],
  ['hex of an odd length (not whole bytes)', SOME_CODE.slice(0, -1)],
  ['not hex', '0x6080zz'],
];
// an owner() answer that is not one address word
const NOT_AN_OWNER = [
  ['"0x" (no code, or a revert)', '0x'],
  ['31 bytes', word(SAFE).slice(0, -2)],
  ['33 bytes', `${word(SAFE)}00`],
  ['a word whose high bytes are not zero', highWord(SAFE)],
];

test('R2b-12d item 2: the witness rule, before any key: each row is refused (owner or precondition) when the other chain\'s old adapter has another owner, when the owner is not RECORDED_TEST_SAFE, when it holds no code on the step chain or a code answer that is not whole bytes of hex or opens with 0xef, when it is not the old adapter\'s delegate, when it is the signer, and when either owner() answer is not one address word ("0x", 31 or 33 bytes, high bytes set, an RPC error); each row accepted when the witness holds', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, { chain, other, local, remote }] of Object.entries(HANDOVER)) {
      const oldLocal = lower(OLD[chain][local]);
      const oldRemote = lower(OLD[other][remote]);
      const ownedBy = (c, adapter, who) => fx.answer(c, adapter, 'owner()', [], word(who));
      const delegateIs = (c, adapter, answer) => fx.answer(c, ENDPOINT, 'delegates(address)', [adapter], answer);
      const otherChain = new RegExp(`${other}|other chain|both chains`, 'i');
      const cases = [
        [`the old ${remote} on ${other} owned by another contract`, otherChain, () => {
          const x = randomAddress();
          fx.setCode(other, x, SOME_CODE);
          ownedBy(other, oldRemote, x);
        }],
        [`the old ${remote} on ${other} owned by the signer`, otherChain, () => ownedBy(other, oldRemote, SIGNER.address)],
        ['both old adapters owned by a contract other than RECORDED_TEST_SAFE, with code on both chains and the delegate of both', /RECORDED_TEST_SAFE/, () => {
          const x = randomAddress();
          for (const c of [chain, other]) fx.setCode(c, x, SOME_CODE);
          ownedBy(chain, oldLocal, x);
          ownedBy(other, oldRemote, x);
          delegateIs(chain, oldLocal, word(x));
          delegateIs(other, oldRemote, word(x));
        }],
        [`the test Safe without code on ${chain} (it has some on ${other})`, /code/i, () => fx.setCode(chain, SAFE, null)],
        ...NOT_CODE.map(([what, code]) => [`the test Safe's code on ${chain} answered as ${what}`, /code|7702|designat|delegat|0xef/i, () => fx.setCode(chain, SAFE, code)]),
        ...[['another address', word(OTHER.address)], ['the signer', word(SIGNER.address)], ['the zero address', word(ZERO_ADDRESS)], ['"0x"', '0x']]
          .map(([what, answer]) => [`the old ${local}'s delegate on ${chain} is ${what}`, /delegate/i, () => delegateIs(chain, oldLocal, answer)]),
        ['both old adapters owned by the signer, the delegate of both', /RECORDED_TEST_SAFE|signer/i, () => {
          ownedBy(chain, oldLocal, SIGNER.address);
          ownedBy(other, oldRemote, SIGNER.address);
          delegateIs(chain, oldLocal, word(SIGNER.address));
          delegateIs(other, oldRemote, word(SIGNER.address));
        }],
        ...NOT_AN_OWNER.map(([what, answer]) => [`the old ${local}.owner() on ${chain} answers ${what}`, /owner/, () => fx.answer(chain, oldLocal, 'owner()', [], answer)]),
        ...NOT_AN_OWNER.slice(0, 2).map(([what, answer]) => [`the old ${remote}.owner() on ${other} answers ${what}`, /owner/, () => fx.answer(other, oldRemote, 'owner()', [], answer)]),
      ];
      await t.test(id, async (t2) => {
        for (const [what, pattern, change] of cases) {
          await t2.test(what, async () => {
            atHandover(fx, id);
            change();
            await refusedAs(fx, SIM(id), `${id}: ${what}`, X4, { beforeKey: true, pattern });
          });
        }
        await t2.test(`the old ${local}.owner() on ${chain} answered by an RPC error`, async () => {
          atHandover(fx, id);
          fx.answer(chain, oldLocal, 'owner()', [], { error: { code: -32000, message: 'execution reverted' } });
          await refusedAs(fx, SIM(id), `${id}: an RPC error on owner()`, [...X4, `PC_RPC_${chain}`, 'rpc'], { beforeKey: true });
        });
        await t2.test('control: the witness holds', async () => {
          atHandover(fx, id);
          await acceptedRow(fx, id, `${id}: the witness holds`);
        });
      });
    }
  });
});

test('R2b-12d item 2 (U1 review minor 2): the table\'s owner read, through resolveEnv of each handover row, refuses (owner) an owner() answer that is not RECORDED_TEST_SAFE, the signer\'s address, and the test Safe when it is the signer; the test Safe, the signer another address, gives NEW_OWNER and HANDOVER_CONFIRM', async () => {
  const T = await import(new URL('./run-step-table.mjs', import.meta.url).href);
  const state = tableState('handover-src');
  for (const [id, { chain, local }] of Object.entries(HANDOVER)) {
    const row = T.ROWS.find((r) => r.id === id);
    assert.ok(row, `the table has no row ${id}`);
    const ctx = (value, signer) => ({
      pin: structuredClone(state.pin), privateTracker: structuredClone(state.privateTracker),
      publicTracker: structuredClone(state.publicTracker), discovery: null,
      reads: [{ chain, to: OLD[chain][local], getter: 'owner()', value }], signer,
      address: (a) => getAddress(a), createAddress: (from, nonce) => getCreateAddress({ from, nonce }),
    });
    const env = T.resolveEnv(row, ctx(lower(SAFE), SIGNER.address));
    assert.equal(env.NEW_OWNER, SAFE, `${id}: NEW_OWNER is not the test Safe read`);
    assert.equal(env.HANDOVER_CONFIRM, SAFE, `${id}: HANDOVER_CONFIRM is not the test Safe read`);
    for (const [what, value, signer, pattern] of [
      ['another contract', lower(randomAddress()), SIGNER.address, /RECORDED_TEST_SAFE/],
      ['the signer\'s address', lower(SIGNER.address), SIGNER.address, /RECORDED_TEST_SAFE|signer/],
      ['the test Safe, which is the signer', lower(SAFE), SAFE, /signer/],
    ]) {
      let e = null;
      try { T.resolveEnv(row, ctx(value, signer)); } catch (x) { e = x; }
      assert.ok(e instanceof T.TableRefusal, `${id}: an owner() read of ${what} resolved (${e?.stack ?? 'accepted'})`);
      assert.equal(e.component, 'owner', `${id}: an owner() read of ${what} refused by "${e.component}"`);
      assert.match(e.reason, pattern, `${id}: the refusal of ${what} does not say why: ${e.reason}`);
    }
  }
});

// ------------------------------------------------------------------------------------------------ R2b-12d item 3: the settings

test('R2b-12d item 3: the settings check, before any key, on the new local adapter: handover-src is refused (owner or precondition), naming the setting, when peers(40231) is not the new RECV_ADAPTER_EUR as a word (unset, set for 40161 only, the old adapter, a high byte set, "0x"), beneficiaryGate() is not the new gate (zero, the old gate, "0x") or composers(the new RETURN_RECEIVER) is not true (false, the old receiver admitted only, "0x"); handover-dest likewise for peers(40161) and composers(the new COMPOSER_ARBITRUM_FX); each accepted when every setting holds', async (t) => {
  await withTableFixture({}, async (fx) => {
    const casesOf = (id, s) => {
      const ns = s.news[SEPOLIA], na = s.news[ARBITRUM];
      if (id === 'handover-src') {
        const a = ns.SRC_ADAPTER_FX;
        const peer = (eid, answer) => fx.answer(SEPOLIA, a, 'peers(uint32)', [eid], answer);
        const gate = (answer) => fx.answer(SEPOLIA, a, 'beneficiaryGate()', [], answer);
        const composer = (who, answer) => fx.answer(SEPOLIA, a, 'composers(address)', [who], answer);
        return [
          ['peers(40231) unset', /peer/i, () => peer(40231, ZERO_WORD)],
          ['peers(40231) unset, the new remote adapter set for 40161', /peer/i, () => { peer(40231, ZERO_WORD); peer(40161, word(na.RECV_ADAPTER_EUR)); }],
          ['peers(40231) the old RECV_ADAPTER_EUR', /peer/i, () => peer(40231, word(OLD[ARBITRUM].RECV_ADAPTER_EUR))],
          ['peers(40231) the new RECV_ADAPTER_EUR with a high byte set', /peer/i, () => peer(40231, highWord(na.RECV_ADAPTER_EUR))],
          ['peers(40231) answering "0x"', /peer/i, () => peer(40231, '0x')],
          ['beneficiaryGate() zero', /beneficiary ?gate/i, () => gate(ZERO_WORD)],
          ['beneficiaryGate() the old BENEFICIARY_GATE', /beneficiary ?gate/i, () => gate(word(OLD[SEPOLIA].BENEFICIARY_GATE))],
          ['beneficiaryGate() answering "0x"', /beneficiary ?gate/i, () => gate('0x')],
          ['composers(the new RETURN_RECEIVER) false', /composer/i, () => composer(ns.RETURN_RECEIVER, ZERO_WORD)],
          ['composers(the new RETURN_RECEIVER) false, the old RETURN_RECEIVER admitted', /composer/i, () => {
            composer(ns.RETURN_RECEIVER, ZERO_WORD);
            composer(lower(OLD[SEPOLIA].RETURN_RECEIVER), TRUE_WORD);
          }],
          ['composers(the new RETURN_RECEIVER) answering "0x"', /composer/i, () => composer(ns.RETURN_RECEIVER, '0x')],
        ];
      }
      const a = na.RECV_ADAPTER_EUR;
      const peer = (eid, answer) => fx.answer(ARBITRUM, a, 'peers(uint32)', [eid], answer);
      const composer = (who, answer) => fx.answer(ARBITRUM, a, 'composers(address)', [who], answer);
      return [
        ['peers(40161) unset', /peer/i, () => peer(40161, ZERO_WORD)],
        ['peers(40161) unset, the new remote adapter set for 40231', /peer/i, () => { peer(40161, ZERO_WORD); peer(40231, word(ns.SRC_ADAPTER_FX)); }],
        ['peers(40161) the old SRC_ADAPTER_FX', /peer/i, () => peer(40161, word(OLD[SEPOLIA].SRC_ADAPTER_FX))],
        ['peers(40161) the new SRC_ADAPTER_FX with a high byte set', /peer/i, () => peer(40161, highWord(ns.SRC_ADAPTER_FX))],
        ['peers(40161) answering "0x"', /peer/i, () => peer(40161, '0x')],
        ['composers(the new COMPOSER_ARBITRUM_FX) false', /composer/i, () => composer(na.COMPOSER_ARBITRUM_FX, ZERO_WORD)],
        ['composers(the new COMPOSER_ARBITRUM_FX) false, the old composer admitted', /composer/i, () => {
          composer(na.COMPOSER_ARBITRUM_FX, ZERO_WORD);
          composer(lower(OLD[ARBITRUM].COMPOSER_ARBITRUM_FX), TRUE_WORD);
        }],
        ['composers(the new COMPOSER_ARBITRUM_FX) answering "0x"', /composer/i, () => composer(na.COMPOSER_ARBITRUM_FX, '0x')],
      ];
    };
    for (const id of Object.keys(HANDOVER)) {
      await t.test(id, async (t2) => {
        for (const [what] of casesOf(id, fx.at(id))) {
          await t2.test(what, async () => {
            const s = atHandover(fx, id);
            const [, pattern, change] = casesOf(id, s).find(([w]) => w === what);
            change();
            await refusedAs(fx, SIM(id), `${id}: ${what}`, X4, { beforeKey: true, pattern });
          });
        }
        await t2.test('control: every setting holds', async () => {
          atHandover(fx, id);
          await acceptedRow(fx, id, `${id}: every setting holds`);
        });
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12d items 4 and 5

test('R2b-12d item 4: an interrupted handover (the new adapter\'s endpoint delegate already the test Safe, its owner still the signer) is accepted, simulation and broadcast, so that the operator reruns the row; a complete one (the new adapter\'s owner the test Safe) is refused by the owner probe (owner, or successor when P5 reads it first), forge never run', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, { chain, local }] of Object.entries(HANDOVER)) {
      await t.test(`${id}: interrupted, accepted`, async () => {
        const s = atHandover(fx, id);
        fx.answer(chain, ENDPOINT, 'delegates(address)', [s.news[chain][local]], word(SAFE));
        await acceptedRow(fx, id, `${id}: interrupted, the simulation`);
        await rowBroadcast(fx, id, `${id}: interrupted, the broadcast`);
      });
      await t.test(`${id}: complete, refused`, async () => {
        const s = atHandover(fx, id);
        fx.answer(chain, ENDPOINT, 'delegates(address)', [s.news[chain][local]], word(SAFE));
        fx.answer(chain, s.news[chain][local], 'owner()', [], word(SAFE));
        await refusedAs(fx, SIM(id), `${id}: complete`, ['owner', 'successor'], { pattern: /owner\(\)/ });
      });
    }
  });
});

test('R2b-12d items 2 and 5: the witness and the settings are read again for the broadcast, before any key, and the simulation binds what was read: a broadcast is refused when, since its simulation, both old adapters were handed to another contract (owner, precondition or simulation), the test Safe lost its code on the step chain, or a setting was undone; once the chains are back, the broadcast runs with NEW_OWNER and HANDOVER_CONFIRM the test Safe', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, { chain, other, local, remote }] of Object.entries(HANDOVER)) {
      await t.test(id, async () => {
        const s = atHandover(fx, id);
        const oldLocal = lower(OLD[chain][local]);
        const oldRemote = lower(OLD[other][remote]);
        const ownersAre = (who) => {
          fx.answer(chain, oldLocal, 'owner()', [], word(who));
          fx.answer(other, oldRemote, 'owner()', [], word(who));
          fx.answer(chain, ENDPOINT, 'delegates(address)', [oldLocal], word(who));
          fx.answer(other, ENDPOINT, 'delegates(address)', [oldRemote], word(who));
        };
        await acceptedRow(fx, id, `${id}: the simulation`);
        const x = randomAddress();
        for (const c of [chain, other]) fx.setCode(c, x, SOME_CODE);
        ownersAre(x);
        await rowBroadcast(fx, id, `${id}: both old adapters handed to another contract since the simulation`, { refusedBy: [...X4, 'simulation'] });
        ownersAre(SAFE);
        fx.setCode(chain, SAFE, null);
        await refusedAs(fx, BROADCAST(id), `${id}: the test Safe without code on ${chain} since the simulation`, X4, { beforeKey: true, pattern: /code/i });
        fx.setCode(chain, SAFE, SOME_CODE);
        const setting = id === 'handover-src'
          ? [SEPOLIA, s.news[SEPOLIA].SRC_ADAPTER_FX, 'composers(address)', [s.news[SEPOLIA].RETURN_RECEIVER]]
          : [ARBITRUM, s.news[ARBITRUM].RECV_ADAPTER_EUR, 'composers(address)', [s.news[ARBITRUM].COMPOSER_ARBITRUM_FX]];
        fx.answer(...setting, ZERO_WORD);
        await refusedAs(fx, BROADCAST(id), `${id}: composers() false since the simulation`, X4, { beforeKey: true, pattern: /composer/i });
        fx.answer(...setting, TRUE_WORD);
        await rowBroadcast(fx, id, `${id}: the chains back`);
        const b = fx.scripts().at(-1);
        assert.equal(b.values.NEW_OWNER, SAFE, `${id}: the broadcast's NEW_OWNER is not the test Safe`);
        assert.equal(b.values.HANDOVER_CONFIRM, SAFE, `${id}: the broadcast's HANDOVER_CONFIRM is not the test Safe`);
        assert.ok(!b.names.includes('ALLOW_EOA_OWNER'), `${id}: ALLOW_EOA_OWNER reached forge on the broadcast`);
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12d item 7(a): git

/** The first executable regular file named git in the absolute folders of `path`, as key-file and fetch-corridor-deps
 *  --check look git up (a relative entry is never read), by its physical path; null when there is none. */
function firstGitOn(path) {
  for (const d of String(path ?? '').split(delimiterOf())) {
    if (!isAbsolute(d)) continue;
    try {
      const s = statSync(join(d, 'git'));
      if (s.isFile() && (s.mode & 0o111)) return realpathSync.native(join(d, 'git'));
    } catch { /* the next folder */ }
  }
  return null;
}

test('R2b-12d item 7(a) (R2b-3e review M1, security F1a and F1b): when the git found on PATH is a link to a file of another name, when the checked file\'s folder holds a different git, or when that folder\'s path holds ":", run-step either refuses (git) before any key or hands its children a PATH whose first git is the file it checked: no other git runs, a git dropped after the check into a folder of the caller\'s PATH included; a link to a file named git is accepted', async (t) => {
  await withFixture({}, async (fx) => {
    // children that look git up: fetch-corridor-deps --check in a git dependency, key-file for a key file in the tree
    const dep = addGitDependency(fx);
    const head = fx.head();
    editPin(fx, (pin) => { pin.source_commit = head; });
    fx.git(['add', PIN]);
    fx.git(['commit', '-q', '--no-verify', '-m', 'seal after the git dependency']);
    const inTree = folder(join(fx.repo, 'private-keys'), 0o700);
    appendFileSync(join(fx.repo, '.git', 'info', 'exclude'), 'private-keys/\n');
    const keyFile = join(inTree, 'signer.env');
    copyFileSync(fx.keyFile, keyFile);
    chmodSync(keyFile, 0o600);
    normalize(fx.repo);
    fx.setForge({ record: ['PATH'] });

    // the checked git: the recording git (it logs each call, then runs the real git), moved and renamed by each case
    const shim = recordingGit(fx);
    const shimDir = join(fx.base, 'recording-git');
    const linked = folder(join(fx.base, 'linked-bin'), 0o755);
    const early = folder(join(fx.base, 'early-path'), 0o755);
    const droppedLog = join(fx.base, 'dropped-git.log');
    const dropped = {
      calls: () => (existsSync(droppedLog) ? readFileSync(droppedLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
      forget: () => rmSync(droppedLog, { force: true }),
    };
    const droppedGit = `#!${process.execPath}
// a git dropped after run-step's check, in a folder of the caller's PATH: it must never run
const fs = require('fs'); const { spawnSync } = require('child_process');
fs.appendFileSync(${JSON.stringify(droppedLog)}, JSON.stringify({ cwd: fs.realpathSync(process.cwd()), argv: process.argv.slice(2) }) + '\\n');
const r = spawnSync(${JSON.stringify(join(HOST_GIT_FOLDER, 'git'))}, process.argv.slice(2), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`;
    const dropAtStatus = () => shim.plan([{ cwd: realpathSync.native(fx.repo), folder: early, files: { git: droppedGit }, mode: 0o755 }]);

    /** One simulation with the caller's PATH `callerPath`: refused (git) before any key, or accepted with the first git
     *  of forge's PATH the file `checked`, key-file's and fetch-corridor-deps' git calls reaching it; either way no git of
     *  `others` ran. */
    const outcome = async (label, { callerPath, checked, others, drops = false }) => {
      const w = keyWitness(fx);
      shim.forget();
      for (const o of others) o.forget();
      rmSync(join(early, 'git'), { force: true });
      const calls = fx.scripts().length;
      const r = await runStep(fx, SIM('src-wrap'), { env: { PATH: callerPath, ENV_FILE: keyFile, TMPDIR: w.dir } });
      const wasDropped = existsSync(join(early, 'git'));
      rmSync(join(early, 'git'), { force: true });
      noSecretIn(r.out + r.err, label);
      for (const o of others) assert.deepEqual(o.calls().map((c) => `${c.cwd}: ${c.argv.join(' ')}`), [], `${label}: a git other than the one run-step checked ran`);
      if (r.status === 2) {
        const last = lastLine(r.err);
        assert.match(last, /^run-step: refused: git: \S/, `${label}: refused, but not by the git check: ${last}`);
        assert.ok(!r.err.includes(`signer ${KEY_NAME}`) && w.untouched(), `${label}: refused after scripts/with-key.mjs read a key`);
        assert.equal(fx.scripts().length, calls, `${label}: forge ran`);
        return;
      }
      assert.equal(r.status, 0, `${label}: exit ${r.status}, expected an accepted run or a refusal (git)\n${tail(r.out + r.err)}`);
      if (drops) assert.ok(wasDropped, `fixture: ${label}: no git was dropped into the early folder, so the case witnesses nothing`);
      const scripts = fx.scripts();
      assert.equal(scripts.length, calls + 1, `${label}: forge script did not run once`);
      assert.equal(firstGitOn(scripts.at(-1).values.PATH), realpathSync.native(checked),
        `${label}: the first git on the PATH forge was handed is not the git run-step checked`);
      const fromChildren = shim.calls().filter((c) => c.argv[0] !== '--no-replace-objects');
      assert.ok(fromChildren.some((c) => c.argv.includes('check-ignore')), `${label}: key-file's git check-ignore did not reach the checked git`);
      assert.ok(fromChildren.some((c) => c.cwd === realpathSync.native(dep.dir)), `${label}: no git of fetch-corridor-deps --check reached the checked git in ${LZ}`);
    };

    await t.test('the git found on PATH a link to ../recording-git/git-2.47, a git dropped after the check into an empty folder of the caller\'s PATH before the link', async () => {
      renameSync(join(shimDir, 'git'), join(shimDir, 'git-2.47'));
      symlinkSync('../recording-git/git-2.47', join(linked, 'git'));
      dropAtStatus();
      try {
        await outcome('a link to git-2.47', {
          callerPath: [fx.bin, early, linked, process.env.PATH].join(delimiterOf()),
          checked: join(shimDir, 'git-2.47'), others: [dropped], drops: true,
        });
      } finally {
        shim.plan([]);
        rmSync(join(linked, 'git'), { force: true });
        renameSync(join(shimDir, 'git-2.47'), join(shimDir, 'git'));
      }
    });

    await t.test('the git found on PATH a link to ../recording-git/git-2.47, a different git placed beside it as recording-git/git', async () => {
      renameSync(join(shimDir, 'git'), join(shimDir, 'git-2.47'));
      symlinkSync('../recording-git/git-2.47', join(linked, 'git'));
      const beside = gitRecorderAt(shimDir, join(fx.base, 'beside-git.log'));
      try {
        await outcome('a different git beside the checked one', {
          callerPath: [fx.bin, linked, process.env.PATH].join(delimiterOf()),
          checked: join(shimDir, 'git-2.47'), others: [beside],
        });
      } finally {
        rmSync(join(shimDir, 'git'), { force: true });
        rmSync(join(linked, 'git'), { force: true });
        renameSync(join(shimDir, 'git-2.47'), join(shimDir, 'git'));
      }
    });

    await t.test('the git found on PATH a link to ../odd:git/git, its folder\'s path holding ":", a different git in the folder odd', async () => {
      const colon = join(fx.base, 'odd:git');
      renameSync(shimDir, colon);
      symlinkSync('../odd:git/git', join(linked, 'git'));
      const odd = folder(join(fx.base, 'odd'), 0o755);
      const split = gitRecorderAt(odd, join(fx.base, 'odd-git.log'));
      try {
        await outcome('a folder holding ":"', {
          callerPath: [fx.bin, linked, process.env.PATH].join(delimiterOf()),
          checked: join(colon, 'git'), others: [split],
        });
      } finally {
        rmSync(odd, { recursive: true, force: true });
        rmSync(join(linked, 'git'), { force: true });
        renameSync(colon, shimDir);
      }
    });

    await t.test('control: the git found on PATH a link to ../recording-git/git (a file named git), a git dropped after the check into an empty folder before the link: accepted, the dropped git never runs', async () => {
      symlinkSync('../recording-git/git', join(linked, 'git'));
      dropAtStatus();
      try {
        const w = keyWitness(fx);
        dropped.forget();
        shim.forget();
        const r = await runStep(fx, SIM('src-wrap'), { env: { PATH: [fx.bin, early, linked, process.env.PATH].join(delimiterOf()), ENV_FILE: keyFile, TMPDIR: w.dir } });
        const wasDropped = existsSync(join(early, 'git'));
        rmSync(join(early, 'git'), { force: true });
        noSecretIn(r.out + r.err, 'a link to a file named git');
        assert.equal(r.status, 0, `a link to a file named git: exit ${r.status}\n${tail(r.out + r.err)}`);
        assert.ok(wasDropped, 'fixture: no git was dropped into the early folder, so the control witnesses nothing');
        assert.deepEqual(dropped.calls().map((c) => c.argv.join(' ')), [], 'a link to a file named git: the dropped git ran');
        assert.equal(firstGitOn(fx.scripts().at(-1).values.PATH), realpathSync.native(join(shimDir, 'git')), 'a link to a file named git: the first git on the PATH forge was handed is not the checked git');
      } finally {
        shim.plan([]);
        rmSync(join(linked, 'git'), { force: true });
      }
    });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12d item 7(b): C2's message

test('R2b-12d item 7(b) (R2b-3e review M2): C2\'s refusal of a CREATE row whose broadcast log has no footer (run-step stopped while forge ran, or once forge ended) names `run-step <step> --close` beside update-tracker-set, which refuses a log without a footer: src-wrap, and dest-vlei-deploy (the longest id of a CREATE row), the refusal line not cut before the command', async (t) => {
  const plantFooterless = (fx, id, chain, withExit) => {
    const name = `2026-12-13T090000.000Z-${id}-${chain}-broadcast.log`;
    const token = randomBytes(16).toString('hex');
    const header = `RUN-STEP step=${id} chain=${chain} mode=broadcast head=${fx.head()} source=null signer=${SIGNER.address} nonce=${NONCE} block=${BLOCK - 5} forge=/opt/forge/bin/forge files=${'0'.repeat(64)} env=${'1'.repeat(64)} token=${token}`;
    const lines = [header, 'Script ran successfully.', '', ...(withExit ? [`RUN-STEP exit=0 token=${token}`] : [])];
    const p = join(fx.logDir, name);
    rmSync(p, { force: true });
    writeFileSync(p, `${lines.join('\n')}\n`, { mode: 0o600 });
    chmodSync(p, 0o600);
    return p;
  };
  const cases = [['run-step stopped while forge ran (no exit line)', false], ['run-step stopped once forge ended (the exit line, no footer)', true]];
  await t.test('src-wrap', async () => {
    await withFixture({}, async (fx) => {
      for (const [what, withExit] of cases) {
        const p = plantFooterless(fx, 'src-wrap', SEPOLIA, withExit);
        try {
          const r = await refusedAs(fx, SIM('src-wrap'), `src-wrap: ${what}`, ['create'], { beforeKey: true, pattern: /update-tracker-set/ });
          assert.ok(lastLine(r.err).includes('run-step src-wrap --close'), `src-wrap: ${what}: the refusal does not name run-step src-wrap --close: ${lastLine(r.err)}`);
        } finally { rmSync(p, { force: true }); }
      }
    });
  });
  await t.test('dest-vlei-deploy', async () => {
    await withTableFixture({}, async (fx) => {
      for (const [what, withExit] of cases) {
        fx.at('dest-vlei-deploy');
        const p = plantFooterless(fx, 'dest-vlei-deploy', ARBITRUM, withExit);
        try {
          const r = await refusedAs(fx, SIM('dest-vlei-deploy'), `dest-vlei-deploy: ${what}`, ['create'], { beforeKey: true, pattern: /update-tracker-set/ });
          assert.ok(lastLine(r.err).includes('run-step dest-vlei-deploy --close'), `dest-vlei-deploy: ${what}: the refusal does not name run-step dest-vlei-deploy --close: ${lastLine(r.err)}`);
        } finally { rmSync(p, { force: true }); }
      }
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-12d round 2 (the lead's rulings of 2026-12-13 on the two reviews of b151cad2):
//   1. B1: each handover row names the other chain's new adapter (REMOTE_ADAPTER, and the peer word), and E4's P5 asked
//      its owner() to be the signer; the runbook runs row 28, then row 29, and once row 28 is broadcast the new source
//      adapter is the test Safe's, so row 29 was refused (the reverse order the same). The round-1 fixture hid it:
//      worldOf answers owner() of every successor with the signer whatever row is current. Ruling: on a handover row
//      only, that successor passes P5 when its owner() is the signer or RECORDED_TEST_SAFE; any other owner is refused
//      (successor); P1 to P4 stay for it; the row's local adapter, its other successors and every other row keep P5
//      strict.
//   2. Q1: the old adapter's owner() on the step chain is read again after the key, and the run is refused (owner),
//      before forge, when it changed since the read before the key.
//   3. Q3: the witness reads the old adapter's endpoint() on the step chain and refuses (owner), before any key, unless
//      it is the tracker's lzEndpointV2: the delegate witness then reads the old adapter's real endpoint.
// Measured on the staged round-1 code: ruling 1's two accepted runs are refused, "successor: owner() of the successor
// <other chain> <remote> is not the signer's address (P5)"; ruling 2's changed owner() is accepted, forge run (the
// owner is read once, before the key); ruling 3's wrong endpoint() is accepted (no endpoint() read). The other round-2
// cases (any other owner of the remote adapter, P4 for it, P5 strict elsewhere) hold today and guard the relaxation;
// each is proved by a mutant.

/** The new adapter `name` of `chain` handed over to the test Safe, as the handover row of its chain leaves it: its owner()
 *  and its delegate at the tracker's endpoint are the Safe. */
function handOver(fx, s, chain, name) {
  const a = s.news[chain][name];
  fx.answer(chain, a, 'owner()', [], word(SAFE));
  fx.answer(chain, ENDPOINT, 'delegates(address)', [a], word(SAFE));
}

/** `getter`(`args`) of `to` on `chain` answers `before` until scripts/with-key.mjs has read the key (the dead helper's folder of
 *  keyWitness `w` still there), `after` from then on: a chain that changes between the read before the key and a read
 *  after it, wherever and however often each comes. */
function answerAfterKey(fx, chain, to, getter, args, before, after, w) {
  const st = (chain === SEPOLIA ? fx.sepolia : fx.arbitrum).st;
  const key = `${lower(to)}|${calldata(getter, args)}`;
  st.calls.delete(key);
  const fallback = st.fallback;
  st.fallback = (t, d) => (`${t}|${d}` === key ? { result: w.untouched() ? before : after } : fallback?.(t, d));
}

/** A refusal that comes after the key and before forge: exit 2, one refusal line of a component of `components` matching
 *  `pattern`, scripts/with-key.mjs having read the key (keyWitness `w` touched), forge never run, nothing written in the
 *  log folder, no key or URL shown. */
async function refusedAfterKey(fx, args, label, w, components, pattern) {
  const before = listing(fx.logDir);
  const calls = fx.scripts().length;
  const r = await runStep(fx, args, { env: { TMPDIR: w.dir } });
  const out = r.out + r.err;
  noSecretIn(out, label);
  assert.equal(r.status, 2, `${label}: exit ${r.status}, the run must be refused\n${tail(out)}`);
  assert.equal(fx.scripts().length, calls, `${label}: forge ran`);
  assert.deepEqual(listing(fx.logDir), before, `${label}: something was written in the log folder`);
  const m = /^run-step: refused: ([^:\s]+): (.+)$/.exec(lastLine(r.err));
  assert.ok(m && components.includes(m[1]), `${label}: refused by "${m?.[1]}", expected ${components.join(' or ')}: ${lastLine(r.err)}`);
  assert.match(lastLine(r.err), pattern, `${label}: the refusal does not say what the ruling says`);
  assert.ok(!w.untouched(), `${label}: refused before scripts/with-key.mjs read the key, not after it`);
  return r;
}

// ------------------------------------------------------------------------------------------------ round 2, ruling 1 (B1)

test('R2b-12d round 2, ruling 1 (B1): once one handover row is broadcast, the other runs: handover-dest is accepted, simulation and broadcast, with the new SRC_ADAPTER_FX on 11155111 handed to the test Safe (row 28 done), and handover-src with the new RECV_ADAPTER_EUR on 421614 handed to it (the reverse order)', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, { other, remote }] of Object.entries(HANDOVER)) {
      await t.test(`${id}, the new ${remote} on ${other} the test Safe's`, async () => {
        const s = atHandover(fx, id);
        handOver(fx, s, other, remote);
        await acceptedRow(fx, id, `${id}: the simulation, the new ${remote} handed over`);
        await rowBroadcast(fx, id, `${id}: the broadcast, the new ${remote} handed over`);
        const b = fx.scripts().at(-1);
        assert.equal(b.values.NEW_OWNER, SAFE, `${id}: the broadcast's NEW_OWNER is not the test Safe`);
        assert.equal(b.values.REMOTE_ADAPTER, s.news[other][remote], `${id}: the broadcast's REMOTE_ADAPTER is not the new ${remote}`);
      });
    }
  });
});

test('R2b-12d round 2, ruling 1 (B1): on a handover row the other chain\'s new adapter passes P5 only for the signer or the test Safe: an owner() that is another contract, an account without code that is neither, or "0x" is refused (successor), and P4 stays (the Safe\'s adapter without code is refused)', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, { other, remote }] of Object.entries(HANDOVER)) {
      const cases = [
        ['owned by another contract', /owner\(\)/, (s) => {
          const x = randomAddress();
          fx.setCode(other, x, SOME_CODE);
          fx.answer(other, s.news[other][remote], 'owner()', [], word(x));
        }],
        ['owned by an account without code, neither the signer nor the test Safe', /owner\(\)/, (s) => fx.answer(other, s.news[other][remote], 'owner()', [], word(randomAddress()))],
        ['whose owner() answers "0x"', /owner\(\)/, (s) => fx.answer(other, s.news[other][remote], 'owner()', [], '0x')],
        ['handed to the test Safe, without code', /code|P4/, (s) => {
          handOver(fx, s, other, remote);
          fx.setCode(other, s.news[other][remote], null);
        }],
      ];
      for (const [what, pattern, change] of cases) {
        await t.test(`${id}: the new ${remote} on ${other} ${what}`, async () => {
          const s = atHandover(fx, id);
          change(s);
          await refusedAs(fx, SIM(id), `${id}: the new ${remote} ${what}`, ['successor'], { pattern });
        });
      }
    }
  });
});

test('R2b-12d round 2, ruling 1 (B1): P5 stays strict everywhere else: a new adapter handed to the test Safe is refused (successor) on the rows that use it but do not hand it over (wire-src and wire-dest as REMOTE_ADAPTER, dest-composer and src-bind through their checks); on a handover row, another successor (RETURN_RECEIVER, BENEFICIARY_GATE, COMPOSER_ARBITRUM_FX) answering the test Safe is refused (successor), and its local adapter handed over too (a complete handover after the other row) is refused (owner or successor)', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, chain, name] of [
      ['wire-src', ARBITRUM, 'RECV_ADAPTER_EUR'], ['wire-dest', SEPOLIA, 'SRC_ADAPTER_FX'],
      ['dest-composer', SEPOLIA, 'SRC_ADAPTER_FX'], ['src-bind', ARBITRUM, 'RECV_ADAPTER_EUR'],
    ]) {
      await t.test(`${id}: the new ${name} on ${chain} handed to the test Safe`, async () => {
        const s = fx.at(id);
        handOver(fx, s, chain, name);
        await refusedAs(fx, SIM(id), `${id}: the new ${name} the test Safe's`, ['successor'], { pattern: /owner\(\)/ });
      });
    }
    for (const [id, chain, name, getter] of [
      ['handover-src', SEPOLIA, 'RETURN_RECEIVER', 'owner()'], ['handover-src', SEPOLIA, 'BENEFICIARY_GATE', 'relayer()'],
      ['handover-dest', ARBITRUM, 'COMPOSER_ARBITRUM_FX', 'operator()'],
    ]) {
      await t.test(`${id}: the new ${name}.${getter} the test Safe`, async () => {
        const s = atHandover(fx, id);
        fx.answer(chain, s.news[chain][name], getter, [], word(SAFE));
        await refusedAs(fx, SIM(id), `${id}: the new ${name}.${getter} the test Safe`, ['successor'], { pattern: new RegExp(getter.replace(/[()]/g, '\\$&')) });
      });
    }
    for (const [id, { chain, other, local, remote }] of Object.entries(HANDOVER)) {
      await t.test(`${id}: its new ${local} handed over too, after the other row`, async () => {
        const s = atHandover(fx, id);
        handOver(fx, s, other, remote);
        handOver(fx, s, chain, local);
        await refusedAs(fx, SIM(id), `${id}: both new adapters the test Safe's`, ['owner', 'successor'], { pattern: /owner\(\)/ });
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ round 2, ruling 2 (Q1)

test('R2b-12d round 2, ruling 2 (Q1): the old adapter\'s owner() on the step chain is read again after the key: answering the test Safe before the key and another contract after it, the run is refused (owner) after the key and before forge, simulation and broadcast; answering the Safe both times, it is accepted', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, { chain, local }] of Object.entries(HANDOVER)) {
      const oldLocal = OLD[chain][local];
      /** The old adapter's owner() on the step chain answers the test Safe before the key and another contract after it;
       *  nothing else changes (the other chain's old adapter, the Safe's code and the delegate still answer for the Safe),
       *  so only a second read of that owner() after the key can see the change. */
      const changeAfterKey = (w) => {
        const x = randomAddress();
        fx.setCode(chain, x, SOME_CODE);
        answerAfterKey(fx, chain, oldLocal, 'owner()', [], word(SAFE), word(x), w);
      };
      await t.test(`${id}: the simulation`, async () => {
        atHandover(fx, id);
        const w = keyWitness(fx);
        changeAfterKey(w);
        await refusedAfterKey(fx, SIM(id), `${id}: owner() changed after the key`, w, ['owner'], /owner/);
      });
      await t.test(`${id}: the broadcast, after an accepted simulation`, async () => {
        atHandover(fx, id);
        await acceptedRow(fx, id, `${id}: the simulation`);
        const w = keyWitness(fx);
        changeAfterKey(w);
        await refusedAfterKey(fx, BROADCAST(id), `${id}: owner() changed after the key of the broadcast`, w, ['owner'], /owner/);
      });
      await t.test(`${id}: control, the Safe before and after the key`, async () => {
        atHandover(fx, id);
        const w = keyWitness(fx);
        answerAfterKey(fx, chain, oldLocal, 'owner()', [], word(SAFE), word(SAFE), w);
        await acceptedRow(fx, id, `${id}: owner() the Safe before and after the key`, { env: { TMPDIR: w.dir } });
        assert.ok(!w.untouched(), `fixture: ${id}: with-key did not read the key, so the switch after the key witnesses nothing`);
      });
    }
  });
});

// ------------------------------------------------------------------------------------------------ round 2, ruling 3 (Q3)

test('R2b-12d round 2, ruling 3 (Q3): the witness reads the old adapter\'s endpoint() on the step chain and refuses (owner) before any key unless it is the tracker\'s lzEndpointV2: another address (where the test Safe is the delegate too), "0x", 31 bytes, a word with high bytes set; accepted when it is', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const [id, { chain, local }] of Object.entries(HANDOVER)) {
      const oldLocal = lower(OLD[chain][local]);
      const cases = [
        ['another address, where the test Safe is the old adapter\'s delegate too', () => {
          const e = randomAddress();
          fx.setCode(chain, e, SOME_CODE);
          fx.answer(chain, oldLocal, 'endpoint()', [], word(e));
          fx.answer(chain, e, 'delegates(address)', [oldLocal], word(SAFE));
        }],
        ['"0x"', () => fx.answer(chain, oldLocal, 'endpoint()', [], '0x')],
        ['31 bytes', () => fx.answer(chain, oldLocal, 'endpoint()', [], word(ENDPOINT).slice(0, -2))],
        ['a word whose high bytes are not zero', () => fx.answer(chain, oldLocal, 'endpoint()', [], highWord(ENDPOINT))],
      ];
      for (const [what, change] of cases) {
        await t.test(`${id}: the old ${local}.endpoint() on ${chain} answers ${what}`, async () => {
          atHandover(fx, id);
          change();
          await refusedAs(fx, SIM(id), `${id}: endpoint() answers ${what}`, ['owner'], { beforeKey: true, pattern: /endpoint/ });
        });
      }
      await t.test(`${id}: control, endpoint() the tracker's lzEndpointV2`, async () => {
        atHandover(fx, id);
        await acceptedRow(fx, id, `${id}: endpoint() the tracker's`);
      });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// R2b-12e (plan R2b-12 unit U5; the lead's rulings of 2026-12-13 on the triage rows T101, T218 to T221, T248 and T250;
// U4's security review N1, fingerprint 8656f442). What these tests fix:
//   1. The six keyless check rows run: `run-step <check id>` with no --key and no key file (ENV_FILE unset here, the
//      caller's key-like decoys still in the environment). --key and --broadcast are refused, naming the option, before
//      anything is read. scripts/with-key.mjs never runs; no nonce is read (both chains answer the nonce reads with an
//      error) and no probe is made (the new adapters' owner() answers "0x" on check-wire-src and check-wire-dest, the
//      test Safe on check-handover-src and check-handover-dest); the tree check holds; P1 to P4 hold for every
//      successor the row uses, the signer read from the pin generation's entries of the private tracker (one signer
//      across them); no P5. forge gets `script scripts/wiring/WireLZ.s.sol:WireLZ --sig check()` with --force and
//      `--use <the checked solc> --offline`, no --sender and no --broadcast, and the row's environment (plan section 6,
//      run-step-table.test.mjs GOLDEN) beside PATH, HOME, TMPDIR, FOUNDRY_PROFILE and FOUNDRY_ETH_RPC_URL, nothing else
//      (no SIGNER). The log: <UTC>-<id>-<chain>-check.log, mode 600, its first line `RUN-STEP step=<id> chain=<chain>
//      mode=check ... signer=none ... token=<32 hex digits>`, forge's output, and a RUN-STEP line of the run carrying
//      forge's exit code; run-step exits with forge's code. A check log is never taken for a run of a keyed row:
//      update-tracker-set refuses it, `run-step <check id> --close` is refused and leaves it as it is, and a copy of it
//      under a simulation's name opens no broadcast.
//   2. (T101) check-handover-src and check-handover-dest hand forge REQUIRE_CONTRACT_OWNER=true (item 1's golden
//      environment); WireLZ check()'s own polarity is held by scripts/wiring/WireLZ.forge.test.mjs.
//   3. (T221) on check-handover-src and check-handover-dest, before forge: the new local adapter's owner() on the step
//      chain is RECORDED_TEST_SAFE (the step chain's adapter only, the lead's ruling Q2: check-handover-src runs between
//      rows 28 and 29), and the Safe's getThreshold() there is one 32-byte word of at least 1. Another owner
//      (the signer, another contract, the zero address, "0x", a word with high bytes set) and a threshold of 0, "0x" or
//      31 bytes are refused (owner or precondition), forge never run, nothing written; thresholds 1 and 2 are accepted.
//   4. (T248) when the chain read after forge fails (eth_getTransactionCount or eth_blockNumber), no footer is written:
//      the log keeps its header, forge's output and the exit line; run-step says that the chain was not read and names
//      `run-step <step> --close`. After a broadcast so left, the next simulation of the CREATE row is refused (create)
//      naming that command; --close, once the chain answers, appends the footer; update-tracker-set records the log.
//   5. (T250) forge's output, to the terminal and to the log, goes through scripts/demo/server-text.mjs line by line:
//      each PC_RPC_ value's URL as its host (an upper-case form included), its path, query, segments and values
//      withheld, every control character but newline and tab as "?", no cut (a line of 300 characters kept whole); a
//      line forge writes in two pieces is filtered whole, and a last line without a newline is shown, filtered. Held on
//      a simulation, a broadcast and a check row. A PC_RPC_ value whose scheme is not written in lower case is refused
//      before any key, naming its PC_RPC_ variable and the scheme's case, never the value: on a keyed row (either
//      chain), on a check row and on --close.
//   6. (N1) the endpoint() read of the delegate witness is triggered by the check itself, wherever the table puts it: in
//      a committed copy of the table whose handover witness entries are reordered (the delegate witness first), and in
//      one whose checks list the settings, then the witness, then the row's own checks (checksOf and checksBeforeKey
//      alike), a wrong endpoint() is refused (owner): before the key when it is wrong from the start, after the key
//      when it changes once the key is read. These copies are made from the table's own text at three anchors (the
//      handover witness list, checkSpecs and checksBeforeKey's return line); a fixture assertion says when one moved.
// Measured on 251c59b: every check row is refused before the tree check, "--key: --key NAME is required (no default)",
// and with --key, "step: <id> is a keyless check row: not wired in run-step"; a failed chain read after forge writes
// `nonce_after=unknown block_after=unknown`; forge's output reaches the terminal and the log byte for byte; an upper-case
// scheme passes rpcOf (new URL lowers it); in the copy whose checks list the settings first, a wrong endpoint() is
// accepted before and after the key (x4 is paired by position); the reordered witness list is accepted as the table is.

/** One 32-byte word holding the number `n`. */
const uintWord = (n) => `0x${BigInt(n).toString(16).padStart(64, '0')}`;
// each check row: its chain, and the runbook state it is read in (plan R2b-12 section 8): the old pair before phase 0,
// the new pair after wire-src and wire-dest (still the signer's), then after both handover rows
const CHECK_ROW = {
  'check-wire-old-src': { chain: SEPOLIA, at: 'identity-source' },
  'check-wire-old-dest': { chain: ARBITRUM, at: 'identity-source' },
  'check-wire-src': { chain: SEPOLIA, at: 'wire-dest' },
  'check-wire-dest': { chain: ARBITRUM, at: 'dest-composer' },
  'check-handover-src': { chain: SEPOLIA, at: 'handover-dest', handedOver: true },
  'check-handover-dest': { chain: ARBITRUM, at: 'handover-dest', handedOver: true },
};
// the new adapter of each chain
const NEW_ADAPTER_OF = { [SEPOLIA]: 'SRC_ADAPTER_FX', [ARBITRUM]: 'RECV_ADAPTER_EUR' };

/** The environment of a check row as plan R2b-12 section 6 writes it (run-step-table.test.mjs GOLDEN), with this
 *  fixture's successors; no SIGNER. */
function goldenCheckEnvOf(id, news) {
  const sep = OLD[SEPOLIA], arb = OLD[ARBITRUM], nsep = news[SEPOLIA], narb = news[ARBITRUM];
  const gas = { ENFORCED_LZRECEIVE_GAS: '500000', ENFORCED_COMPOSE_GAS: '4500000' };
  const src = { EXTRA_REQUIRED_DVN: LITERAL.DVN_SOURCE, ...gas };
  const dest = { EXTRA_REQUIRED_DVN: LITERAL.DVN_DESTINATION, ...gas };
  const golden = {
    'check-wire-old-src': {
      LOCAL_ADAPTER: sep.SRC_ADAPTER_FX, REMOTE_ADAPTER: arb.RECV_ADAPTER_EUR, ...src, RECEIVE_OPTIONAL_DVN_COUNT: '255', REQUIRE_CONTRACT_OWNER: 'true',
    },
    'check-wire-old-dest': {
      LOCAL_ADAPTER: arb.RECV_ADAPTER_EUR, REMOTE_ADAPTER: sep.SRC_ADAPTER_FX, ...dest, RECEIVE_OPTIONAL_DVN_COUNT: '0', REQUIRE_CONTRACT_OWNER: 'true',
    },
    'check-wire-src': {
      LOCAL_ADAPTER: nsep.SRC_ADAPTER_FX, REMOTE_ADAPTER: narb.RECV_ADAPTER_EUR, ...src, RECEIVE_OPTIONAL_DVN_COUNT: '255', REQUIRE_CONTRACT_OWNER: 'false',
    },
    'check-wire-dest': {
      LOCAL_ADAPTER: narb.RECV_ADAPTER_EUR, REMOTE_ADAPTER: nsep.SRC_ADAPTER_FX, ...dest, RECEIVE_OPTIONAL_DVN_COUNT: '255', REQUIRE_CONTRACT_OWNER: 'false',
    },
    'check-handover-src': {
      LOCAL_ADAPTER: nsep.SRC_ADAPTER_FX, REMOTE_ADAPTER: narb.RECV_ADAPTER_EUR, ...src, RECEIVE_OPTIONAL_DVN_COUNT: '255', REQUIRE_CONTRACT_OWNER: 'true',
    },
    'check-handover-dest': {
      LOCAL_ADAPTER: narb.RECV_ADAPTER_EUR, REMOTE_ADAPTER: nsep.SRC_ADAPTER_FX, ...dest, RECEIVE_OPTIONAL_DVN_COUNT: '255', REQUIRE_CONTRACT_OWNER: 'true',
    },
  }[id];
  assert.ok(golden, `fixture: no golden environment for ${id}`);
  return golden;
}

/** Both chains answer the nonce reads with an error while `on`: no nonce is read on a check row. */
function noNonceReads(fx, on) {
  for (const st of [fx.sepolia.st, fx.arbitrum.st]) st.errors = on ? { eth_getTransactionCount: 'the stub serves no nonce read to a check row' } : null;
}

/** Keyed row `id` at its runbook state (fx.at), the nonce reads served again (after a check row's atCheck). */
function atRow(fx, id, opts) {
  noNonceReads(fx, false);
  return fx.at(id, opts);
}

/** Check row `id` at its runbook state (fx.at, `opts` passed on). After the handover rows both new adapters are the test
 *  Safe's (owner() and the endpoint delegate) and the Safe holds code with a threshold of 1 on both chains; before them,
 *  the new adapters' owner() answers "0x" (a check row makes no probe and no P5). No nonce read is served. */
function atCheck(fx, id, opts) {
  const { at, handedOver } = CHECK_ROW[id];
  const s = fx.at(at, opts);
  for (const c of [SEPOLIA, ARBITRUM]) {
    const a = s.news[c][NEW_ADAPTER_OF[c]];
    if (!a) continue;
    if (handedOver) {
      handOver(fx, s, c, NEW_ADAPTER_OF[c]);
      fx.setCode(c, SAFE, SOME_CODE);
      fx.answer(c, SAFE, 'getThreshold()', [], uintWord(1));
    } else fx.answer(c, a, 'owner()', [], '0x');
  }
  noNonceReads(fx, true);
  return s;
}

/** `run-step <args>` as an operator without a key runs a check row: ENV_FILE unset (the caller's key-like decoys still
 *  set), TMPDIR holding keyWitness's dead helper folder. Returns the run and the witness. */
async function runCheck(fx, args, { env = {}, unset = [] } = {}) {
  const w = keyWitness(fx);
  const r = await runStep(fx, args, { env: { TMPDIR: w.dir, ...env }, unset: ['ENV_FILE', ...unset] });
  return { ...r, w };
}

/** An accepted check row: exit forge's code `exit`, scripts/with-key.mjs never run, forge run once with WireLZ check()
 *  and the row's environment (`golden`, by default plan section 6's) beside FORGE_BASE and nothing else; one new log,
 *  <UTC>-<id>-<chain>-check.log of mode 600, opening with the check header and holding forge's output and a RUN-STEP
 *  line of the run carrying forge's exit code. Returns the run, its log and the header's fields. */
async function acceptedCheck(fx, id, label = id, { env = {}, exit = 0, golden } = {}) {
  const { chain } = CHECK_ROW[id];
  const before = listing(fx.logDir);
  const calls = fx.scripts().length;
  const r = await runCheck(fx, [id], { env });
  const out = r.out + r.err;
  assert.equal(r.status, exit, `${label}: exit ${r.status}; the check row must run forge and exit with its code ${exit}\n${tail(out)}`);
  noSecretIn(out, label);
  assert.ok(!r.err.includes(`signer ${KEY_NAME}`), `${label}: scripts/with-key.mjs ran (its signer line is in the output): a check row reads no key`);
  assert.ok(r.w.untouched(), `${label}: scripts/with-key.mjs ran (it removed the dead helper's folder from TMPDIR): a check row reads no key`);
  const scripts = fx.scripts();
  assert.equal(scripts.length, calls + 1, `${label}: forge script did not run once`);
  const call = scripts.at(-1);
  const { argv } = call;
  assert.deepEqual(argv.slice(0, 4), ['script', SCRIPT_OF.WL, '--sig', 'check()'], `${label}: forge does not run WireLZ check(): ${JSON.stringify(argv)}`);
  assert.ok(argv.includes('--force'), `${label}: forge runs without --force (an artifact of out-lz/ or cache-lz/ would be reused)`);
  assert.equal(flagValue(argv, '--use'), realpathSync.native(fx.solc), `${label}: forge is not handed --use <the checked solc>`);
  assert.ok(argv.includes('--offline'), `${label}: forge runs without --offline`);
  for (const flag of ['--sender', '--broadcast', '--slow', '--rpc-url', '--fork-url', f('--priv', 'ate-key'), f('--priv', 'ate-keys'), '--keystore', '--account', '--unlocked', f('--mne', 'monics'), '--ledger', '--trezor']) {
    assert.ok(!argv.some((a) => a === flag || a.startsWith(`${flag}=`)), `${label}: forge is handed ${flag} on a check row`);
  }
  for (const a of argv) {
    for (const k of FRAGMENTS) assert.ok(!lower(a).includes(k), `${label}: a key fragment in argv`);
    assert.ok(!lower(a).includes(lower(SECRET)) && !a.includes('127.0.0.1') && !/^https?:/i.test(a), `${label}: an RPC URL in argv`);
  }
  checkForgeEnv(call, env[`PC_RPC_${chain}`] ?? fx.env[`PC_RPC_${chain}`], label);
  assert.equal(call.keyInEnv, false, `${label}: a key fragment in forge's environment`);
  assert.deepEqual(keyLikeNames(call), [], `${label}: a key-like variable reached forge`);
  const expected = golden ?? goldenCheckEnvOf(id, fx.state.news);
  assert.deepEqual(call.names.filter((n) => !FORGE_BASE.has(n)).sort(), Object.keys(expected).sort(),
    `${label}: forge is handed other variables than the row's (no SIGNER, no keystore, nothing of the caller's)`);
  for (const [n, v] of Object.entries(expected)) assert.equal(call.values[n], v, `${label}: ${n} is not the row's value`);
  const log = newLog(fx.logDir, before, label);
  assert.match(log.name, new RegExp(`^\\d{4}-\\d{2}-\\d{2}T\\d{6}\\.\\d{3}Z-${id}-${chain}-check\\.log$`), `${label}: the log ${log.name} is not named <UTC>-${id}-${chain}-check.log`);
  assert.ok(log.stat.isFile(), `${label}: the log is not a regular file`);
  assert.equal(log.stat.mode & 0o777, 0o600, `${label}: the log has mode ${(log.stat.mode & 0o777).toString(8)}, not 600`);
  const h = runStepFields(log.lines[0]);
  assert.ok(h, `${label}: the log does not open with a RUN-STEP header: ${log.lines[0]}`);
  assert.equal(h.step, id, `${label}: header step=`);
  assert.equal(h.chain, String(chain), `${label}: header chain=`);
  assert.equal(h.mode, 'check', `${label}: header mode= is ${h.mode}, not check`);
  assert.equal(h.signer, 'none', `${label}: header signer= is ${h.signer}, not none`);
  assert.match(h.token ?? '', /^[0-9a-f]{32}$/, `${label}: the header carries no run token`);
  assert.ok(log.lines.some((l) => l.includes(`FAKE-FORGE-OUTPUT ${fx.marker}`)), `${label}: forge's output is not in the log`);
  const exits = log.lines.slice(1).map(runStepFields).filter((x) => x && x.token === h.token && 'exit' in x);
  assert.ok(exits.length > 0 && exits.every((x) => x.exit === String(exit)), `${label}: no RUN-STEP line of the run carries forge's exit code ${exit}`);
  return { r, log, header: h };
}

/** A refused check row run (refusedAs before any key): ENV_FILE unset, its component one of `components`, its line
 *  matching `pattern`. */
function refusedCheck(fx, args, label, components, pattern, { env, unset = [] } = {}) {
  return refusedAs(fx, args, label, components, { beforeKey: true, pattern, env, unset: ['ENV_FILE', ...unset] });
}

// ------------------------------------------------------------------------------------------------ R2b-12e item 1: the check rows

test('R2b-12e item 1: each of the six check rows runs keyless in its runbook state (ENV_FILE unset, no nonce read, no probe, no P5): forge gets WireLZ check() and the row\'s environment of plan section 6 and nothing else, the log <UTC>-<id>-<chain>-check.log of mode 600 opens with mode=check signer=none, and run-step exits with forge\'s code; the old pair\'s receive count follows the public tracker', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const id of Object.keys(CHECK_ROW)) {
      await t.test(id, async () => {
        atCheck(fx, id);
        await acceptedCheck(fx, id);
      });
    }
    await t.test('check-wire-src, forge exiting 1 (a discrepancy): run-step exits 1 and the log carries exit=1', async () => {
      atCheck(fx, 'check-wire-src');
      fx.setForge({ exit: 1 });
      try { await acceptedCheck(fx, 'check-wire-src', 'forge exiting 1', { exit: 1 }); } finally { fx.setForge({}); }
    });
    await t.test('check-wire-old-src with wiring.source.receiveOptionalDVNCount 0: RECEIVE_OPTIONAL_DVN_COUNT 0', async () => {
      const s = atCheck(fx, 'check-wire-old-src', { edit: (x) => { x.publicTracker.wiring.source.receiveOptionalDVNCount = 0; } });
      await acceptedCheck(fx, 'check-wire-old-src', 'the source count at 0',
        { golden: { ...goldenCheckEnvOf('check-wire-old-src', s.news), RECEIVE_OPTIONAL_DVN_COUNT: '0' } });
    });
    await t.test('check-wire-old-dest without wiring.destination.receiveOptionalDVNCount: RECEIVE_OPTIONAL_DVN_COUNT 255', async () => {
      const s = atCheck(fx, 'check-wire-old-dest', { edit: (x) => { delete x.publicTracker.wiring.destination.receiveOptionalDVNCount; } });
      await acceptedCheck(fx, 'check-wire-old-dest', 'the destination count absent',
        { golden: { ...goldenCheckEnvOf('check-wire-old-dest', s.news), RECEIVE_OPTIONAL_DVN_COUNT: '255' } });
    });
  });
});

test('R2b-12e item 1: a check row refuses --key and --broadcast, naming the option, before anything is read (a key file at hand, its key never read), forge never run, nothing written', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const id of ['check-wire-old-src', 'check-handover-dest']) {
      for (const [what, args, pattern] of [
        ['--key NAME', [id, '--key', KEY_NAME], /--key/],
        ['--broadcast', [id, '--broadcast'], /--broadcast/],
        ['--key NAME --broadcast', [id, '--key', KEY_NAME, '--broadcast'], /--key|--broadcast/],
      ]) {
        await t.test(`${id} ${what}`, async () => {
          atCheck(fx, id);
          const r = await refusedAs(fx, args, `${id} ${what}`, null, { beforeKey: true, pattern });
          assert.doesNotMatch(lastLine(r.err), /not wired/, `${id} ${what}: the check row is refused as not wired, not for the option: ${lastLine(r.err)}`);
        });
      }
    }
  });
});

test('R2b-12e item 1: check-wire-src is refused before forge when P1 to P4 fail for a successor it uses (SRC_ADAPTER_FX on 11155111, RECV_ADAPTER_EUR on 421614), when the generations entries of those successors carry two signers, when PC_RPC_421614 is unset or answers another chain, or when the tree holds an untracked file; accepted otherwise', async (t) => {
  await withTableFixture({}, async (fx) => {
    const id = 'check-wire-src';
    // RECV_ADAPTER_EUR recorded as another account's CREATE at nonce 12, every record of it consistent with that account
    const another = getCreateAddress({ from: OTHER.address, nonce: 12 });
    const cases = [
      ['P1: the pin records no SRC_ADAPTER_FX on 11155111', /SRC_ADAPTER_FX/, { edit: (s) => { s.pin.successor[SEPOLIA].SRC_ADAPTER_FX = null; } }],
      ['P2: no generations entry of src-adapter records SRC_ADAPTER_FX', /src-adapter|SRC_ADAPTER_FX/,
        { edit: (s) => { s.privateTracker.generations = s.privateTracker.generations.filter((g) => g.step !== 'src-adapter'); } }],
      ['P2: the private tracker\'s contracts hold another RECV_ADAPTER_EUR than the pin', /RECV_ADAPTER_EUR/,
        { edit: (s) => { s.privateTracker.destination.contracts.RECV_ADAPTER_EUR = randomAddress(); } }],
      ['P3: no nonce of dest-adapter\'s entry gives RECV_ADAPTER_EUR', /RECV_ADAPTER_EUR|dest-adapter/,
        { edit: (s) => { entryOf(s, 'dest-adapter').txs[0].nonce = 99; } }],
      ['P3: two signers, RECV_ADAPTER_EUR recorded as another account\'s CREATE and SRC_ADAPTER_FX as the signer\'s', /signer/, {
        edit: (s) => {
          const e = entryOf(s, 'dest-adapter');
          e.signer = OTHER.address;
          e.successor = { 'destination.RECV_ADAPTER_EUR': another };
          s.pin.successor[ARBITRUM].RECV_ADAPTER_EUR = another;
          s.privateTracker.destination.contracts.RECV_ADAPTER_EUR = another;
        },
        after: () => fx.setCode(ARBITRUM, another, SOME_CODE),
      }],
      ['P4: SRC_ADAPTER_FX holds no code on 11155111', /code|P4/, { after: () => fx.setCode(SEPOLIA, fx.state.news[SEPOLIA].SRC_ADAPTER_FX, null) }],
      ['P4: RECV_ADAPTER_EUR holds no code on 421614', /code|P4/, { after: () => fx.setCode(ARBITRUM, fx.state.news[ARBITRUM].RECV_ADAPTER_EUR, null) }],
    ];
    for (const [what, pattern, { edit, after }] of cases) {
      await t.test(what, async () => {
        atCheck(fx, id, { edit });
        after?.();
        await refusedCheck(fx, [id], `${id}: ${what}`, ['successor'], pattern);
      });
    }
    await t.test('PC_RPC_421614 unset', async () => {
      atCheck(fx, id);
      await refusedCheck(fx, [id], `${id}: PC_RPC_421614 unset`, ['PC_RPC_421614'], /PC_RPC_421614/, { unset: ['PC_RPC_421614'] });
    });
    await t.test('PC_RPC_421614 answering chain 11155111', async () => {
      atCheck(fx, id);
      await refusedCheck(fx, [id], `${id}: PC_RPC_421614 answering 11155111`, ['PC_RPC_421614'], /11155111|chain/, { env: { PC_RPC_421614: fx.sepolia.url } });
    });
    await t.test('an untracked file in test-layerzero/', async () => {
      atCheck(fx, id);
      const p = join(fx.repo, 'test-layerzero', 'an-untracked-note.txt');
      writeFileSync(p, 'an untracked file\n');
      try { await refusedCheck(fx, [id], `${id}: an untracked file`, ['tree'], /an-untracked-note/); } finally { rmSync(p, { force: true }); }
    });
    await t.test('control: accepted', async () => {
      atCheck(fx, id);
      await acceptedCheck(fx, id, `${id}: control`);
    });
  });
});

test('R2b-12e item 1: a check log is never taken for a run of a keyed row: update-tracker-set refuses it as a check log, `run-step <check id> --close` is refused and leaves it as it is, and a copy of it named as a simulation of src-wrap opens no src-wrap broadcast (simulation)', async (t) => {
  await withTableFixture({}, async (fx) => {
    const id = 'check-wire-old-src';
    atCheck(fx, id);
    const { log } = await acceptedCheck(fx, id, 'the check run');
    const bytes = readFileSync(log.path);
    await t.test('update-tracker-set src-wrap <the check log>: refused as a check log, the log unchanged', async () => {
      // forge's broadcast file is read (as JSON) before the log: one with no transaction
      const broadcastFile = join(fx.base, 'src-wrap-broadcast-none.json');
      writeFileSync(broadcastFile, JSON.stringify({ chain: SEPOLIA, transactions: [] }));
      const u = await updateTrackerSet(fx, log.path, broadcastFile);
      assert.equal(u.status, 2, `update-tracker-set accepted a check log\n${tail(u.out + u.err)}`);
      assert.match(lastLine(u.err), /check log/, `update-tracker-set refused the check log for another reason: ${lastLine(u.err)}`);
      assert.ok(readFileSync(log.path).equals(bytes), 'update-tracker-set changed the check log');
    });
    await t.test(`run-step ${id} --close: refused, the check log unchanged, forge not run`, async () => {
      const calls = fx.calls().length;
      const names = listing(fx.logDir);
      const r = await runCheck(fx, [id, '--close']);
      noSecretIn(r.out + r.err, `${id} --close`);
      assert.equal(r.status, 2, `${id} --close exited ${r.status}, a refusal exits 2\n${tail(r.out + r.err)}`);
      assert.match(lastLine(r.err), /^run-step: refused: \S[^\n]*?: \S/, `${id} --close: the last stderr line is not a refusal: ${lastLine(r.err)}`);
      assert.equal(fx.calls().length, calls, `${id} --close: forge ran`);
      assert.deepEqual(listing(fx.logDir), names, `${id} --close: a file was added to or removed from the log folder`);
      assert.ok(readFileSync(log.path).equals(bytes), `${id} --close: the check log changed`);
    });
    await t.test('a copy of the check log named as a simulation of src-wrap: the src-wrap broadcast is refused (simulation)', async () => {
      noNonceReads(fx, false);
      const copy = join(fx.logDir, log.name.replace(`-${id}-${SEPOLIA}-check.log`, `-src-wrap-${SEPOLIA}-sim.log`));
      assert.notEqual(copy, log.path, 'fixture: the copy has a name of its own');
      copyFileSync(log.path, copy);
      chmodSync(copy, 0o600);
      try {
        await rowBroadcast(fx, 'src-wrap', 'the src-wrap broadcast over a copy of a check log', { refusedBy: ['simulation'] });
      } finally { rmSync(copy, { force: true }); }
    });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12e item 3: the test Safe

test('R2b-12e item 3 (T221): after the handover, check-handover-src and check-handover-dest read before forge the new local adapter\'s owner() on the step chain and the test Safe\'s getThreshold() there: refused (owner or precondition) unless the owner is RECORDED_TEST_SAFE and the threshold one word of at least 1; thresholds 1 and 2 accepted', async (t) => {
  await withTableFixture({}, async (fx) => {
    for (const id of ['check-handover-src', 'check-handover-dest']) {
      const { chain } = CHECK_ROW[id];
      const ownerIs = (answer) => fx.answer(chain, fx.state.news[chain][NEW_ADAPTER_OF[chain]], 'owner()', [], answer);
      const thresholdIs = (answer) => fx.answer(chain, SAFE, 'getThreshold()', [], answer);
      const notTheSafe = /owner|RECORDED_TEST_SAFE/;
      const cases = [
        ['the new adapter still the signer\'s (the handover not made)', notTheSafe, () => ownerIs(word(SIGNER.address))],
        ['the new adapter owned by another contract', notTheSafe, () => {
          const x = randomAddress();
          fx.setCode(chain, x, SOME_CODE);
          ownerIs(word(x));
        }],
        ['the new adapter owned by the zero address', notTheSafe, () => ownerIs(word(ZERO_ADDRESS))],
        ['the new adapter\'s owner() answering "0x"', /owner/, () => ownerIs('0x')],
        ['the new adapter\'s owner() answering a word with high bytes set', /owner/, () => ownerIs(highWord(SAFE))],
        ['the test Safe\'s threshold 0', /threshold/i, () => thresholdIs(uintWord(0))],
        ['the test Safe\'s getThreshold() answering "0x"', /threshold/i, () => thresholdIs('0x')],
        ['the test Safe\'s getThreshold() answering 31 bytes', /threshold/i, () => thresholdIs(uintWord(1).slice(0, -2))],
      ];
      for (const [what, pattern, change] of cases) {
        await t.test(`${id}: ${what}`, async () => {
          atCheck(fx, id);
          change();
          await refusedCheck(fx, [id], `${id}: ${what}`, ['owner', 'precondition'], pattern);
        });
      }
      for (const n of [1, 2]) {
        await t.test(`${id}: control, the owner the test Safe, its threshold ${n}`, async () => {
          atCheck(fx, id);
          thresholdIs(uintWord(n));
          await acceptedCheck(fx, id, `${id}: threshold ${n}`);
        });
      }
    }
  });
});

// The lead's ruling Q2 (2026-12-13): item 3 reads the step chain's new adapter only. check-handover-src runs between
// rows 28 and 29, when the other chain's new adapter is still the signer's (owner and endpoint delegate).
test('R2b-12e item 3 (the lead\'s ruling Q2): the check-handover rows read the step chain\'s new adapter only: check-handover-src is accepted after row 28 alone (the new RECV_ADAPTER_EUR on 421614 still the signer\'s), check-handover-dest after both rows, and after row 29 alone (the new SRC_ADAPTER_FX on 11155111 still the signer\'s)', async (t) => {
  await withTableFixture({}, async (fx) => {
    /** The new adapter of chain `c` given back to the signer, as before its handover row: owner() and the delegate. */
    const notHandedOver = (s, c) => {
      const a = s.news[c][NEW_ADAPTER_OF[c]];
      fx.answer(c, a, 'owner()', [], word(SIGNER.address));
      fx.answer(c, ENDPOINT, 'delegates(address)', [a], word(SIGNER.address));
    };
    await t.test('check-handover-src after row 28 alone: the new RECV_ADAPTER_EUR on 421614 still the signer\'s', async () => {
      const s = atCheck(fx, 'check-handover-src');
      notHandedOver(s, ARBITRUM);
      await acceptedCheck(fx, 'check-handover-src', 'check-handover-src between rows 28 and 29');
    });
    await t.test('check-handover-dest after both rows', async () => {
      atCheck(fx, 'check-handover-dest');
      await acceptedCheck(fx, 'check-handover-dest', 'check-handover-dest after both rows');
    });
    await t.test('check-handover-dest after row 29 alone: the new SRC_ADAPTER_FX on 11155111 still the signer\'s', async () => {
      const s = atCheck(fx, 'check-handover-dest');
      notHandedOver(s, SEPOLIA);
      await acceptedCheck(fx, 'check-handover-dest', 'check-handover-dest after row 29 alone');
    });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12e item 4: no footer

test('R2b-12e item 4 (T248): when the chain read after forge fails, run-step writes no footer: the log keeps its header, forge\'s output and the exit line; run-step says that the chain was not read and names `run-step <step> --close`; after such a broadcast the next simulation of the CREATE row is refused (create) naming that command, --close appends the footer once the chain answers, and update-tracker-set records the closed log', async (t) => {
  await withFixture({ sealed: true }, async (fx) => {
    const st = fx.sepolia.st;
    const flag = join(fx.bin, 'forge-done');
    const made = getCreateAddress({ from: SIGNER.address, nonce: NONCE });
    const pose = [`POSE WRAP_SRC=${made}`];
    const clearLogs = () => { for (const n of listing(fx.logDir)) if (n.endsWith('.log')) rmSync(join(fx.logDir, n), { force: true }); };
    /** `args` run, forge printing the POSE line of the signer's CREATE at 42, the chain read after forge failing on
     *  `method`: the run (exit 0, forge's code) and its new log. */
    const failingAfter = async (args, method, label) => {
      const before = listing(fx.logDir);
      rmSync(flag, { force: true });
      fx.setForge({ lines: pose, markDone: true });
      st.after = { flag, latest: NONCE, pending: NONCE, errors: { [method]: 'the node is not answering' } };
      try {
        const r = await runStep(fx, args);
        noSecretIn(r.out + r.err, label);
        assert.equal(r.status, 0, `${label}: the run did not end with forge's code 0\n${tail(r.out + r.err)}`);
        return { r, log: newLog(fx.logDir, before, label) };
      } finally {
        rmSync(flag, { force: true });
        st.after = null;
        fx.setForge({});
      }
    };
    /** The log of `run` holds the exit line of its run and no footer, and run-step said that the chain was not read and
     *  named `run-step src-wrap --close`. Returns the header's fields. */
    const leftWithoutFooter = ({ r, log }, label) => {
      const h = runStepFields(log.lines[0]);
      assert.ok(/^[0-9a-f]{32}$/.test(h?.token ?? ''), `fixture: ${label}: the log opens with no header carrying a run token: ${log.lines[0]}`);
      assert.ok(log.lines.includes(`RUN-STEP exit=0 token=${h.token}`), `${label}: the log holds no exit line of its run`);
      assert.ok(log.lines.some((l) => l.includes(`FAKE-FORGE-OUTPUT ${fx.marker}`)), `${label}: forge's output is not in the log`);
      assert.deepEqual(log.lines.filter((l) => /^RUN-STEP .*nonce_after=/.test(l)), [], `${label}: run-step wrote a footer although it did not read the chain after forge: ${log.lines.at(-1)}`);
      assert.match(r.err, /not read/, `${label}: run-step does not say that the chain was not read after forge:\n${tail(r.err)}`);
      assert.ok(r.err.includes('src-wrap --close'), `${label}: the message does not name run-step src-wrap --close:\n${tail(r.err)}`);
      return h;
    };
    for (const method of ['eth_getTransactionCount', 'eth_blockNumber']) {
      await t.test(`a simulation, ${method} failing after forge: no footer`, async () => {
        clearLogs();
        const label = `the simulation, ${method} failing after forge`;
        leftWithoutFooter(await failingAfter(SIM('src-wrap'), method, label), label);
      });
    }
    await t.test('a broadcast, eth_getTransactionCount failing after forge: no footer; the next simulation is refused (create) naming src-wrap --close; --close with "latest" and "pending" at 43 appends nonce_after=43; update-tracker-set records WRAP_SRC', async () => {
      clearLogs();
      fx.setForge({ lines: pose });
      await simulated(fx, 'src-wrap', 'the simulation before the broadcast');
      fx.setForge({});
      const run = await failingAfter(BROADCAST('src-wrap'), 'eth_getTransactionCount', 'the broadcast');
      assert.ok(fx.scripts().at(-1)?.argv.includes('--broadcast'), 'fixture: forge did not run the broadcast');
      const header = leftWithoutFooter(run, 'the broadcast');
      const bytes = readFileSync(run.log.path);
      await refusedAs(fx, SIM('src-wrap'), 'the next simulation of src-wrap', ['create'], { pattern: /src-wrap --close/ });
      Object.assign(st, { latest: NONCE + 1, pending: NONCE + 1 });
      try {
        await closeAccepted(fx, 'the close once the chain answers', { log: run.log, header, bytes }, { nonce: NONCE + 1 });
      } finally { Object.assign(st, { latest: NONCE, pending: NONCE }); }
      // update-tracker-set's view of the chain for that broadcast: one CREATE by the signer at 42, mined, status 1, its
      // contract answering the signer on owner() and the pinned EURX_SEPOLIA on underlying()
      const hash = `0x${randomBytes(32).toString('hex')}`;
      const broadcastFile = join(fx.base, 'src-wrap-broadcast-r2b12e.json');
      writeFileSync(broadcastFile, JSON.stringify({ chain: SEPOLIA, transactions: [{ hash, transactionType: 'CREATE', contractAddress: made }] }));
      const eurx = JSON.parse(readFileSync(join(fx.repo, PIN), 'utf8')).predecessor[SEPOLIA].EURX_SEPOLIA;
      Object.assign(st, {
        strict: true,
        fallback: (to, data) => (data === selectorOf('owner()') ? { result: word(SIGNER.address) } : data === selectorOf('underlying()') ? { result: word(eurx) } : null),
        txs: new Map([[hash, { tx: { hash, from: SIGNER.address, nonce: hex(NONCE), blockNumber: hex(BLOCK + 1), to: null }, receipt: { transactionHash: hash, status: '0x1', contractAddress: made } }]]),
      });
      st.code.set(made.toLowerCase(), SOME_CODE);
      try {
        const u = await updateTrackerSet(fx, run.log.path, broadcastFile);
        assert.equal(u.status, 0, `update-tracker-set refused the closed log: ${lastLine(u.err)}`);
        assert.ok(u.out.includes(`pin successor ${SEPOLIA} WRAP_SRC: null -> ${made}`), `update-tracker-set does not record WRAP_SRC as the signer's CREATE at 42:\n${tail(u.out)}`);
      } finally {
        Object.assign(st, { strict: false, fallback: null, txs: null });
        st.code.delete(made.toLowerCase());
      }
    });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12e item 5: forge's output

test('R2b-12e item 5 (T250): a PC_RPC_ value whose scheme is not written in lower case (HTTP, Http, HTTPS) is refused before any key, naming its variable and the scheme\'s case, the value never shown: on src-wrap for either chain, on check-wire-src, and on --close; written in lower case, the run is accepted', async (t) => {
  await withTableFixture({}, async (fx) => {
    const upper = (url, scheme) => url.replace(/^http:/, scheme);
    const notLower = /lower[- ]?case|scheme/i;
    for (const [what, name, scheme] of [
      ['src-wrap, PC_RPC_11155111 written HTTP://', 'PC_RPC_11155111', 'HTTP:'],
      ['src-wrap, PC_RPC_11155111 written Http://', 'PC_RPC_11155111', 'Http:'],
      ['src-wrap, PC_RPC_11155111 written HTTPS://', 'PC_RPC_11155111', 'HTTPS:'],
      ['src-wrap, PC_RPC_421614 written HTTP:// (src-wrap reads 421614 for C4)', 'PC_RPC_421614', 'HTTP:'],
    ]) {
      await t.test(what, async () => {
        atRow(fx, 'src-wrap');
        await refusedAs(fx, SIM('src-wrap'), what, [name], { beforeKey: true, pattern: notLower, env: { [name]: upper(fx.env[name], scheme) } });
      });
    }
    await t.test('check-wire-src, PC_RPC_421614 written HTTP://', async () => {
      atCheck(fx, 'check-wire-src');
      await refusedCheck(fx, ['check-wire-src'], 'check-wire-src, PC_RPC_421614 upper case', ['PC_RPC_421614'], notLower,
        { env: { PC_RPC_421614: upper(fx.env.PC_RPC_421614, 'HTTP:') } });
    });
    await t.test('src-wrap --close, PC_RPC_11155111 written HTTP://', async () => {
      atRow(fx, 'src-wrap');
      const names = listing(fx.logDir);
      const r = await runCheck(fx, ['src-wrap', '--close'], { env: { PC_RPC_11155111: upper(fx.env.PC_RPC_11155111, 'HTTP:') } });
      noSecretIn(r.out + r.err, '--close, PC_RPC_11155111 upper case');
      assert.equal(r.status, 2, `--close with an upper-case scheme exited ${r.status}\n${tail(r.out + r.err)}`);
      assert.deepEqual(listing(fx.logDir), names, '--close with an upper-case scheme: the log folder changed');
      const m = /^run-step: refused: ([^:\s]+): (.+)$/.exec(lastLine(r.err));
      assert.ok(m && m[1] === 'PC_RPC_11155111', `--close with an upper-case scheme: refused by "${m?.[1]}", expected PC_RPC_11155111: ${lastLine(r.err)}`);
      assert.match(lastLine(r.err), notLower, `--close with an upper-case scheme: the refusal does not name the scheme's case: ${lastLine(r.err)}`);
    });
    await t.test('control: src-wrap with both PC_RPC_ values in lower case', async () => {
      atRow(fx, 'src-wrap');
      await acceptedRow(fx, 'src-wrap', 'the lower-case control');
    });
  });
});

test('R2b-12e item 5 (T250): forge\'s output reaches the terminal and the log only through scripts/demo/server-text.mjs, line by line: a key segment and a query value of either PC_RPC_ value, and the Sepolia URL written with an upper-case scheme, echoed by forge on stdout and stderr, never shown (the URL as its host); every control character but newline and tab as "?"; no cut; a line in two pieces filtered whole; a last line without a newline shown, filtered: on a simulation, a broadcast and a check row', async (t) => {
  await withTableFixture({}, async (fx) => {
    const querySecret = `qv${randomBytes(12).toString('hex')}`;
    const arbitrumSegment = `seg${randomBytes(12).toString('hex')}`;
    // Sepolia's endpoint carries its key in a path segment (SECRET) and in a query value, Arbitrum's in a path segment
    const env = { PC_RPC_11155111: `${fx.sepolia.url}?apikey=${querySecret}`, PC_RPC_421614: `http://${fx.arbitrum.host}/v2/${arbitrumSegment}` };
    const upperUrl = env.PC_RPC_11155111.replace(/^http:/, 'HTTP:');
    const ESC = '\u001b', BEL = '\u0007';
    const long = `long ${'x'.repeat(300)} long-end`;
    const writes = [
      { to: 'out', text: `  node echo: ${SECRET} ${arbitrumSegment}\n` },
      { to: 'err', text: `  node echo: apikey=${querySecret}\n` },
      { to: 'err', text: `Error: invalid url ${upperUrl}\n` },
      { to: 'out', text: `  ${ESC}[31mred-text-kept${ESC}[0m ${ESC}]0;a-title${BEL} bell${BEL} cr\r nul\u0000 del\u007f csi\u009b2J ansi-end\n` },
      { to: 'out', text: `  split ${SECRET.slice(0, 13)}` },
      { to: 'out', text: `${SECRET.slice(13)} split-end\n`, wait: 150 },
      { to: 'err', text: '  a\tb tab-kept\n' },
      { to: 'out', text: `  ${long}\n` },
      { to: 'err', text: `final-unterminated ${arbitrumSegment}`, wait: 50 },
    ];
    const secrets = [["Sepolia's key segment", SECRET], ["Sepolia's query value", querySecret], ["Arbitrum's key segment", arbitrumSegment]];
    // the C0 controls but tab and newline, DEL, and the C1 controls
    const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
    const kept = ['?[31mred-text-kept?[0m', 'ansi-end', 'split-end', 'a\tb tab-kept', long, 'final-unterminated', `FAKE-FORGE-OUTPUT ${fx.marker}`, `invalid url ${fx.sepolia.host}`];
    const judge = (text, where, label) => {
      const low = lower(text);
      for (const [what, s] of secrets) assert.ok(!low.includes(lower(s)), `${label}: ${what}, echoed by forge, reached ${where}`);
      assert.ok(!low.includes('/v2/'), `${label}: an endpoint's path, echoed by forge, reached ${where}`);
      const m = CONTROL.exec(text);
      assert.equal(m, null, `${label}: a control character (U+${m ? m[0].codePointAt(0).toString(16).padStart(4, '0') : ''}) from forge reached ${where}`);
      for (const k of kept) assert.ok(text.includes(k), `${label}: "${k.slice(0, 50)}" is not in ${where}: forge's text is filtered line by line, never dropped or cut`);
    };
    /** A run made by `run` with forge echoing `writes`: exit 0, forge run once more; the terminal and the new log judged. */
    const echoed = async (label, run) => {
      const before = listing(fx.logDir);
      const calls = fx.scripts().length;
      fx.setForge({ writes });
      let r;
      try { r = await run(); } finally { fx.setForge({}); }
      assert.equal(r.status, 0, `${label}: exit ${r.status}\n${tail(r.out + r.err)}`);
      assert.equal(fx.scripts().length, calls + 1, `${label}: forge script did not run once`);
      judge(r.out + r.err, 'the terminal', label);
      const added = listing(fx.logDir).filter((n) => !before.includes(n));
      assert.equal(added.length, 1, `${label}: expected one new log, found ${JSON.stringify(added)}`);
      judge(readFileSync(join(fx.logDir, added[0]), 'utf8'), 'the log', label);
    };
    await t.test('src-wrap: the simulation, then the broadcast through scripts/with-key.mjs', async () => {
      atRow(fx, 'src-wrap');
      await echoed('the src-wrap simulation', () => runStep(fx, SIM('src-wrap'), { env }));
      await echoed('the src-wrap broadcast', () => runStep(fx, BROADCAST('src-wrap'), { env }));
      assert.ok(fx.scripts().at(-1).argv.includes('--broadcast'), 'fixture: forge did not run the broadcast');
    });
    await t.test('check-wire-src', async () => {
      atCheck(fx, 'check-wire-src');
      await echoed('check-wire-src', () => runCheck(fx, ['check-wire-src'], { env }));
    });
  });
});

// ------------------------------------------------------------------------------------------------ R2b-12e item 6: N1

test('R2b-12e item 6 (U4 security review N1): the delegate witness\'s endpoint() read is triggered by the check itself, not by its position: in a committed copy of the table whose handover witness entries are reordered, and in one whose checks list the settings, then the witness, then the row\'s own checks, a wrong endpoint() is refused (owner) before the key when it is wrong from the start and after the key when it changes once the key is read; each copy accepted when endpoint() is the tracker\'s', async (t) => {
  await withTableFixture({ sealed: false }, async (fx) => {
    const rel = 'test-layerzero/run-step-table.mjs';
    const p = join(fx.repo, rel);
    const original = readFileSync(p, 'utf8');
    const commit = (text, message) => {
      writeFileSync(p, text);
      chmodSync(p, 0o644);
      fx.git(['commit', '-q', '--no-verify', '-m', message, '--', rel]);
      normalize(fx.repo);
    };
    const witness = [
      '    witness: [\n',
      "      isAddress(P(remote, OTHER[chain]), 'owner()', oldOwner),\n",
      '      hasCode(oldOwner),\n',
      "      isAddress(ENDPOINT, 'delegates(address)', oldOwner, P(local)),\n",
      '    ],\n',
    ];
    const reordered = [witness[0], witness[3], witness[1], witness[2], witness[4]];
    const specs = 'const checkSpecs = (row) => [...(row.checks ?? []), ...(row.witness ?? []), ...(row.settings ?? [])];\n';
    const specsMoved = 'const checkSpecs = (row) => [...(row.settings ?? []), ...(row.witness ?? []), ...(row.checks ?? [])];\n';
    const beforeKey = '  return [...(r.witness ?? []), ...(r.settings ?? [])].map((c) => resolvedCheck(ctx, r, c));\n';
    const beforeKeyMoved = '  return [...(r.settings ?? []), ...(r.witness ?? [])].map((c) => resolvedCheck(ctx, r, c));\n';
    for (const [anchor, where] of [[witness.join(''), 'the handover witness list'], [specs, 'checkSpecs'], [beforeKey, "checksBeforeKey's return line"]]) {
      assert.equal(original.split(anchor).length, 2, `fixture: ${where} of run-step-table.mjs is not where this test expects it`);
    }
    const copies = [
      ['the handover witness entries reordered (the delegate witness first)', original.replace(witness.join(''), reordered.join(''))],
      ['the checks listing the settings, then the witness, then the row\'s own checks', original.replace(specs, specsMoved).replace(beforeKey, beforeKeyMoved)],
    ];
    for (const [what, text] of copies) {
      assert.notEqual(text, original, `fixture: ${what}: the copy is the table`);
      commit(text, `a copy of the table: ${what}`);
      for (const [id, { chain, local }] of Object.entries(HANDOVER)) {
        const oldLocal = OLD[chain][local];
        // an endpoint of its own, with code, where the test Safe is the old adapter's delegate too
        const elsewhere = () => {
          const e = randomAddress();
          fx.setCode(chain, e, SOME_CODE);
          fx.answer(chain, e, 'delegates(address)', [oldLocal], word(SAFE));
          return e;
        };
        await t.test(`${what}: ${id}`, async (t2) => {
          await t2.test('control: endpoint() the tracker\'s lzEndpointV2: accepted', async () => {
            atHandover(fx, id);
            await acceptedRow(fx, id, `${what}: ${id}: control`);
          });
          await t2.test('endpoint() another address from the start: refused (owner) before any key', async () => {
            atHandover(fx, id);
            fx.answer(chain, oldLocal, 'endpoint()', [], word(elsewhere()));
            await refusedAs(fx, SIM(id), `${what}: ${id}: endpoint() elsewhere`, ['owner'], { beforeKey: true, pattern: /endpoint/ });
          });
          await t2.test('endpoint() the tracker\'s before the key, another address after it: refused (owner) after the key', async () => {
            atHandover(fx, id);
            const w = keyWitness(fx);
            answerAfterKey(fx, chain, oldLocal, 'endpoint()', [], word(ENDPOINT), word(elsewhere()), w);
            await refusedAfterKey(fx, SIM(id), `${what}: ${id}: endpoint() changed after the key`, w, ['owner'], /endpoint/);
          });
        });
      }
    }
    commit(original, 'the table as it is');
  });
});
