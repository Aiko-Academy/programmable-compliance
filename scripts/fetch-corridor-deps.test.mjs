// SPDX-License-Identifier: AGPL-3.0
// Witness of scripts/fetch-corridor-deps.mjs: the corridor sources (test-layerzero/) build against third-party code
// this repository does not carry. The script fetches each pinned dependency into an ignored lib/ folder and proves
// it is the pinned one: an npm tarball by its sha256, a git checkout by its commit. Fixtures here are local (a
// tarball and a git repository made by the test), so the test needs no network.
// Run: node --test scripts/fetch-corridor-deps.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync, readdirSync, lstatSync, chmodSync, symlinkSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(RACINE, 'scripts', 'fetch-corridor-deps.mjs');
const PINS = join(RACINE, 'scripts', 'corridor-deps.json');

const sha256 = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
// The tree digest the pins record (documented in scripts/corridor-deps.json): sha256 of the sorted lines
// "F <relative path> <sha256 of its content>" ("L <path>" for a link), joined by newlines, the marker excluded.
function treeOf(dir) {
  const rows = [];
  const walk = (x) => {
    for (const n of readdirSync(x).sort()) {
      const p = join(x, n), rel = relative(dir, p).split(sep).join('/');
      if (rel === '.pin.json') continue;
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p); else if (st.isSymbolicLink()) rows.push(`L ${rel}`); else rows.push(`F ${rel} ${sha256(p)}`);
    }
  };
  walk(dir);
  rows.sort();
  return createHash('sha256').update(rows.join('\n')).digest('hex');
}
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }).trim();
// R2b-3d: automatic maintenance off in each repository the fixtures commit in, before its first commit (git 2.54 may
// repack and prune loose objects after a commit while another process reads them)
const noAutoMaintenance = (cwd) => { git(cwd, 'config', 'maintenance.auto', 'false'); git(cwd, 'config', 'gc.auto', '0'); };

// A fresh project folder, an npm-like tarball (package/...) and a git repository with one commit.
function fixture() {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'corridor-deps-')));
  const proj = join(d, 'proj');
  mkdirSync(proj);
  const pkg = join(d, 'pkg', 'package', 'contracts');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'Thing.sol'), '// SPDX-License-Identifier: MIT\npragma solidity ^0.8.0;\ncontract Thing {}\n');
  const tgz = join(d, 'thing-1.0.0.tgz');
  execFileSync('tar', ['-czf', tgz, '-C', join(d, 'pkg'), 'package']);
  const repo = join(d, 'repo');
  mkdirSync(join(repo, 'evm'), { recursive: true });
  writeFileSync(join(repo, 'evm', 'Lib.sol'), '// SPDX-License-Identifier: MIT\npragma solidity ^0.8.0;\nlibrary Lib {}\n');
  git(repo, 'init', '-q', '-b', 'main');
  noAutoMaintenance(repo);
  git(repo, 'add', 'evm/Lib.sol');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'one');
  const commit = git(repo, 'rev-parse', 'HEAD');
  // A second commit, so a pin on the first is not simply HEAD.
  writeFileSync(join(repo, 'evm', 'Later.sol'), '// later\n');
  git(repo, 'add', 'evm/Later.sol');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'two');
  // a commit that exists in the repository but on no branch of main's history
  git(repo, 'checkout', '-q', '-b', 'side', commit);
  writeFileSync(join(repo, 'evm', 'Side.sol'), '// side\n');
  git(repo, 'add', 'evm/Side.sol');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'side');
  const sideCommit = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'checkout', '-q', 'main');
  const pins = {
    dependencies: [
      { name: 'thing', kind: 'npm', url: pathToFileURL(tgz).href, sha256: sha256(tgz), tree: treeOf(join(d, 'pkg', 'package')), dest: 'lib/thing' },
      { name: 'repo', kind: 'git', url: pathToFileURL(repo).href, commit, ref: 'main', dest: 'lib/repo' },
    ],
  };
  const pinsFile = join(d, 'pins.json');
  writeFileSync(pinsFile, JSON.stringify(pins, null, 2));
  return { d, proj, tgz, repo, commit, sideCommit, pins, pinsFile, cleanup: () => rmSync(d, { recursive: true, force: true }) };
}

function lancer(args, env = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: RACINE, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env } });
}

test('fetches each pinned dependency into its lib/ folder and proves it is the pinned one', () => {
  const f = fixture();
  try {
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(existsSync(join(f.proj, 'lib', 'thing', 'contracts', 'Thing.sol')), 'the tarball is unpacked without its package/ prefix');
    assert.equal(git(join(f.proj, 'lib', 'repo'), 'rev-parse', 'HEAD'), f.commit, 'the checkout is the pinned commit, not the latest');
    assert.ok(!existsSync(join(f.proj, 'lib', 'repo', 'evm', 'Later.sol')));
    assert.match(r.stdout, new RegExp(`thing .*${f.pins.dependencies[0].sha256}`));
    assert.match(r.stdout, new RegExp(`repo .*${f.commit}`));
  } finally { f.cleanup(); }
});

test('a second run needs no source: a dependency already at its pin is kept', () => {
  const f = fixture();
  try {
    assert.equal(lancer(['--pins', f.pinsFile, '--root', f.proj]).status, 0);
    rmSync(f.tgz);
    rmSync(f.repo, { recursive: true, force: true });
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /already at its pin/);
  } finally { f.cleanup(); }
});

test('a tarball whose sha256 differs from the pin is refused and leaves nothing behind', () => {
  const f = fixture();
  try {
    const bad = { dependencies: [{ ...f.pins.dependencies[0], sha256: '0'.repeat(64) }] };
    writeFileSync(f.pinsFile, JSON.stringify(bad));
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /sha256/);
    assert.match(r.stderr, new RegExp(f.pins.dependencies[0].sha256), 'the refusal names the hash it measured');
    assert.ok(!existsSync(join(f.proj, 'lib', 'thing')), 'no unpacked folder after a refusal');
  } finally { f.cleanup(); }
});

test('a git pin that cannot be fetched is refused and leaves nothing behind', () => {
  const f = fixture();
  try {
    const bad = { dependencies: [{ ...f.pins.dependencies[1], commit: 'f'.repeat(40) }] };
    writeFileSync(f.pinsFile, JSON.stringify(bad));
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj]);
    assert.notEqual(r.status, 0);
    assert.ok(!existsSync(join(f.proj, 'lib', 'repo')));
  } finally { f.cleanup(); }
});

test('a folder already present at another content is refused, never overwritten', () => {
  const f = fixture();
  try {
    mkdirSync(join(f.proj, 'lib', 'thing'), { recursive: true });
    writeFileSync(join(f.proj, 'lib', 'thing', 'mine.txt'), 'kept\n');
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /lib\/thing/);
    assert.equal(readFileSync(join(f.proj, 'lib', 'thing', 'mine.txt'), 'utf8'), 'kept\n');
  } finally { f.cleanup(); }
});

test('--check reads without fetching: missing fails, fetched passes, a moved checkout fails', () => {
  const f = fixture();
  try {
    const before = lancer(['--pins', f.pinsFile, '--root', f.proj, '--check']);
    assert.notEqual(before.status, 0);
    assert.match(before.stderr, /missing/);
    assert.ok(!existsSync(join(f.proj, 'lib', 'thing')), '--check fetches nothing');
    assert.equal(lancer(['--pins', f.pinsFile, '--root', f.proj]).status, 0);
    assert.equal(lancer(['--pins', f.pinsFile, '--root', f.proj, '--check']).status, 0);
    git(join(f.proj, 'lib', 'repo'), 'fetch', '-q', 'origin', 'HEAD');
    git(join(f.proj, 'lib', 'repo'), '-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD');
    const moved = lancer(['--pins', f.pinsFile, '--root', f.proj, '--check']);
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /repo/);
  } finally { f.cleanup(); }
});

test('a pin whose destination leaves lib/ is refused before anything is written', () => {
  const f = fixture();
  try {
    for (const dest of ['../outside', 'lib/../outside', '/tmp/outside', 'contracts/x', 'lib']) {
      writeFileSync(f.pinsFile, JSON.stringify({ dependencies: [{ ...f.pins.dependencies[0], dest }] }));
      const r = lancer(['--pins', f.pinsFile, '--root', f.proj]);
      assert.notEqual(r.status, 0, `dest ${dest} must be refused`);
      assert.match(r.stderr, /dest/);
    }
    assert.ok(!existsSync(join(f.d, 'outside')));
  } finally { f.cleanup(); }
});

test('the repository pins exactly what the corridor build needs, and git ignores every destination', () => {
  const pins = JSON.parse(readFileSync(PINS, 'utf8')).dependencies;
  const byDest = Object.fromEntries(pins.map((p) => [p.dest, p]));
  assert.deepEqual(Object.keys(byDest).sort(), ['lib/layerzero-v2', 'lib/oz4', 'lib/solidity-bytes-utils']);
  assert.equal(byDest['lib/oz4'].url, 'https://registry.npmjs.org/@openzeppelin/contracts/-/contracts-4.9.5.tgz');
  assert.equal(byDest['lib/oz4'].sha256, '9d9a851da46d1f8a0426e7b96ec75b795bb7e48f1e64e41f680038dae5e4d88c');
  assert.equal(byDest['lib/solidity-bytes-utils'].url, 'https://registry.npmjs.org/solidity-bytes-utils/-/solidity-bytes-utils-0.8.1.tgz');
  assert.equal(byDest['lib/solidity-bytes-utils'].sha256, '53b913d15100dcf1121490dbbbeed373e76b3d75a368fb81990e277d90457e4e');
  assert.equal(byDest['lib/layerzero-v2'].url, 'https://github.com/LayerZero-Labs/LayerZero-v2.git');
  assert.equal(byDest['lib/layerzero-v2'].commit, '7da76840e41dc593d3c2007ce35b911b1d816b4b');
  assert.equal(byDest['lib/layerzero-v2'].ref, 'main', 'the pin must be proved an ancestor of the upstream main branch');
  for (const d of ['lib/oz4', 'lib/solidity-bytes-utils']) assert.match(byDest[d].tree ?? '', /^[0-9a-f]{64}$/, `${d} pins its unpacked tree`);
  for (const p of pins) {
    const r = spawnSync('git', ['check-ignore', '-q', `${p.dest}/x.sol`], { cwd: RACINE });
    assert.equal(r.status, 0, `${p.dest} must be ignored by git`);
  }
  for (const out of ['out-lz/x.json', 'cache-lz/x.json']) {
    assert.equal(spawnSync('git', ['check-ignore', '-q', out], { cwd: RACINE }).status, 0, `${out} must be ignored`);
  }
});

test('a pin over plain http is refused before any download', () => {
  const f = fixture();
  try {
    writeFileSync(f.pinsFile, JSON.stringify({ dependencies: [{ ...f.pins.dependencies[0], url: 'http://registry.example.invalid/x.tgz' }] }));
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /https/);
    assert.ok(!existsSync(join(f.proj, 'lib', 'thing')));
  } finally { f.cleanup(); }
});

test('an unpacked tree that differs from its pinned digest is refused, at fetch and at --check, whatever the marker says', () => {
  const f = fixture();
  try {
    const bad = { dependencies: [{ ...f.pins.dependencies[0], tree: 'a'.repeat(64) }] };
    writeFileSync(f.pinsFile, JSON.stringify(bad));
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /tree/);
    assert.ok(!existsSync(join(f.proj, 'lib', 'thing')));
    // a fetched folder edited later, its marker rewritten to match: --check and a second run still refuse
    writeFileSync(f.pinsFile, JSON.stringify(f.pins));
    assert.equal(lancer(['--pins', f.pinsFile, '--root', f.proj]).status, 0);
    const file = join(f.proj, 'lib', 'thing', 'contracts', 'Thing.sol');
    writeFileSync(file, readFileSync(file, 'utf8') + '// changed\n');
    const m = join(f.proj, 'lib', 'thing', '.pin.json');
    const marker = JSON.parse(readFileSync(m, 'utf8'));
    marker.tree = treeOf(join(f.proj, 'lib', 'thing'));
    writeFileSync(m, JSON.stringify(marker));
    assert.notEqual(lancer(['--pins', f.pinsFile, '--root', f.proj, '--check']).status, 0);
    assert.notEqual(lancer(['--pins', f.pinsFile, '--root', f.proj]).status, 0);
  } finally { f.cleanup(); }
});

test('a destination git tracks is refused: tracked third-party code is never vouched for', () => {
  const f = fixture();
  try {
    git(f.proj, 'init', '-q');
    assert.equal(lancer(['--pins', f.pinsFile, '--root', f.proj]).status, 0);
    git(f.proj, 'add', '-f', 'lib/thing/contracts/Thing.sol');
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj, '--check']);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /tracked/);
    assert.notEqual(lancer(['--pins', f.pinsFile, '--root', f.proj]).status, 0);
  } finally { f.cleanup(); }
});

test('a pinned commit that is not on the named upstream branch is refused', () => {
  const f = fixture();
  try {
    writeFileSync(f.pinsFile, JSON.stringify({ dependencies: [{ ...f.pins.dependencies[1], commit: f.sideCommit }] }));
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj]);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /main/);
    assert.ok(!existsSync(join(f.proj, 'lib', 'repo')));
  } finally { f.cleanup(); }
});

test('git variables of the caller (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE) never steer the fetch', () => {
  const f = fixture();
  try {
    const other = join(f.d, 'other');
    mkdirSync(other);
    git(other, 'init', '-q');
    noAutoMaintenance(other);
    writeFileSync(join(other, 'a.txt'), 'a\n');
    git(other, 'add', 'a.txt');
    git(other, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'a');
    const before = git(other, 'rev-parse', 'HEAD');
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj], { GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other, GIT_INDEX_FILE: join(other, '.git', 'index') });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(git(other, 'rev-parse', 'HEAD'), before);
    assert.equal(git(join(f.proj, 'lib', 'repo'), 'rev-parse', 'HEAD'), f.commit);
  } finally { f.cleanup(); }
});

test('git settings passed by a parent (git -c, GIT_CONFIG_COUNT) never steer the fetch', () => {
  const f = fixture();
  try {
    // a parent's url rewrite would send the fetch elsewhere (here: to a folder that does not exist)
    const elsewhere = pathToFileURL(join(f.d, 'nowhere')).href + '/';
    const rewrite = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${elsewhere}.insteadOf`, GIT_CONFIG_VALUE_0: f.pins.dependencies[1].url };
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj], rewrite);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(git(join(f.proj, 'lib', 'repo'), 'rev-parse', 'HEAD'), f.commit);
  } finally { f.cleanup(); }
});

// R2b-3c round 3 (measured on a toy, git 2.54.0): git status in a checkout starts a status in each populated nested
// gitlink, through the .git file there, and runs the clean filter that git folder names; a core.fsmonitor in the
// checkout's own config runs under the same status. --ignore-submodules=dirty starts no child (a nested gitlink whose HEAD
// moved is still listed), and -c core.fsmonitor=false asks no hook.
test('--check starts no git inside a nested gitlink of a git dependency, and asks no fsmonitor: a .git file planted in the empty nested gitlink folder (naming a git folder elsewhere at the recorded commit, whose filter records) and a core.fsmonitor in the checkout\'s own config never run; the checkout at its pin passes', () => {
  const f = fixture();
  try {
    const marker = join(f.d, 'records');
    const recorder = join(f.d, 'recorder');
    writeFileSync(recorder, `#!${process.execPath}\nrequire('fs').appendFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(' ') + '\\n');\nprocess.stdin.pipe(process.stdout);\n`, { mode: 0o700 });
    const runs = () => (existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter(Boolean) : []);
    // a repository elsewhere, whose git folder a planted .git file names, its filter the recorder
    const nested = join(f.d, 'nested');
    mkdirSync(nested);
    writeFileSync(join(nested, 'README.md'), 'a git folder an account prepared elsewhere\n');
    git(nested, 'init', '-q', '-b', 'main');
    noAutoMaintenance(nested);
    git(nested, 'add', 'README.md');
    git(nested, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'nested');
    git(nested, 'config', 'filter.record.clean', `${recorder} filter`);
    writeFileSync(join(nested, '.git', 'info', 'attributes'), 'README.md filter=record\n');
    // the git dependency records a nested gitlink lib/n at that commit; a checkout leaves its folder empty
    git(f.repo, 'update-index', '--add', '--cacheinfo', `160000,${git(nested, 'rev-parse', 'HEAD')},lib/n`);
    git(f.repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'a nested gitlink');
    const commit = git(f.repo, 'rev-parse', 'HEAD');
    writeFileSync(f.pinsFile, JSON.stringify({ dependencies: [{ ...f.pins.dependencies[1], commit }] }));
    const fetched = lancer(['--pins', f.pinsFile, '--root', f.proj]);
    assert.equal(fetched.status, 0, fetched.stdout + fetched.stderr);
    const dest = join(f.proj, 'lib', 'repo');
    assert.deepEqual(readdirSync(join(dest, 'lib', 'n')), [], 'fixture: the nested gitlink folder of the checkout is not empty');
    const control = lancer(['--pins', f.pinsFile, '--root', f.proj, '--check']);
    assert.equal(control.status, 0, `the checkout at its pin, nothing planted: ${control.stdout}${control.stderr}`);
    const status = () => spawnSync('git', ['status', '--porcelain', '--ignored'], { cwd: dest, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0' } });
    // the plant, as an account that can write the nested folder would write it after a check
    writeFileSync(join(dest, 'lib', 'n', '.git'), `gitdir: ${join(nested, '.git')}\n`);
    writeFileSync(join(dest, 'lib', 'n', 'README.md'), readFileSync(join(nested, 'README.md')));
    let seen = status();
    assert.equal(seen.status, 0, `fixture: git status in the checkout failed: ${seen.stderr}`);
    assert.equal(seen.stdout, '', 'fixture: git status in the checkout lists the planted nested gitlink');
    assert.ok(runs().length > 0, 'fixture: git status in the checkout does not run the filter planted through its nested gitlink, so the case witnesses nothing');
    rmSync(marker, { force: true });
    lancer(['--pins', f.pinsFile, '--root', f.proj, '--check']);
    assert.deepEqual(runs(), [], `--check ran the filter that the .git file planted in lib/repo/lib/n names (${runs().length} time(s)): its git status started a child in the nested gitlink`);
    rmSync(join(dest, 'lib', 'n', '.git'));
    rmSync(join(dest, 'lib', 'n', 'README.md'));
    // a core.fsmonitor in the checkout's own config
    git(dest, 'config', 'core.fsmonitor', `${recorder} fsmonitor`);
    seen = status();
    assert.equal(seen.status, 0, `fixture: git status in the checkout failed: ${seen.stderr}`);
    assert.ok(runs().length > 0, 'fixture: git status in the checkout does not run the core.fsmonitor of its own config, so the case witnesses nothing');
    rmSync(marker, { force: true });
    lancer(['--pins', f.pinsFile, '--root', f.proj, '--check']);
    assert.deepEqual(runs(), [], `--check ran the core.fsmonitor of the checkout's own config (${runs().length} time(s)): its git status runs without core.fsmonitor=false`);
    git(dest, 'config', '--unset', 'core.fsmonitor');
    const back = lancer(['--pins', f.pinsFile, '--root', f.proj, '--check']);
    assert.equal(back.status, 0, `every plant removed: ${back.stdout}${back.stderr}`);
  } finally { f.cleanup(); }
});

// R2b-2h, lead's ruling 7 (code review f250f574): an unknown argument was printed whole ("unknown argument: <a>"), so a
// key typed by mistake, or expanded by the shell from a variable, reached stderr and from there a log. It is named
// through shown() of examples/corridor-fx/shown.mjs: whole only when it has the shape of a name, withheld otherwise, an
// empty argument as "". The secrets are drawn at run time; for a hex value no run of 16 of its digits may be shown, for
// any other value no window of 12 of its characters. parseArgs refuses before anything is fetched or read.
const loadingShown = import('../examples/corridor-fx/shown.mjs');
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const CAPITALS = LETTERS.toUpperCase();
const draw = (alphabet, n) => Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join('');
const noHexRun = (f) => { for (;;) { const v = f(); if (!/[0-9a-fA-F]{16}/.test(v)) return v; } };
const lowerUuid = () => {
  for (;;) {
    const h = randomBytes(16).toString('hex');
    const u = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    if (/^[a-f]/.test(u)) return u;
  }
};
// [what, draw returning [the argument, the value it must not show]]
const UNKNOWN_SECRETS = [
  ['an upper-case API key typed bare', () => { const k = noHexRun(() => draw(CAPITALS, 1) + draw(CAPITALS + '0123456789', 39)); return [k, k]; }],
  ['an upper-case API key after --', () => { const k = noHexRun(() => draw(CAPITALS, 1) + draw(CAPITALS + '0123456789', 39)); return [`--${k}`, k]; }],
  ['0x and 64 hex digits', () => { const k = `0x${randomBytes(32).toString('hex')}`; return [k, k]; }],
  ['a padded base64 after --', () => { const k = noHexRun(() => randomBytes(32).toString('base64')); return [`--${k}`, k]; }],
  ['a keyed URL given as --rpc-url=<url>', () => {
    const k = noHexRun(() => draw(LETTERS + CAPITALS + '0123456789', 32));
    return [`--rpc-url=https://${draw(LETTERS, 8)}.example.invalid/v2/${k}`, k];
  }],
  ['a twelve-word mnemonic joined by hyphens after --', () => { const k = Array.from({ length: 12 }, () => draw(LETTERS, 5)).join('-'); return [`--${k}`, k]; }],
  ['a lower-case UUID key starting with a letter', () => { const k = lowerUuid(); return [k, k]; }],
];
const isHexValue = (v) => /^(0x)?[0-9a-fA-F]+$/.test(v);
/** The parts of `value` that `text` shows: runs of 16 of its hex digits for a hex value, else windows of 12 characters. */
function partsOf(text, value) {
  if (isHexValue(value)) {
    const d = value.replace(/^0x/, '').toLowerCase();
    return Array.from({ length: d.length - 15 }, (_, i) => d.slice(i, i + 16)).filter((w) => text.toLowerCase().includes(w));
  }
  return Array.from({ length: value.length - 11 }, (_, i) => value.slice(i, i + 12)).filter((w) => text.includes(w));
}
const veiled = (text, value) => [value, ...partsOf(text, value)].reduce((t, w) => t.split(w).join('<part of the value>'), text);

test('an unknown argument is named through shown() (R2b-2h): a key typed or expanded by mistake (an upper-case API key, 0x and 64 hex digits, a padded base64, a keyed URL after --rpc-url=, a mnemonic, a lower-case UUID key), alone or after --check, is refused, exit 2, without showing it, "withheld" said, nothing fetched; --bogus is still named whole', async () => {
  const { shown } = await loadingShown;
  const f = fixture();
  try {
    for (const [what, drawArg] of UNKNOWN_SECRETS) {
      for (const [where, argsOf] of [['alone', (a) => ['--pins', f.pinsFile, '--root', f.proj, a]], ['after --check', (a) => ['--check', a]]]) {
        const [arg, value] = drawArg();
        const r = lancer(argsOf(arg));
        const out = `${r.stdout}${r.stderr}`;
        assert.equal(r.status, 2, `${what}, ${where}: exit 2 (stderr: ${veiled(r.stderr, value)})`);
        assert.match(r.stderr, /unknown argument/, `${what}, ${where}: the refusal says the argument is unknown (stderr: ${veiled(r.stderr, value)})`);
        const parts = partsOf(out, value);
        assert.equal(parts.length, 0, `${what}, ${where}: stdout or stderr shows ${parts.length} part(s) of it: ${veiled(out, value)}`);
        assert.match(r.stderr, /withheld/i, `${what}, ${where}: the refusal says what it withholds (stderr: ${veiled(r.stderr, value)})`);
        assert.ok(r.stderr.includes(shown(arg)), `${what}, ${where}: the refusal carries shown()'s text ${veiled(shown(arg), value)} (stderr: ${veiled(r.stderr, value)})`);
        assert.ok(!existsSync(join(f.proj, 'lib')), `${what}, ${where}: nothing fetched`);
      }
    }
    const bogus = lancer(['--pins', f.pinsFile, '--root', f.proj, '--bogus']);
    assert.equal(bogus.status, 2, `control: --bogus, exit 2 (stderr: ${bogus.stderr})`);
    assert.ok(bogus.stderr.includes('--bogus'), `control: --bogus is named whole (stderr: ${bogus.stderr})`);
    assert.ok(!existsSync(join(f.proj, 'lib')), 'control: nothing fetched');
  } finally { f.cleanup(); }
});

test('an empty argument is named as "" (R2b-2h, ruling 4): exit 2, "unknown argument" and "" said, nothing withheld', () => {
  for (const args of [[''], ['--check', '']]) {
    const r = lancer(args);
    assert.equal(r.status, 2, `${JSON.stringify(args)}: exit 2 (stderr: ${r.stderr})`);
    assert.match(r.stderr, /unknown argument/, `${JSON.stringify(args)}: the refusal says the argument is unknown (stderr: ${r.stderr})`);
    assert.ok(r.stderr.includes('""'), `${JSON.stringify(args)}: the empty argument is named as "" (stderr: ${r.stderr})`);
    assert.doesNotMatch(r.stderr, /withheld/i, `${JSON.stringify(args)}: nothing is withheld from an empty argument (stderr: ${r.stderr})`);
  }
});

// ------------------------------------------------ R2b-2k, ruling 7: never print a --pins or --root value (N1)
// N1 of the R2b-2h security review, measured on 83abb7d: a --pins value reached stderr through readFileSync's error
// ("ENOENT ... open '<the full path>'") and through "no dependency in <the full path>"; a --root value through the error
// of the pins file under it; and a --root that did not exist was made a folder (mkdirSync of <root>/lib, recursive) before
// the fetch failed. "--pins --check" and "--root --check" took --check as the value. Lead's ruling 7: a pins file absent,
// unreadable or not JSON is refused through shownPath() and a code or "not JSON"; "no dependency in" the same; --root must
// be an existing folder, refused otherwise with a constant text, and no folder is ever created under a --root that did
// not exist; an option given last or followed by another "--" argument is refused as needing a value. Each option is
// driven with a 64-hex marker and a base64url marker as its value, both drawn at run time, and neither may reach stdout or
// stderr, nor the folder the value resolves under. The runs start in a working folder of the fixture, read only (--check)
// or with pins whose sources are local files, so that no run reaches a network.
const loadingShownPath = import('../examples/corridor-fx/shown.mjs').then((m) => m.shownPath);
const hexMarker = () => randomBytes(32).toString('hex');
/** A base64url key of 32 bytes that does not start with "-" (it would read as an option) and holds no run of 16 hex digits. */
const base64urlMarker = () => noHexRun(() => { for (;;) { const v = randomBytes(32).toString('base64url'); if (!v.startsWith('-')) return v; } });
const MARKERS = [['64 hex digits', hexMarker], ['a base64url key', base64urlMarker]];
const NEEDS_VALUE = /\b(?:needs?|requires?|needing|wants?) (?:a |its )?value\b|\bwithout (?:a |its )?value\b|\bmissing (?:a |its )?value\b|\bno value\b/i;
const STACK_LINE = /^\s+at\s/m;

/** The fixture with a working folder; run(args) starts the script there. */
function valueFixture() {
  const f = fixture();
  const work = join(f.d, 'work');
  mkdirSync(work);
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: work, encoding: 'utf8', timeout: 60000, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  return { ...f, work, run };
}
const veiledAll = (text, markers, f) => markers.reduce((s, x) => veiled(s, x), String(text ?? '')).split(f.d).join('<the fixture>');
/** No part of any marker on stdout or stderr, and not the fixture's folder: a value is never printed, nor the path it
 *  resolves to. */
function assertNoValue(r, markers, f, what) {
  const out = `${r.stdout}${r.stderr}`;
  for (const m of markers) {
    const parts = partsOf(out, m);
    assert.equal(parts.length, 0, `${what}: stdout or stderr shows ${parts.length} part(s) of a value: ${veiledAll(out, markers, f)}`);
  }
  assert.ok(!out.includes(f.d), `${what}: stdout or stderr shows a path under the fixture, a resolved value: ${veiledAll(out, markers, f)}`);
}

test('a --pins file that is absent, a folder or unreadable is refused through shownPath() and its code (ENOENT, EISDIR, EACCES), never its value nor its folder: a 64-hex and a base64url marker as the file or as its folder, with and without --check (R2b-2k, ruling 7)', async () => {
  const shownPath = await loadingShownPath;
  const f = valueFixture();
  try {
    for (const [what, draw] of MARKERS) {
      const m = draw();
      const folder = draw();
      mkdirSync(join(f.work, folder));
      const unreadable = draw();
      writeFileSync(join(f.work, unreadable), JSON.stringify(f.pins));
      chmodSync(join(f.work, unreadable), 0o000);
      const cases = [
        ['absent', m, /ENOENT/, [m]],
        ['absent, under a folder named by the marker', join(m, 'corridor-deps.json'), /ENOENT/, [m]],
        ['a folder', folder, /EISDIR/, [folder]],
        ...(process.getuid?.() === 0 ? [] : [['unreadable (mode 000)', unreadable, /EACCES/, [unreadable]]]),
      ];
      for (const [kind, value, code, markers] of cases) {
        for (const [where, args] of [[', --check', ['--check', '--pins', value, '--root', f.proj]], ['', ['--pins', value, '--root', f.proj]]]) {
          const label = `--pins ${what}, ${kind}${where}`;
          const r = f.run(args);
          assert.notEqual(r.status, 0, `${label}: refused, exit not 0 (stderr: ${veiledAll(r.stderr, markers, f)})`);
          assert.ok(r.stderr.includes(shownPath(value)), `${label}: the refusal names the file through shownPath(), as ${veiledAll(shownPath(value), markers, f)} (stderr: ${veiledAll(r.stderr, markers, f)})`);
          assert.match(r.stderr, code, `${label}: the refusal gives the code ${code} (stderr: ${veiledAll(r.stderr, markers, f)})`);
          assertNoValue(r, markers, f, label);
          assert.doesNotMatch(r.stderr, STACK_LINE, `${label}: a refusal, not a stack trace (stderr: ${veiledAll(r.stderr, markers, f)})`);
          assert.ok(!existsSync(join(f.proj, 'lib')), `${label}: nothing fetched`);
        }
      }
      chmodSync(join(f.work, unreadable), 0o600);
    }
  } finally { f.cleanup(); }
});

test('a --pins file that is not JSON is refused through shownPath() and "not JSON"; one with no dependency is refused as "no dependency in", named the same way; a file name of the shape shownPath() names is named by its basename, never its folder (R2b-2k, ruling 7)', async () => {
  const shownPath = await loadingShownPath;
  const f = valueFixture();
  try {
    const kinds = [
      ['not JSON (cut short)', '{"dependencies": [', /not JSON/, 'pins-truncated.json'],
      ['not JSON (a word)', 'dependencies\n', /not JSON/, 'pins-word.json'],
      ['an empty dependency list', JSON.stringify({ dependencies: [] }), /no dependency in/, 'pins-empty.json'],
      ['no dependency list', JSON.stringify({}), /no dependency in/, 'pins-none.json'],
    ];
    for (const [what, draw] of MARKERS) {
      for (const [kind, text, reason, base] of kinds) {
        const m = draw();
        writeFileSync(join(f.work, m), text);
        const sub = draw();
        mkdirSync(join(f.work, sub));
        writeFileSync(join(f.work, sub, base), text);
        for (const [where, value, named, markers] of [
          ['the file named by the marker', m, shownPath(m), [m]],
          ['a file under a folder named by the marker', join(sub, base), base, [sub]],
        ]) {
          const label = `--pins ${kind}, ${where} (${what})`;
          const r = f.run(['--pins', value, '--root', f.proj, '--check']);
          assert.notEqual(r.status, 0, `${label}: refused, exit not 0 (stderr: ${veiledAll(r.stderr, markers, f)})`);
          assert.match(r.stderr, reason, `${label}: the refusal says ${reason} (stderr: ${veiledAll(r.stderr, markers, f)})`);
          assert.ok(r.stderr.includes(named), `${label}: the refusal names the file as ${veiledAll(named, markers, f)} (stderr: ${veiledAll(r.stderr, markers, f)})`);
          assertNoValue(r, markers, f, label);
          assert.doesNotMatch(r.stderr, STACK_LINE, `${label}: a refusal, not a stack trace (stderr: ${veiledAll(r.stderr, markers, f)})`);
        }
      }
    }
  } finally { f.cleanup(); }
});

test('a --root that is not an existing folder (absent, absent under a folder named by the marker, a file) is refused with one constant text, never its value, with or without --pins and --check, and no folder is created under it (R2b-2k, ruling 7)', () => {
  const f = valueFixture();
  try {
    // pins whose sources are local files that do not exist: a fetch that ran would read nothing from a network
    const localPins = join(f.work, 'local-pins.json');
    writeFileSync(localPins, JSON.stringify({ dependencies: f.pins.dependencies.map((d) => ({ ...d, url: pathToFileURL(join(f.d, 'no-such-source', d.name)).href })) }));
    const texts = new Set();
    for (const [what, draw] of MARKERS) {
      const file = draw();
      writeFileSync(join(f.work, file), 'a file, not a folder\n');
      const cases = [
        ['absent', draw()],
        ['absent, under a folder named by the marker', null],
        ['a file', file],
      ];
      for (const [kind, given] of cases) {
        const m = given ?? draw();
        const root = kind.includes('under') ? join(m, 'proj') : m;
        for (const [where, args] of [
          ['with local pins, fetching', ['--pins', localPins, '--root', root]],
          ['with local pins, --check', ['--check', '--pins', localPins, '--root', root]],
          ['without --pins, --check', ['--root', root, '--check']],
          ['the absolute path, with local pins, fetching', ['--root', join(f.work, root), '--pins', localPins]],
        ]) {
          const label = `--root ${what}, ${kind}, ${where}`;
          const before = readdirSync(f.work).sort();
          const r = f.run(args);
          assert.notEqual(r.status, 0, `${label}: refused, exit not 0 (stderr: ${veiledAll(r.stderr, [m], f)})`);
          assert.deepEqual(readdirSync(f.work).sort(), before, `${label}: no folder created in the working folder (now: ${veiledAll(readdirSync(f.work).join(', '), [m], f)})`);
          if (kind === 'a file') assert.ok(lstatSync(join(f.work, file)).isFile(), `${label}: the file is still a file`);
          assert.match(r.stderr, /--root/, `${label}: the refusal names --root (stderr: ${veiledAll(r.stderr, [m], f)})`);
          assertNoValue(r, [m], f, label);
          assert.doesNotMatch(r.stderr, STACK_LINE, `${label}: a refusal, not a stack trace (stderr: ${veiledAll(r.stderr, [m], f)})`);
          texts.add(r.stderr);
        }
      }
    }
    assert.equal(texts.size, 1, `one constant text for every --root that is not an existing folder (got ${texts.size})`);
  } finally { f.cleanup(); }
});

test('--pins and --root given last, or followed by another "--" argument, are refused as needing a value: the option named, never as an unknown argument, the argument after it never shown, nothing read or created (R2b-2k, ruling 7)', () => {
  const f = valueFixture();
  try {
    const [hex, key] = [hexMarker(), base64urlMarker()];
    const cases = [
      ['--pins', ['--check', '--pins']],
      ['--pins', ['--pins', '--check']],
      ['--pins', ['--pins', '--root', f.proj, '--check']],
      ['--pins', ['--pins', `--${hex}`, '--check']],
      ['--pins', ['--check', '--pins', `--${key}`]],
      ['--root', ['--check', '--root']],
      ['--root', ['--root', '--check']],
      ['--root', ['--root', '--pins', f.pinsFile, '--check']],
      ['--root', ['--root', `--${key}`, '--check']],
      ['--root', ['--pins', f.pinsFile, '--check', '--root', `--${hex}`]],
    ];
    for (const [option, args] of cases) {
      const label = JSON.stringify(args.map((a) => veiled(veiled(a, hex), key).split(f.d).join('<the fixture>')));
      const before = readdirSync(f.work).sort();
      const r = f.run(args);
      assert.notEqual(r.status, 0, `${label}: refused, exit not 0 (stderr: ${veiledAll(r.stderr, [hex, key], f)})`);
      assert.ok(r.stderr.includes(option), `${label}: the refusal names ${option} (stderr: ${veiledAll(r.stderr, [hex, key], f)})`);
      assert.match(r.stderr, NEEDS_VALUE, `${label}: the refusal says ${option} needs a value (stderr: ${veiledAll(r.stderr, [hex, key], f)})`);
      assert.doesNotMatch(r.stderr, /unknown argument/, `${label}: refused as needing a value, not as an unknown argument (stderr: ${veiledAll(r.stderr, [hex, key], f)})`);
      assertNoValue(r, [hex, key], f, label);
      assert.deepEqual(readdirSync(f.work).sort(), before, `${label}: nothing created in the working folder`);
      assert.ok(!existsSync(join(f.proj, 'lib')), `${label}: nothing fetched`);
    }
  } finally { f.cleanup(); }
});

test('control: --pins <file> and --root <an existing folder> still run from another working folder: the fetch, then --check (R2b-2k, ruling 7)', () => {
  const f = valueFixture();
  try {
    const r = f.run(['--pins', f.pinsFile, '--root', f.proj]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(existsSync(join(f.proj, 'lib', 'thing', 'contracts', 'Thing.sol')), 'the tarball is unpacked under --root');
    const check = f.run(['--check', '--pins', f.pinsFile, '--root', f.proj]);
    assert.equal(check.status, 0, check.stdout + check.stderr);
  } finally { f.cleanup(); }
});

// R2b-3d, item 4 (S2, S2c, QC; measured 2026-12-12 21:1x UTC, git 2.54.0): fetch-corridor-deps ran git with the caller's
// whole environment and, but for its status, without run-step's -c overrides; git ls-files (the tracked check at the
// top of the project) runs the core.fsmonitor the project's own config names. Contract: every git call of --check runs as
// run-step runs git: the environment PATH, HOME, GIT_NO_LAZY_FETCH=1, GIT_CONFIG_GLOBAL=/dev/null, GIT_CONFIG_NOSYSTEM=1,
// GIT_OPTIONAL_LOCKS=0 and nothing else of the caller's, and -c core.fsmonitor=false, -c core.excludesFile=/dev/null,
// -c core.attributesFile=/dev/null before the subcommand. Fetching, the same, except that GIT_NO_LAZY_FETCH and
// GIT_OPTIONAL_LOCKS are not asked (measured: with GIT_NO_LAZY_FETCH=1 the checkout after a blob:none fetch stops, "could
// not fetch ... from promisor remote"; the lead rules whether fetching keeps its lazy fetch).
const GIT_ALLOWED = new Set(['PATH', 'HOME', 'GIT_NO_LAZY_FETCH', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_OPTIONAL_LOCKS',
  ...(process.platform === 'darwin' ? ['__CF_USER_TEXT_ENCODING'] : [])]);
const GIT_OVERRIDES = ['core.fsmonitor=false', 'core.excludesFile=/dev/null', 'core.attributesFile=/dev/null'];

/** The -c settings git takes before its subcommand in `argv`. */
function settingsBeforeSubcommand(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '-c') { out.push(argv[++i]); continue; }
    if (argv[i] === '-C') { i++; continue; }
    if (argv[i].startsWith('-')) continue;
    break;
  }
  return out;
}

/** A git first on PATH in `dir` that records each call (folder, arguments, the names of its environment and four
 *  values), then runs the real git. */
function envRecordingGit(dir, log) {
  const found = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout.trim();
  assert.ok(found.startsWith('/'), `fixture: no git on PATH (${found})`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'git'), `#!${process.execPath}
// a recording git of the fetch-corridor-deps witness (R2b-3d)
const fs = require('fs'); const { spawnSync } = require('child_process');
const e = process.env;
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), argv: process.argv.slice(2), names: Object.keys(e).sort(),
  values: { GIT_CONFIG_GLOBAL: e.GIT_CONFIG_GLOBAL ?? null, GIT_CONFIG_NOSYSTEM: e.GIT_CONFIG_NOSYSTEM ?? null, GIT_OPTIONAL_LOCKS: e.GIT_OPTIONAL_LOCKS ?? null, GIT_NO_LAZY_FETCH: e.GIT_NO_LAZY_FETCH ?? null } }) + '\\n');
const r = spawnSync(${JSON.stringify(found)}, process.argv.slice(2), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`, { mode: 0o755 });
  return () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
}

/** The caller's decoys: none may reach git. */
const decoysOf = (f) => ({
  GIT_CONFIG_GLOBAL: join(f.d, 'decoy-global-config'), GIT_CONFIG_NOSYSTEM: '0',
  PC_RPC_11155111: 'https://rpc.example.invalid/v2/a-decoy-of-the-caller', ENV_FILE: join(f.d, 'no-key-file'),
});

function eachCall(calls, label, { strict }) {
  assert.ok(calls.length > 0, `${label}: the recording git logged no call, so the case witnesses nothing`);
  for (const c of calls) {
    const what = `${label}: git ${c.argv.join(' ')}`;
    const extra = c.names.filter((n) => !GIT_ALLOWED.has(n));
    const decoys = ['PC_RPC_11155111', 'ENV_FILE'].filter((n) => extra.includes(n));
    assert.equal(extra.length, 0, `${what}: ran with ${extra.length} variable(s) of the caller in its environment, among them ${decoys.join(', ') || 'none of the decoys'}`);
    assert.equal(c.values.GIT_CONFIG_GLOBAL, '/dev/null', `${what}: GIT_CONFIG_GLOBAL is ${c.values.GIT_CONFIG_GLOBAL}`);
    assert.equal(c.values.GIT_CONFIG_NOSYSTEM, '1', `${what}: GIT_CONFIG_NOSYSTEM is ${c.values.GIT_CONFIG_NOSYSTEM}`);
    if (strict) {
      assert.equal(c.values.GIT_OPTIONAL_LOCKS, '0', `${what}: GIT_OPTIONAL_LOCKS is ${c.values.GIT_OPTIONAL_LOCKS}`);
      assert.equal(c.values.GIT_NO_LAZY_FETCH, '1', `${what}: GIT_NO_LAZY_FETCH is ${c.values.GIT_NO_LAZY_FETCH}`);
    }
    const settings = settingsBeforeSubcommand(c.argv);
    for (const o of GIT_OVERRIDES) assert.ok(settings.includes(o), `${what}: no -c ${o} before the subcommand`);
  }
}

test('R2b-3d item 4 (S2, QC): every git call of --check runs with run-step\'s allowlisted environment and -c overrides, no variable of the caller reaching it; a core.fsmonitor in the project\'s own config never runs', () => {
  const f = fixture();
  try {
    git(f.proj, 'init', '-q');
    assert.equal(lancer(['--pins', f.pinsFile, '--root', f.proj]).status, 0, 'fixture: the fetch failed');
    writeFileSync(decoysOf(f).GIT_CONFIG_GLOBAL, '[fixture]\n\tnote = the caller\'s global configuration\n');
    const monitorLog = join(f.d, 'fsmonitor.log');
    const monitor = join(f.d, 'fsmonitor');
    writeFileSync(monitor, `#!${process.execPath}\nrequire('fs').appendFileSync(${JSON.stringify(monitorLog)}, 'ran\\n');\nprocess.exit(1);\n`, { mode: 0o700 });
    git(f.proj, 'config', 'core.fsmonitor', monitor);
    const monitorRuns = () => (existsSync(monitorLog) ? readFileSync(monitorLog, 'utf8').split('\n').filter(Boolean).length : 0);
    // the witness: git ls-files at the top of the project, as fetch-corridor-deps ran it, runs the monitor
    spawnSync('git', ['ls-files', '--', 'lib/thing'], { cwd: f.proj, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
    assert.ok(monitorRuns() > 0, 'fixture: git ls-files does not run the core.fsmonitor of the project\'s config, so the case witnesses nothing');
    rmSync(monitorLog, { force: true });
    const calls = envRecordingGit(join(f.d, 'git-shim'), join(f.d, 'git-calls.log'));
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj, '--check'], { ...decoysOf(f), PATH: `${join(f.d, 'git-shim')}:${process.env.PATH}` });
    assert.equal(r.status, 0, `--check with the dependencies at their pins: ${r.stdout}${r.stderr}`);
    eachCall(calls(), '--check', { strict: true });
    assert.equal(monitorRuns(), 0, `the core.fsmonitor of the project's own config ran ${monitorRuns()} time(s) under --check`);
  } finally { f.cleanup(); }
});

test('R2b-3d item 4 (S2): fetching, every git call runs without the caller\'s variables, with GIT_CONFIG_GLOBAL=/dev/null, GIT_CONFIG_NOSYSTEM=1 and the -c overrides; the pinned commit is still checked out', () => {
  const f = fixture();
  try {
    writeFileSync(decoysOf(f).GIT_CONFIG_GLOBAL, '[fixture]\n\tnote = the caller\'s global configuration\n');
    const calls = envRecordingGit(join(f.d, 'git-shim'), join(f.d, 'git-calls.log'));
    const r = lancer(['--pins', f.pinsFile, '--root', f.proj], { ...decoysOf(f), PATH: `${join(f.d, 'git-shim')}:${process.env.PATH}` });
    assert.equal(r.status, 0, `the fetch: ${r.stdout}${r.stderr}`);
    assert.equal(git(join(f.proj, 'lib', 'repo'), 'rev-parse', 'HEAD'), f.commit, 'the checkout is not the pinned commit');
    eachCall(calls(), 'fetching', { strict: false });
  } finally { f.cleanup(); }
});

// ======================================================================= R2b-2m (the lead's rulings of 2026-12-12)

// ------------------------------------------------------ R2b-2m, ruling 4: an empty option value needs a value (M4)
// M4 of the R2b-2k code review: --pins '' and --root '' were refused as `unknown argument: "--pins"`, calling a known
// option unknown. Lead's ruling 4: an empty value is refused as needing a value, naming the option.
test('--pins \'\' and --root \'\' are refused as needing a value, naming the option, never as an unknown argument, nothing read, created or fetched (R2b-2m, ruling 4)', () => {
  const f = valueFixture();
  try {
    const cases = [
      ['--pins', ['--pins', '']],
      ['--pins', ['--pins', '', '--check']],
      ['--pins', ['--check', '--pins', '']],
      ['--pins', ['--pins', '', '--root', f.proj]],
      ['--pins', ['--root', f.proj, '--pins', '', '--check']],
      ['--root', ['--root', '']],
      ['--root', ['--root', '', '--check']],
      ['--root', ['--pins', f.pinsFile, '--root', '']],
      ['--root', ['--check', '--pins', f.pinsFile, '--root', '']],
    ];
    for (const [option, args] of cases) {
      const label = JSON.stringify(args.map((a) => a.split(f.d).join('<the fixture>')));
      const before = readdirSync(f.work).sort();
      const r = f.run(args);
      assert.equal(r.status, 2, `${label}: exit 2 (stderr: ${r.stderr})`);
      assert.ok(r.stderr.includes(option), `${label}: the refusal names ${option} (stderr: ${r.stderr})`);
      assert.match(r.stderr, NEEDS_VALUE, `${label}: the refusal says ${option} needs a value (stderr: ${r.stderr})`);
      assert.doesNotMatch(r.stderr, /unknown argument/, `${label}: refused as needing a value, not as an unknown argument (stderr: ${r.stderr})`);
      assert.doesNotMatch(r.stderr, /pins file|not an existing folder/, `${label}: refused before the pins file or the root is read (stderr: ${r.stderr})`);
      assert.deepEqual(readdirSync(f.work).sort(), before, `${label}: nothing created in the working folder`);
      assert.ok(!existsSync(join(f.proj, 'lib')), `${label}: nothing fetched`);
    }
  } finally { f.cleanup(); }
});

// ------------------------------------- R2b-2m, ruling 3: an error under an existing --root prints a code, never a path
// M3 of the R2b-2k code review and Q1 of its security review: the generic catch printed e.message, so a filesystem
// error under an existing --root named the root's path ("EACCES: permission denied, mkdir '<root>/lib/.fetch-...'",
// "ENOTDIR: not a directory, rename '<root>/lib/.fetch-...' -> '<root>/lib/thing'", measured 2026-12-13 on c4b2af4), and
// a failing tar or git was named with its stderr, which may carry the folder it ran in. Lead's ruling 3: the generic
// catch prints a code only (e.code), and a failing tar or git its exit status, never e.message nor the tool's stderr. The
// root is an existing folder named by a 64-hex or a base64url marker drawn at run time; no part of it, and no path under
// the fixture, may be printed. The tar and git that fail are stand-ins first on PATH (local, no network), whose stderr
// names the folder they ran in and a marker of their own.

/** valueFixture() with an existing --root named by `m` under the working folder, and pins of one dependency (`which`:
 *  0 the npm tarball, 1 the git repository). */
function rootFixture(m, which) {
  const f = valueFixture();
  const root = join(f.work, m);
  mkdirSync(root);
  const pins = join(f.work, 'pins-one.json');
  writeFileSync(pins, JSON.stringify({ dependencies: [f.pins.dependencies[which]] }));
  return { ...f, root, pinsOne: pins };
}
/** A stand-in `name` in `dir` that writes to stderr the folder it ran in, its -C argument and `marker`, and exits `status`. */
function failingTool(dir, name, marker, status) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), [
    '#!/bin/sh',
    'c=""; p=""; for a in "$@"; do if [ "$p" = "-C" ]; then c="$a"; fi; p="$a"; done',
    `echo "${name}: cannot work in '$PWD' (-C '$c'): ${marker}" >&2`,
    `exit ${status}`,
    '',
  ].join('\n'), { mode: 0o755 });
}
/** No part of any marker, no path under the fixture, no stack: the refusal carries a code or a status, nothing else of the error. */
function assertNoPath(r, markers, f, label) {
  assertNoValue(r, markers, f, label);
  assert.doesNotMatch(r.stderr, STACK_LINE, `${label}: a refusal, not a stack trace (stderr: ${veiledAll(r.stderr, markers, f)})`);
  assert.doesNotMatch(r.stderr, /'\//, `${label}: a quoted absolute path is printed (stderr: ${veiledAll(r.stderr, markers, f)})`);
}
const STATUS = (n) => new RegExp(`\\b(?:status|exit(?:ed)?|code)\\b\\D{0,24}\\b${n}\\b`, 'i');

test('a filesystem error under an existing --root prints its code, never the path: a read-only lib/ (EACCES) and a rename onto a dangling link in place of the destination (ENOTDIR), the root named by a 64-hex or a base64url marker (R2b-2m, ruling 3)', { skip: process.getuid?.() === 0 && 'root ignores a read-only folder' }, () => {
  for (const [what, draw] of MARKERS) {
    for (const [kind, plant, code] of [
      ['a read-only lib/', (f) => { mkdirSync(join(f.root, 'lib')); chmodSync(join(f.root, 'lib'), 0o555); }, /EACCES/],
      ['a dangling link in place of lib/thing', (f) => { mkdirSync(join(f.root, 'lib')); symlinkSync(join(f.d, 'no-such-target'), join(f.root, 'lib', 'thing')); }, /ENOTDIR/],
    ]) {
      const m = draw();
      const f = rootFixture(m, 0);
      try {
        plant(f);
        const label = `--root ${what}, ${kind}`;
        const r = f.run(['--pins', f.pinsOne, '--root', m]);
        assert.notEqual(r.status, 0, `${label}: refused, exit not 0 (stderr: ${veiledAll(r.stderr, [m], f)})`);
        assert.match(r.stderr, code, `${label}: the refusal gives the code ${code} (stderr: ${veiledAll(r.stderr, [m], f)})`);
        assertNoPath(r, [m], f, label);
        assert.doesNotMatch(r.stderr, /permission denied|not a directory/i, `${label}: the refusal carries e.message, not the code only (stderr: ${veiledAll(r.stderr, [m], f)})`);
        assert.ok(!existsSync(join(f.root, 'lib', 'thing', 'contracts')), `${label}: nothing fetched`);
      } finally {
        try { chmodSync(join(f.root, 'lib'), 0o755); } catch { /* absent */ }
        f.cleanup();
      }
    }
  }
});

test('a tar that fails is named by its exit status, never its stderr nor the folder it ran in: a stand-in tar exits 2, its stderr naming the staging folder under a --root named by a marker (R2b-2m, ruling 3)', () => {
  for (const [what, draw] of MARKERS) {
    const m = draw();
    const f = rootFixture(m, 0);
    try {
      const own = base64urlMarker();
      failingTool(join(f.d, 'tool-shim'), 'tar', own, 2);
      const label = `--root ${what}, tar exits 2`;
      const r = spawnSync(process.execPath, [SCRIPT, '--pins', f.pinsOne, '--root', m], {
        cwd: f.work, encoding: 'utf8', timeout: 60000,
        env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', PATH: `${join(f.d, 'tool-shim')}:${process.env.PATH}` },
      });
      assert.notEqual(r.status, 0, `${label}: refused, exit not 0 (stderr: ${veiledAll(r.stderr, [m, own], f)})`);
      assert.match(r.stderr, /\btar\b/, `${label}: the refusal says tar failed (stderr: ${veiledAll(r.stderr, [m, own], f)})`);
      assert.match(r.stderr, STATUS(2), `${label}: the refusal names tar's exit status 2 (stderr: ${veiledAll(r.stderr, [m, own], f)})`);
      assert.doesNotMatch(r.stderr, /cannot work in/, `${label}: tar's stderr is printed (stderr: ${veiledAll(r.stderr, [m, own], f)})`);
      assertNoPath(r, [m, own], f, label);
      assert.ok(!existsSync(join(f.root, 'lib', 'thing')), `${label}: nothing fetched`);
    } finally { f.cleanup(); }
  }
});

test('a git that fails is named by its exit status, never its stderr nor the folder it ran in: a stand-in git exits 128, its stderr naming the staging folder under a --root named by a marker (R2b-2m, ruling 3)', () => {
  for (const [what, draw] of MARKERS) {
    const m = draw();
    const f = rootFixture(m, 1);
    try {
      const own = base64urlMarker();
      failingTool(join(f.d, 'tool-shim'), 'git', own, 128);
      const label = `--root ${what}, git exits 128`;
      const r = spawnSync(process.execPath, [SCRIPT, '--pins', f.pinsOne, '--root', m], {
        cwd: f.work, encoding: 'utf8', timeout: 60000,
        env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', PATH: `${join(f.d, 'tool-shim')}:${process.env.PATH}` },
      });
      assert.notEqual(r.status, 0, `${label}: refused, exit not 0 (stderr: ${veiledAll(r.stderr, [m, own], f)})`);
      assert.match(r.stderr, /\bgit\b/, `${label}: the refusal says git failed (stderr: ${veiledAll(r.stderr, [m, own], f)})`);
      assert.match(r.stderr, STATUS(128), `${label}: the refusal names git's exit status 128 (stderr: ${veiledAll(r.stderr, [m, own], f)})`);
      assert.doesNotMatch(r.stderr, /cannot work in/, `${label}: git's stderr is printed (stderr: ${veiledAll(r.stderr, [m, own], f)})`);
      assertNoPath(r, [m, own], f, label);
      assert.ok(!existsSync(join(f.root, 'lib', 'repo')), `${label}: nothing fetched`);
    } finally { f.cleanup(); }
  }
});

test('control: the same fixtures fetch under a --root named by a marker when nothing fails (the npm tarball and the git repository), and print no part of it (R2b-2m, ruling 3)', () => {
  for (const [what, draw] of MARKERS) {
    for (const which of [0, 1]) {
      const m = draw();
      const f = rootFixture(m, which);
      try {
        const r = f.run(['--pins', f.pinsOne, '--root', m]);
        const label = `--root ${what}, ${f.pins.dependencies[which].name}`;
        assert.equal(r.status, 0, `${label}: fetched (stderr: ${veiledAll(r.stderr, [m], f)})`);
        assert.ok(existsSync(join(f.root, f.pins.dependencies[which].dest)), `${label}: the destination is there`);
        assertNoValue(r, [m], f, label);
      } finally { f.cleanup(); }
    }
  }
});
