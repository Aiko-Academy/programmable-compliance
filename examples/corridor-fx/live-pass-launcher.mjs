#!/usr/bin/env node
// pc-live-pass: plays ONE live pass of the FX corridor (EURX to SGDX over LayerZero v2, vLEI counterparty
// check, sanctions proof) on Sepolia and Arbitrum Sepolia, from the machine that holds the vLEI ecosystem.
//
//   node examples/corridor-fx/live-pass-launcher.mjs <mode> [--amount N] [--dry] [--keep]
//   node examples/corridor-fx/live-pass-launcher.mjs --list
//
// The service runs it when a zone of the corridor map is clicked (server/src/lz-pass.ts); an operator runs this same
// file by hand. One launcher: a second one that works would diverge. It plays on the tree it lives in (PC_ROOT
// overrides). The pass lock is examples/corridor-fx/.live-pass.lock in the tree it plays, whatever archive folder its
// environment names, so a pass started by hand and one started by the service on one tree exclude each other.
// PC_LIVE_RESULTS_DIR names the folder holding the result files; unset or empty, the corridor folder
// examples/corridor-fx. A folder outside the tree is never tracked by git: its files are copied before the pass,
// archived under ARCHIVE/<timestamp>-<mode>/, and put back (restored by an atomic write, or removed when the pass
// created them), and --keep leaves them there; a missing folder is refused with exit 69 before any pass runs.
//
// It CALLS examples/corridor-fx/live-pass.mjs and rewrites none of it. Order: guard (vLEI keystore on
// the pinned root, one pass at a time), witnesses up, dry read, then --execute unless --dry (owner's choice of
// 2026-11-06: one command plays the pass). The result files the runner writes into the tree are archived
// outside it, then put back to their state before the pass (--keep leaves them in the tree).
// Last stdout line, the seam with the chat and the map page: PC_LIVE_PASS={json}.
// Exit: the runner's code; 64 usage or a mode the runner does not list; 69 runner, vLEI ecosystem, archive folder,
// pass lock, wallet bindings or the tree's result files unusable here; 75 another pass is running.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, copyFileSync, rmSync, writeFileSync, openSync, fstatSync, fchmodSync, closeSync, unlinkSync, linkSync, renameSync, lstatSync, accessSync, constants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = process.env.PC_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TK = ROOT;
const CFX = join(TK, 'examples', 'corridor-fx');
// Where result files live: the folder named by PC_LIVE_RESULTS_DIR when set and non-empty, the corridor folder
// otherwise; IN_TREE when both resolve to the same folder, so the tree's git rules apply.
const RESULTS_DIR = resolve(process.env.PC_LIVE_RESULTS_DIR || CFX);
const IN_TREE = RESULTS_DIR === resolve(CFX);
// The runner children receive the folder the launcher resolved once against its own working directory, so a relative
// PC_LIVE_RESULTS_DIR names the same folder to them as to the launcher; unset or empty keeps the inherited environment.
const RUNNER_RESULTS_ENV = process.env.PC_LIVE_RESULTS_DIR ? { env: { ...process.env, PC_LIVE_RESULTS_DIR: RESULTS_DIR } } : {};
const RUNNER = process.env.PC_LIVE_PASS_RUNNER || join(CFX, 'live-pass.mjs'); // override: a test double only
const VLEI = join(TK, 'vlei');
// the history of the result files a pass writes, nothing else
const ARCHIVE = process.env.PC_LIVE_PASS_ARCHIVE || join(homedir(), '.local', 'share', 'pc-live-pass');
const LOCK = join(CFX, '.live-pass.lock'); // the tree's: server/src/lz-pass.ts reads this same path
const ORES = process.env.ONCHAIN_RESULTS || ''; // optional reader of the transactions, named by the operator
const FX_INIT = process.env.PC_FX_INIT || ''; // optional wrapper of the reset that sources the keys by name
// The modes that send nothing (vLEI refusals) or are the funding itself need no start position.
const NO_START = new Set(['funds', 'refusal-vlei', 'agent-out-of-mandate', 'theft', 'unexpected-counterparty']);
// A public RPC that answers nothing for a moment (ethers "no runners?!", 2026-11-06 14:51 UTC) must not end a demo:
// one retry after a pause. The pass is retried only in the modes whose only on-chain senders are the tracker's payer
// and beneficiary (the LayerZero executor delivers), and only when their pending nonces prove the attempt sent nothing;
// the other modes also sign with the deployer or revoke a key, and a half-played one is not replayed blindly.
const RETRY_MODES = new Set(['compliant', 'agent']);
const RETRY_PAUSE_MS = Number(process.env.PC_LIVE_PASS_RETRY_PAUSE_MS || 20000);
const ONCHAIN_CHAINS = '11155111|Ethereum Sepolia|https://sepolia.etherscan.io|https://ethereum-sepolia-rpc.publicnode.com,'
  + '421614|Arbitrum Sepolia|https://sepolia.arbiscan.io|https://arbitrum-sepolia-rpc.publicnode.com';
const CHAIN_IDS = { sepolia: 11155111, 11155111: 11155111, 'arbitrum-sepolia': 421614, 421614: 421614 };

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const say = (m) => console.log(`pc-live-pass: ${m}`);
// The service shows a refusal's text on the public run page (server/src/lz-pass.ts), so a refusal names no host path,
// no vLEI AID and no tool output: its detail goes to stderr for the operator, one line each, line breaks flattened. Each
// line starts with fixed words, never as a line the service puts on the page (`live-pass : `, `Fatal: `, `Error: `).
const detail = (...lines) => { for (const l of lines) console.error(String(l).replace(/[\r\n]+/g, ' ')); };
// The pass lock this launcher created ({ fd, dev, ino }), null until it holds one. finish removes it only while the lock
// path still names that file (another pass's lock there, or a new file holding this pid, is left whole); its descriptor
// stays open until then, so the lock's inode number cannot be given to another file meanwhile.
let lockMine = null;
// The descriptor of a stale lock's read, held open until the launcher has created its lock or refused: while it is
// open, the inode read cannot be freed and its number given to a fresh lock (ext4 reuses a freed number at once).
let lockReadFd = null;
function closeLockRead() {
  if (lockReadFd === null) return;
  const fd = lockReadFd;
  lockReadFd = null;
  try { closeSync(fd); } catch { /* already closed */ }
}

function finish(report, code) {
  closeLockRead();
  if (lockMine) dropOwn(LOCK, lockMine);
  console.log(`PC_LIVE_PASS=${JSON.stringify({ at: new Date().toISOString(), ...report })}`);
  process.exit(code);
}
const git = (...a) => spawnSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' });
const rel = (f) => `examples/corridor-fx/${f}`;
// A result file is a regular file at the result name itself, its type read with lstat, which never opens it: any other
// entry at a result name (a symbolic link, whatever it points to, a FIFO, a directory, a socket) is never opened nor
// written through, and is left as it is. An entry whose type cannot be read stays listed, for its read or its archive
// to handle.
const isResultFile = (f) => { try { return lstatSync(join(RESULTS_DIR, f)).isFile(); } catch { return true; } };
const resultNames = () => readdirSync(RESULTS_DIR).filter((f) => /^live-result.*\.json$/.test(f));
const results = () => resultNames().filter(isResultFile);

if (!existsSync(RUNNER)) {
  detail(`runner missing: ${RUNNER}`);
  finish({ refused: 'the corridor runner is missing' }, 69);
}

if (flag('--list')) {
  const r = spawnSync('node', [RUNNER], { cwd: TK, encoding: 'utf8' });
  console.log(`${r.stdout}${r.stderr}`.split('\n').filter((l) => /usage/.test(l)).join('\n'));
  process.exit(0);
}

const mode = argv[0];
if (!mode || mode.startsWith('--')) finish({ refused: 'usage: live-pass-launcher.mjs <mode> [--amount N] [--dry] [--keep] | --list' }, 64);
// The mode must be one the runner lists, matched exactly, before the lock, the start position or any other child: the
// list is the runner's own usage line (`usage : a|b|c [--amount N] [--execute]`, printed when it runs without a mode),
// read from the runner this launcher calls, never a second copy here. A runner that prints no usage line lists nothing.
const listRun = spawnSync('node', [RUNNER], { cwd: TK, encoding: 'utf8' });
const usageLine = `${listRun.stdout || ''}\n${listRun.stderr || ''}`.split('\n').find((l) => /^usage : \S/.test(l));
if (!usageLine) {
  detail(`runner printed no usage line: ${RUNNER}`);
  finish({ mode, refused: 'the corridor runner printed no usage line, so it lists no mode' }, 69);
}
const runnerModes = usageLine.replace(/^usage : /, '').split(' ')[0].split('|');
// The mode is named once, in the refused text: an unknown one can be long, and on macOS a pipe takes 8 KiB before exit.
if (!runnerModes.includes(mode)) finish({ refused: `unknown mode: ${mode} (the runner lists ${runnerModes.join('|')})` }, 64);
// a deployed tree (the service's host) is not a git checkout: the result files are put back from a copy taken before the pass
const IN_GIT = git('rev-parse', '--is-inside-work-tree').stdout.trim() === 'true';
const amount = opt('--amount');
const modeArgs = [mode, ...(amount ? ['--amount', amount] : [])];

/** The file at `path`, read through a descriptor opened read-only and non-blocking (a link is followed, as the service
 *  follows it) and checked with fstat before any byte is read: { regular: true, text, fd } for a regular file,
 *  { regular: false } for any other entry (a FIFO, a directory, a socket: nothing read from it), null when nothing is at
 *  the path (ENOENT, a dangling link included). Any other failure of node:fs is thrown. The descriptor is closed in
 *  every path, except a regular file's with `keep`: it is then handed back open as `fd` for the caller to close. */
function readRegular(path, keep = false) {
  let fd;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK); } catch (e) {
    if (e?.code === 'ENOENT') return null;
    // an entry that cannot be opened at all (a socket) is not a regular file all the same
    let st = null;
    try { st = statSync(path); } catch { /* the open's failure is the one reported */ }
    if (st && !st.isFile()) return { regular: false };
    throw e;
  }
  let handed = false;
  try {
    if (!fstatSync(fd).isFile()) return { regular: false };
    const text = readFileSync(fd, 'utf8');
    handed = keep;
    return { regular: true, text, fd: handed ? fd : null };
  } finally {
    if (!handed) closeSync(fd);
  }
}

// One pass at a time: the chat and the image-map page may call this at once, and two passes share the payer's nonce.
// The lock is only ever created complete and never written into: the pid goes to a private file made with wx, which is
// then hard-linked to the lock path (a link fails with EEXIST on any entry there, a link included, and follows none). A
// regular lock holding a live positive pid refuses with 75; any other regular lock, or a dangling link, is stale. A lock
// that is not a regular file refuses with 69, nothing read from it and nothing removed.
// One rule for every stale entry the launcher takes, the lock or a claim: only the one launcher that holds the claim
// `.live-pass.lock-stale-<dev>-<ino>` named after that entry removes it, once the path still names the entry read, and
// then creates its own entry there, complete. A dead claim is so taken over by claiming the claim itself. Nothing at the
// lock path or at a claim path is ever moved or put back. The claims and the private names sit beside the lock, in the
// corridor folder of the tree.
const LOCK_NOT_REGULAR = 'the pass lock (examples/corridor-fx/.live-pass.lock in the tree) is not a regular file (a FIFO, a directory or another entry): nothing is read from it; remove it by hand';
const LOCK_TAKEN_FIRST = 'another pass took the lock first';
/** A claim this old or more, either way, is dead whatever its pid: a live claimant holds one for a handful of system
 *  calls, and the pid of a claimant that died is given to another process once the host restarts. A claim dated ahead
 *  of the clock proves the clock was stepped back, not that its claimant died, so the same bound applies ahead as
 *  behind. Ages are read against this host's clock: the tree is expected on a local file system. */
const CLAIM_MAX_AGE_MS = 60000;
/** How many dead claims in a chain one pass takes over; a longer chain is left in place for an operator (exit 75). */
const CLAIM_DEPTH = 4;
/** A name beside the lock, in the corridor folder of the tree, that only this launcher uses. */
const privateName = () => `${LOCK}-${process.pid}-${randomUUID()}`;
/** Creates the file at `path` complete, holding this launcher's pid: { fd, dev, ino } once the link to `path` is made,
 *  null when an entry already exists there. The descriptor stays open for the caller to close, so the file's inode
 *  number cannot be given to another file while the launcher may still remove it. The private name is removed in every
 *  path. */
const createComplete = (path) => {
  const own = privateName();
  let fd = null;
  let made = false;
  try {
    fd = openSync(own, 'wx');
    writeFileSync(fd, String(process.pid));
    const at = fstatSync(fd, { bigint: true });
    try { linkSync(own, path); } catch (e) {
      if (e?.code === 'EEXIST') return null;
      throw e;
    }
    made = true;
    return { fd, dev: at.dev, ino: at.ino };
  } finally {
    if (!made && fd !== null) closeSync(fd);
    try { unlinkSync(own); } catch { /* never made */ }
  }
};
/** Removes this launcher's own entry `mine` at `path` only while the path still names the file it created, then closes
 *  its descriptor. */
const dropOwn = (path, mine) => {
  try {
    const st = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (st && st.dev === mine.dev && st.ino === mine.ino) unlinkSync(path);
  } catch { /* already gone */ }
  try { closeSync(mine.fd); } catch { /* already closed */ }
};
const createLock = () => {
  const mine = createComplete(LOCK);
  if (!mine) return false;
  lockMine = mine; // released by finish, its descriptor open until then
  return true;
};
/** A positive integer pid whose process answers signal 0, as the service reads a lock. */
const isLive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
};
/** A claim is live when it holds a positive integer pid whose process exists (signal 0 answers, or EPERM: another user's
 *  process) and its held descriptor's mtime is less than CLAIM_MAX_AGE_MS away from the clock, behind or ahead. */
const claimLive = (text, at) => {
  const pid = Number(text.trim());
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (Math.abs(Date.now() - Number(at.mtimeMs)) >= CLAIM_MAX_AGE_MS) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
};
/** The path still names the stale entry `id`: the same file by stat (a link followed, as the read followed it) for a
 *  regular entry read through the descriptor still open; the same symbolic link by lstat, still dangling, for a link. */
const namesStale = (path, id) => {
  if (!id.link) {
    const st = statSync(path, { bigint: true, throwIfNoEntry: false });
    return !!st && st.dev === id.dev && st.ino === id.ino;
  }
  const l = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return !!l && l.isSymbolicLink() && l.dev === id.dev && l.ino === id.ino && !statSync(path, { throwIfNoEntry: false });
};
/** Takes the stale entry `id` at `path` (the lock, or a claim `depth` claims deep): `create`'s result once this launcher
 *  holds its own entry there, a falsy value when another pass got there first. The claim
 *  `.live-pass.lock-stale-<dev>-<ino>`, beside the lock, is created complete, or taken over when it is dead; under it the
 *  path is checked, then unlinked (a link is removed, never its target) and the entry created. The claim is removed in
 *  every path once it is held. */
const takeStale = (path, id, depth, create) => {
  const claim = `${LOCK}-stale-${id.dev}-${id.ino}`;
  const mine = createComplete(claim) || takeDeadClaim(claim, depth + 1);
  if (!mine) return null;
  try {
    if (!namesStale(path, id)) return null;
    unlinkSync(path);
    return create();
  } finally {
    dropOwn(claim, mine);
  }
};
/** A claim found at `claim`, `depth` claims deep: when it is a dead regular claim, it is taken over by the same rule and
 *  this launcher's own claim made there ({ fd, dev, ino }). A live claim, an entry that is not a regular file, nothing
 *  left at the path, or a chain deeper than CLAIM_DEPTH gives null, nothing removed. The claim's read descriptor stays
 *  open until the takeover is done, so its inode number cannot be reused meanwhile. */
const takeDeadClaim = (claim, depth) => {
  if (depth > CLAIM_DEPTH) return null;
  const read = readRegular(claim, true);
  if (!read?.regular) return null;
  try {
    const at = fstatSync(read.fd, { bigint: true });
    if (claimLive(read.text, at)) return null;
    return takeStale(claim, { dev: at.dev, ino: at.ino, link: false }, depth, () => createComplete(claim));
  } finally {
    closeSync(read.fd);
  }
};
// The archive folder is made and checked writable and searchable before the lock: one that cannot be used ends the
// launcher before anything runs, its report naming the file system error and no path.
try {
  mkdirSync(ARCHIVE, { recursive: true });
  accessSync(ARCHIVE, constants.W_OK | constants.X_OK);
} catch (e) {
  finish({ mode, refused: `the archive folder cannot be used: file system error ${e?.code || 'unknown'}` }, 69);
}
try {
  if (!createLock()) {
    const read = readRegular(LOCK, true);
    lockReadFd = read?.fd ?? null; // closed once the lock is created or refused, and by finish in every other path
    if (read && !read.regular) finish({ mode, refused: LOCK_NOT_REGULAR }, 69);
    const other = Number(read ? read.text.trim() : '');
    const alive = isLive(other);
    if (alive) finish({ mode, refused: `another pass is running (pid ${other})` }, 75);
    // stale: its identity is the held descriptor's for a regular lock, a dangling link's own; anything else found at
    // the path now (nothing, a fresh lock) goes straight to the create
    let id = null;
    if (lockReadFd !== null) {
      const at = fstatSync(lockReadFd, { bigint: true });
      id = { dev: at.dev, ino: at.ino, link: false };
    } else {
      const l = lstatSync(LOCK, { bigint: true, throwIfNoEntry: false });
      if (l?.isSymbolicLink() && !statSync(LOCK, { throwIfNoEntry: false })) id = { dev: l.dev, ino: l.ino, link: true };
    }
    const taken = id ? takeStale(LOCK, id, 0, createLock) : createLock();
    closeLockRead();
    if (!taken) finish({ mode, refused: LOCK_TAKEN_FIRST }, 75);
  }
} catch (e) {
  finish({ mode, refused: `the pass lock (examples/corridor-fx/.live-pass.lock in the tree) cannot be taken: file system error ${e?.code || 'unknown'}` }, 69);
}

// State of the result files before the pass, to archive what the pass wrote and put them back. One that cannot be
// read ends the launcher before anything is sent, its report naming the file system error and no path. An entry at a
// result name that is not a regular file ends it too, named by its place in the tree: the runner would block or fail on
// it after its sends.
let before;
let copies;
try {
  const odd = resultNames().find((f) => !isResultFile(f));
  if (odd) finish({ mode, refused: `the result files in the tree cannot be read: ${rel(odd)} is not a regular file` }, 69);
  before = new Map(results().map((f) => [f, statSync(join(RESULTS_DIR, f)).mtimeMs]));
  // A folder outside the tree is never tracked by git: its files always keep a before-pass copy to put back.
  copies = IN_TREE && IN_GIT ? null : new Map(results().map((f) => [f, readFileSync(join(RESULTS_DIR, f))]));
} catch (e) {
  finish({ mode, refused: `the result files in the tree cannot be read: file system error ${e?.code || 'unknown'}` }, 69);
}
// Dirty result paths in the tree are consulted only for results in the tree.
const dirtyBefore = IN_TREE ? new Set(git('status', '--porcelain', '--', 'examples/corridor-fx').stdout
  .split('\n').filter(Boolean).map((l) => l.slice(3).trim())) : new Set();

// The witnesses must serve the keystore whose root the policies pin; another root fails at the attester, later and less clearly.
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
// Each root through the checked read: anything but a regular file of JSON (a FIFO, fed or not) gives no root, at once.
const readRegularJson = (f) => { try { const r = readRegular(f); return r?.regular ? JSON.parse(r.text) : null; } catch { return null; } };
const localRoot = readRegularJson(join(VLEI, '.etat', 'registre.json'))?.aids?.racine || null;
const pinnedRoot = readRegularJson(join(VLEI, 'sorties', 'config-verificateur.json'))?.rootAid || null;
if (!localRoot || localRoot !== pinnedRoot) {
  detail(`vLEI keystore root ${localRoot || 'none'}, the verifier pins ${pinnedRoot || 'none'}`);
  finish({ mode, refused: 'the vLEI keystore is not on the root the verifier pins: see vlei/README.md' }, 69);
}
const up = spawnSync(join(VLEI, 'ecosystem.sh'), ['up'], { cwd: VLEI, encoding: 'utf8' });
if (up.status !== 0) {
  // the last lines of its output, split where the service's line reader splits (\n, \r\n or \r), each under fixed words
  detail(...`${up.stdout || ''}${up.stderr || ''}`.trim().split(/\r\n|\r|\n/).slice(-3).map((l) => `vLEI witnesses: ${l}`));
  finish({ mode, refused: "the vLEI witnesses did not start; the detail is on the launcher's stderr" }, 69);
}
say(`vLEI witnesses and schema server up on 127.0.0.1, root ${localRoot}`);

// Two dates outside the pass decide it, and a lapse looks like a refusal of what the demo shows: the SAN01 sanctions
// root (window of the guard's --max-age-s default) and the wallet bindings (30 days from `attester.mjs bind`).
const MAX_ROOT_AGE_MS = 604800 * 1000;
const SOON_MS = 2 * 86400 * 1000;
const guard = spawnSync('node', [join(CFX, 'sanctions-roots.mjs'), 'guard'], { cwd: TK, encoding: 'utf8' });
let g = null;
try { g = JSON.parse(guard.stdout.trim().split('\n').pop()); } catch { /* unreadable guard */ }
if (mode !== 'refusal-root-stale' && !g?.ok) {
  finish({ mode, refused: `sanctions root SAN01 not valid on both chains (${g ? JSON.stringify(g.gaps) : 'guard unreadable'}): republish it with examples/corridor-fx/republish-root.sh` }, 69);
}
if (g?.read?.length) {
  const end = Math.min(...g.read.map((l) => Number(l.publishedAt) * 1000)) + MAX_ROOT_AGE_MS;
  say(`sanctions root SAN01 version ${g.read[0].listVersion} valid until ${new Date(end).toISOString()}${end - Date.now() < SOON_MS ? ', less than 48 h left: republish' : ''}`);
}
// Each binding through the checked read: an entry that is not a regular file, or gone, gives no date, at once. A
// folder or file that cannot be read ends the launcher before anything is sent, its report naming the code, no path.
const bindingsDir = join(VLEI, 'sorties', 'liaisons');
let bindEnds = [];
try {
  bindEnds = readdirSync(bindingsDir).filter((f) => f.startsWith('fi-')).map((f) => readRegular(join(bindingsDir, f)))
    .map((r) => (r?.regular ? Number((r.text.match(/"validUntil":\s*(\d+)/) || [])[1]) * 1000 : 0)).filter(Boolean);
} catch (e) {
  finish({ mode, refused: `the wallet bindings cannot be read: file system error ${e?.code || 'unknown'}` }, 69);
}
if (bindEnds.length) {
  const end = Math.min(...bindEnds);
  say(`wallet bindings valid until ${new Date(end).toISOString()}${end - Date.now() < SOON_MS ? ', less than 48 h left: renew with attester.mjs bind' : ''}`);
}

// Start position (owner, 2026-11-06: "always fund it at the start, after a reset to the initial position; I will not
// think of adding funds"): the corridor reset (beneficiary wSGDX to zero, arrival reserve, payer
// wrapped, pools read against the reference), then `funds` (the plain EURX the pass wraps itself, the reserve for a
// compliant and a return pass). Each sends only what is missing. --dry skips it and reads the pass as the chain stands.
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let retried = false;
/** A start step re-reads the chain and sends only what is missing: one retry after a pause is safe. */
async function startStep(stage, cmd, args, opts) {
  let r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.status !== 0) {
    say(`${stage} failed (exit ${r.status}): one retry in ${RETRY_PAUSE_MS / 1000} s, it re-reads the chain first`);
    await pause(RETRY_PAUSE_MS);
    retried = true;
    r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  }
  if (r.status !== 0) finish({ mode, executed: false, stage, exit: r.status, retried }, r.status ?? 1);
}
if (!NO_START.has(mode) && !flag('--dry')) {
  // PC_FX_INIT, a wrapper that sources the keys by name (an operator's machine); on a host whose environment already
  // holds them (the service, keys in its env file) the reset runner, directly
  if (existsSync(FX_INIT)) {
    say('start position 1/2: corridor reset (PC_FX_INIT --execute)');
    await startStep('reset', 'bash', [FX_INIT, '--execute'], { env: { ...process.env, PC_ROOT: ROOT } });
  } else {
    say('start position 1/2: corridor reset (reset.mjs --execute)');
    await startStep('reset', 'node', [join(CFX, 'reset.mjs'), '--execute'], { cwd: TK });
  }
  say(`start position 2/2: funds --execute${amount ? ` --amount ${amount}` : ''}`);
  await startStep('funds', 'node', [RUNNER, 'funds', ...(amount ? ['--amount', amount] : []), '--execute'], { cwd: TK, ...RUNNER_RESULTS_ENV });
}

/** Pending nonces of the tracker's payer and beneficiary on both chains, the highest any RPC of the corridor's public
 *  list returns (an endpoint on another chain id is skipped). null where no RPC answered: then nothing is proven. */
async function nonces() {
  const { rpcUrls, CHAINS } = await import(pathToFileURL(join(CFX, 'txutil.mjs')).href);
  const tracker = readJson(process.env.PC_FX_TRACKER || join(TK, 'test-layerzero', 'deployments-leg', 'fx-corridor.json'));
  const addrs = [tracker?.parties?.addresses?.payer, tracker?.parties?.addresses?.beneficiary].filter(Boolean);
  const rpc = async (url, method, params) => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return Number.parseInt((await r.json())?.result, 16);
  };
  const out = {};
  for (const chain of ['sepolia', 'arbitrum']) {
    const urls = [];
    for (const u of rpcUrls(chain, {})) { try { if (await rpc(u, 'eth_chainId', []) === CHAINS[chain].chainId) urls.push(u); } catch { /* down */ } }
    for (const a of addrs) {
      let best = null;
      for (const u of urls) { try { const n = await rpc(u, 'eth_getTransactionCount', [a, 'pending']); if (Number.isFinite(n) && (best === null || n > best)) best = n; } catch { /* next */ } }
      out[`${CHAINS[chain].chainId}:${a}`] = best;
    }
  }
  return out;
}
const sentNothing = (a, b) => Object.keys(a).length === 4 && Object.keys(a).every((k) => a[k] !== null && a[k] === b[k]);

say(`dry read: ${modeArgs.join(' ')}`);
const dry = spawnSync('node', [RUNNER, ...modeArgs], { cwd: TK, stdio: 'inherit', ...RUNNER_RESULTS_ENV });
if (dry.status !== 0) finish({ mode, executed: false, stage: 'dry', exit: dry.status }, dry.status ?? 1);
if (flag('--dry')) finish({ mode, executed: false, stage: 'dry', exit: 0 }, 0);

const execute = () => spawnSync('node', [RUNNER, ...modeArgs, '--execute'], { cwd: TK, stdio: 'inherit', ...RUNNER_RESULTS_ENV });
const witness = RETRY_MODES.has(mode) ? await nonces() : null;
say(`broadcast: ${modeArgs.join(' ')} --execute`);
let run = execute();
if (run.status !== 0 && witness) {
  say(`the pass failed (exit ${run.status}): nonces re-read in ${RETRY_PAUSE_MS / 1000} s to know whether it sent anything`);
  await pause(RETRY_PAUSE_MS);
  const after = await nonces();
  if (sentNothing(witness, after)) {
    say('nothing was sent (payer and beneficiary nonces unchanged on both chains): one retry');
    retried = true;
    run = execute();
  } else say(`no retry, the attempt may have sent: nonces before ${JSON.stringify(witness)}, after ${JSON.stringify(after)}`);
}
const code = run.status ?? 1;

// A file system failure while archiving never ends the launcher: a file not archived stays in the tree as the pass
// wrote it (neither put back nor removed) and is listed in left_in_tree; the report names the first code, no path.
let archiveError = null;
// Result files that cannot be listed leave nothing to archive or put back; a file whose mtime cannot be read counts as
// written.
let written = [];
try {
  written = results().filter((f) => {
    if (!before.has(f)) return true;
    try { return statSync(join(RESULTS_DIR, f)).mtimeMs !== before.get(f); } catch { return true; }
  });
} catch (e) {
  archiveError = `file system error ${e?.code || 'unknown'}`;
  say(`the result files cannot be listed after the pass (${archiveError}): nothing archived or put back`);
}
const dir = join(ARCHIVE, `${new Date().toISOString().replace(/[:.]/g, '-')}-${mode}`);
const archived = [];
const leftInTree = [];
const notArchived = [];
let folderMade = false;
if (written.length) {
  try { mkdirSync(dir, { recursive: true }); folderMade = true; } catch (e) { archiveError = `file system error ${e?.code || 'unknown'}`; }
}
const copied = (f) => {
  if (!folderMade) return false;
  try { copyFileSync(join(RESULTS_DIR, f), join(dir, f)); return true; } catch (e) {
    archiveError ??= `file system error ${e?.code || 'unknown'}`;
    return false;
  }
};
// A file system failure while putting a file back never ends the launcher either: that file stays in the tree as it is
// (its archive copy kept) and is listed in left_in_tree; the report names the first code, no path.
let putBackError = null;
const notPutBack = [];
// A kept copy is written to a new temporary file in the results folder (a leading dot: neither a result nor a lock
// name), given the result file's mode, and renamed over the result file only once written whole. On any failure the
// temporary file is removed and the result file stays as the pass wrote it.
const writeBack = (f) => {
  const path = join(RESULTS_DIR, f);
  const mode = lstatSync(path).mode & 0o7777;
  const tmp = join(RESULTS_DIR, `.live-result-put-back-${process.pid}-${randomUUID()}.tmp`);
  let fd = null;
  let made = false;
  try {
    fd = openSync(tmp, 'wx', 0o600);
    made = true;
    writeFileSync(fd, copies.get(f));
    fchmodSync(fd, mode);
    closeSync(fd);
    fd = null;
    renameSync(tmp, path);
  } catch (e) {
    if (fd !== null) { try { closeSync(fd); } catch { /* already closed */ } }
    if (made) { try { unlinkSync(tmp); } catch { /* the first failure is the one reported */ } }
    throw e;
  }
};
const putBack = (f) => {
  try {
    // A results folder outside the tree is never tracked by git: restore a pre-existing file from its copy, remove a
    // file the pass created. In the tree, out of git the copy restores the file, in git a tracked file is checked out.
    if (!IN_TREE || !IN_GIT) { if (copies.has(f)) writeBack(f); else rmSync(join(RESULTS_DIR, f)); return true; }
    if (git('ls-files', '--error-unmatch', '--', rel(f)).status === 0) git('checkout', '--', rel(f));
    else rmSync(join(RESULTS_DIR, f));
    return true;
  } catch (e) {
    putBackError ??= `file system error ${e?.code || 'unknown'}`;
    return false;
  }
};
for (const f of written) {
  if (!copied(f)) { notArchived.push(f); leftInTree.push(rel(f)); continue; }
  archived.push(join(dir, f));
  if (flag('--keep') || (IN_TREE && dirtyBefore.has(rel(f)))) { leftInTree.push(rel(f)); continue; }
  if (!putBack(f)) { notPutBack.push(f); leftInTree.push(rel(f)); }
}

// Every transaction the result files name, keyed `tx` with a corridor chain.
const txs = [];
const seen = new Set();
const walk = (o) => {
  if (Array.isArray(o)) return o.forEach(walk);
  if (!o || typeof o !== 'object') return;
  const chainId = CHAIN_IDS[o.chain ?? o.chainId];
  if (typeof o.tx === 'string' && /^0x[0-9a-fA-F]{64}$/.test(o.tx) && chainId && !seen.has(o.tx)) {
    seen.add(o.tx);
    txs.push({ chainId, tx: o.tx, leg: o.leg || o.phase || null });
  }
  Object.values(o).forEach(walk);
};
archived.forEach((f) => walk(readJson(f)));
// a file not archived is read where the pass wrote it, through the checked read
notArchived.forEach((f) => walk(readRegularJson(join(RESULTS_DIR, f))));
if (notArchived.length) say(`the archive failed (${archiveError}): ${notArchived.map(rel).join(', ')} left in the tree as the pass wrote it`);
if (putBackError) say(`the put-back failed (${putBackError}): ${notPutBack.map(rel).join(', ')} left in the tree, archive copy kept`);
if (txs.length && existsSync(ORES)) {
  say('transactions (explorer)');
  spawnSync('node', [ORES, 'tx', ...txs.map((t) => `${t.chainId}:${t.tx}`)], { stdio: 'inherit', env: { ...process.env, ONCHAIN_CHAINS } });
}
finish({ mode, executed: true, exit: code, retried, archived, left_in_tree: leftInTree, txs, ...(archiveError ? { archive_error: archiveError } : {}),
  ...(putBackError ? { put_back_error: putBackError } : {}) }, code);
