#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0
// Fetch the third-party code the corridor sources (test-layerzero/) build against, each at its pin, into an ignored
// lib/ folder. This repository carries none of that code: scripts/corridor-deps.json names each dependency, its
// source and its pin (an npm tarball by sha256 and the digest of its unpacked tree, a git repository by commit, proved
// to sit on a named upstream branch), and this script proves the pin before anything lands in lib/. A folder already at
// its pin is kept; a folder at any other content, or one git tracks, is refused, never overwritten.
//
//   node scripts/fetch-corridor-deps.mjs            fetch what is missing, prove what is there
//   node scripts/fetch-corridor-deps.mjs --check    read only: exit 1 when a dependency is missing or moved
//   options: --pins <file> (default scripts/corridor-deps.json), --root <dir> (default the repository root)
//
// A refusal never prints the value of --pins or --root: the pins file is named through shownPath() of
// examples/corridor-fx/shown.mjs, and a --root that is not an existing folder is refused with one text before the pins
// file is read, so that no folder is created under it. --pins or --root given last, followed by another "--" argument,
// or given an empty value, is refused as needing a value. An error under --root is named by its code only, and a tar or
// git that fails by its exit status only: their text may name a folder under --root.
// Then: FOUNDRY_PROFILE=lz forge build
import {
  readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, renameSync, readdirSync, lstatSync, mkdtempSync, statSync, accessSync,
  constants,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join, dirname, resolve, relative, sep, delimiter, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { shown, shownPath } from '../examples/corridor-fx/shown.mjs';

const ROOT_DEFAULT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MARKER = '.pin.json';

const ROOT_TEXT = '--root is not an existing folder (its value withheld): nothing is created under a --root that does not exist';

function parseArgs(argv) {
  const opts = { pins: null, root: ROOT_DEFAULT, check: false };
  const refused = (text) => { console.error(text); process.exit(2); };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') opts.check = true;
    else if ((a === '--pins' || a === '--root') && (argv[i + 1] === undefined || argv[i + 1] === '' || argv[i + 1].startsWith('--'))) {
      refused(`${a} needs a value: it is given last, empty or followed by another "--" argument, never taken as its value (withheld)`);
    } else if (a === '--pins') opts.pins = argv[++i];
    else if (a === '--root') opts.root = argv[++i];
    else { console.error(`unknown argument: ${shown(a)}`); process.exit(2); } // a key typed by mistake must not reach a log
  }
  opts.root = resolve(opts.root);
  let root;
  try { root = statSync(opts.root); } catch { /* absent or unreadable: refused below */ }
  if (!root?.isDirectory()) refused(ROOT_TEXT);
  opts.pins = resolve(opts.pins ?? join(opts.root, 'scripts', 'corridor-deps.json'));
  return opts;
}

const fail = (msg) => { const e = new Error(msg); e.refusal = true; throw e; };
// A tool that failed is named by its exit status, never by its stderr, which may name the folder it ran in.
const howFailed = (r) => (typeof r.status === 'number' ? `exit status ${r.status}`
  : r.signal ? `stopped by ${r.signal}` : `did not start (${r.error?.code ?? 'no code'})`);

/** The pins file's dependencies; the file is named through shownPath() only, never its folder. */
function readPins(p) {
  let text;
  try { text = readFileSync(p, 'utf8'); } catch (e) { fail(`the pins file ${shownPath(p)} cannot be read (${e.code ?? 'no code'})`); }
  let doc;
  try { doc = JSON.parse(text); } catch { fail(`the pins file ${shownPath(p)} is not JSON`); }
  const deps = doc?.dependencies;
  if (!Array.isArray(deps) || deps.length === 0) fail(`no dependency in the pins file ${shownPath(p)}`);
  return deps;
}

// A destination is one folder directly under lib/, named plainly: nothing else in the tree can be written.
function checkDest(dep) {
  const d = dep.dest;
  if (typeof d !== 'string' || !/^lib\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(d) || d.split('/').includes('..')) {
    fail(`${dep.name}: dest ${JSON.stringify(d)} must be one folder directly under lib/`);
  }
}

function checkPin(dep) {
  if (dep.kind === 'npm') {
    if (!/^[0-9a-f]{64}$/.test(dep.sha256 ?? '')) fail(`${dep.name}: npm pin needs a sha256 of 64 hex characters`);
    if (!/^[0-9a-f]{64}$/.test(dep.tree ?? '')) fail(`${dep.name}: npm pin needs the tree digest of its unpacked files (64 hex characters)`);
  } else if (dep.kind === 'git') {
    if (!/^[0-9a-f]{40}$/.test(dep.commit ?? '')) fail(`${dep.name}: git pin needs a full commit of 40 hex characters`);
    if (dep.ref !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(dep.ref)) fail(`${dep.name}: ref ${JSON.stringify(dep.ref)} is not a plain branch name`);
  } else fail(`${dep.name}: unknown kind ${JSON.stringify(dep.kind)}`);
  if (!/^(https|file):\/\//.test(dep.url ?? '')) fail(`${dep.name}: url must be https:// or file://`);
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// Digest of a folder's files (paths and contents, sorted), the marker excluded: what --check compares.
function treeDigest(dir) {
  const rows = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const rel = relative(dir, p).split(sep).join('/');
      if (rel === MARKER) continue;
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p);
      else if (st.isSymbolicLink()) rows.push(`L ${rel}`);
      else rows.push(`F ${rel} ${sha256(readFileSync(p))}`);
    }
  };
  walk(dir);
  rows.sort();
  return sha256(rows.join('\n'));
}

// git runs as test-layerzero/run-step.mjs runs it, never where or how the caller's environment says: the first git of an
// absolute folder of PATH (a relative entry would be read from the current folder), with the caller's PATH and HOME and
// no other variable of the caller (GIT_DIR and its kin would steer every command below, GIT_CONFIG_PARAMETERS or
// GIT_CONFIG_COUNT could rewrite the fetch's url, ENV_FILE and the PC_RPC_ values are none of git's business),
// GIT_CONFIG_GLOBAL=/dev/null and GIT_CONFIG_NOSYSTEM=1 (no $HOME/.gitconfig or system file names a filter or an
// fsmonitor), and -c core.fsmonitor=false, core.excludesFile=/dev/null and core.attributesFile=/dev/null before every
// subcommand (git ls-files and git status run the core.fsmonitor a repository's own config names). --check also sets
// GIT_NO_LAZY_FETCH=1 and GIT_OPTIONAL_LOCKS=0, as run-step does; fetching does not: its checkout after a blob:none fetch
// reads the blobs by lazy fetch, and writes the index.
const GIT_OVERRIDES = ['-c', 'core.fsmonitor=false', '-c', 'core.excludesFile=/dev/null', '-c', 'core.attributesFile=/dev/null'];
let gitEnv = null;

function setGitEnv(check) {
  gitEnv = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...(check ? { GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' } : {}) };
  for (const k of ['PATH', 'HOME']) if (process.env[k] !== undefined) gitEnv[k] = process.env[k];
}

let gitPath = null;
function git(cwd, args) {
  gitPath ??= (process.env.PATH ?? '').split(delimiter).filter((d) => isAbsolute(d)).map((d) => join(d, 'git'))
    .find((p) => { try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; } });
  if (!gitPath) fail('no git in the absolute folders of PATH');
  const r = spawnSync(gitPath, [...GIT_OVERRIDES, ...args], { cwd, encoding: 'utf8', env: gitEnv });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), how: howFailed(r) };
}

// A destination git tracks in the repository is third-party code someone committed: never vouched for.
function tracked(root, dest) {
  const r = git(root, ['ls-files', '--', dest]);
  return r.ok && r.out !== '';
}

// What is at dest: 'missing', 'pinned', or a reason it is not the pin.
function stateOf(root, dep) {
  const dest = join(root, dep.dest);
  if (tracked(root, dep.dest)) return { state: 'other', why: `${dep.dest} holds files tracked by git: third-party code is fetched, never committed` };
  if (!existsSync(dest)) return { state: 'missing' };
  if (dep.kind === 'npm') {
    const m = join(dest, MARKER);
    if (!existsSync(m)) return { state: 'other', why: `${dep.dest} exists without a pin marker` };
    let marker;
    try { marker = JSON.parse(readFileSync(m, 'utf8')); } catch { return { state: 'other', why: `${dep.dest} has an unreadable pin marker` }; }
    if (marker.sha256 !== dep.sha256) return { state: 'other', why: `${dep.dest} was fetched from sha256 ${marker.sha256}, pin is ${dep.sha256}` };
    // the unpacked files against the tree digest the pins file records, not against the marker the folder carries
    const tree = treeDigest(dest);
    if (tree !== dep.tree) return { state: 'other', why: `${dep.dest} tree ${tree} differs from the pinned tree ${dep.tree}` };
    return { state: 'pinned' };
  }
  if (!existsSync(join(dest, '.git'))) return { state: 'other', why: `${dep.dest} exists and is not a git checkout` };
  const head = git(dest, ['rev-parse', 'HEAD']);
  if (!head.ok || head.out !== dep.commit) return { state: 'other', why: `${dep.dest} is at ${head.out || 'no commit'}, pin is ${dep.commit}` };
  // no fsmonitor hook asked, and no git started in a nested gitlink (a .git file written in its folder would name a git
  // folder whose filters git would run); a nested gitlink whose HEAD moved is still listed
  const dirty = git(dest, ['status', '--porcelain', '--ignored', '--ignore-submodules=dirty']);
  if (!dirty.ok || dirty.out) return { state: 'other', why: `${dep.dest} has local changes` };
  return { state: 'pinned' };
}

async function readUrl(url) {
  if (url.startsWith('file://')) return readFileSync(fileURLToPath(url));
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) fail(`download refused: HTTP ${r.status} for ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

async function fetchNpm(dep, staging) {
  const buf = await readUrl(dep.url);
  const measured = sha256(buf);
  if (measured !== dep.sha256) fail(`${dep.name}: sha256 mismatch: pin ${dep.sha256}, measured ${measured} (${dep.url})`);
  const work = mkdtempSync(join(tmpdir(), 'corridor-deps-'));
  try {
    const tgz = join(work, 'pkg.tgz');
    writeFileSync(tgz, buf);
    mkdirSync(staging);
    const t = spawnSync('tar', ['-xzf', tgz, '-C', staging, '--strip-components', '1'], { encoding: 'utf8' });
    if (t.status !== 0) fail(`${dep.name}: tar failed: ${howFailed(t)}`);
  } finally { rmSync(work, { recursive: true, force: true }); }
  const tree = treeDigest(staging);
  if (tree !== dep.tree) fail(`${dep.name}: unpacked tree ${tree} differs from the pinned tree ${dep.tree}`);
  writeFileSync(join(staging, MARKER), JSON.stringify({ name: dep.name, url: dep.url, sha256: dep.sha256, tree }, null, 2) + '\n');
}

function fetchGit(dep, staging) {
  mkdirSync(staging);
  const run = (args, what) => {
    const r = git(staging, args);
    if (!r.ok) fail(`${dep.name}: git ${what} failed: ${r.how}`);
    return r;
  };
  run(['init', '-q'], 'init');
  run(['remote', 'add', 'origin', dep.url], 'remote add');
  if (dep.ref) {
    // the named upstream branch's history (commits and trees, blobs on demand), then the pin must be one of its commits:
    // a commit reachable only from a fork or a stray ref is refused
    run(['fetch', '-q', '--filter=blob:none', 'origin', `refs/heads/${dep.ref}`], `fetch ${dep.ref}`);
    const up = run(['rev-parse', 'FETCH_HEAD'], 'rev-parse').out;
    const anc = git(staging, ['merge-base', '--is-ancestor', dep.commit, up]);
    if (!anc.ok) fail(`${dep.name}: commit ${dep.commit} is not on ${dep.ref} of ${dep.url}`);
    run(['-c', 'advice.detachedHead=false', 'checkout', '-q', dep.commit], 'checkout');
  } else {
    run(['fetch', '-q', '--depth', '1', 'origin', dep.commit], 'fetch');
    run(['-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD'], 'checkout');
  }
  const head = git(staging, ['rev-parse', 'HEAD']);
  if (head.out !== dep.commit) fail(`${dep.name}: fetched ${head.out}, pin is ${dep.commit}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  setGitEnv(opts.check);
  const deps = readPins(opts.pins);
  for (const dep of deps) { checkDest(dep); checkPin(dep); }
  let problems = 0;
  for (const dep of deps) {
    const pin = dep.kind === 'npm' ? `sha256 ${dep.sha256}` : `commit ${dep.commit}`;
    const s = stateOf(opts.root, dep);
    if (s.state === 'pinned') { console.log(`${dep.name}  ${dep.kind}  ${pin}  ${dep.dest}: already at its pin`); continue; }
    if (opts.check) {
      problems++;
      console.error(s.state === 'missing' ? `${dep.name}: missing: ${dep.dest} (run node scripts/fetch-corridor-deps.mjs)` : `${dep.name}: ${s.why}`);
      continue;
    }
    if (s.state === 'other') fail(`${dep.name}: ${s.why}; move it aside, it is never overwritten`);
    const dest = join(opts.root, dep.dest);
    mkdirSync(dirname(dest), { recursive: true });
    const staging = join(dirname(dest), `.fetch-${dep.dest.split('/')[1]}-${process.pid}`);
    rmSync(staging, { recursive: true, force: true });
    try {
      if (dep.kind === 'npm') await fetchNpm(dep, staging); else fetchGit(dep, staging);
      renameSync(staging, dest);
    } finally { rmSync(staging, { recursive: true, force: true }); }
    console.log(`${dep.name}  ${dep.kind}  ${pin}  ${dep.dest}: fetched`);
  }
  if (problems) process.exit(1);
}

// any other error is named by its code only: its text may name a path under --root
main().catch((e) => {
  console.error(e.refusal ? e.message : `fetch-corridor-deps: failed with ${e.code ?? e.cause?.code ?? 'no code'} (its text withheld: it may name a path)`);
  process.exit(1);
});
