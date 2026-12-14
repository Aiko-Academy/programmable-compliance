#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0
// The key-safe runner: the only way a redeploy step of the neutral-tag corridor generation reaches forge (trust rule F).
//
//   ENV_FILE=<key file> PC_STEP_LOG_DIR=<folder> PC_RPC_<chain id>=<url> \
//     node test-layerzero/run-step.mjs <step-id> --key <NAME> [--broadcast]
//   PC_STEP_LOG_DIR=<folder> PC_RPC_<chain id>=<url> node test-layerzero/run-step.mjs <step-id> --close
//   PC_STEP_LOG_DIR=<folder> PC_RPC_<chain id>=<url> node test-layerzero/run-step.mjs check-<...>
//
// The step table, test-layerzero/run-step-table.mjs (loaded only once the tree check below has passed), gives each keyed
// row of the runbook: its chain, its forge script and function, the environment that function reads (resolveEnv: from
// the pin test-layerzero/deployments-leg/redeploy-neutral-tag.json, the two trackers and <PC_STEP_LOG_DIR>/discovery.json,
// never from the caller), the successors it uses and the chain reads to make before forge. A run:
//   1. refuses, before any key is read: a step id that is not lower-case words joined by -; ENV_FILE or PC_STEP_LOG_DIR
//      unset; a key file, TMPDIR, log folder,
//      tree or forge folder whose path is not safe (scripts/with-key.mjs cheminSur), ENV_FILE resolved once to the
//      physical path of the caller's file; a key file other than a regular file of this user with mode 600; a log
//      folder of another mode than 700 or inside the tree; a .env at the top of the tree or a
//      $HOME/.foundry/foundry.toml, whatever their type (forge reads both into its configuration); no forge, or no git,
//      in the absolute folders of PATH, or one whose folder's path is not safe or that is not a regular file of root or
//      this user writable by no one else (git is found once, before it runs anywhere, and run at that path); a runner
//      not at the top of its git tree; a .git file (a linked worktree's, a submodule's) of another user or writable by
//      group or others, or naming a path that is not UTF-8 (it and commondir are read as git reads them, a trailing CR
//      or LF stripped and nothing else); a git folder that git reads (the tree's, its common one, each submodule's and
//      each git dependency's, found as git finds them and walked under rule F before git runs there) whose path is not
//      safe, that holds a link, or a folder or file of another user or writable by group or others (modules/ included,
//      other worktrees' folders under worktrees/ not walked), that holds an objects/info/alternates file, or whose
//      config or config.worktree holds an include or includeIf section, whatever its case; a scripts/corridor-deps.json
//      that cannot be read as its list of dependencies; another origin; a tracked file flagged assume-unchanged or
//      skip-worktree; a remappings.txt at the top of the tree that git does not track, whatever its type (forge reads it
//      beside foundry.toml);
//      a file other than the two trackers, the pin file and corridor-reference.json changed against HEAD (submodules
//      included) or against the pin's source_commit (git without fsmonitor, without replace refs, without the caller's
//      ignore or attributes file), or a source_commit that is not an ancestor of HEAD; in test-layerzero/, scripts/ and
//      examples/corridor-fx/, an untracked file whatever rule ignores it; anywhere in the tree, a tracked file other
//      than those four whose bytes differ from the index (an edit a clean filter hides), or whose index entry differs
//      from HEAD's by mode, id or path (a cache-tree hides a staged change from git status), HEAD's files read by
//      run-step from its commit and trees, each hashed against its id; a submodule, or a git dependency of
//      scripts/corridor-deps.json, that is not checked out, that is not at the commit the tree records (the pins file
//      pins) for it, that has an entry of its own index flagged, whose commit or trees do not hash to their ids, whose
//      folder's path is not safe or that holds a folder or file of another user or writable by group or others (a
//      nested gitlink's included), or whose folder is not that commit and nothing else, read from the disk (a file whose
//      bytes differ, an entry the commit does not hold whatever rule ignores it, a nested gitlink's folder that is not
//      empty):
//      each submodule checked before git status, which starts no git in it (--ignore-submodules=dirty), nor does
//      fetch-corridor-deps --check's in a git dependency; a lib/ that cannot be listed, or an entry directly under it
//      that git does not track and scripts/corridor-deps.json does not name as a dependency's destination (forge maps
//      every folder of lib/); git and fetch-corridor-deps --check run with PATH, HOME, GIT_NO_LAZY_FETCH=1,
//      GIT_CONFIG_GLOBAL=/dev/null, GIT_CONFIG_NOSYSTEM=1 and GIT_OPTIONAL_LOCKS=0 only, whatever filter or command a git
//      folder names; every child run-step starts (git, fetch-corridor-deps --check, scripts/with-key.mjs and through it
//      key-file's git, forge) is handed a PATH whose first entry is the checked git's own folder, the caller's PATH
//      following unchanged, so a child's own lookup of git lands on the file checked here: a git found on PATH that is
//      a link to a file not named git, or whose folder's path holds ":", is refused;
//      then the solc 0.8.28 forge runs, found where svm installs it under HOME ($HOME/.svm, else the platform's data
//      folder), whose folder's path is not safe, that is not a regular file of root or this user writable by no one
//      else, or whose sha256 is not the one test-layerzero/solc-pin.json records for this platform (the official list's),
//      or a platform that file does not record; then a node_modules that differs from scripts/ethers-closure.json (a
//      package of ethers' closure whose files' digest is not the recorded one, or a package ethers loads lying in no
//      recorded package's folder), or the folder of the ethers package run-step loads, or of one of its dependencies,
//      whose path is not safe, or a folder, file or link inside them that fails the rule (ethers is loaded only after
//      that walk, and after the checks above of the tree against HEAD, its index and its submodules, by
//      scripts/with-key.mjs loadEthers, ws's optional modules off); then, the table loaded: a step that is no row of it
//      (an id opening with check- names a check row, any other a keyed row), or a row carrying a field run-step does
//      not implement; for every chain the row reads, PC_RPC_<id> unset, holding a "$", not http(s), not opening with
//      its scheme in lower case (forge takes the URL as written), over http on
//      another host than 127.0.0.1, ::1 or localhost, or answering another chain id; one of those four recorded files
//      absent, a link, not a regular file of this user, or writable by group or others; a pinned dependency that fails
//      scripts/fetch-corridor-deps.mjs --check; for a row that creates a contract, its successor already recorded (C1),
//      a broadcast log of the row that may have sent a transaction (C2), or an earlier row writing the same forge
//      broadcast file whose successor is not recorded as an address (C3); for a row that reads discovery.json, that file
//      failing rule F-D (readDiscovery); a value the table refuses (a successor not recorded, a discovery list, a tracker
//      value); a private tracker whose generations entries share a nonce or a successor, or whose replaced is not the
//      pin's predecessor; a successor the row uses, its checks' included, that is not an address in the pin or that is a
//      predecessor of the pin on either chain; a --key NAME that names a variable forge is handed (with-key would remove
//      it from the broadcast's environment); a broadcast with source_commit null; on a handover row (X4, simulation and
//      broadcast alike), the old adapter's owner() on the step chain, which NEW_OWNER and HANDOVER_CONFIRM are, not one
//      address word or not RECORDED_TEST_SAFE, or a witness or setting of the row that does not hold (the other chain's
//      old adapter has another owner; that owner holds no contract's code on the step chain, whole bytes of hex not
//      opening with 0xef; the old adapter's endpoint() is not the tracker's lzEndpointV2, or that owner is not the old
//      adapter's delegate there; the new adapter's peer, gate or composer is not set), each check the table returns
//      paired with the row's entry by what it reads, never by its place, the endpoint() read made for the check itself
//      (an address check of delegates(address) the witness list holds), and the table's answer holding as many checks
//      as the row's lists;
//   2. derives the signer's address through scripts/with-key.mjs, which prints an address only;
//   3. refuses unless, on the chains the row reads: the pending nonce equals the latest; SIGNER holds no code; the
//      address a creating row makes at that nonce lies in no recorded file and holds no code on the other chain (C4);
//      every successor the row uses is the signer's CREATE as update-tracker-set recorded it (P1 to P3), holds code (P4)
//      and answers the signer on its control getters (P5; on a handover row only, the other chain's new adapter, which
//      the other handover row may have handed over, answers owner() with the signer or RECORDED_TEST_SAFE); a handover
//      row's owner read, made again, is unchanged; every check of the row holds, each answer one 32-byte word (its
//      section 6 probes, X2, X3, and X4 read again); a handover row's owner read is not the signer;
//      MODEL_ADAPTER's owner() is RECORDED_TEST_SAFE; MODEL_WRAP's policyManager() is
//      the chain's reused manager where the row reads MODEL_POLICY; and, on an identity row, no other address of the
//      recorded files answers the ccid of ACCOUNT (X1);
//   4. runs forge, at the absolute path found once on PATH, from an argv array, never through a shell:
//      `forge script <script> --sig <function> --sender <address> --force ... --use <solc> --offline` (--force: no
//      artifact of out-lz/ or cache-lz/, which git ignores, is reused; Sepolia adds --legacy --gas-estimate-multiplier
//      900; --use: the solc checked in 1, at its physical path; --offline: forge installs and downloads nothing).
//      forge's environment, and with-key's, is an allowlist: PATH (git's folder first) and HOME of the caller, TMPDIR at
//      its physical path,
//      then FOUNDRY_PROFILE=lz, the step chain's RPC in FOUNDRY_ETH_RPC_URL (`forge script` ignores ETH_RPC_URL), SIGNER
//      and the row's variables (resolveEnv); every other variable of the caller is left out and named (its name only);
//   5. with --broadcast, only after the last simulation of the same step exited 0 at the same HEAD, source_commit, nonce,
//      signer and forge, over the same bytes of the four recorded files and of discovery.json, the same step environment
//      and the same RPC host of every chain the row reads, and with a balance of at least twice its one "Estimated
//      amount required" (a simulation that prints none sends nothing: there is nothing to broadcast): the same command
//      plus --broadcast --slow, run under scripts/with-key.mjs, which hands forge the key as an encrypted keystore
//      (ETH_KEYSTORE, ETH_PASSWORD).
// A check row (`run-step check-<...>`, WireLZ check()) reads no key: --key, --broadcast and --close are refused from the
// command line, ENV_FILE is not read and with-key never runs. It goes through 1 as a keyed row does (no X4: a check row
// has none), then, with no nonce read, no probe and no P5: every successor it uses is the CREATE of the one signer the
// pin generation's entries of the private tracker record (P1 to P3) and holds code (P4); on a read-back after the
// handover (a check row whose LOCAL_ADAPTER is a successor and which requires a contract owner), that adapter's owner()
// on the step chain is RECORDED_TEST_SAFE and the Safe's getThreshold() there one 32-byte word of at least 1 (T221; the
// other chain's adapter is not read: check-handover-src runs between the two handover rows). forge then runs
// `forge script <script> --sig check() --force --use <solc> --offline`, no --sender, with the row's environment and no
// SIGNER.
// forge's output goes, line by line, through the filter of the demo readers (scripts/demo/server-text.mjs, see FILTER
// below), to the terminal and to a new log, <UTC>-<step>-<chain id>-<sim|broadcast|check>.log, created with O_EXCL and
// mode 600: a header `RUN-STEP step= chain= mode= head= source= signer= nonce= block= forge= files= env= token=`
// (signer=none nonce=none on a check row), forge's output, `RUN-STEP exit= token=` as soon as forge ends (before the
// chain is read again), and, on a keyed row, a footer `RUN-STEP exit= nonce_after= block_after= token=`, nonce_after
// read on "latest" and on "pending". No footer is written when they differ, or when that read fails (the run says so and
// names `run-step <step> --close`): the log reads as one that may have sent a transaction until --close appends it. A
// check log ends on its exit line: no footer, never taken for a simulation, closed or recorded. files= and env= are
// digests of the four recorded files and of the step environment (each RPC by its host, discovery.json by its bytes);
// token= is drawn for each run, so a line forge prints never passes for a footer.
// --close writes that footer later, for the step's most recent log left without one: it reads no key (ENV_FILE is not
// needed) and starts no forge. It walks the log folder and the tree as a run does, finds git and checks the tree, then
// loads the table; it refuses unless that log is a regular file of this user with mode 600 whose header is this step's
// on its chain (its token, signer and nonce well formed), whose every later RUN-STEP line is the one exit line of its
// run, and which holds no footer; it checks the step chain's PC_RPC_ as a run does, reads the header signer's nonce on
// "latest" and on "pending" there, refuses while they differ or below the header's nonce, and only then appends to that
// log, and to no other file, `RUN-STEP exit=<the exit line's> nonce_after=<that nonce> block_after=<the block> token=<the
// header's>`. update-tracker-set then records the log as any other.
// Exit: forge's own code (--close: 0); 2 on a refusal, one stderr line `run-step: refused: <component>: <reason>` that
// never shows a key or a URL (an RPC is named by its host only; a server's error text goes through the demo readers'
// filter, scripts/demo/server-text.mjs, told every PC_RPC_ value: each URL as its host, its path, query, segments and
// values withheld, printable ASCII only, every other character as "?", 90 characters at most).
import { spawn, spawnSync } from 'node:child_process';
import {
  readFileSync, lstatSync, statSync, accessSync, readlinkSync, realpathSync, readdirSync, mkdirSync, chmodSync, openSync,
  readSync, writeSync, fchmodSync, fstatSync, closeSync, constants as fsc,
} from 'node:fs';
import { constants as osc, tmpdir, homedir } from 'node:os';
import { join, dirname, basename, delimiter, isAbsolute, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { cheminSur, fichierSur, loadEthers } from '../scripts/with-key.mjs';

// ethers is loaded by main() through loadEthers, once the tree check has passed, then the walk of its folder and of
// its dependencies'
let getAddress, parseEther, getCreateAddress, selectorOf, abi;

const TREE = realpathSync.native(join(dirname(fileURLToPath(import.meta.url)), '..'));
const WITH_KEY = join(TREE, 'scripts', 'with-key.mjs');
// the step table: imported only once the tree check has proved its bytes equal to the index and to HEAD
const TABLE = join(TREE, 'test-layerzero', 'run-step-table.mjs');
const PIN = 'test-layerzero/deployments-leg/redeploy-neutral-tag.json';
const PRIVATE_TRACKER = 'test-layerzero/deployments-leg/fx-corridor.json';
const PUBLIC_TRACKER = 'deployments/fx-corridor.json';
// the only files that may differ from HEAD, and from the pin's source_commit: what the redeployment itself records
const MAY_DIFFER = new Set([PIN, PRIVATE_TRACKER, PUBLIC_TRACKER, 'deployments/corridor-reference.json']);
// the folders of the sources a step compiles and runs (test-layerzero is profile lz's src, test and script folder):
// every untracked file there is refused, whatever rule ignores it (every tracked file of the tree is compared with the
// index by its bytes, without git's filters)
const SOURCES = ['test-layerzero', 'scripts', 'examples/corridor-fx'];
const ORIGIN = /^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)Aiko-Academy\/programmable-compliance(\.git)?$/;
const CHAINS = {
  11155111: { flags: ['--legacy', '--gas-estimate-multiplier', '900'], other: 421614, manager: 'MANAGER_SRC' },
  421614: { flags: [], other: 11155111, manager: 'MANAGER_DST' },
};
// an RPC over plain http is accepted on this machine only (URL.hostname keeps the brackets of an IPv6 address)
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost']);
// the fields of a keyed row that run-step implements (reads, witness and settings: the handover rows', X4); a row
// carrying another is not wired, and is refused before any key
const WIRED = new Set(['id', 'number', 'chain', 'script', 'sig', 'creates', 'control', 'env', 'checks',
  'reads', 'witness', 'settings']);
// a keyless check row (WireLZ check()): its id opens with check-, as the table's resolveEnv reads it, and it carries
// these fields only
const CHECK_PREFIX = 'check-';
const CHECK_WIRED = new Set(['id', 'chain', 'script', 'sig', 'env']);
// a contract's code as eth_getCode answers it: whole bytes of hex, at least one, never opening with 0xef (EIP-3541 keeps
// that byte from a contract's first; EIP-7702 writes 0xef0100 and an address for an account that delegated its code)
const CONTRACT_CODE = /^0x(?!ef)(?:[0-9a-f]{2})+$/i;
// discovery.json is written by redeploy-parity --discover; anything larger is not its record
const DISCOVERY_MAX = 1024 * 1024;
// one 32-byte word, and the words of an address, of zero and of a bool
const WORD = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS_WORD = /^0x0{24}[0-9a-fA-F]{40}$/;
// an address in a recorded file's text: 40 hex digits after 0x, neither inside a longer word nor a longer hex string
const ADDRESS_IN_TEXT = /(?<![0-9A-Za-z])0x[0-9a-fA-F]{40}(?![0-9A-Za-z])/g;

// The variables of the caller that reach forge and with-key (PATH with git's own folder put first, findGit); TMPDIR is set
// to its physical path, the rest by the step.
const PASSED = ['PATH', 'HOME'];
// git, and scripts/fetch-corridor-deps.mjs --check, which runs git, get an allowlist too: the caller's PATH (git's own
// folder put first by findGit) and HOME,
// GIT_NO_LAZY_FETCH=1 (a repository whose config names a promisor remote would otherwise run the upload-pack command
// it names to fetch a missing object), GIT_CONFIG_GLOBAL=/dev/null and GIT_CONFIG_NOSYSTEM=1 (git reads no
// $HOME/.gitconfig, $HOME/.config/git/config or system file, which run-step never walks: a filter or core.fsmonitor
// named there would run), and GIT_OPTIONAL_LOCKS=0 (a git status in a git dependency, as fetch-corridor-deps --check
// runs it, would otherwise rewrite that index, and run its post-index-change hook, under the caller's umask). No other
// variable of the caller (ENV_FILE, the PC_RPC_ values, a key under a key's name, GIT_DIR and its kin) reaches git, or a
// filter, hook or command that a git folder names.
const GIT_ENV = { ...Object.fromEntries(PASSED.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]])),
  GIT_NO_LAZY_FETCH: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0' };
// no replace ref followed (refs/replace/ shows git another commit or tree under an id), no lock taken, and no fsmonitor
// hook asked: git status reads the files themselves; no ignore file or attributes file of the caller's configuration
// (an ignore list hides an untracked file, a clean filter an edit)
const GIT_FLAGS = ['--no-replace-objects', '--no-optional-locks', '-c', 'core.fsmonitor=false',
  '-c', 'core.excludesFile=/dev/null', '-c', 'core.attributesFile=/dev/null'];
// the pins file: the dependencies fetched into lib/, an npm tarball or a git checkout at its commit
const PINS = 'scripts/corridor-deps.json';
// the solc forge runs under profile lz (foundry.toml's solc_version), and the record of its sha256 by platform
const SOLC_VERSION = '0.8.28';
const SOLC_PIN = 'test-layerzero/solc-pin.json';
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
const noUrl = (s) => String(s ?? '').replace(/https?:\/\/\S+/gi, (u) => hostOf(u)).slice(0, 160);
// The one filter of the demo readers, scripts/demo/server-text.mjs, told every PC_RPC_ value of the caller: each URL
// becomes its host, and its path, query, path segments and query values of 8 characters or more are withheld, in any
// letter case (a node may echo one bare; a shorter part echoed alone, or a part cut across two lines, stays readable).
// A server's error text (an RPC's, a fetch's) goes through it, every character outside printable ASCII as "?", cut at
// 90 characters (short). forge's output, and with-key's around it, goes through it line by line, every character outside
// printable ASCII but tab as "?", never cut (main's forgeLines). The filter is loaded by loadFilter once checkTree has
// held its bytes to the index and HEAD, before any RPC call and before forge.
const TEXT_MAX = 90;
let FILTER = null;
const short = (s, url) => FILTER.printable(url ? String(s ?? '').split(url).join(hostOf(url)) : s, TEXT_MAX);

async function loadFilter() {
  let textFilter;
  try {
    ({ textFilter } = await import(pathToFileURL(join(TREE, 'scripts', 'demo', 'server-text.mjs')).href));
  } catch { refuse('tree', 'scripts/demo/server-text.mjs cannot be loaded'); }
  FILTER = textFilter();
  for (const [k, v] of Object.entries(process.env)) if (k.startsWith('PC_RPC_') && v) FILTER.add(v);
}

function parseArgs(argv) {
  const o = { step: null, key: null, broadcast: false, close: false, check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--key') {
      o.key = argv[++i] ?? null;
      if (!/^[A-Z0-9_]+$/.test(o.key ?? '')) refuse('--key', 'a NAME of upper case letters, digits and _ must follow');
    } else if (a === '--broadcast') o.broadcast = true;
    else if (a === '--close') o.close = true;
    // the value of an unknown option is never shown: it may be a key or a keyed URL
    else if (a.startsWith('-')) refuse('arguments', `unknown option at position ${i + 1} (a key or an RPC URL never travels on a command line)`);
    else if (o.step === null) o.step = a;
    else refuse('arguments', `a second step at position ${i + 1}`);
  }
  if (o.step === null) refuse('step', 'a step id is required');
  // the form only: the table, which says whether the step exists, is loaded after the tree check
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(o.step)) refuse('step', 'a step id is lower-case words joined by -');
  // a check row (its id opens with check-, as the table's are) reads no key, sends nothing and records no transaction
  o.check = o.step.startsWith(CHECK_PREFIX);
  if (o.check && o.key !== null) refuse('--key', `${o.step} is a keyless check row: it takes no --key (no key is read)`);
  if (o.check && o.broadcast) refuse('--broadcast', `${o.step} is a keyless check row: it takes no --broadcast (it sends nothing)`);
  if (o.check && o.close) refuse('--close', `${o.step} is a keyless check row: its log records no transaction and takes no footer`);
  // --close reads no key and sends nothing
  if (o.close && (o.key !== null || o.broadcast)) refuse('arguments', '--close takes neither --key nor --broadcast: it reads no key and starts no forge');
  if (o.key === null && !o.close && !o.check) refuse('--key', '--key NAME is required (no default)');
  return o;
}

/** The table's row of that id: a check row for an id opening with check-, a keyed row otherwise. A row carrying a field
 *  run-step does not implement is not wired. The id printed is the table's, never the caller's. */
function rowOf(table, id) {
  const check = id.startsWith(CHECK_PREFIX);
  const row = (check ? table.CHECKS : table.ROWS).find((r) => r.id === id);
  if (!row) refuse('step', 'unknown step: no row of test-layerzero/run-step-table.mjs has that id');
  const unknown = Object.keys(row).filter((k) => !(check ? CHECK_WIRED : WIRED).has(k));
  if (unknown.length) refuse('step', `row ${id} is not wired: run-step does not implement its ${unknown.join(', ')}`);
  return row;
}

/** The RPC of `chain`: set, http(s), http on loopback only. Its chain id is asked later, once every RPC passed this. */
function rpcOf(chain) {
  const name = `PC_RPC_${chain}`;
  const url = need(name);
  // forge 1.8.5 takes FOUNDRY_ETH_RPC_URL as written (measured), and test-layerzero/fork/ForkBase.sol refuses a "$" in
  // the RPC all the same: so does run-step, whatever forge may do with one later
  if (url.includes('$')) refuse(name, 'holds a "$"; an RPC is given as a plain URL, never through a variable (the value is not shown)');
  let endpoint = null;
  try { endpoint = new URL(url); } catch { /* refused below */ }
  if (!endpoint || (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:')) refuse(name, 'is not an http(s) URL');
  // URL lowers the scheme, forge takes the value as written: forge refused an upper-case scheme and printed the URL
  // whole (measured through ForkBase)
  if (url.slice(0, endpoint.protocol.length) !== endpoint.protocol) {
    refuse(name, 'does not open with its scheme written in lower case (forge takes the URL as written); the value is not shown');
  }
  if (endpoint.protocol === 'http:' && !LOOPBACK.has(endpoint.hostname)) {
    refuse(name, `${endpoint.host} is reached over http; http is accepted on 127.0.0.1, ::1 and localhost only, https otherwise`);
  }
  return url;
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

/** The solc SOLC_VERSION forge runs, where svm (forge's installer) puts it under HOME: $HOME/.svm when it exists, else
 *  the platform's data folder ($HOME/Library/Application Support/svm on macOS, $HOME/.local/share/svm on Linux), then
 *  <version>/solc-<version>. Its folder is walked under rule F (cheminSur), the file is a regular file of root or this
 *  user that group and others cannot write, read through a descriptor opened without following a link, and its sha256
 *  is the one test-layerzero/solc-pin.json records for this platform (a tracked file, read once checkTree has held it to
 *  the index and HEAD; each sha256 there is the official list's). Returns its physical path: forge gets --use <it> and
 *  --offline, so it runs that file and downloads nothing. Refused (solc) naming the version and the platform, a path
 *  under HOME shown from ~ only. */
function checkSolc() {
  const platform = `${process.platform}-${process.arch}`;
  const home = homedir();
  let real = home;
  try { real = realpathSync.native(home); } catch { /* the form given only */ }
  const hide = (text) => (home.length > 1 ? text.split(real).join('~').split(home).join('~') : text);
  const no = (reason) => refuse('solc', `solc ${SOLC_VERSION} for ${platform}: ${hide(reason)}`);
  let record = null;
  try { record = JSON.parse(readFileSync(join(TREE, SOLC_PIN), 'utf8')); } catch { no(`${SOLC_PIN} is absent or is not JSON`); }
  const pinned = record?.solc?.[platform];
  if (pinned === null || typeof pinned !== 'object') no(`${SOLC_PIN} records no solc for this platform`);
  if (pinned.version !== SOLC_VERSION) no(`${SOLC_PIN} records another version for this platform`);
  if (!/^[0-9a-f]{64}$/.test(pinned.sha256 ?? '')) no(`${SOLC_PIN} records no sha256 of 64 hex digits for this platform`);
  const data = { darwin: ['Library', 'Application Support', 'svm'], linux: ['.local', 'share', 'svm'] }[process.platform];
  const svm = present(join(home, '.svm')) ? join(home, '.svm') : data && join(home, ...data);
  if (!svm) no('no svm folder is known on this platform');
  let file;
  try { file = fichierSur(join(svm, SOLC_VERSION, `solc-${SOLC_VERSION}`)); } catch (e) { no(e.message); }
  let s;
  try { s = lstatSync(file); } catch { no(`${file} is absent: forge installs it (svm), its sha256 then checked here`); }
  if (!s.isFile()) no(`${file} is not a regular file`);
  if (uid !== null && s.uid !== 0 && s.uid !== uid) no(`${file} belongs to another user`);
  if (s.mode & 0o022) no(`${file} is writable by group or others`);
  let fd;
  try { fd = openSync(file, fsc.O_RDONLY | fsc.O_NOFOLLOW | fsc.O_NONBLOCK); } catch { no(`${file} cannot be read`); }
  const hash = createHash('sha256');
  try {
    if (!fstatSync(fd).isFile()) no(`${file} is not a regular file`);
    const buffer = Buffer.alloc(1 << 20);
    for (let n; (n = readSync(fd, buffer, 0, buffer.length, null)) > 0;) hash.update(buffer.subarray(0, n));
  } catch (e) { if (e instanceof Refusal) throw e; no(`${file} cannot be read`); } finally { closeSync(fd); }
  if (hash.digest('hex') !== pinned.sha256) no(`${file} does not have the sha256 ${SOLC_PIN} records`);
  return file;
}

/** A program, forge or git, found once: the first absolute PATH folder holding an executable file of that name (a
 *  relative entry is never read). Its folder is walked under rule F, a link is followed from an accepted folder only (in
 *  a sticky folder of root, only a link of root or this user), at most 8 times, and the file is a regular file of root
 *  or this user that no one else may write. Returns its physical path: for forge the one both runs use and the header
 *  records, for git the one every git call of run-step runs. Refused under the program's name. */
function resolveProgram(name) {
  const found = (process.env.PATH ?? '').split(delimiter).filter((d) => isAbsolute(d)).map((d) => join(d, name))
    .find((p) => { try { accessSync(p, fsc.X_OK); return statSync(p).isFile(); } catch { return false; } });
  if (!found) refuse(name, `no executable ${name} in the absolute folders of PATH`);
  let path = found;
  for (let links = 0; ; links++) {
    let physical;
    try { physical = fichierSur(path); } catch (e) { refuse(name, e.message); }
    let s;
    try { s = lstatSync(physical); } catch { refuse(name, `${physical} cannot be read`); }
    if (s.isSymbolicLink()) {
      if (links >= LINKS_MAX) refuse(name, `more than ${LINKS_MAX} links on the way to ${found}`);
      if ((lstatSync(dirname(physical)).mode & 0o022) && uid !== null && s.uid !== 0 && s.uid !== uid) {
        refuse(name, `${physical} is a link of another user in a folder others may write`);
      }
      const target = readlinkSync(physical);
      // never join(): it would clean a `..` up lexically, and the walk takes it as the kernel does
      path = isAbsolute(target) ? target : `${dirname(physical)}${sep}${target}`;
      continue;
    }
    if (!s.isFile()) refuse(name, `${physical} is not a regular file`);
    if (uid !== null && s.uid !== 0 && s.uid !== uid) refuse(name, `${physical} belongs to another user`);
    if (s.mode & 0o022) refuse(name, `${physical} is writable by group or others`);
    return physical;
  }
}

// git, at the physical path resolveProgram found under rule F before the first git call
let GIT = null;

/** git, found once under rule F, and the PATH of every child run-step starts (git itself, fetch-corridor-deps --check,
 *  scripts/with-key.mjs and through it key-file's git, forge): git's own folder first, then the caller's PATH unchanged.
 *  A child's own lookup of git then lands on the file checked here, whatever a folder of PATH before git's hit comes to
 *  hold after the check; no such folder is walked (the default macOS PATH names /System/Cryptexes/App/usr/bin, which
 *  lies through a folder of mode 777, before /usr/bin). Refused (git) when that lookup could miss it: the git found on
 *  PATH is a link to a file of another name (its folder holds no git, or another one), or the folder's path holds
 *  PATH's separator. */
function findGit() {
  GIT = resolveProgram('git');
  // the first entry of the children's PATH holds the checked file under the name a child looks up, and stays one entry
  if (basename(GIT) !== 'git') {
    refuse('git', 'the git found on PATH is a link to a file not named git: a child\'s own lookup of git would pass its folder by and run another git');
  }
  if (dirname(GIT).includes(delimiter)) {
    refuse('git', `the folder of the git found on PATH holds "${delimiter}", PATH's separator: a child's own lookup would split it and run another git`);
  }
  GIT_ENV.PATH = `${dirname(GIT)}${delimiter}${process.env.PATH}`;
}

function git(args, cwd = TREE) {
  const r = spawnSync(GIT, [...GIT_FLAGS, ...args], { cwd, encoding: 'utf8', env: GIT_ENV });
  return r.status === 0 ? r.stdout : null;
}

/** The id git gives what lies at `abs`, read as it is on disk and without any filter: a link by its target, a file by
 *  its content, hashed as a blob with the hash `like` was made with. Throws when it cannot be read. */
function blobOnDisk(abs, like) {
  const bytes = lstatSync(abs).isSymbolicLink() ? readlinkSync(abs, { encoding: 'buffer' }) : readFileSync(abs);
  return createHash(like.length === 64 ? 'sha256' : 'sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** The objects `ids` of the repository at `cwd` as its store holds them (git cat-file --batch: no replace ref, no lazy
 *  fetch, and no hashing by git): a Map from id to { type, content }, an id the store lacks left out. null when git
 *  fails or prints what cannot be read. */
function gitObjects(cwd, ids) {
  const r = spawnSync(GIT, [...GIT_FLAGS, 'cat-file', '--batch'],
    { cwd, env: GIT_ENV, input: `${ids.join('\n')}\n`, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout) return null;
  const out = r.stdout;
  const objects = new Map();
  for (let o = 0; o < out.length;) {
    const nl = out.indexOf(10, o);
    if (nl < 0) return null;
    const [id, type, size, ...rest] = out.toString('latin1', o, nl).split(' ');
    o = nl + 1;
    if (size === undefined) continue; // "<id> missing" (or ambiguous): not in the store
    if (rest.length || !/^\d+$/.test(size) || o + Number(size) > out.length) return null;
    objects.set(id, { type, content: out.subarray(o, o + Number(size)) });
    o += Number(size) + 1;
  }
  return objects;
}

/** The files of `commit` in the repository at `cwd`, read by run-step from the store and never through git's reading of
 *  them: the commit and every tree under it are hashed (type, size, content) against their id, so an object that does
 *  not hash to it (a forged loose object, a substituted pack entry) is refused, and the trees are then read here.
 *  Returns a Map from each path to { mode, id }, mode 100644, 100755, 120000 or 160000 (a gitlink, not read through), as
 *  `git ls-tree -r --full-tree` lists them. `where` opens a refusal ('' at the top, '<path>: ' in a checkout of lib/),
 *  `what` names the commit. */
function filesOf(cwd, commit, where, what) {
  const hashed = (type, content) => createHash(commit.length === 64 ? 'sha256' : 'sha1')
    .update(`${type} ${content.length}\0`).update(content).digest('hex');
  const read = (ids) => {
    const objects = gitObjects(cwd, [...new Set(ids)]);
    if (objects === null) refuse('tree', `${where}git cat-file failed on the objects of ${what}`);
    return objects;
  };
  const c = read([commit]).get(commit);
  if (!c) refuse('tree', `${where}${what} (${commit.slice(0, 12)}) is missing from its object store`);
  if (c.type !== 'commit' || hashed('commit', c.content) !== commit) {
    refuse('tree', `${where}${what} (${commit.slice(0, 12)}) does not hash to its id: a forged or substituted object`);
  }
  const root = /^tree ([0-9a-f]+)\n/.exec(c.content.toString('latin1'))?.[1];
  if (root?.length !== commit.length) refuse('tree', `${where}${what} (${commit.slice(0, 12)}) names no tree`);
  const raw = commit.length / 2;
  const files = new Map();
  for (let level = [[root, '']]; level.length;) {
    const objects = read(level.map(([id]) => id));
    const next = [];
    for (const [id, folder] of level) {
      const at = folder ? `${folder}/` : 'its top folder';
      const t = objects.get(id);
      if (!t) refuse('tree', `${where}${at}: the tree of ${what} there (${id.slice(0, 12)}) is missing from its object store`);
      if (t.type !== 'tree' || hashed('tree', t.content) !== id) {
        refuse('tree', `${where}${at}: the tree of ${what} there (${id.slice(0, 12)}) does not hash to its id: a forged or substituted object`);
      }
      const b = t.content;
      for (let o = 0; o < b.length;) {
        const space = b.indexOf(0x20, o);
        const nul = space < 0 ? -1 : b.indexOf(0, space + 1);
        const octal = space < 0 ? '' : b.toString('latin1', o, space);
        const name = nul < 0 ? '' : b.toString('utf8', space + 1, nul);
        if (nul < 0 || nul + 1 + raw > b.length || !/^[0-7]{5,6}$/.test(octal) || !name || name === '.' || name === '..' || name.includes('/')) {
          refuse('tree', `${where}${at}: the tree of ${what} there (${id.slice(0, 12)}) holds an entry that cannot be read`);
        }
        const p = folder ? `${folder}/${name}` : name;
        const oid = b.toString('hex', nul + 1, nul + 1 + raw);
        o = nul + 1 + raw;
        const type = parseInt(octal, 8) & 0o170000;
        if (type === 0o040000) { next.push([oid, p]); continue; }
        // the mode git gives an entry when it reads it (an old tree may record a file as 100664)
        const mode = { [0o100000]: parseInt(octal, 8) & 0o100 ? '100755' : '100644', [0o120000]: '120000', [0o160000]: '160000' }[type];
        if (!mode || files.has(p)) refuse('tree', `${where}${p}: ${what} records an entry there that cannot be read`);
        files.set(p, { mode, id: oid });
      }
    }
    level = next;
  }
  return files;
}

/** Everything inside the git folder `root` (its physical path, which cheminSur has accepted), with lstat and without
 *  following a link, under the owner and mode rules of scripts/with-key.mjs's package walk: every folder and file
 *  belongs to root or the user and is writable by neither group nor others (git reads config, config.worktree, info/,
 *  hooks/, index, HEAD, refs/, packed-refs, commondir, gitdir, objects/ and modules/, down to a nested submodule's git
 *  folder, whatever their mode). The folders of the other worktrees under `root`/worktrees/ are not walked (git does not
 *  read them for this tree; a linked worktree's own is a git folder of its own, walked as such), so no link is accepted
 *  either: one that stays inside `root` could still lead through a folder left unwalked, and git makes none there.
 *  Throws an Error that opens with the entry's path. */
function insideGitFolder(root) {
  const folders = [root];
  while (folders.length) {
    const folder = folders.pop();
    let names;
    try { names = readdirSync(folder); } catch { throw new Error(`${folder} cannot be listed`); }
    for (const name of names) {
      const p = join(folder, name);
      let s;
      try { s = lstatSync(p); } catch { throw new Error(`${p} cannot be read`); }
      if (s.isSymbolicLink()) throw new Error(`${p} is a link; git would follow it out of what run-step walks`);
      if (!s.isDirectory() && !s.isFile()) throw new Error(`${p} is neither a folder nor a file`);
      if (uid !== null && s.uid !== 0 && s.uid !== uid) throw new Error(`${p} belongs to another user`);
      if (s.mode & 0o022) throw new Error(`${p} is writable by group or others`);
      if (s.isDirectory() && !(folder === root && name === 'worktrees')) folders.push(p);
    }
  }
}

/** The path a .git file or a commondir file names, read as git reads it: its bytes, a trailing run of CR and LF
 *  stripped and nothing else (a trailing space stays, and names another folder). Bytes that are not UTF-8 are refused:
 *  read as text they would name another path than the one git opens. `file` is read once it has passed the rule. */
function namedPath(file, reads) {
  let bytes;
  try { bytes = readFileSync(file); } catch { refuse('tree', `${file} cannot be read${reads}`); }
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 0x0a || bytes[end - 1] === 0x0d)) end--;
  bytes = bytes.subarray(0, end);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) refuse('tree', `${file} names a path that is not UTF-8${reads}`);
  return text;
}

/** The git folders git reads for the work tree `dir`, found without git: `dir`/.git when it is a folder, or the folder a
 *  .git file names (`gitdir: <path>`, a relative path read from `dir`), and the common git folder that one's commondir
 *  file names (a linked worktree's); a .git file is held to the owner and mode rule before it is read (a regular file of
 *  root or this user that group and others cannot write), and it and commondir are read as git reads them (namedPath).
 *  Each folder is walked under rule F, its path and everything inside it (insideGitFolder), before git runs in `dir`: git
 *  runs the filters, hooks and commands a git folder's config and info/attributes name. None may hold an
 *  objects/info/alternates file (git would read objects from a store run-step neither walks nor names), nor a config or
 *  config.worktree with an include or includeIf section, whatever its case (git would read a file no walk covers). `rel`
 *  names the checkout ('' for the tree); a refusal opens with the path at fault, absolute for a git folder, so that the
 *  cut of a refusal line never hides it. Returns how many folders it found (0: no .git in `dir`). */
function checkGitFolders(dir, rel) {
  const dotGit = join(dir, '.git');
  const reads = ` (a git folder git reads for ${rel || 'the tree'}, or the way to it)`;
  let s;
  try { s = lstatSync(dotGit); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return 0;
    refuse('tree', `${dotGit} cannot be read`);
  }
  let gitDir = dotGit;
  if (s.isFile()) {
    if (uid !== null && s.uid !== 0 && s.uid !== uid) refuse('tree', `${dotGit} belongs to another user${reads}`);
    if (s.mode & 0o022) refuse('tree', `${dotGit} is writable by group or others${reads}`);
    const named = namedPath(dotGit, reads);
    if (!/^gitdir: ./.test(named)) refuse('tree', `${dotGit} is a file that names no git folder`);
    const path = named.slice('gitdir: '.length);
    // never join(): it would clean a `..` up lexically, and the walk takes it as the kernel does
    gitDir = isAbsolute(path) ? path : `${dir}${sep}${path}`;
  }
  const walked = (p) => {
    try { const g = cheminSur(p); insideGitFolder(g); return g; } catch (e) { return refuse('tree', `${e.message}${reads}`); }
  };
  const folders = [walked(gitDir)];
  const commondir = join(folders[0], 'commondir');
  const common = present(commondir) ? namedPath(commondir, reads) : '';
  if (common) folders.push(walked(isAbsolute(common) ? common : `${folders[0]}${sep}${common}`));
  for (const g of folders) {
    const alternates = join(g, 'objects', 'info', 'alternates');
    if (present(alternates)) refuse('tree', `${alternates} exists: git would read objects from another store, which run-step does not walk`);
    for (const name of ['config', 'config.worktree']) {
      const config = join(g, name);
      if (!present(config)) continue;
      let text;
      try { text = readFileSync(config, 'latin1'); } catch { refuse('tree', `${config} cannot be read${reads}`); }
      // a section header [include] or [includeIf "<condition>"] (git reads section names in any case; the old form
      // [includeIf.<condition>] too)
      const m = /\[\s*(include(if)?)(?![A-Za-z0-9-])/i.exec(text);
      if (m) refuse('tree', `${config} holds an ${m[2] ? 'includeIf' : 'include'} section: git would read a file no walk covers`);
    }
  }
  return folders.length;
}

/** The dependencies scripts/corridor-deps.json names, read from the tree (a tracked file, held to the index and to HEAD
 *  by checkTree): each with its destination, one folder directly under lib/, and a git dependency with its full commit.
 *  Refused, naming the file, when it cannot be read so. */
function readDependencies() {
  let deps;
  try { deps = JSON.parse(readFileSync(join(TREE, PINS), 'utf8')).dependencies; } catch { refuse('tree', `${PINS} cannot be read as JSON`); }
  if (!Array.isArray(deps)) refuse('tree', `${PINS}: its dependencies are not a list`);
  for (const d of deps) {
    if (typeof d?.dest !== 'string' || !/^lib\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(d.dest)) refuse('tree', `${PINS}: a dependency's dest is not one folder directly under lib/`);
    if (d.kind === 'git' && !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(d.commit ?? '')) refuse('tree', `${PINS}: the git dependency ${d.dest} names no full commit`);
  }
  return deps;
}

/** A git checkout under lib/ that forge compiles through, at `rel`: a submodule (a gitlink of the tree's index, at the
 *  commit HEAD records; git status at the top reads its HEAD and starts no git in it) or a git dependency of
 *  scripts/corridor-deps.json (at the commit it pins, which nothing but this vouches for). Its folder's path is safe
 *  (cheminSur) and every folder inside it belongs to root or this user and is writable by neither group nor others; it
 *  is the top of a git work tree of its own (checked out, its git folder naming no other work tree), at that commit, no
 *  entry of its index flagged; and the folder holds that commit and nothing else, read from the disk and never through
 *  the checkout's index, filters or ignore rules: each file of the commit (its commit and trees hashed against their
 *  ids, filesOf) with its bytes, a nested gitlink as an empty folder (it is not checked out), its own .git, no other
 *  entry. `what` names the kind, `recorded` the commit. */
function checkCheckout(rel, commit, what, recorded) {
  const dir = join(TREE, rel);
  // the checkout's folder, walked from / (its git folder may be named by an absolute path that never crosses it), and,
  // below, every folder inside it: an account that could write one would write there after this check
  try { cheminSur(dir); } catch (e) { refuse('tree', `${e.message} (the folder of the ${what} ${rel})`); }
  const top = git(['rev-parse', '--show-toplevel'], dir);
  let real = null;
  try { real = top && realpathSync.native(top.replace(/\n$/, '')); } catch { /* refused below */ }
  if (real !== dir) refuse('tree', `${rel} is a ${what} that is not checked out: its folder is not the top of a git work tree of its own`);
  if (git(['rev-parse', 'HEAD'], dir)?.trim() !== commit) refuse('tree', `${rel} is not at ${recorded} (${commit.slice(0, 12)})`);
  const flagged = git(['ls-files', '-v', '-z'], dir);
  if (flagged === null) refuse('tree', `${rel}: git ls-files failed in the ${what}`);
  for (const entry of flagged.split('\0').filter(Boolean)) {
    if (entry[0] !== 'H') refuse('tree', `${rel}: ${entry.slice(2)} is flagged ${entry[0] === 'M' ? 'unmerged' : 'skip-worktree or assume-unchanged'} in the ${what}'s own index: git status would not show its edits`);
  }
  const files = new Map(), nested = new Set(), folders = new Set();
  for (const [p, { mode, id }] of filesOf(dir, commit, `${rel}: `, recorded)) {
    if (mode === '160000') nested.add(p); else files.set(p, { link: mode === '120000', id });
    for (let d = dirname(p); d !== '.'; d = dirname(d)) folders.add(d);
  }
  // the bytes forge would compile, against the recorded commit's (a link where it records a file is never its bytes);
  // a file of root or this user that group and others cannot write, as the folders below are (a link has no mode of its
  // own): an account that could write it would write there after this check
  for (const [p, { link, id }] of files) {
    let same, s;
    try {
      s = lstatSync(join(dir, p));
      same = (link ? s.isSymbolicLink() : s.isFile()) && blobOnDisk(join(dir, p), id) === id;
    } catch { refuse('tree', `${rel}: ${p}, a file of ${recorded}, cannot be read`); }
    if (!same) refuse('tree', `${rel}: ${p} differs by its bytes from ${recorded}, which git status does not show`);
    if (uid !== null && s.uid !== 0 && s.uid !== uid) refuse('tree', `${rel}: ${p} belongs to another user (a file of the ${what})`);
    if (!link && (s.mode & 0o022)) refuse('tree', `${rel}: ${p} is writable by group or others (a file of the ${what})`);
  }
  // nothing else in the folder: forge reads a remappings.txt there, and any source a remapping or an import names. Each
  // folder listed, a nested gitlink's included, belongs to root or this user and is writable by neither group nor others
  const entriesOf = (p) => {
    let s;
    try { s = lstatSync(join(dir, p)); } catch { return refuse('tree', `${rel}: ${p} cannot be read`); }
    if (!s.isDirectory()) return null;
    if (uid !== null && s.uid !== 0 && s.uid !== uid) refuse('tree', `${join(dir, p)} belongs to another user (a folder of the ${what} ${rel})`);
    if (s.mode & 0o022) refuse('tree', `${join(dir, p)} is writable by group or others (a folder of the ${what} ${rel})`);
    try { return readdirSync(join(dir, p)); } catch { return refuse('tree', `${rel}: ${p} cannot be read`); }
  };
  const pending = [['', entriesOf('') ?? []]];
  while (pending.length) {
    const [folder, names] = pending.pop();
    for (const name of names) {
      const p = folder ? `${folder}/${name}` : name;
      if (p === '.git' || files.has(p)) continue;
      const inside = entriesOf(p); // null: not a folder
      if (nested.has(p)) {
        if (inside === null || inside.length) refuse('tree', `${rel}: its nested gitlink ${p} ${inside ? `holds ${p}/${inside[0]}` : 'is not a folder'}; a nested submodule is not checked out, its folder stays empty`);
      } else if (inside !== null && folders.has(p)) pending.push([p, inside]);
      else refuse('tree', `${rel}: ${p}${inside === null ? '' : '/'} is not in ${recorded}; nothing untracked may lie inside a ${what}, whatever rule ignores it`);
    }
  }
}

/** The tree: this runner at the top of its git tree, every git folder git reads walked before git runs there, the
 *  public origin, no tracked file hidden from git status, nothing changed but the four recorded files (on disk against
 *  the index, the index against HEAD's commit and trees as run-step reads them), each submodule as HEAD records it and
 *  each git dependency as scripts/corridor-deps.json pins it (checkCheckout), and no remappings.txt at the top or entry
 *  directly under lib/ that git does not track (a named dependency's folder excepted). Returns HEAD. */
function checkTree() {
  // the git folders found without git, walked with everything inside them before the first git call: the tree's own
  // and its common one (modules/ included: a submodule's git folder lies there), then each git dependency's
  // (scripts/corridor-deps.json names their folders); each submodule's once the index names it, below
  if (!checkGitFolders(TREE, '')) refuse('tree', 'run-step.mjs is not at the top of its git tree');
  const deps = readDependencies();
  const gitDeps = deps.filter((d) => d.kind === 'git');
  for (const d of gitDeps) checkGitFolders(join(TREE, d.dest), d.dest);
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
  // the index: its entries, and the submodules it names, whose git folders are walked before git runs in them
  const index = git(['ls-files', '-s', '-z']);
  if (index === null) refuse('tree', 'git ls-files -s failed');
  const staged = new Map();
  for (const entry of index.split('\0').filter(Boolean)) {
    const m = /^([0-7]{6}) ([0-9a-f]{40}|[0-9a-f]{64}) \d\t(.+)$/s.exec(entry);
    if (!m) refuse('tree', 'git ls-files -s printed an entry it cannot read');
    staged.set(m[3], { mode: m[1], id: m[2] });
  }
  const gitlinks = [...staged].filter(([, { mode }]) => mode === '160000').map(([p, { id }]) => [p, id]);
  for (const [sub] of gitlinks) checkGitFolders(join(TREE, sub), sub);
  // each submodule checked out at the commit the index records, its files and folders as that commit holds them, its
  // nested gitlink folders empty, every folder of it held to the owner and mode rule (the index against HEAD, gitlinks
  // included, is compared below)
  for (const [sub, commit] of gitlinks) checkCheckout(sub, commit, 'submodule', 'the commit the tree records for it');
  // --ignore-submodules=dirty, whatever the configuration says: git status starts no git in a submodule, which would
  // start one in each populated nested gitlink, through a .git file written there after the checks above, and run the
  // filters or fsmonitor that git folder names; a submodule whose HEAD moved past its gitlink is still listed, and what
  // lies in a submodule's folder is checkCheckout's
  const status = git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=dirty']);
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
  for (const [p, { mode, id: blob }] of staged) {
    if (mode === '160000' || MAY_DIFFER.has(p)) continue; // a submodule: checked above, on its own
    let id;
    try { id = blobOnDisk(join(TREE, p), blob); } catch { refuse('tree', `${p} is tracked and cannot be read`); }
    if (id !== blob) refuse('tree', `${p} differs from the index by its bytes, which git status does not show (a clean filter)`);
  }
  // the index against HEAD, compared here: git status trusts the index's cache-tree, which can name HEAD's tree ids over
  // a staged change. HEAD's files are read from its commit and trees, each hashed against its id (filesOf).
  const head = git(['rev-parse', 'HEAD'])?.trim();
  if (!/^[0-9a-f]{40}$/.test(head ?? '')) refuse('tree', 'HEAD cannot be read');
  const atHead = filesOf(TREE, head, '', "HEAD's commit");
  for (const p of new Set([...atHead.keys(), ...staged.keys()])) {
    if (MAY_DIFFER.has(p)) continue;
    const [s, h] = [staged.get(p), atHead.get(p)];
    if (s && h && s.mode === h.mode && s.id === h.id) continue;
    refuse('tree', `${p} ${!h ? 'is in the index and not in HEAD' : !s ? 'is in HEAD and not in the index' : 'differs in the index from HEAD by its mode or id'}, which git status does not show (it trusts the index's cache-tree)`);
  }
  // forge maps every folder of lib/ (libs = ["lib"]: lib/<name> becomes <name>/=lib/<name>/src/) and reads a
  // remappings.txt there: an entry directly under lib/ is tracked (the submodules), or the destination of a
  // dependency that scripts/corridor-deps.json names (a tracked file, held to the index and HEAD just above)
  const named = deps.map((d) => d.dest);
  let inLib = [];
  try { inLib = readdirSync(join(TREE, 'lib')); } catch (e) {
    // no lib folder: nothing forge would map; one that cannot be listed could hold anything
    if (e.code !== 'ENOENT') refuse('tree', `lib/ cannot be listed (${e.code}): forge would map folders there that run-step cannot see`);
  }
  for (const name of inLib) {
    const p = `lib/${name}`;
    if (!named.includes(p) && !trackedPaths.some((t) => t === p || t.startsWith(`${p}/`))) {
      refuse('tree', `${p} is untracked and scripts/corridor-deps.json names no dependency there; no other entry may lie directly under lib/, whatever rule ignores it`);
    }
  }
  // each git dependency, held as a submodule is: fetch-corridor-deps --check reads it through its own index, filters
  // and configuration
  for (const d of gitDeps) checkCheckout(d.dest, d.commit, 'git dependency', `the commit ${PINS} pins for it`);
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

// in git's allowlisted environment: each git call the check makes in a dependency gets GIT_NO_LAZY_FETCH=1 and no
// variable of the caller but PATH and HOME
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

/** A recorded file parsed from the bytes readRecorded read. */
function parsed(recorded, rel) {
  try { return JSON.parse(recorded.get(rel).toString('utf8')); } catch { return refuse(rel === PIN ? 'pin' : 'recorded', `${rel} is not JSON`); }
}

/** The pin file, from the bytes readRecorded read: the successor of what the row creates still null (C1) and
 *  source_commit. */
function readPin(row, broadcast, recorded) {
  const pin = parsed(recorded, PIN);
  const chain = String(row.chain);
  const pred = pin?.predecessor?.[chain], succ = pin?.successor?.[chain];
  if (typeof pred !== 'object' || pred === null || typeof succ !== 'object' || succ === null) refuse('pin', `no predecessor or successor for chain ${chain}`);
  if (row.creates) {
    if (!Object.hasOwn(succ, row.creates)) refuse('pin', `no successor entry ${row.creates} on chain ${chain}`);
    if (succ[row.creates] !== null) refuse('step', `the successor of ${row.creates} is already recorded: one CREATE per contract`);
  }
  const source = pin.source_commit;
  if (source !== null && !/^[0-9a-f]{40}$/.test(source ?? '')) refuse('pin', 'source_commit is neither null nor a full commit');
  if (broadcast && source === null) refuse('pin', 'source_commit is null: the source is sealed before any broadcast');
  return { json: pin, source };
}

/** C2 and C3, for a row that creates a contract, before any key. C2: no broadcast log of the row in the log folder may
 *  have sent a transaction, one whose footer (the line carrying its header's token and nonce_after) does not show
 *  nonce_after equal to its header's nonce: no footer, nonce_after unknown or above. Such a CREATE is recorded by
 *  update-tracker-set before anything else runs, a log without its footer once `run-step <step> --close` has appended
 *  it (the refusal names that command). C3: an earlier row writing the same forge broadcast file
 *  (broadcast/<script>/<chain>/<function>-latest.json, which update-tracker-set reads) has its successor recorded. */
function checkCreate(table, row, pin, logs) {
  for (const earlier of table.ROWS.filter((r) => r.creates && r.number < row.number)) {
    if (earlier.chain !== row.chain || earlier.script !== row.script || earlier.sig !== row.sig) continue;
    // recorded: an address, nothing else (a missing key, a word or a number is not a record)
    const made = pin.successor?.[String(row.chain)]?.[earlier.creates];
    if (typeof made !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(made)) {
      refuse('create', `${earlier.id} and ${row.id} write one forge broadcast file on chain ${row.chain}: record ${earlier.creates} (${earlier.id}) first, as an address`);
    }
  }
  if (!logs.exists) return;
  const suffix = `-${row.id}-${row.chain}-broadcast.log`;
  for (const name of readdirSync(logs.path).filter((n) => n.endsWith(suffix) && UTC.test(n.slice(0, -suffix.length))).sort()) {
    let lines = [];
    try {
      if (!lstatSync(join(logs.path, name)).isFile()) throw new Error('not a file');
      lines = readFileSync(join(logs.path, name), 'utf8').split('\n').map((l) => l.trimEnd()).filter(Boolean);
    } catch { refuse('create', `${name} cannot be read: it may have sent a transaction; record it with update-tracker-set first`); }
    const h = fields(lines[0]), f = fields(lines.at(-1));
    const header = h && /^[0-9a-f]{32}$/.test(h.token ?? '') && /^\d+$/.test(h.nonce ?? '');
    const footer = header && f && f.token === h.token && 'nonce_after' in f;
    // update-tracker-set refuses a log without its footer, which --close appends (no key) once the chain allows
    if (header && !footer) refuse('create', `${name} has no footer: run-step ${row.id} --close, then record it with update-tracker-set first`);
    if (!footer || f.nonce_after !== h.nonce) {
      refuse('create', `${name} may have sent a transaction: record it with update-tracker-set first`);
    }
  }
}

/** discovery.json under rule F-D: <PC_STEP_LOG_DIR>/discovery.json and no other path, in the log folder checkLogFolder
 *  walked and held to this user and mode 700; its last component never a link (lstat, then O_NOFOLLOW, and O_NONBLOCK
 *  so a FIFO never waits); on the open descriptor a regular file of this user, mode 600, at most 1 MiB, parsed from the
 *  bytes read there. Returns { json, bytes }. */
function readDiscovery(logs) {
  const name = 'discovery.json';
  if (!logs.exists) refuse('discovery', `${name} is absent: the log folder does not exist (redeploy-parity --discover writes it there)`);
  const p = join(logs.path, name);
  let s;
  try { s = lstatSync(p); } catch (e) {
    refuse('discovery', e.code === 'ENOENT' ? `${name} is absent from the log folder (redeploy-parity --discover writes it)` : `${name} cannot be read`);
  }
  if (s.isSymbolicLink()) refuse('discovery', `${name} is a link`);
  if (!s.isFile()) refuse('discovery', `${name} is not a regular file`);
  let fd;
  try { fd = openSync(p, fsc.O_RDONLY | fsc.O_NOFOLLOW | fsc.O_NONBLOCK); } catch { refuse('discovery', `${name} cannot be opened`); }
  let bytes;
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) refuse('discovery', `${name} is not a regular file`);
    if (uid !== null && st.uid !== uid) refuse('discovery', `${name} is not this user's`);
    if ((st.mode & 0o777) !== 0o600) refuse('discovery', `${name} must have mode 600`);
    if (st.size > DISCOVERY_MAX) refuse('discovery', `${name} is larger than 1 MiB`);
    const buffer = Buffer.alloc(DISCOVERY_MAX + 1);
    let n = 0;
    for (let r = 1; r > 0 && n < buffer.length; n += r) r = readSync(fd, buffer, n, buffer.length - n, null);
    if (n > DISCOVERY_MAX) refuse('discovery', `${name} is larger than 1 MiB`);
    bytes = buffer.subarray(0, n);
  } finally { closeSync(fd); }
  let json;
  try { json = JSON.parse(bytes.toString('utf8')); } catch { refuse('discovery', `${name} is not JSON`); }
  return { json, bytes };
}

/** The private tracker's generations entries of the pin's generation, as update-tracker-set writes them: each one of a
 *  creating row of its chain, its replaced the pin's predecessor of that row's contract under its successor's one key;
 *  no successor address in two entries, no nonce of one signer on one chain in two entries. */
function checkGenerations(table, pin, tracker) {
  const isObject = (v) => v !== null && typeof v === 'object';
  const entries = (Array.isArray(tracker?.generations) ? tracker.generations : []).filter((g) => isObject(g) && g.generation === pin.generation);
  const successors = new Map(), nonces = new Map();
  for (const g of entries) {
    const row = table.ROWS.find((r) => r.creates && r.id === g.step && r.chain === g.chainId);
    if (!row) refuse('successor', `a generations entry of ${pin.generation} in the private tracker is of no creating row of its chain`);
    const keys = isObject(g.successor) ? Object.keys(g.successor) : [];
    const was = isObject(g.replaced) ? Object.keys(g.replaced) : [];
    const old = pin.predecessor?.[String(row.chain)]?.[row.creates];
    if (keys.length !== 1 || was.length !== 1 || was[0] !== keys[0] || typeof old !== 'string' || typeof g.replaced[was[0]] !== 'string'
      || g.replaced[was[0]].toLowerCase() !== old.toLowerCase()) {
      refuse('successor', `the generations entry of row ${row.id}: its replaced is not the pin's predecessor ${row.creates} under its successor's key`);
    }
    const made = String(g.successor[keys[0]]).toLowerCase();
    if (successors.has(made)) refuse('successor', `the generations entries of rows ${successors.get(made)} and ${row.id} record one successor address`);
    successors.set(made, row.id);
    for (const t of Array.isArray(g.txs) ? g.txs : []) {
      const key = `${g.chainId} ${String(g.signer).toLowerCase()} ${t?.nonce}`;
      if (nonces.has(key) && nonces.get(key) !== row.id) {
        refuse('successor', `the generations entries of rows ${nonces.get(key)} and ${row.id} claim one nonce of one signer on chain ${g.chainId}`);
      }
      nonces.set(key, row.id);
    }
  }
}

/** A check row's signer, which no key gives: the one signer the private tracker's generations entries of the pin's
 *  generation record (P2 and P3 are proved for it), null when there is no such entry. Refused (successor) when an entry
 *  records no signer address, or when they record more than one. */
function recordedSigner(pin, tracker) {
  const entries = (Array.isArray(tracker?.generations) ? tracker.generations : [])
    .filter((g) => g !== null && typeof g === 'object' && g.generation === pin.generation);
  const signers = new Set(entries.map((g) => (typeof g.signer === 'string' && /^0x[0-9a-fA-F]{40}$/.test(g.signer) ? g.signer.toLowerCase() : '')));
  if (signers.has('')) refuse('successor', `a generations entry of ${pin.generation} in the private tracker records no signer address`);
  if (signers.size > 1) {
    refuse('successor', `the generations entries of ${pin.generation} in the private tracker record ${signers.size} signers: a check row proves its successors for one signer`);
  }
  return signers.size ? getAddress([...signers][0]) : null;
}

/** A check row that reads a new adapter back after its handover: its LOCAL_ADAPTER is a successor and it requires a
 *  contract owner (the handover rows hand each new adapter to the test Safe). */
const readsHandover = (row) => row.env.LOCAL_ADAPTER?.from === 'N' && row.env.REQUIRE_CONTRACT_OWNER?.from === 'L'
  && row.env.REQUIRE_CONTRACT_OWNER.value === 'true';

/** Every address in the four recorded files, in lower case (C4, X1). */
function addressesIn(recorded) {
  const found = new Set();
  for (const bytes of recorded.values()) for (const [a] of bytes.toString('utf8').matchAll(ADDRESS_IN_TEXT)) found.add(a.toLowerCase());
  return found;
}

/** A source of the table's row as a name, never a value: P(NAME[, chain]), N(...), T(path), R(source.getter), PEER(...),
 *  the signer, a literal. */
function described(d) {
  if (d?.from === 'P' || d?.from === 'N') return `${d.from}(${d.name}${d.chain ? `, ${d.chain}` : ''})`;
  if (d?.from === 'T') return `T(${d.path})`;
  if (d?.from === 'R') return `R(${described(d.of)}.${d.getter})`;
  if (d?.from === 'PEER') return `PEER(${described(d.of)})`;
  if (d?.from === 'SIGNER') return 'the signer';
  if (d?.from === 'L') return String(d.value);
  return 'the table\'s value';
}

/** The digest of the four recorded files, from the bytes readRecorded read: a simulation binds them. */
function filesDigest(recorded) {
  return sha256([...MAY_DIFFER].sort().map((rel) => `${rel} ${sha256(recorded.get(rel))}`).join('\n'));
}

/** The digest of what the step hands forge besides the files: its variables, the RPC of every chain the row reads by
 *  its host (URL.host: name and port; the path may carry a key, which may rotate), discovery.json's bytes when the row
 *  reads it, forge's path and argv. */
function envDigest(stepEnv, urls, discovery, forge, forgeArgs) {
  const rpc = Object.entries(urls).sort(([a], [b]) => (a < b ? -1 : 1)).map(([c, url]) => [c, hostOf(url)]);
  return sha256(JSON.stringify({ env: Object.entries(stepEnv).sort(([a], [b]) => (a < b ? -1 : 1)), rpc,
    discovery: discovery ? sha256(discovery.bytes) : null, forge, argv: forgeArgs }));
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
  if (h.env !== now.env) refuse('simulation', "the step's environment, discovery.json or an RPC host differs from the last simulation's");
  const estimates = lines.map((l) => /^Estimated amount required:\s*(\d+(?:\.\d+)?)\s*ETH$/.exec(l.trim())).filter(Boolean);
  // forge prints no estimate when the script sends nothing: a configuration rerun already done
  if (estimates.length === 0) refuse('simulation', 'the simulation sends no transaction: nothing to broadcast; read the step back');
  if (estimates.length !== 1) refuse('simulation', `${name} carries ${estimates.length} "Estimated amount required" lines, one expected`);
  return parseEther(estimates[0][1]);
}

/** The step table, imported once checkTree has held its bytes to the index and to HEAD. */
async function loadTable() {
  try { return await import(pathToFileURL(TABLE).href); } catch { return refuse('step', 'test-layerzero/run-step-table.mjs cannot be loaded'); }
}

/** The RPC of chain `c`, given as rpcOf accepts it, answers that chain id. */
async function checkChainId(c, url) {
  const said = Number(quantity(`PC_RPC_${c}`, await rpc(url, `PC_RPC_${c}`, 'eth_chainId', []), 'eth_chainId'));
  if (said !== c) refuse(`PC_RPC_${c}`, `${hostOf(url)} answers chain ${said}, the row reads chain ${c}`);
}

/** `run-step <step> --close` (see the top of this file): no key read, no forge started, one footer appended to the
 *  step's most recent log once "latest" and "pending" agree at or above its header's nonce. Returns 0. */
async function close(o) {
  const logs = checkLogFolder(need('PC_STEP_LOG_DIR'));
  walk('tree', TREE);
  findGit();
  checkTree();
  await loadFilter();
  const row = rowOf(await loadTable(), o.step);
  const chain = row.chain;
  const rpcName = `PC_RPC_${chain}`;
  const url = rpcOf(chain);
  await checkChainId(chain, url);

  // the step's most recent log on its chain, a simulation's or a broadcast's
  const named = new RegExp(`^(.+)-${row.id}-${chain}-(sim|broadcast)\\.log$`);
  const name = (logs.exists ? readdirSync(logs.path) : []).filter((n) => UTC.test(named.exec(n)?.[1] ?? '')).sort().at(-1);
  if (!name) refuse('log', `no log of step ${row.id} on chain ${chain} in the log folder`);
  const p = join(logs.path, name);
  let s;
  try { s = lstatSync(p); } catch { refuse('log', `${name} cannot be read`); }
  if (s.isSymbolicLink() || !s.isFile()) refuse('log', `${name} is not a regular file`);
  let fd;
  try { fd = openSync(p, fsc.O_RDWR | fsc.O_APPEND | fsc.O_NOFOLLOW | fsc.O_NONBLOCK); } catch { refuse('log', `${name} cannot be opened`); }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || (uid !== null && st.uid !== uid) || (st.mode & 0o777) !== 0o600) refuse('log', `${name} is not a regular file of this user with mode 600`);
    const bytes = readFileSync(fd);
    const lines = bytes.toString('utf8').split('\n').map((l) => l.trimEnd()).filter(Boolean);
    const h = fields(lines[0]);
    if (!h || h.step !== row.id || h.chain !== String(chain) || h.mode !== named.exec(name)[2] || !/^[0-9a-f]{32}$/.test(h.token ?? '')
      || !/^0x[0-9a-fA-F]{40}$/.test(h.signer ?? '') || !/^\d+$/.test(h.nonce ?? '')) {
      refuse('log', `${name} does not open with a header of this step on chain ${chain} carrying its token, signer and nonce`);
    }
    // every later RUN-STEP line is the one exit line of its run, as update-tracker-set reads a log; a footer of its run
    // means the log is closed already
    const exits = [];
    for (const l of lines.slice(1).filter((x) => x.startsWith('RUN-STEP'))) {
      const f = fields(l);
      if (f?.token === h.token && 'nonce_after' in f) refuse('log', `${name} already ends on the footer of its run`);
      const x = /^RUN-STEP exit=(\d+) token=(\S+)$/.exec(l);
      if (!x || x[2] !== h.token) refuse('log', `${name} holds a RUN-STEP line that is not the exit line of its run`);
      exits.push(x[1]);
    }
    if (exits.length !== 1) refuse('log', `${name} holds ${exits.length} exit lines of its run, one expected (no exit line: run-step stopped while forge ran)`);

    const latest = quantity('nonce', await rpc(url, rpcName, 'eth_getTransactionCount', [h.signer, 'latest']), 'the latest nonce');
    const pending = quantity('nonce', await rpc(url, rpcName, 'eth_getTransactionCount', [h.signer, 'pending']), 'the pending nonce');
    if (pending !== latest) refuse('nonce', `the pending nonce ${pending} differs from the latest ${latest}: a transaction of the signer is in flight`);
    if (latest < BigInt(h.nonce)) refuse('nonce', `the latest nonce ${latest} is below the nonce ${h.nonce} of the log's header`);
    const block = quantity(rpcName, await rpc(url, rpcName, 'eth_blockNumber', []), 'eth_blockNumber');
    if (fstatSync(fd).size !== bytes.length) refuse('log', `${name} changed while the chain was read`);
    const footer = `RUN-STEP exit=${exits[0]} nonce_after=${latest} block_after=${block} token=${h.token}`;
    writeSync(fd, `${bytes.length && bytes[bytes.length - 1] !== 0x0a ? '\n' : ''}${footer}\n`);
    process.stdout.write(`run-step: closed ${name}\n${footer}\n`);
  } finally { closeSync(fd); }
  return 0;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.close) return close(o);
  const mode = o.check ? 'check' : o.broadcast ? 'broadcast' : 'sim';

  // 1. rule F, before any key is read (a check row reads none: ENV_FILE is neither needed nor read)
  const envFileGiven = o.check ? null : need('ENV_FILE');
  const logGiven = need('PC_STEP_LOG_DIR');
  const tmp = walk('TMPDIR', tmpdir());
  const keyFile = o.check ? null : keyFileOf(envFileGiven);
  const logs = checkLogFolder(logGiven);
  walk('tree', TREE);
  checkForgeSettings();
  const forge = resolveProgram('forge');
  // git, found once under rule F before it runs anywhere
  findGit();
  const head = checkTree();
  await loadFilter();
  // the solc forge runs, by its sha256, once checkTree has held its record to the index and HEAD
  const solc = checkSolc();
  // ethers, loaded only once the tree check has passed, and once its folder and its dependencies' have passed the walk:
  // in a tree that check refuses, no module of node_modules has run
  try {
    const ethers = await loadEthers();
    ({ getAddress, parseEther, getCreateAddress } = ethers);
    selectorOf = (signature) => ethers.id(signature).slice(0, 10);
    abi = ethers.AbiCoder.defaultAbiCoder();
  } catch (e) { refuse('ethers', e.message); }
  // the table, its bytes now the index's and HEAD's; then the row, which says which chains to read
  const table = await loadTable();
  const row = rowOf(table, o.step);
  const chain = row.chain;
  const fromTable = (f) => {
    try { return f(); } catch (e) { if (e instanceof table.TableRefusal) refuse(e.component, e.reason); throw e; }
  };
  const chains = [...fromTable(() => table.chainsRead(row))].sort((a, b) => a - b);
  const urls = {};
  for (const c of chains) urls[c] = rpcOf(c);
  for (const c of chains) await checkChainId(c, urls[c]);
  const rpcName = `PC_RPC_${chain}`;
  const url = urls[chain];
  /** One answer of `getter` (its full signature, at most one argument) at `to` on chain `c`: one 32-byte word. */
  const wordAt = async (c, to, getter, arg, component, what) => {
    const types = getter.slice(getter.indexOf('(') + 1, -1).split(',').filter(Boolean);
    const data = `${selectorOf(getter)}${types.length ? abi.encode(types, [arg]).slice(2) : ''}`;
    const w = await rpc(urls[c], component, 'eth_call', [{ to, data }, 'latest']);
    if (typeof w !== 'string' || !WORD.test(w)) refuse(component, `${what} answers no 32-byte word`);
    return w.toLowerCase();
  };
  const addressAt = async (c, to, getter, arg, component, what) => {
    const w = await wordAt(c, to, getter, arg, component, what);
    if (!ADDRESS_WORD.test(w)) refuse(component, `${what} answers no address`);
    return getAddress(`0x${w.slice(26)}`);
  };
  const codeAt = async (c, a, component) => {
    const code = await rpc(urls[c], component, 'eth_getCode', [a, 'latest']);
    if (typeof code !== 'string' || !/^0x[0-9a-fA-F]*$/.test(code)) refuse(component, `eth_getCode on chain ${c} answers no code`);
    return code;
  };
  /** One check of the table ({ chain, kind, to, getter, arg, expect }) read on its chain, refused (component) when it
   *  does not hold; `spec`, the row's own, names it (never a value). code: a contract's code (CONTRACT_CODE). */
  const checkHolds = async (c, spec, component) => {
    const what = `${described(spec?.to)}${c.getter ? `.${c.getter}` : ''}${spec?.arg ? ` of ${described(spec.arg)}` : ''} on chain ${c.chain}`;
    if (c.kind === 'code') {
      if (!CONTRACT_CODE.test(await codeAt(c.chain, c.to, component))) {
        refuse(component, `${what} holds no contract code (none, not whole bytes of hex, or opening with 0xef as an EIP-7702 delegation)`);
      }
      return;
    }
    const w = await wordAt(c.chain, c.to, c.getter, c.arg, component, what);
    let holds;
    if (c.kind === 'address') holds = ADDRESS_WORD.test(w) && getAddress(`0x${w.slice(26)}`) === getAddress(c.expect);
    else if (c.kind === 'zero') holds = /^0x0{64}$/.test(w);
    else if (c.kind === 'bool') holds = w === `0x${'0'.repeat(63)}${c.expect === true ? 1 : 0}`;
    else if (c.kind === 'bytes32') holds = w === String(c.expect).toLowerCase();
    else refuse('step', `row ${row.id} holds a check of a kind run-step does not know`);
    if (!holds) refuse(component, `${what} is not ${c.kind === 'zero' ? 'zero' : described(spec?.expect)}`);
  };
  // what a check reads: its kind, its getter and its chain (the table's chain of a check: its target's, else the row's)
  const sameRead = (spec, c) => spec.kind === c.kind && (spec.getter ?? null) === c.getter && (spec.to?.chain ?? chain) === c.chain;
  /** The checks the table returns (checksBeforeKey's, checksOf's), each paired with the entry of the row's lists `from`
   *  (checks, witness, settings) it resolves: the first not yet paired that reads what it reads, never by its place in
   *  the table's answer. Refused (step) when the answer holds more or fewer checks than those lists, or one they do not
   *  hold. Returns [check, { list, spec }]. */
  const paired = (checks, from) => {
    const entries = from.flatMap((list) => (row[list] ?? []).map((spec) => ({ list, spec })));
    if (checks.length !== entries.length) {
      refuse('step', `row ${row.id}: the table returns ${checks.length} checks for the ${entries.length} entries of its ${from.join(', ')}`);
    }
    return checks.map((c) => {
      const i = entries.findIndex((e) => e !== null && sameRead(e.spec, c));
      if (i < 0) refuse('step', `row ${row.id}: the table returns a check that none of its ${from.join(', ')} holds`);
      const entry = entries[i];
      entries[i] = null;
      return [c, entry];
    });
  };
  /** One check of the row, refused as `component` unless it holds (X4: a witness's as owner, a setting's as
   *  precondition). A delegates(address) address check that the row's witness list holds is the delegate witness,
   *  whatever its place: the old adapter's own endpoint() is read first and must be the check's target, the tracker's
   *  lzEndpointV2, else a delegate read there would witness nothing (Q3). */
  const checkOne = async (c, { list, spec }, component) => {
    const witness = c.kind === 'address' && c.getter === 'delegates(address)'
      ? (row.witness ?? []).find((w) => sameRead(w, c)) : undefined;
    if (witness) {
      const what = `${described(witness.arg)}.endpoint() on chain ${c.chain}`;
      if (await addressAt(c.chain, c.arg, 'endpoint()', null, 'owner', what) !== getAddress(c.to)) {
        refuse('owner', `${what} is not ${described(witness.to)}: the delegate witness would read another endpoint`);
      }
    }
    await checkHolds(c, spec, { witness: 'owner', settings: 'precondition' }[list] ?? component);
  };
  // a handover row: one carrying X4; the other chain's new adapter it names (REMOTE_ADAPTER) may be handed over already
  const remote = row.witness !== undefined && row.env.REMOTE_ADAPTER?.from === 'N' ? row.env.REMOTE_ADAPTER : null;
  const recorded = new Map([...MAY_DIFFER].map((rel) => [rel, readRecorded(rel)]));
  const pin = readPin(row, o.broadcast, recorded);
  if (pin.source !== null) checkSource(pin.source, head);
  checkDependencies();
  if (row.creates) checkCreate(table, row, pin.json, logs);
  // discovery.json, only for a row whose environment reads it (a row that reads none never opens it)
  const discovery = Object.values(row.env).some((d) => d?.from === 'D') ? readDiscovery(logs) : null;
  const ctx = {
    pin: pin.json, privateTracker: parsed(recorded, PRIVATE_TRACKER), publicTracker: parsed(recorded, PUBLIC_TRACKER),
    discovery: discovery?.json ?? null, reads: [], address: (a) => getAddress(a),
    createAddress: (from, nonce) => getCreateAddress({ from, nonce }),
  };
  // X4: a handover row's owner read, P(adapter).owner() on the step chain, one address word, made before any key; the
  // table takes NEW_OWNER and HANDOVER_CONFIRM from it (RECORDED_TEST_SAFE, and not the signer once it is derived) and
  // its witness below proves it, on a broadcast as on a simulation
  for (const [i, r] of fromTable(() => table.readsOf(row, ctx)).entries()) {
    const what = `${described(row.reads[i]?.of)}.${r.getter} on chain ${r.chain}`;
    ctx.reads.push({ ...r, value: await addressAt(r.chain, r.to, r.getter, null, 'owner', what) });
  }
  // every value of the row's environment, its successors recorded (P1) and its discovery lists well formed (E5)
  const unsigned = fromTable(() => table.resolveEnv(row, ctx));
  const used = fromTable(() => table.successorsUsed(row, ctx));
  checkGenerations(table, pin.json, ctx.privateTracker);
  // every successor the row uses, those only its checks read included (X2, X3), is an address in the pin (P1) and no
  // predecessor of the pin on either chain, before the key
  const predecessors = new Set(Object.values(pin.json.predecessor ?? {})
    .flatMap((c) => (c !== null && typeof c === 'object' ? Object.values(c) : [])).filter((v) => typeof v === 'string').map((v) => v.toLowerCase()));
  for (const s of used) {
    const v = pin.json.successor?.[String(s.chain)]?.[s.name];
    let address = null;
    try { address = typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v) ? getAddress(v) : null; } catch { /* refused below */ }
    if (address === null) refuse('successor', `the successor ${s.chain} ${s.name} the row uses is not an address in the pin (P1): update-tracker-set records it`);
    if (predecessors.has(address.toLowerCase())) refuse('successor', `the successor ${s.chain} ${s.name} the row uses is a predecessor of the pin`);
  }
  // --key NAME is none of the variables forge is handed: with-key removes that name from the command's environment, so
  // the broadcast would run with other inputs than the simulation it is bound to
  const handed = new Set([...PASSED, 'TMPDIR', 'FOUNDRY_PROFILE', 'FOUNDRY_ETH_RPC_URL', 'SIGNER', ...Object.keys(unsigned)]);
  if (handed.has(o.key)) refuse('--key', `${o.key} names a variable forge is handed for this row; the key file names the key otherwise`);
  // X4, before any key, on a broadcast as on a simulation: the witness of the owner read (the other chain's old adapter
  // has the same owner, which holds a contract's code on the step chain and is the old adapter's delegate at the
  // tracker's endpoint, the old adapter's own), then every setting the signer can no longer make once the new adapter
  // is handed over
  for (const [c, entry] of paired(fromTable(() => table.checksBeforeKey(row, ctx)), ['witness', 'settings'])) {
    await checkOne(c, entry, 'precondition');
  }

  // forge's and with-key's environment: an allowlist; every other variable of the caller is left out, by name
  const base = { TMPDIR: tmp };
  for (const k of PASSED) if (process.env[k] !== undefined) base[k] = process.env[k];
  base.PATH = GIT_ENV.PATH; // git's own folder first (findGit)
  const leftOut = Object.keys(process.env).filter((k) => !PASSED.includes(k) && k !== 'TMPDIR').sort();

  const safe = getAddress(table.RECORDED_TEST_SAFE);
  let signer = null, nonce = null, block, rowEnv;
  if (o.check) {
    // a check row reads no key: no nonce read, no probe and no P5. P1 to P4 for every successor it uses, for the signer
    // the records name (recordedSigner); then, on a read-back after the handover, the new adapter is the test Safe's
    // (T221)
    const byRecords = { ...ctx, signer: recordedSigner(pin.json, ctx.privateTracker) };
    for (const s of used) {
      const value = fromTable(() => table.provenance(s, byRecords));
      if (await codeAt(s.chain, value, 'successor') === '0x') refuse('successor', `the successor ${s.chain} ${s.name} holds no code (P4)`);
    }
    rowEnv = unsigned;
    if (readsHandover(row)) {
      // the step chain's new adapter only: check-handover-src runs between the two handover rows (the lead's ruling Q2)
      const what = `${described(row.env.LOCAL_ADAPTER)}.owner() on chain ${chain}`;
      if (await addressAt(chain, rowEnv.LOCAL_ADAPTER, 'owner()', null, 'owner', what) !== safe) {
        refuse('owner', `${what} is not RECORDED_TEST_SAFE: the handover row of chain ${chain} has not handed it over (scripts/wiring/README.md)`);
      }
      const threshold = `RECORDED_TEST_SAFE.getThreshold() on chain ${chain}`;
      if (BigInt(await wordAt(chain, safe, 'getThreshold()', null, 'precondition', threshold)) < 1n) {
        refuse('precondition', `${threshold} is 0: the test Safe the table records has a threshold of at least 1`);
      }
    }
    block = quantity(rpcName, await rpc(url, rpcName, 'eth_blockNumber', []), 'eth_blockNumber');
  } else {
    // 2. the signer
    signer = deriveSigner(keyFile, o.key, base);
    const signed = { ...ctx, signer };

    // 3. the chains, in simulation and broadcast alike: no transaction of the signer in flight, a signer without code
    block = quantity(rpcName, await rpc(url, rpcName, 'eth_blockNumber', []), 'eth_blockNumber');
    nonce = quantity('nonce', await rpc(url, rpcName, 'eth_getTransactionCount', [signer, 'latest']), 'the latest nonce');
    const pending = quantity('nonce', await rpc(url, rpcName, 'eth_getTransactionCount', [signer, 'pending']), 'the pending nonce');
    if (pending !== nonce) refuse('nonce', `the pending nonce ${pending} differs from the latest ${nonce}: a transaction of the signer is in flight`);
    if (await codeAt(chain, signer, 'precondition') !== '0x') {
      refuse('precondition', `SIGNER holds code on chain ${chain} (a contract or a delegation): every script needs an account without code`);
    }
    // C4: the address this CREATE makes is new to every record and to the other chain
    if (row.creates) {
      const made = getCreateAddress({ from: signer, nonce });
      const other = CHAINS[chain].other;
      if (addressesIn(recorded).has(made.toLowerCase())) {
        refuse('create', `the address the signer creates at nonce ${nonce} on chain ${chain} lies in a recorded file: stop and ask, never send by hand`);
      }
      if (!urls[other]) refuse('create', `the table reads no RPC of chain ${other} for row ${row.id}`);
      if (await codeAt(other, made, 'create') !== '0x') {
        refuse('create', `the address the signer creates at nonce ${nonce} on chain ${chain} holds code on chain ${other}: stop and ask, never send by hand`);
      }
    }
    // E4: every successor the row uses, P1 to P3 from the records, P4 and P5 on its chain. On a handover row only, the
    // other chain's new adapter (REMOTE_ADAPTER) passes P5 when its owner() is the signer or RECORDED_TEST_SAFE: the
    // runbook hands one chain's adapter over before the other's, so the second handover row finds the first one done (B1)
    for (const s of used) {
      const value = fromTable(() => table.provenance(s, signed));
      const what = `the successor ${s.chain} ${s.name}`;
      if (await codeAt(s.chain, value, 'successor') === '0x') refuse('successor', `${what} holds no code (P4)`);
      const maker = table.ROWS.find((r) => r.creates === s.name && r.chain === s.chain);
      const handedOver = remote !== null && s.name === remote.name && s.chain === (remote.chain ?? chain);
      for (const getter of maker.control) {
        const answer = await addressAt(s.chain, value, getter, null, 'successor', `${getter} of ${what}`);
        if (handedOver && getter === 'owner()') {
          if (answer !== signer && answer !== safe) refuse('successor', `${getter} of ${what} is neither the signer's address nor RECORDED_TEST_SAFE (P5)`);
        } else if (answer !== signer) refuse('successor', `${getter} of ${what} is not the signer's address (P5)`);
      }
    }
    // X4 again, after the key: the owner read first, unchanged since the read before the key (Q1)
    for (const [i, r] of ctx.reads.entries()) {
      const what = `${described(row.reads[i]?.of)}.${r.getter} on chain ${r.chain}`;
      if (await addressAt(r.chain, r.to, r.getter, null, 'owner', what) !== r.value) refuse('owner', `${what} changed since the read before the key`);
    }
    // E3, X2, X3: the row's checks, each read on its chain (a getter that must answer the signer is an owner's), and X4
    // again: checksOf returns the witness and the settings with them, each paired with its entry by what it reads
    for (const [c, entry] of paired(fromTable(() => table.checksOf(row, signed)), ['checks', 'witness', 'settings'])) {
      await checkOne(c, entry, c.kind === 'address' && c.expect === signer ? 'owner' : 'precondition');
    }
    // NEW_OWNER and HANDOVER_CONFIRM of a handover row: the owner read, now held not to be the signer
    rowEnv = fromTable(() => table.resolveEnv(row, signed));
    // the model adapter is still the test Safe's (rows 7, 10 and 22)
    if (rowEnv.MODEL_ADAPTER !== undefined) {
      const what = `MODEL_ADAPTER.owner() on chain ${chain}`;
      if (await addressAt(chain, rowEnv.MODEL_ADAPTER, 'owner()', null, 'owner', what) !== safe) {
        refuse('owner', `${what} is not RECORDED_TEST_SAFE (scripts/wiring/README.md)`);
      }
    }
    // the model wrapper's manager is the chain's reused one (rows 24 to 27)
    if (rowEnv.MODEL_POLICY !== undefined) {
      const name = CHAINS[chain].manager;
      const manager = pin.json.predecessor?.[String(chain)]?.[name];
      if (!/^0x[0-9a-fA-F]{40}$/.test(manager ?? '')) refuse('pin', `the predecessor ${name} on chain ${chain} is not an address`);
      const what = `MODEL_WRAP.policyManager() on chain ${chain}`;
      if (await addressAt(chain, rowEnv.MODEL_WRAP, 'policyManager()', null, 'precondition', what) !== getAddress(manager.toLowerCase())) {
        refuse('precondition', `${what} is not P(${name})`);
      }
    }
    // X1: no other address of the recorded files is registered under the ccid of ACCOUNT, so no second wallet is cut
    if (rowEnv.IDENTITY_REGISTRY !== undefined && rowEnv.ACCOUNT !== undefined) {
      const ids = rowEnv.IDENTITY_REGISTRY;
      const ccid = await wordAt(chain, ids, 'getIdentity(address)', rowEnv.ACCOUNT, 'identity', `IDENTITY_REGISTRY.getIdentity(ACCOUNT) on chain ${chain}`);
      if (!/^0x0{64}$/.test(ccid)) {
        for (const a of addressesIn(recorded)) {
          if (a === rowEnv.ACCOUNT.toLowerCase()) continue;
          if (await wordAt(chain, ids, 'getIdentity(address)', a, 'identity', `IDENTITY_REGISTRY.getIdentity on chain ${chain}`) === ccid) {
            refuse('identity', `another address of the recorded files answers the ccid of ACCOUNT on chain ${chain}: a second wallet would be cut`);
          }
        }
      }
    }
  }

  // what forge is handed, and the digests a broadcast is bound by
  const stepEnv = { FOUNDRY_PROFILE: 'lz', ...rowEnv };
  // --force: out-lz/ and cache-lz/ lie outside git's view, so no artifact is reused; every source is compiled again
  // --use: the solc checkSolc checked, at its physical path; --offline: forge installs and downloads nothing. A check
  // row sends nothing: no --sender and no flag of a transaction
  const forgeArgs = o.check
    ? ['script', row.script, '--sig', row.sig, '--force', '--use', solc, '--offline']
    : ['script', row.script, '--sig', row.sig, '--sender', signer, '--force', ...CHAINS[chain].flags, '--use', solc, '--offline'];
  const header = { head, source: pin.source ?? 'null', signer: signer ?? 'none', nonce: nonce === null ? 'none' : String(nonce),
    forge: encodeURI(forge), files: filesDigest(recorded), env: envDigest(stepEnv, urls, discovery, forge, forgeArgs) };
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
  // every write ends a line: run-step's own lines, and forge's, which forgeLines holds until their newline
  const both = (stream, text) => { writeSync(fd, text); stream.write(text); };
  const line = (stream, text) => both(stream, `${text}\n`);
  /** forge's output on `stream`, to the terminal and to the log, line by line through the shared filter (FILTER.scrub,
   *  told every PC_RPC_ value: each URL as its host, its path, query, segments and values withheld), then every
   *  character outside printable ASCII but tab as "?", and no cut. A line forge writes in pieces is held until its
   *  newline, so a URL in two pieces is scrubbed whole; a last line without one is shown, ended, once forge ends. */
  const forgeLines = (stream) => {
    let held = Buffer.alloc(0);
    const show = (bytes) => line(stream, FILTER.scrub(bytes.toString('utf8')).replace(/[^\t\x20-\x7e]/g, '?'));
    return {
      add: (chunk) => {
        held = Buffer.concat([held, chunk]);
        for (let nl = held.indexOf(0x0a); nl >= 0; nl = held.indexOf(0x0a)) {
          show(held.subarray(0, nl));
          held = held.subarray(nl + 1);
        }
      },
      end: () => {
        if (held.length) show(held);
        held = Buffer.alloc(0);
      },
    };
  };
  const token = randomBytes(16).toString('hex');
  line(process.stdout, `RUN-STEP step=${o.step} chain=${chain} mode=${mode} head=${head} source=${header.source} signer=${header.signer} nonce=${header.nonce} block=${block} forge=${header.forge} files=${header.files} env=${header.env} token=${token}`);
  if (leftOut.length) line(process.stderr, `run-step: left out of forge's and with-key's environment (names only; forge's settings come from foundry.toml's profile lz, its RPC from run-step, its key from scripts/with-key.mjs): ${leftOut.join(', ')}`);

  const child = spawn(command, args, { cwd: TREE, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = forgeLines(process.stdout), err = forgeLines(process.stderr);
  child.stdout.on('data', (c) => out.add(c));
  child.stderr.on('data', (c) => err.add(c));
  const code = await new Promise((resolve) => {
    let done = false;
    const end = (c) => {
      if (done) return;
      done = true;
      out.end();
      err.end();
      resolve(c);
    };
    child.on('error', (e) => { line(process.stderr, `run-step: ${o.broadcast ? 'with-key' : 'forge'} did not start: ${short(e.message, url)}`); end(127); });
    child.on('close', (c, sig) => end(c ?? (sig ? 128 + (osc.signals[sig] || 0) : 1)));
  });
  // the exit code is in the log before the chain is read again: a run stopped while it reads leaves it there
  line(process.stdout, `RUN-STEP exit=${code} token=${token}`);
  // a check row reads no nonce and records no transaction: its log ends on the exit line, with no footer
  if (o.check) {
    closeSync(fd);
    return code;
  }

  // nonce_after is read on "latest" and on "pending". No footer is written when they differ (an RPC whose latest lags, a
  // transaction still in flight), so that a short range never reads as the whole one, nor when the chain cannot be read
  // (T248): C2 and update-tracker-set then treat the log as one that may have sent a transaction, until
  // `run-step <step> --close` appends the footer once the chain answers
  let footer = null;
  try {
    const latest = quantity('nonce', await rpc(url, rpcName, 'eth_getTransactionCount', [signer, 'latest']), 'the latest nonce');
    const pendingAfter = quantity('nonce', await rpc(url, rpcName, 'eth_getTransactionCount', [signer, 'pending']), 'the pending nonce');
    const blockAfter = quantity(rpcName, await rpc(url, rpcName, 'eth_blockNumber', []), 'eth_blockNumber');
    if (pendingAfter === latest) footer = `RUN-STEP exit=${code} nonce_after=${latest} block_after=${blockAfter} token=${token}`;
    else line(process.stderr, `run-step: after forge the pending nonce ${pendingAfter} differs from the latest ${latest}: no footer is written; once they agree, run-step ${row.id} --close appends it (no key), then update-tracker-set records the log`);
  } catch (e) {
    line(process.stderr, `run-step: the chain was not read after forge (${e instanceof Refusal ? e.message : short(e.message, url)}): no footer is written; once it answers, run-step ${row.id} --close appends it (no key), then update-tracker-set records the log`);
  }
  if (footer) line(process.stdout, footer);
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
