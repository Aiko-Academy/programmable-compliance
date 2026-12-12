#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// The key-safe runner: the only way a redeploy step of the neutral-tag corridor generation reaches forge (trust rule F).
//
//   ENV_FILE=<key file> PC_STEP_LOG_DIR=<folder> PC_RPC_<chain id>=<url> \
//     node test-layerzero/run-step.mjs <step-id> --key <NAME> [--broadcast]
//
// The step table below gives, for each step, its chain, its forge script and function, the environment that function
// reads (built from the predecessors of test-layerzero/deployments-leg/redeploy-neutral-tag.json, never from the
// caller) and the pinned contracts whose owner() must be the signer. A run:
//   1. refuses, before any key is read: an unknown step; ENV_FILE, PC_STEP_LOG_DIR or the step chain's RPC unset; an RPC
//      over http on another host than 127.0.0.1, ::1 or localhost (https otherwise); a key file, TMPDIR, log folder,
//      tree or forge folder whose path is not safe (scripts/with-key.mjs cheminSur), ENV_FILE resolved once to the
//      physical path of the caller's file; a key file other than a regular file of this user with mode 600; a log
//      folder of another mode than 700 or inside the tree; a .env at the top of the tree or a
//      $HOME/.foundry/foundry.toml, whatever their type (forge reads both into its configuration); no forge on PATH, or
//      one that is not a regular file of root or this user writable by no one else; a runner not at the top of its git
//      tree; another origin; a tracked file flagged assume-unchanged or skip-worktree; a remappings.txt at the top of
//      the tree that git does not track, whatever its type (forge reads it beside foundry.toml);
//      a file other than the two trackers, the pin file and corridor-reference.json changed against HEAD (submodules
//      included) or against the pin's source_commit (git without fsmonitor, without the caller's ignore or attributes
//      file), or a source_commit that is not an ancestor of HEAD; in test-layerzero/, scripts/ and examples/corridor-fx/,
//      an untracked file whatever rule ignores it; anywhere in the tree, a tracked file other than those four whose
//      bytes differ from the index (an edit a clean filter hides); a submodule that is not checked out, that is not at
//      the commit the tree records for it, that has an entry of its own index flagged, or whose folder is not that
//      commit and nothing else, read from the disk (a file whose bytes differ, an entry the commit does not hold
//      whatever rule ignores it, a nested gitlink's folder that is not empty); an entry directly under lib/ that git
//      does not track and scripts/corridor-deps.json does not name as a dependency's destination (forge maps every
//      folder of lib/); then the folder of the ethers package run-step loads, or of one of its dependencies, whose path
//      is not safe, or a folder, file or link inside them that fails the rule (ethers is loaded only after that walk,
//      and after the checks above of the tree against HEAD, its index and its submodules, by scripts/with-key.mjs
//      loadEthers, ws's optional modules off); one of those four recorded files absent, a link, not a regular file of
//      this user, or writable by group or others; a pinned dependency that fails scripts/fetch-corridor-deps.mjs
//      --check; a contract the step creates whose successor is already recorded; a broadcast with source_commit null;
//      an RPC of another chain;
//   2. derives the signer's address through scripts/with-key.mjs, which prints an address only;
//   3. refuses unless every probe's owner() is that address and the pending nonce equals the latest;
//   4. runs forge, at the absolute path found once on PATH, from an argv array, never through a shell:
//      `forge script <script> --sig <function> --sender <address> --force` (--force: no artifact of out-lz/ or
//      cache-lz/, which git ignores, is reused; Sepolia adds --legacy --gas-estimate-multiplier 900).
//      forge's environment, and with-key's, is an allowlist: PATH and HOME of the caller, TMPDIR at its physical path,
//      then FOUNDRY_PROFILE=lz, the RPC in FOUNDRY_ETH_RPC_URL (`forge script` ignores ETH_RPC_URL), SIGNER, the step's
//      MODEL_* and POSE_NAME; every other variable of the caller is left out and named (its name only);
//   5. with --broadcast, only after the last simulation of the same step exited 0 at the same HEAD, source_commit, nonce,
//      signer and forge, over the same bytes of the four recorded files and the same step environment and RPC host, and
//      with a balance of at least twice its "Estimated amount required": the same command plus --broadcast --slow, run
//      under scripts/with-key.mjs, which hands forge the key as an encrypted keystore (ETH_KEYSTORE, ETH_PASSWORD).
// forge's output is shown and written to a new log, <UTC>-<step>-<chain id>-<sim|broadcast>.log, created with O_EXCL and
// mode 600: a header `RUN-STEP step= chain= mode= head= source= signer= nonce= block= forge= files= env= token=`, forge's
// output, `RUN-STEP exit= token=` as soon as forge ends (before the chain is read again), and a footer
// `RUN-STEP exit= nonce_after= block_after= token=`. files= and env= are digests of the four recorded files and of the
// step environment (the RPC by its host); token= is drawn for each run, so a line forge prints never passes for a footer.
// Exit: forge's own code; 2 on a refusal, one stderr line `run-step: refused: <component>: <reason>` that never shows a
// key or a URL (an RPC is named by its host only).
import { spawn, spawnSync } from 'node:child_process';
import {
  readFileSync, lstatSync, statSync, accessSync, readlinkSync, realpathSync, readdirSync, mkdirSync, chmodSync, openSync,
  writeSync, fchmodSync, fstatSync, closeSync, constants as fsc,
} from 'node:fs';
import { constants as osc, tmpdir, homedir } from 'node:os';
import { join, dirname, basename, delimiter, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { cheminSur, fichierSur, loadEthers } from '../scripts/with-key.mjs';

// ethers is loaded by main() through loadEthers, once the tree check has passed, then the walk of its folder and of
// its dependencies'
let getAddress, parseEther;

const TREE = realpathSync.native(join(dirname(fileURLToPath(import.meta.url)), '..'));
const WITH_KEY = join(TREE, 'scripts', 'with-key.mjs');
const PIN = 'test-layerzero/deployments-leg/redeploy-neutral-tag.json';
// the only files that may differ from HEAD, and from the pin's source_commit: what the redeployment itself records
const MAY_DIFFER = new Set([PIN, 'test-layerzero/deployments-leg/fx-corridor.json', 'deployments/fx-corridor.json',
  'deployments/corridor-reference.json']);
// the folders of the sources a step compiles and runs (test-layerzero is profile lz's src, test and script folder):
// every untracked file there is refused, whatever rule ignores it (every tracked file of the tree is compared with the
// index by its bytes, without git's filters)
const SOURCES = ['test-layerzero', 'scripts', 'examples/corridor-fx'];
const ORIGIN = /^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)Aiko-Academy\/programmable-compliance(\.git)?$/;
const CHAINS = {
  11155111: { flags: ['--legacy', '--gas-estimate-multiplier', '900'] },
  421614: { flags: [] },
};
// an RPC over plain http is accepted on this machine only (URL.hostname keeps the brackets of an IPv6 address)
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost']);

// One step, one CREATE. model: the variables the function reads, each the predecessor of a pin name on the step chain;
// creates: the pin name of the contract the step deploys (its successor must still be null; forge prints POSE <name>=);
// probes: the pin names whose owner() must be the signer. Later units add their steps here.
const STEPS = new Map([
  ['src-wrap', { chain: 11155111, script: 'test-layerzero/RedeploySource.s.sol:RedeploySource', sig: 'wrapper()',
    model: { MODEL_WRAP: 'WRAP_SRC' }, creates: 'WRAP_SRC', probes: ['MANAGER_SRC', 'WRAP_SRC'] }],
  ['dest-wrap-sgd', { chain: 421614, script: 'test-layerzero/RedeployDest.s.sol:RedeployDest', sig: 'wrapper()',
    model: { MODEL_WRAP: 'WRAP_SGD' }, creates: 'WRAP_SGD', probes: ['MANAGER_DST', 'WRAP_SGD'] }],
]);

// The variables of the caller that reach forge and with-key; TMPDIR is set to its physical path, the rest by the step.
const PASSED = ['PATH', 'HOME'];
// git runs in this tree, never where the caller's environment points (the list of scripts/fetch-corridor-deps.mjs)
const GIT_LOCATION = /^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|PREFIX|CEILING_DIRECTORIES|CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+)$/;
const GIT_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !GIT_LOCATION.test(k)));
// no lock taken, and no fsmonitor hook asked: git status reads the files themselves; no ignore file or attributes file
// of the caller's configuration (an ignore list hides an untracked file, a clean filter an edit)
const GIT_FLAGS = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.excludesFile=/dev/null',
  '-c', 'core.attributesFile=/dev/null'];
const UTC = /^\d{4}-\d{2}-\d{2}T\d{6}\.\d{3}Z$/;
const LINKS_MAX = 8;
const uid = typeof process.getuid === 'function' ? process.getuid() : null;
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

class Refusal extends Error {
  constructor(component, reason) { super(reason); this.component = component; }
}
const refuse = (component, reason) => { throw new Refusal(component, reason); };

// An endpoint is named by its host only: a keyed provider carries its key in the URL path or query.
const hostOf = (url) => { try { return new URL(url).host; } catch { return 'an unparsable URL'; } };
// an error text may quote the configured value itself (with or without a scheme): it is replaced by its host
const noUrl = (s) => String(s ?? '').replace(/https?:\/\/\S+/g, (u) => hostOf(u)).slice(0, 160);
const short = (s, url) => noUrl(url ? String(s ?? '').split(url).join(hostOf(url)) : s);

function parseArgs(argv) {
  const o = { step: null, key: null, broadcast: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--key') {
      o.key = argv[++i] ?? null;
      if (!/^[A-Z0-9_]+$/.test(o.key ?? '')) refuse('--key', 'a NAME of upper case letters, digits and _ must follow');
    } else if (a === '--broadcast') o.broadcast = true;
    // the value of an unknown option is never shown: it may be a key or a keyed URL
    else if (a.startsWith('-')) refuse('arguments', `unknown option at position ${i + 1} (a key or an RPC URL never travels on a command line)`);
    else if (o.step === null) o.step = a;
    else refuse('arguments', `a second step at position ${i + 1}`);
  }
  if (o.step === null) refuse('step', 'a step id is required');
  if (!STEPS.has(o.step)) refuse('step', `unknown step; the steps are ${[...STEPS.keys()].join(', ')}`);
  if (o.key === null) refuse('--key', '--key NAME is required (no default)');
  return o;
}

function need(name) {
  const v = process.env[name];
  if (!v) refuse(name, 'required, with no default (unset or empty)');
  return v;
}

function walk(component, path) {
  try { return cheminSur(path); } catch (e) { return refuse(component, e.message); }
}

/** The key file, named as given (a relative path from the caller's folder): resolved once to its physical path (its
 *  folder walked under rule F, a `..` after a link taken as the kernel takes it), then a regular file of this user,
 *  mode 600, not a link. That path is the one scripts/with-key.mjs receives and reads; nothing else reads the file. */
function keyFileOf(given) {
  let file;
  try { file = fichierSur(given); } catch (e) { refuse('ENV_FILE', e.message); }
  let s;
  try { s = lstatSync(file); } catch { refuse('ENV_FILE', `${file} cannot be read`); }
  if (s.isSymbolicLink()) refuse('ENV_FILE', `${file} is a link`);
  if (!s.isFile()) refuse('ENV_FILE', `${file} is not a regular file`);
  if (uid !== null && s.uid !== uid) refuse('ENV_FILE', `${file} is not this user's`);
  if ((s.mode & 0o777) !== 0o600) refuse('ENV_FILE', `${file} must have mode 600`);
  return file;
}

/** The log folder: its path is safe, its realpath lies outside the tree, and it is this user's with mode 700. An absent
 *  folder is created later (mode 700), once its parent has passed the walk. */
function checkLogFolder(given) {
  let exists = true;
  try { lstatSync(given); } catch (e) {
    if (e.code !== 'ENOENT') refuse('PC_STEP_LOG_DIR', `${given} cannot be read`);
    exists = false;
  }
  let path;
  if (exists) path = walk('PC_STEP_LOG_DIR', given);
  else {
    const name = basename(given);
    if (!name || name === '.' || name === '..') refuse('PC_STEP_LOG_DIR', `${given} names no folder`);
    path = join(walk('PC_STEP_LOG_DIR', dirname(given)), name);
  }
  const real = exists ? realpathSync.native(path) : join(realpathSync.native(dirname(path)), basename(path));
  if (real === TREE || real.startsWith(TREE + sep)) refuse('PC_STEP_LOG_DIR', 'lies inside the tree; the logs are kept outside it');
  if (exists) {
    const s = lstatSync(path);
    if (uid !== null && s.uid !== uid) refuse('PC_STEP_LOG_DIR', `${path} is not this user's`);
    if ((s.mode & 0o777) !== 0o700) refuse('PC_STEP_LOG_DIR', `${path} must have mode 700`);
  }
  return { path, exists };
}

/** A path is there whatever it is (a file, a folder, a link, even dangling): lstat answers. */
function present(p) {
  try { lstatSync(p); return true; } catch (e) { return e.code !== 'ENOENT' && e.code !== 'ENOTDIR'; }
}

/** Two files forge reads besides the tree's foundry.toml, refused whatever their type: <tree>/.env, whose FOUNDRY_ and
 *  DAPP_ values reach its configuration (git ignores .env, so git status never shows it), and $HOME/.foundry/foundry.toml,
 *  which it merges into every project's configuration. */
function checkForgeSettings() {
  if (present(join(TREE, '.env'))) refuse('tree', '.env lies at the top of the tree: forge would load its FOUNDRY_ and DAPP_ values (git ignores it, git status never shows it)');
  const global = join(homedir(), '.foundry', 'foundry.toml');
  if (present(global)) refuse('config', `${global} exists: forge merges it into every project's configuration`);
}

/** forge, found once: the first absolute PATH folder holding an executable file of that name. Its folder is walked under
 *  rule F, a link is followed from an accepted folder only (in a sticky folder of root, only a link of root or this
 *  user), at most 8 times, and the file is a regular file of root or this user that no one else may write. Returns its
 *  physical path, the one both runs use and the header records. */
function resolveForge() {
  const found = (process.env.PATH ?? '').split(delimiter).filter((d) => isAbsolute(d)).map((d) => join(d, 'forge'))
    .find((p) => { try { accessSync(p, fsc.X_OK); return statSync(p).isFile(); } catch { return false; } });
  if (!found) refuse('forge', 'no executable forge in the absolute folders of PATH');
  let path = found;
  for (let links = 0; ; links++) {
    let physical;
    try { physical = fichierSur(path); } catch (e) { refuse('forge', e.message); }
    let s;
    try { s = lstatSync(physical); } catch { refuse('forge', `${physical} cannot be read`); }
    if (s.isSymbolicLink()) {
      if (links >= LINKS_MAX) refuse('forge', `more than ${LINKS_MAX} links on the way to ${found}`);
      if ((lstatSync(dirname(physical)).mode & 0o022) && uid !== null && s.uid !== 0 && s.uid !== uid) {
        refuse('forge', `${physical} is a link of another user in a folder others may write`);
      }
      const target = readlinkSync(physical);
      // never join(): it would clean a `..` up lexically, and the walk takes it as the kernel does
      path = isAbsolute(target) ? target : `${dirname(physical)}${sep}${target}`;
      continue;
    }
    if (!s.isFile()) refuse('forge', `${physical} is not a regular file`);
    if (uid !== null && s.uid !== 0 && s.uid !== uid) refuse('forge', `${physical} belongs to another user`);
    if (s.mode & 0o022) refuse('forge', `${physical} is writable by group or others`);
    return physical;
  }
}

function git(args, cwd = TREE) {
  const r = spawnSync('git', [...GIT_FLAGS, ...args], { cwd, encoding: 'utf8', env: GIT_ENV });
  return r.status === 0 ? r.stdout : null;
}

/** The id git gives what lies at `abs`, read as it is on disk and without any filter: a link by its target, a file by
 *  its content, hashed as a blob with the hash `like` was made with. Throws when it cannot be read. */
function blobOnDisk(abs, like) {
  const bytes = lstatSync(abs).isSymbolicLink() ? readlinkSync(abs, { encoding: 'buffer' }) : readFileSync(abs);
  return createHash(like.length === 64 ? 'sha256' : 'sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** A submodule (a gitlink `sub` of the tree's index, recorded at `commit`): forge compiles through it, and git status
 *  looks into it through its own .git, index, configuration and ignore rules, which can hide an edit or a file. Its
 *  folder is the top of a git work tree of its own (checked out, its git folder naming no other work tree), at the
 *  recorded commit, no entry of its index flagged; and the folder holds that commit and nothing else, read from the
 *  disk and never through the submodule's index, filters or ignore rules: each file of the commit with its bytes, a
 *  nested gitlink as an empty folder (it is not checked out), its own .git, no other entry. */
function checkSubmodule(sub, commit) {
  const dir = join(TREE, sub);
  const top = git(['rev-parse', '--show-toplevel'], dir);
  let real = null;
  try { real = top && realpathSync.native(top.replace(/\n$/, '')); } catch { /* refused below */ }
  if (real !== dir) refuse('tree', `${sub} is a submodule that is not checked out: its folder is not the top of a git work tree of its own, and git status would not look into it`);
  if (git(['rev-parse', 'HEAD'], dir)?.trim() !== commit) refuse('tree', `${sub} is not at the commit the tree records for it (${commit.slice(0, 12)})`);
  const flagged = git(['ls-files', '-v', '-z'], dir);
  if (flagged === null) refuse('tree', `${sub}: git ls-files failed in the submodule`);
  for (const entry of flagged.split('\0').filter(Boolean)) {
    if (entry[0] !== 'H') refuse('tree', `${sub}: ${entry.slice(2)} is flagged ${entry[0] === 'M' ? 'unmerged' : 'skip-worktree or assume-unchanged'} in the submodule's own index: git status would not show its edits`);
  }
  const listing = git(['ls-tree', '--full-tree', '-r', '-z', commit], dir);
  if (listing === null) refuse('tree', `${sub}: git ls-tree failed on the commit the tree records for it`);
  const files = new Map(), nested = new Set(), folders = new Set();
  for (const entry of listing.split('\0').filter(Boolean)) {
    const m = /^([0-7]{6}) (?:blob|commit) ([0-9a-f]{40}|[0-9a-f]{64})\t(.+)$/s.exec(entry);
    if (!m) refuse('tree', `${sub}: git ls-tree printed an entry it cannot read`);
    const [, mode, id, p] = m;
    if (mode === '160000') nested.add(p); else files.set(p, { link: mode === '120000', id });
    for (let d = dirname(p); d !== '.'; d = dirname(d)) folders.add(d);
  }
  // the bytes forge would compile, against the recorded commit's (a link where it records a file is never its bytes)
  for (const [p, { link, id }] of files) {
    let same;
    try {
      const s = lstatSync(join(dir, p));
      same = (link ? s.isSymbolicLink() : s.isFile()) && blobOnDisk(join(dir, p), id) === id;
    } catch { refuse('tree', `${sub}: ${p}, a file of the commit the tree records for it, cannot be read`); }
    if (!same) refuse('tree', `${sub}: ${p} differs by its bytes from the commit the tree records for it, which git status does not show`);
  }
  // nothing else in the folder: forge reads a remappings.txt there, and any source a remapping or an import names
  const entriesOf = (p) => {
    try { return lstatSync(join(dir, p)).isDirectory() ? readdirSync(join(dir, p)) : null; } catch { return refuse('tree', `${sub}: ${p} cannot be read`); }
  };
  const pending = [['', entriesOf('') ?? []]];
  while (pending.length) {
    const [folder, names] = pending.pop();
    for (const name of names) {
      const p = folder ? `${folder}/${name}` : name;
      if (p === '.git' || files.has(p)) continue;
      const inside = entriesOf(p); // null: not a folder
      if (nested.has(p)) {
        if (inside === null || inside.length) refuse('tree', `${sub}: its nested gitlink ${p} ${inside ? `holds ${p}/${inside[0]}` : 'is not a folder'}; a nested submodule is not checked out, its folder stays empty`);
      } else if (inside !== null && folders.has(p)) pending.push([p, inside]);
      else refuse('tree', `${sub}: ${p}${inside === null ? '' : '/'} is not in the commit the tree records for it; nothing untracked may lie inside a submodule, whatever rule ignores it`);
    }
  }
}

/** The tree: this runner at the top of its git tree, the public origin, no tracked file hidden from git status, nothing
 *  changed but the four recorded files, each submodule as the tree records it (checkSubmodule), and no remappings.txt
 *  at the top or entry directly under lib/ that git does not track (a named dependency's folder excepted). Returns
 *  HEAD. */
function checkTree() {
  const top = git(['rev-parse', '--show-toplevel']);
  let real = null;
  try { real = top && realpathSync.native(top.trim()); } catch { /* refused below */ }
  if (real !== TREE) refuse('tree', 'run-step.mjs is not at the top of its git tree');
  const origin = git(['remote', 'get-url', 'origin']);
  if (origin === null) refuse('origin', 'the tree has no origin');
  if (!ORIGIN.test(origin.trim())) refuse('origin', 'is not github.com/Aiko-Academy/programmable-compliance (https or ssh)');
  // git ls-files -v: H a tracked file; S skip-worktree, a lower case letter assume-unchanged, M unmerged. The first two
  // keep an edit out of git status, flagged or not.
  const tracked = git(['ls-files', '-v', '-z']);
  if (tracked === null) refuse('tree', 'git ls-files failed');
  const trackedPaths = tracked.split('\0').filter(Boolean).map((entry) => {
    if (entry[0] !== 'H') refuse('tree', `${entry.slice(2)} is flagged ${entry[0] === 'M' ? 'unmerged' : 'skip-worktree or assume-unchanged'}: git status would not show its edits`);
    return entry.slice(2);
  });
  // forge reads a remappings.txt at the top beside foundry.toml, and solc takes the longest prefix: one that git does
  // not track, whatever its type, could send an import anywhere (a tracked one is held to the index like any file)
  if (present(join(TREE, 'remappings.txt')) && !trackedPaths.includes('remappings.txt')) {
    refuse('tree', 'remappings.txt lies at the top of the tree and git does not track it: forge would read its remappings (an ignore rule hides it from git status)');
  }
  // a submodule (lib/forge-std, which every script compiles through) is looked into whatever the configuration says
  const status = git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none']);
  if (status === null) refuse('tree', 'git status failed');
  const entries = status.split('\0').filter(Boolean);
  for (let i = 0; i < entries.length; i++) {
    const [xy, path] = [entries[i].slice(0, 2), entries[i].slice(3)];
    const paths = /[RC]/.test(xy) ? [path, entries[++i]] : [path];
    for (const p of paths) if (!MAY_DIFFER.has(p)) refuse('tree', `${p} is changed or untracked; only the trackers, the pin file and corridor-reference.json may be`);
  }
  // the source folders are chosen here, never by a pathspec, which the caller's GIT_*_PATHSPECS variables would reread
  const inSources = (p) => SOURCES.some((d) => p.startsWith(`${d}/`));
  // in the source folders, an untracked file that an ignore rule hides from git status (a .gitignore that ignores
  // itself, .git/info/exclude, a rule of the committed .gitignore): ls-files without an exclude option lists them all
  // (an untracked folder as one entry, so node_modules/ and the build folders are not read through)
  const others = git(['ls-files', '-z', '--others', '--directory', '--no-empty-directory']);
  if (others === null) refuse('tree', 'git ls-files --others failed');
  for (const p of others.split('\0').filter(Boolean)) {
    if (inSources(p) && !MAY_DIFFER.has(p)) refuse('tree', `${p} is untracked, hidden from git status by an ignore rule; no untracked file may lie in ${SOURCES.join('/, ')}/`);
  }
  // anywhere in the tree (forge also reads contracts/ and the root foundry.toml), an edit a clean filter hides (git
  // status compares what the filter gives back, and trusts the stat a refreshed index records): each tracked file's
  // bytes, as on disk, hashed as a blob against the index's
  const index = git(['ls-files', '-s', '-z']);
  if (index === null) refuse('tree', 'git ls-files -s failed');
  const gitlinks = [];
  for (const entry of index.split('\0').filter(Boolean)) {
    const m = /^([0-7]{6}) ([0-9a-f]{40}|[0-9a-f]{64}) \d\t(.+)$/s.exec(entry);
    if (!m) refuse('tree', 'git ls-files -s printed an entry it cannot read');
    const [, mode, blob, p] = m;
    if (mode === '160000') gitlinks.push([p, blob]); // a submodule: checked below, on its own
    if (mode === '160000' || MAY_DIFFER.has(p)) continue;
    let id;
    try { id = blobOnDisk(join(TREE, p), blob); } catch { refuse('tree', `${p} is tracked and cannot be read`); }
    if (id !== blob) refuse('tree', `${p} differs from the index by its bytes, which git status does not show (a clean filter)`);
  }
  for (const [sub, commit] of gitlinks) checkSubmodule(sub, commit);
  // forge maps every folder of lib/ (libs = ["lib"]: lib/<name> becomes <name>/=lib/<name>/src/) and reads a
  // remappings.txt there: an entry directly under lib/ is tracked (the submodules), or the destination of a
  // dependency that scripts/corridor-deps.json names (a tracked file, held to the index just above)
  let named = [], inLib = [];
  try { named = JSON.parse(readFileSync(join(TREE, 'scripts', 'corridor-deps.json'), 'utf8')).dependencies.map((d) => d.dest); } catch { /* no pins file that can be read: it names no destination */ }
  try { inLib = readdirSync(join(TREE, 'lib')); } catch { /* no lib folder that can be read: nothing forge would map */ }
  for (const name of inLib) {
    const p = `lib/${name}`;
    if (!named.includes(p) && !trackedPaths.some((t) => t === p || t.startsWith(`${p}/`))) {
      refuse('tree', `${p} is untracked and scripts/corridor-deps.json names no dependency there; no other entry may lie directly under lib/, whatever rule ignores it`);
    }
  }
  const head = git(['rev-parse', 'HEAD'])?.trim();
  if (!/^[0-9a-f]{40}$/.test(head ?? '')) refuse('tree', 'HEAD cannot be read');
  return head;
}

function checkSource(source, head) {
  if (git(['merge-base', '--is-ancestor', source, head]) === null) refuse('source', 'source_commit is not an ancestor of HEAD');
  const diff = git(['diff', '--name-only', '--no-renames', '-z', source, head]);
  if (diff === null) refuse('source', 'git diff against source_commit failed');
  for (const p of diff.split('\0').filter(Boolean)) {
    if (!MAY_DIFFER.has(p)) refuse('source', `${p} differs from source_commit; only the trackers, the pin file and corridor-reference.json may`);
  }
}

function checkDependencies() {
  const r = spawnSync(process.execPath, [join(TREE, 'scripts', 'fetch-corridor-deps.mjs'), '--check'],
    { cwd: TREE, encoding: 'utf8', env: GIT_ENV });
  if (r.status !== 0) {
    const last = `${r.stderr ?? ''}`.trim().split('\n').at(-1) ?? '';
    refuse('dependencies', `scripts/fetch-corridor-deps.mjs --check exited ${r.status}: ${noUrl(last)}`);
  }
}

/** A recorded file (the pin file, a tracker, corridor-reference.json), under rule F: present, a regular file of this
 *  user, not a link, writable by no one else, read from the descriptor that was checked. Returns the bytes read: the
 *  pin is parsed from them and the simulation digest covers them. */
function readRecorded(rel) {
  const component = rel === PIN ? 'pin' : 'recorded';
  const p = join(TREE, rel);
  let s;
  try { s = lstatSync(p); } catch (e) {
    refuse(component, e.code === 'ENOENT' || e.code === 'ENOTDIR' ? `${rel} is absent` : `${rel} cannot be read`);
  }
  if (s.isSymbolicLink()) refuse(component, `${rel} is a link`);
  if (!s.isFile()) refuse(component, `${rel} is not a regular file`);
  let fd, bytes;
  try { fd = openSync(p, fsc.O_RDONLY | fsc.O_NOFOLLOW | fsc.O_NONBLOCK); } catch { refuse(component, `${rel} cannot be opened`); }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) refuse(component, `${rel} is not a regular file`);
    if (uid !== null && st.uid !== uid) refuse(component, `${rel} is not this user's`);
    if (st.mode & 0o022) refuse(component, `${rel} is writable by group or others`);
    bytes = readFileSync(fd);
  } finally { closeSync(fd); }
  return bytes;
}

/** The pin file, from the bytes readRecorded read. Gives the step chain's predecessors, the successor of what the step
 *  creates (still null) and source_commit. */
function readPin(step, broadcast, bytes) {
  let pin;
  try { pin = JSON.parse(bytes.toString('utf8')); } catch { refuse('pin', `${PIN} is not JSON`); }
  const chain = String(step.chain);
  const pred = pin?.predecessor?.[chain], succ = pin?.successor?.[chain];
  if (typeof pred !== 'object' || pred === null || typeof succ !== 'object' || succ === null) refuse('pin', `no predecessor or successor for chain ${chain}`);
  const address = (name) => {
    const a = Object.hasOwn(pred, name) ? pred[name] : null;
    if (!/^0x[0-9a-fA-F]{40}$/.test(a ?? '')) refuse('pin', `the predecessor ${name} on chain ${chain} is not an address`);
    return getAddress(a);
  };
  if (step.creates) {
    if (!Object.hasOwn(succ, step.creates)) refuse('pin', `no successor entry ${step.creates} on chain ${chain}`);
    if (succ[step.creates] !== null) refuse('step', `the successor of ${step.creates} is already recorded: one CREATE per contract`);
  }
  const source = pin.source_commit;
  if (source !== null && !/^[0-9a-f]{40}$/.test(source ?? '')) refuse('pin', 'source_commit is neither null nor a full commit');
  if (broadcast && source === null) refuse('pin', 'source_commit is null: the source is sealed before any broadcast');
  return { address, source };
}

/** The digest of the four recorded files, from the bytes readRecorded read: a simulation binds them. */
function filesDigest(recorded) {
  return sha256([...MAY_DIFFER].sort().map((rel) => `${rel} ${sha256(recorded.get(rel))}`).join('\n'));
}

/** The digest of what the step hands forge besides the files: its variables, the RPC by its host (URL.host: name and
 *  port; the path may carry a key, which may rotate), forge's path and argv. */
function envDigest(stepEnv, url, forge, forgeArgs) {
  return sha256(JSON.stringify({ env: Object.entries(stepEnv).sort(([a], [b]) => (a < b ? -1 : 1)), rpc: hostOf(url), forge, argv: forgeArgs }));
}

async function rpc(url, component, method, params) {
  let r;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30000) });
  } catch (e) { refuse(component, `${hostOf(url)} unreachable: ${short(e.message, url)}`); }
  if (!r.ok) refuse(component, `${hostOf(url)} answered HTTP ${r.status} to ${method}`);
  let j;
  try { j = await r.json(); } catch { refuse(component, `${hostOf(url)} answered ${method} with something else than JSON`); }
  if (j?.error) refuse(component, `${hostOf(url)} ${method}: ${short(j.error.message, url)}`);
  return j?.result;
}

const quantity = (component, v, what) => {
  if (!/^0x[0-9a-fA-F]+$/.test(v ?? '')) refuse(component, `${what} is not a number`);
  return BigInt(v);
};

/** The signer's address, derived by scripts/with-key.mjs from the key it reads by name: an address is all it prints. */
function deriveSigner(keyFile, keyName, env) {
  const r = spawnSync(process.execPath, [WITH_KEY, '--key-file', keyFile, '--key', keyName, '--', process.execPath, '-p', 'process.env.ETH_FROM'],
    { cwd: TREE, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.stderr) process.stderr.write(r.stderr); // with-key's own refusals and its "signer NAME address" line
  if (r.status !== 0) refuse('key', `scripts/with-key.mjs did not derive the signer (exit ${r.status})`);
  const a = r.stdout.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) refuse('key', 'scripts/with-key.mjs printed no address');
  return getAddress(a);
}

/** The fields of a line `RUN-STEP k=v k=v ...`, or null. */
function fields(line) {
  if (typeof line !== 'string' || !line.startsWith('RUN-STEP ')) return null;
  const o = Object.create(null);
  for (const part of line.slice('RUN-STEP '.length).split(' ')) {
    const i = part.indexOf('=');
    if (i <= 0) return null;
    o[part.slice(0, i)] = part.slice(i + 1);
  }
  return o;
}

/** The last simulation of this step on this chain, read under rule F: a regular file of this user, mode 600, opening
 *  with this step's header and ending on the footer that carries the header's token with exit=0, at this HEAD,
 *  source_commit, nonce, signer and forge, over the same files and step environment; returns its estimate in wei. */
function lastSimulation(dir, id, chain, now) {
  const suffix = `-${id}-${chain}-sim.log`;
  const name = readdirSync(dir).filter((n) => n.endsWith(suffix) && UTC.test(n.slice(0, -suffix.length))).sort().at(-1);
  if (!name) refuse('simulation', 'no simulation of this step in the log folder: run it without --broadcast first');
  const p = join(dir, name);
  const s = lstatSync(p);
  if (!s.isFile() || (uid !== null && s.uid !== uid) || (s.mode & 0o777) !== 0o600) refuse('simulation', `${name} is not a regular file of this user with mode 600`);
  const lines = readFileSync(p, 'utf8').split('\n').map((l) => l.trimEnd()).filter(Boolean);
  const h = fields(lines[0]);
  if (!h || h.step !== id || h.chain !== String(chain) || h.mode !== 'sim' || !/^[0-9a-f]{32}$/.test(h.token ?? '')) {
    refuse('simulation', `${name} does not open with this step's header`);
  }
  const f = fields(lines.at(-1));
  if (!f || f.token !== h.token || !('nonce_after' in f)) {
    refuse('simulation', `the last simulation (${name}) does not end on its own footer: it was stopped, or its last line is not run-step's`);
  }
  if (f.exit !== '0') refuse('simulation', `the last simulation (${name}) did not exit 0`);
  if (h.head !== now.head) refuse('simulation', `the last simulation ran at another HEAD (${String(h.head).slice(0, 12)})`);
  if (h.source !== now.source) refuse('simulation', 'the last simulation ran with another source_commit');
  if (h.nonce !== String(now.nonce)) refuse('simulation', `the last simulation ran at nonce ${h.nonce}, the chain is at ${now.nonce}`);
  if (!/^0x[0-9a-fA-F]{40}$/.test(h.signer ?? '') || getAddress(h.signer) !== now.signer) refuse('simulation', 'the last simulation had another signer');
  if (h.forge !== now.forge) refuse('simulation', 'the last simulation ran another forge');
  if (h.files !== now.files) refuse('simulation', 'the pin file, a tracker or corridor-reference.json changed since the last simulation');
  if (h.env !== now.env) refuse('simulation', "the step's environment or the RPC host differs from the last simulation's");
  const estimates = lines.map((l) => /^Estimated amount required:\s*(\d+(?:\.\d+)?)\s*ETH$/.exec(l.trim())).filter(Boolean);
  if (estimates.length !== 1) refuse('simulation', `${name} carries ${estimates.length} "Estimated amount required" lines, one expected`);
  return parseEther(estimates[0][1]);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const step = STEPS.get(o.step);
  const chain = step.chain;
  const mode = o.broadcast ? 'broadcast' : 'sim';

  // 1. rule F, before any key is read
  const envFileGiven = need('ENV_FILE');
  const logGiven = need('PC_STEP_LOG_DIR');
  const rpcName = `PC_RPC_${chain}`;
  const url = need(rpcName);
  let endpoint = null;
  try { endpoint = new URL(url); } catch { /* refused below */ }
  if (!endpoint || (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:')) refuse(rpcName, 'is not an http(s) URL');
  if (endpoint.protocol === 'http:' && !LOOPBACK.has(endpoint.hostname)) {
    refuse(rpcName, `${endpoint.host} is reached over http; http is accepted on 127.0.0.1, ::1 and localhost only, https otherwise`);
  }
  const tmp = walk('TMPDIR', tmpdir());
  const keyFile = keyFileOf(envFileGiven);
  const logs = checkLogFolder(logGiven);
  walk('tree', TREE);
  checkForgeSettings();
  const forge = resolveForge();
  const head = checkTree();
  // ethers (getAddress, parseEther), loaded only once the tree check has passed, and once its folder and its
  // dependencies' have passed the walk: in a tree that check refuses, no module of node_modules has run
  try { ({ getAddress, parseEther } = await loadEthers()); } catch (e) { refuse('ethers', e.message); }
  const recorded = new Map([...MAY_DIFFER].map((rel) => [rel, readRecorded(rel)]));
  const pin = readPin(step, o.broadcast, recorded.get(PIN));
  if (pin.source !== null) checkSource(pin.source, head);
  checkDependencies();
  const said = Number(quantity(rpcName, await rpc(url, rpcName, 'eth_chainId', []), 'eth_chainId'));
  if (said !== chain) refuse(rpcName, `${hostOf(url)} answers chain ${said}, the step runs on chain ${chain}`);

  // forge's and with-key's environment: an allowlist; every other variable of the caller is left out, by name
  const base = { TMPDIR: tmp };
  for (const k of PASSED) if (process.env[k] !== undefined) base[k] = process.env[k];
  const leftOut = Object.keys(process.env).filter((k) => !PASSED.includes(k) && k !== 'TMPDIR').sort();

  // 2. the signer
  const signer = deriveSigner(keyFile, o.key, base);

  // 3. the chain: every probe owned by the signer, no transaction of the signer in flight
  const block = quantity(rpcName, await rpc(url, rpcName, 'eth_blockNumber', []), 'eth_blockNumber');
  const nonce = quantity('nonce', await rpc(url, rpcName, 'eth_getTransactionCount', [signer, 'latest']), 'the latest nonce');
  const pending = quantity('nonce', await rpc(url, rpcName, 'eth_getTransactionCount', [signer, 'pending']), 'the pending nonce');
  if (pending !== nonce) refuse('nonce', `the pending nonce ${pending} differs from the latest ${nonce}: a transaction of the signer is in flight`);
  for (const name of step.probes) {
    const word = await rpc(url, rpcName, 'eth_call', [{ to: pin.address(name), data: '0x8da5cb5b' }, 'latest']); // owner()
    if (!/^0x0{24}[0-9a-fA-F]{40}$/.test(word ?? '')) refuse('owner', `${name}.owner() answers no address`);
    if (getAddress(`0x${word.slice(26)}`) !== signer) refuse('owner', `${name}.owner() is not the signer's address`);
  }

  // what forge is handed, and the digests a broadcast is bound by
  const stepEnv = { FOUNDRY_PROFILE: 'lz', SIGNER: signer };
  for (const [variable, name] of Object.entries(step.model)) stepEnv[variable] = pin.address(name);
  if (step.creates) stepEnv.POSE_NAME = step.creates;
  // --force: out-lz/ and cache-lz/ lie outside git's view, so no artifact is reused; every source is compiled again
  const forgeArgs = ['script', step.script, '--sig', step.sig, '--sender', signer, '--force', ...CHAINS[chain].flags];
  const header = { head, source: pin.source ?? 'null', signer, nonce: String(nonce), forge: encodeURI(forge),
    files: filesDigest(recorded), env: envDigest(stepEnv, url, forge, forgeArgs) };
  if (o.broadcast) {
    const estimate = lastSimulation(logs.path, o.step, chain, header);
    const balance = quantity('balance', await rpc(url, rpcName, 'eth_getBalance', [signer, 'latest']), 'the balance');
    if (balance < 2n * estimate) refuse('balance', 'the signer holds less than twice the simulated "Estimated amount required"');
  }

  // 4. forge, its output shown and written to a new log
  const env = { ...base, ...stepEnv, FOUNDRY_ETH_RPC_URL: url };
  const [command, args] = o.broadcast
    ? [process.execPath, [WITH_KEY, '--key-file', keyFile, '--key', o.key, '--', forge, ...forgeArgs, '--broadcast', '--slow']]
    : [forge, forgeArgs];

  if (!logs.exists) {
    mkdirSync(logs.path, { mode: 0o700 });
    chmodSync(logs.path, 0o700);
  }
  const s = lstatSync(logs.path);
  if (!s.isDirectory() || (uid !== null && s.uid !== uid) || (s.mode & 0o777) !== 0o700) refuse('PC_STEP_LOG_DIR', `${logs.path} is not a folder of this user with mode 700`);
  const logName = `${new Date().toISOString().replace(/:/g, '')}-${o.step}-${chain}-${mode}.log`;
  const fd = openSync(join(logs.path, logName), fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | fsc.O_NOFOLLOW, 0o600);
  fchmodSync(fd, 0o600);
  // forge's output is copied as it comes; a line of run-step's own always starts a line of the log
  let atLineStart = true;
  const both = (stream, chunk) => {
    if (!chunk.length) return;
    writeSync(fd, chunk);
    stream.write(chunk);
    const last = typeof chunk === 'string' ? chunk.at(-1) : String.fromCharCode(chunk[chunk.length - 1]);
    atLineStart = last === '\n';
  };
  const line = (stream, text) => both(stream, `${atLineStart ? '' : '\n'}${text}\n`);
  const token = randomBytes(16).toString('hex');
  line(process.stdout, `RUN-STEP step=${o.step} chain=${chain} mode=${mode} head=${head} source=${header.source} signer=${signer} nonce=${nonce} block=${block} forge=${header.forge} files=${header.files} env=${header.env} token=${token}`);
  if (leftOut.length) line(process.stderr, `run-step: left out of forge's and with-key's environment (names only; forge's settings come from foundry.toml's profile lz, its RPC from run-step, its key from scripts/with-key.mjs): ${leftOut.join(', ')}`);

  const child = spawn(command, args, { cwd: TREE, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (c) => both(process.stdout, c));
  child.stderr.on('data', (c) => both(process.stderr, c));
  const code = await new Promise((resolve) => {
    let done = false;
    const end = (c) => { if (!done) { done = true; resolve(c); } };
    child.on('error', (e) => { line(process.stderr, `run-step: ${o.broadcast ? 'with-key' : 'forge'} did not start: ${short(e.message, url)}`); end(127); });
    child.on('close', (c, sig) => end(c ?? (sig ? 128 + (osc.signals[sig] || 0) : 1)));
  });
  // the exit code is in the log before the chain is read again: a run stopped while it reads leaves it there
  line(process.stdout, `RUN-STEP exit=${code} token=${token}`);

  let nonceAfter = 'unknown', blockAfter = 'unknown';
  try {
    nonceAfter = String(quantity('nonce', await rpc(url, rpcName, 'eth_getTransactionCount', [signer, 'latest']), 'the latest nonce'));
    blockAfter = String(quantity(rpcName, await rpc(url, rpcName, 'eth_blockNumber', []), 'eth_blockNumber'));
  } catch (e) {
    process.stderr.write(`run-step: the chain was not read after forge: ${e instanceof Refusal ? e.message : short(e.message, url)}\n`);
  }
  line(process.stdout, `RUN-STEP exit=${code} nonce_after=${nonceAfter} block_after=${blockAfter} token=${token}`);
  closeSync(fd);
  return code;
}

/** Exits once stdout and stderr have flushed (a pipe may be written asynchronously). */
async function exit(code) {
  for (const stream of [process.stdout, process.stderr]) await new Promise((ok) => stream.write('', ok));
  process.exit(code);
}

main().then(exit, (e) => {
  const urls = Object.entries(process.env).filter(([k]) => k.startsWith('PC_RPC_')).map(([, v]) => v).filter(Boolean);
  const message = noUrl(urls.reduce((t, u) => t.split(u).join(hostOf(u)), String(e.message)));
  console.error(`run-step: refused: ${e instanceof Refusal ? e.component : 'internal'}: ${message}`);
  return exit(2);
});
