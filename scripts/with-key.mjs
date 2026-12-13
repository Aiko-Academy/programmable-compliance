#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0
// Runs one command with signing keys and without a key on any command line (trust rule F).
//
//   node scripts/with-key.mjs --key-file FILE --key NAME [--key NAME ...] -- <command> [arguments ...]
//
// (The option is not named --env-file: node reads a file given under that name anywhere in its own argv.)
// Each NAME is read in FILE by examples/corridor-fx/key-file.mjs (the file is the user's, mode 600, not a link,
// ignored by git when it lies in this tree; the value is a private key), and the path of FILE's folder, as given, is
// walked from / one component at a time (cheminSur below, exported for test-layerzero/run-step.mjs): every folder must
// belong to root or the user and be writable by neither group nor others (a sticky folder of root excepted), and a link
// is followed only from a folder already accepted, at most 8 per path. FILE is then read at the physical path the walk
// returns. Each key becomes an encrypted keystore in a private temporary folder (under the physical path of TMPDIR,
// walked the same way), with one random password written to a file there. The command then runs with, in its
// environment:
//   ETH_KEYSTORE, ETH_PASSWORD   the first key's keystore and the password FILE (the variables Foundry's forge and
//                                cast read: `forge script --broadcast` and `cast send` sign with them, no flag needed)
//   ETH_FROM                     the first key's address
//   PC_KEYSTORE_<NAME>, PC_ADDRESS_<NAME>   each key's keystore and address (for a command that signs with several)
// A variable of the caller's environment named like a key, or whose name holds PRIVATE_KEY or MNEMONIC, is removed.
// Only the addresses are printed. The temporary folder is removed when the command ends, and a folder left by a helper
// that died is removed at the next start. Exit: the command's code; 2 on a refusal, before anything runs.
// ethers, which encrypts the keystores in this process, is loaded only by loadEthers below, before any key is read,
// once node_modules matches its record, scripts/ethers-closure.json (every package of ethers' closure in
// package-lock.json by the digest of its files, written by scripts/ethers-closure.mjs after `npm ci --ignore-scripts`),
// and the folder of the ethers package and the folders of its dependencies, and everything inside them, have passed the
// walk: node_modules/ lies outside git's view. Imported as a module (for cheminSur and fichierSur), this file loads no
// ethers.
import { spawn } from 'node:child_process';
import { lstatSync, statSync, mkdtempSync, writeFileSync, readFileSync, rmSync, realpathSync, readdirSync, readlinkSync } from 'node:fs';
import { tmpdir, constants } from 'node:os';
import { join, dirname, basename, sep, isAbsolute } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleDepuis } from '../examples/corridor-fx/key-file.mjs';

const LIENS_MAX = 8;
// the record of node_modules loadEthers checks, and the folder its package keys (node_modules/<name>) are read from
const MODULES_RECORD = 'scripts/ethers-closure.json';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// the variables ws reads at load before it requires its optional modules bufferutil and utf-8-validate
const WS_OPTIONAL_OFF = ['WS_NO_BUFFER_UTIL', 'WS_NO_UTF_8_VALIDATE'];

function refuse(message) {
  console.error(`with-key: refused: ${message}`);
  process.exit(2);
}

/** Walks the folder `dossier` AS GIVEN (a relative path is read from the current folder), from / one component at a
 *  time with lstat. Every folder belongs to root or the user and is writable by neither group nor others, except a
 *  sticky folder of root. A link is followed only once its parent folder is accepted, and in a sticky folder of root
 *  (where anyone may create an entry) only a link that root or the user owns: it is replaced by its target (a relative
 *  target read from that parent) and the walk restarts from /, at most 8 links per path. `..` goes back to the physical
 *  folder already accepted above, as the kernel does, never through a link. Returns the folder's physical path; throws
 *  an Error naming the component and the reason, never a file's content. */
export function cheminSur(dossier) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const parts = (p) => p.split(sep).filter((x) => x && x !== '.');
  let reste = [...(isAbsolute(dossier) ? [] : parts(process.cwd())), ...parts(dossier)];
  let courant = sep;
  let liens = 0;
  const accepter = (chemin) => {
    let s;
    try { s = lstatSync(chemin); } catch { throw new Error(`${chemin} cannot be read`); }
    if (!s.isDirectory()) throw new Error(`${chemin} is not a directory`);
    if (uid !== null && s.uid !== 0 && s.uid !== uid) throw new Error(`${chemin} belongs to another user`);
    // a folder of root with the sticky bit (/tmp, /Users) is accepted: no one else may rename or remove what is not theirs
    if ((s.mode & 0o022) && !(s.uid === 0 && (s.mode & 0o1000))) throw new Error(`${chemin} is writable by group or others`);
    return s;
  };
  accepter(courant);
  while (reste.length) {
    const part = reste.shift();
    if (part === '..') { courant = dirname(courant); continue; } // the physical folder above, accepted on the way down
    const suivant = join(courant, part);
    let s;
    try { s = lstatSync(suivant); } catch { throw new Error(`${suivant} cannot be read`); }
    if (s.isSymbolicLink()) {
      // `courant`, the link's folder, is accepted: writable by root and the user only, so the link is theirs, unless it
      // is a sticky folder of root that others may write in, where the link belongs to whoever created it
      const dossierDuLien = accepter(courant);
      if ((dossierDuLien.mode & 0o022) && uid !== null && s.uid !== 0 && s.uid !== uid) {
        throw new Error(`${suivant} is a link of another user in a folder others may write`);
      }
      if (++liens > LIENS_MAX) throw new Error(`${dossier}: more than ${LIENS_MAX} links on the path`);
      const cible = readlinkSync(suivant);
      reste = [...(isAbsolute(cible) ? [] : parts(courant)), ...parts(cible), ...reste];
      courant = sep;
      continue;
    }
    accepter(suivant);
    courant = suivant;
  }
  return courant;
}

/** The physical path of a file named as given: its folder walked by cheminSur, then its own name. Throws as cheminSur
 *  does, and on a name that is no file's (`.`, `..`, empty). */
export function fichierSur(fichier) {
  const nom = basename(fichier);
  if (!nom || nom === '.' || nom === '..' || fichier.endsWith(sep)) throw new Error(`${fichier} names no file`);
  return join(cheminSur(dirname(fichier)), nom);
}

/** The folder of package `name` as node's ESM resolver finds it for a module of the folder `from`: node_modules/<name>
 *  in `from`, then in each folder above it up to /, the first that is a folder (a link to one counts). Returned as
 *  found, so that cheminSur walks the links on the way. Throws when no folder holds it. */
function packageFolder(name, from) {
  for (let d = from; ; d = dirname(d)) {
    const p = join(d, 'node_modules', ...name.split('/'));
    try { if (statSync(p).isDirectory()) return p; } catch { /* not here: the folder above */ }
    if (dirname(d) === d) throw new Error(`the package ${name} is in no node_modules folder from ${from} up`);
  }
}

/** Whether the link `link`, which lies in the physical folder `root` or below it, ends inside `root` when followed as
 *  the kernel follows it: one component at a time from the link's folder, `..` going back to the physical folder above
 *  (never above `root`), each link met on the way expanded in turn (an absolute target only when it names `root` or a
 *  path below it), at most 8 links. A target that is absent, or a file in the middle of a path, does not end inside. Each
 *  folder crossed lies inside `root`, so the walk of `root` has checked it and the target it ends on. */
function staysInside(root, link) {
  const parts = (p) => p.split(sep).filter((x) => x && x !== '.');
  const inside = (p) => p === root || p.startsWith(root + sep);
  let current = dirname(link);
  let rest = [];
  let links = 0;
  const expand = (target) => {
    if (++links > LIENS_MAX) return false;
    if (isAbsolute(target)) {
      if (!inside(target)) return false;
      current = root;
      rest = [...parts(target.slice(root.length)), ...rest];
    } else rest = [...parts(target), ...rest];
    return true;
  };
  if (!expand(readlinkSync(link))) return false;
  while (rest.length) {
    const part = rest.shift();
    if (part === '..') {
      if (current === root) return false;
      current = dirname(current);
      continue;
    }
    const next = join(current, part);
    let s;
    try { s = lstatSync(next); } catch { return false; }
    if (s.isSymbolicLink()) { if (!expand(readlinkSync(next))) return false; continue; }
    if (!s.isDirectory() && rest.length) return false;
    current = next;
  }
  return inside(current);
}

/** Walks everything inside the physical package folder `root` (cheminSur has accepted the folder itself), nested
 *  node_modules included, with lstat and without following a link: every folder and file belongs to root or the user
 *  and is writable by neither group nor others, and a link is accepted only when it stays inside `root` (staysInside).
 *  Throws an Error naming the entry and the reason. */
function insidePackage(root) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const folders = [root];
  while (folders.length) {
    const folder = folders.pop();
    for (const name of readdirSync(folder)) {
      const p = join(folder, name);
      let s;
      try { s = lstatSync(p); } catch { throw new Error(`${p} cannot be read`); }
      if (s.isSymbolicLink()) {
        if (!staysInside(root, p)) throw new Error(`${p} is a link that does not stay inside its package ${root}`);
        continue;
      }
      if (!s.isDirectory() && !s.isFile()) throw new Error(`${p} is neither a folder, a file nor a link`);
      if (uid !== null && s.uid !== 0 && s.uid !== uid) throw new Error(`${p} belongs to another user`);
      if (s.mode & 0o022) throw new Error(`${p} is writable by group or others`);
      if (s.isDirectory()) folders.push(p);
    }
  }
}

/** The digest of the package folder `dir` that scripts/ethers-closure.json records: the sha256 (hex) of the lines
 *  "F <path> <sha256 of the file's bytes>" for each regular file and "L <path> <the link's target>" for each link, at any
 *  depth (a nested node_modules included, a link never followed), <path> relative to `dir` with "/", a folder adding no
 *  line of its own, the lines sorted (JavaScript's default sort) and joined with "\n". Throws on an entry that is neither
 *  a file, a folder nor a link (a FIFO is never read). scripts/ethers-closure.mjs writes the record with it. */
export function packageDigest(dir) {
  const rows = [];
  const walk = (d, rel) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name), r = rel ? `${rel}/${name}` : name;
      const s = lstatSync(p);
      if (s.isSymbolicLink()) rows.push(`L ${r} ${readlinkSync(p)}`);
      else if (s.isDirectory()) walk(p, r);
      else if (s.isFile()) rows.push(`F ${r} ${createHash('sha256').update(readFileSync(p)).digest('hex')}`);
      else throw new Error(`${p} is neither a file, a folder nor a link`);
    }
  };
  walk(dir, '');
  rows.sort();
  return createHash('sha256').update(rows.join('\n')).digest('hex');
}

/** node_modules against its record, scripts/ethers-closure.json (read under rule F: its folder walked by cheminSur, a
 *  regular file of root or this user that group and others cannot write): every package it names, node_modules/<name>
 *  from the top of this tree, walked by cheminSur, has the recorded digest (packageDigest). Returns the physical folders
 *  of the recorded packages. Throws an Error naming the package or the record, never a file's content. */
function recordedPackages() {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  let file;
  try { file = fichierSur(join(ROOT, MODULES_RECORD)); } catch (e) { throw new Error(`${e.message} (the folder of ${MODULES_RECORD})`); }
  let s;
  try { s = lstatSync(file); } catch { throw new Error(`${MODULES_RECORD} is absent: node_modules is checked against it before ethers loads`); }
  if (!s.isFile()) throw new Error(`${MODULES_RECORD} is not a regular file`);
  if (uid !== null && s.uid !== 0 && s.uid !== uid) throw new Error(`${MODULES_RECORD} belongs to another user`);
  if (s.mode & 0o022) throw new Error(`${MODULES_RECORD} is writable by group or others`);
  let packages;
  try { packages = JSON.parse(readFileSync(file, 'utf8')).packages; } catch { throw new Error(`${MODULES_RECORD} cannot be read as JSON`); }
  if (packages === null || typeof packages !== 'object' || Array.isArray(packages)) throw new Error(`${MODULES_RECORD} holds no packages object`);
  const folders = [];
  for (const [key, entry] of Object.entries(packages)) {
    const parts = key.split('/');
    if (parts[0] !== 'node_modules' || parts.length < 2 || parts.some((x) => !x || x === '.' || x === '..')) {
      throw new Error(`${MODULES_RECORD} names a package outside node_modules/`);
    }
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (!/^[0-9a-f]{64}$/.test(entry?.digest ?? '')) throw new Error(`the package ${name} has no digest of 64 hex digits in ${MODULES_RECORD}`);
    let folder, digest;
    try { folder = cheminSur(join(ROOT, key)); } catch (e) { throw new Error(`${e.message} (the package ${name} of ${MODULES_RECORD})`); }
    try { digest = packageDigest(folder); } catch (e) { throw new Error(`${e.message} (the package ${name} of ${MODULES_RECORD})`); }
    if (digest !== entry.digest) throw new Error(`the package ${name} (${key}) differs from ${MODULES_RECORD}: a file was changed, added or removed`);
    folders.push(folder);
  }
  return folders;
}

/** Loads ethers under rule F (trust rule F; it is the code that holds the decrypted key): node_modules against its
 *  record (recordedPackages), then the folder of the ethers package this module resolves, then the folder of each
 *  package of that ethers' package.json dependencies as resolved from its physical folder (a copy nested in
 *  ethers/node_modules first), each walked by cheminSur and then inside (insidePackage), and each lying in a package
 *  folder the record names, before any module of them loads. ethers is then imported from the entry node resolves,
 *  which must lie in the folder walked, with WS_NO_BUFFER_UTIL and WS_NO_UTF_8_VALIDATE at "1" for the time of the
 *  import (ws then requires no optional module). Throws an Error naming the entry and the reason; returns the ethers
 *  module. test-layerzero/run-step.mjs loads ethers through it. */
export async function loadEthers() {
  const recorded = recordedPackages();
  const held = (name, folder) => {
    if (!recorded.some((r) => folder === r || folder.startsWith(r + sep))) {
      throw new Error(`the package ${name} (${folder}) lies in no package folder ${MODULES_RECORD} records`);
    }
    return folder;
  };
  const ethers = held('ethers', cheminSur(packageFolder('ethers', dirname(fileURLToPath(import.meta.url)))));
  insidePackage(ethers);
  const manifest = join(ethers, 'package.json');
  let dependencies;
  try { dependencies = Object.keys(JSON.parse(readFileSync(manifest, 'utf8')).dependencies ?? {}); } catch {
    throw new Error(`${manifest} cannot be read as JSON`);
  }
  for (const name of dependencies) insidePackage(held(name, cheminSur(packageFolder(name, ethers))));
  let entry;
  try { entry = realpathSync(fileURLToPath(import.meta.resolve('ethers'))); } catch {
    throw new Error(`ethers does not resolve to a file from ${dirname(fileURLToPath(import.meta.url))}`);
  }
  if (!entry.startsWith(ethers + sep)) throw new Error(`ethers resolves to ${entry}, outside the folder walked, ${ethers}`);
  // ws, a dependency of ethers, calls require('bufferutil') and require('utf-8-validate') when it loads unless these
  // variables are set: optional modules that node would look up in folders the walk never reaches (above the tree,
  // under the home folder). They hold "1" while ethers loads, then what the caller gave: the command never sees them.
  const before = WS_OPTIONAL_OFF.map((name) => process.env[name]);
  for (const name of WS_OPTIONAL_OFF) process.env[name] = '1';
  try { return await import(pathToFileURL(entry).href); } finally {
    WS_OPTIONAL_OFF.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; });
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const fin = argv.indexOf('--');
  const options = fin >= 0 ? argv.slice(0, fin) : argv;
  const commande = fin >= 0 ? argv.slice(fin + 1) : [];
  let keyFile = null;
  const noms = [];
  for (let i = 0; i < options.length; i++) {
    if (options[i] === '--key-file') keyFile = options[++i];
    else if (options[i] === '--key') noms.push(options[++i]);
    // an option is named; any other argument is not shown, it may be a key
    else refuse(/^--[a-z][a-z-]*$/.test(options[i]) ? `unknown option ${options[i]}` : `unknown argument at position ${i + 1}`);
  }
  if (!keyFile) refuse('--key-file FILE is required (no default)');
  if (!noms.length) refuse('at least one --key NAME is required');
  if (!commande.length) refuse('a command is required after --');
  if (new Set(noms).size !== noms.length) refuse('a key is named twice');

  // ethers and its dependencies, walked before any of their code runs and before any key is read
  let Wallet;
  try { ({ Wallet } = await loadEthers()); } catch (e) { refuse(e.message); }

  // the key file's folder, and the temporary folder where the keystores and their password live for the command's life:
  // each walked, then used at the physical path the walk returns (never the path as given, which a link may redirect)
  let fichier, TMP;
  try { fichier = fichierSur(keyFile); TMP = cheminSur(tmpdir()); } catch (e) { refuse(e.message); }
  try { lstatSync(fichier); } catch { refuse(`--key-file ${fichier} cannot be read (absent or not reachable)`); }
  const cles = [];
  for (const nom of noms) {
    try { cles.push({ nom, cle: cleDepuis(`${fichier}:${nom}`) }); } catch (e) { refuse(e.message); }
  }

  // A folder of a helper that died (SIGKILL, a crash) still holds keystores and their password: removed at start. The
  // folder name carries its helper's pid; a live helper's folder is kept.
  let perimes = 0;
  for (const nomDossier of readdirSync(TMP)) {
    const m = /^with-key-(\d+)-/.exec(nomDossier);
    if (!m) continue;
    const p = join(TMP, nomDossier);
    let s; try { s = lstatSync(p); } catch { continue; }
    if (!s.isDirectory() || (typeof process.getuid === 'function' && s.uid !== process.getuid())) continue;
    let vivant = true;
    try { process.kill(Number(m[1]), 0); } catch (e) { vivant = e.code === 'EPERM'; }
    if (!vivant) { rmSync(p, { recursive: true, force: true }); perimes++; }
  }
  if (perimes) console.error(`with-key: removed ${perimes} folder(s) left by a helper that did not finish`);
  const dossier = mkdtempSync(join(TMP, `with-key-${process.pid}-`));
  const nettoyer = () => rmSync(dossier, { recursive: true, force: true });
  let enfant = null;
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => { if (enfant) enfant.kill(sig); else { nettoyer(); process.exit(128 + constants.signals[sig]); } });
  }

  try {
    const motDePasse = randomBytes(32).toString('hex');
    const fichierMdp = join(dossier, 'password');
    writeFileSync(fichierMdp, motDePasse, { mode: 0o600 });
    const env = { ...process.env };
    // no key reaches the command under a name: the named ones, and any variable of the caller that looks like one
    for (const nom of Object.keys(env)) if (noms.includes(nom) || /PRIVATE_KEY|MNEMONIC/i.test(nom)) delete env[nom];
    for (const [i, { nom, cle }] of cles.entries()) {
      const w = new Wallet(cle.startsWith('0x') ? cle : `0x${cle}`);
      // Foundry reads the Web3 Secret Storage field in lower case; ethers writes it with a capital
      const json = JSON.parse(await w.encrypt(motDePasse));
      if (json.Crypto) { json.crypto = json.Crypto; delete json.Crypto; }
      const keystore = join(dossier, `${nom}.json`);
      writeFileSync(keystore, JSON.stringify(json), { mode: 0o600 });
      env[`PC_KEYSTORE_${nom}`] = keystore;
      env[`PC_ADDRESS_${nom}`] = w.address;
      if (i === 0) { env.ETH_KEYSTORE = keystore; env.ETH_PASSWORD = fichierMdp; env.ETH_FROM = w.address; }
      console.error(`signer ${nom} ${w.address}`);
    }
    cles.length = 0;
    enfant = spawn(commande[0], commande.slice(1), { stdio: 'inherit', env });
    const code = await new Promise((resolve) => {
      enfant.on('error', (e) => { console.error(`with-key: the command did not start: ${e.message}`); resolve(127); });
      enfant.on('exit', (c, s) => resolve(c ?? (s ? 128 + (constants.signals[s] || 0) : 1)));
    });
    nettoyer();
    process.exit(code);
  } catch (e) {
    nettoyer();
    console.error(`with-key: ${e.message}`);
    process.exit(1);
  }
}

// The command runs only when this file is the entry point: run-step.mjs imports cheminSur and fichierSur, and runs nothing.
let point = null;
try { point = realpathSync(process.argv[1] ?? ''); } catch { /* not a file: no entry point */ }
if (point === realpathSync(fileURLToPath(import.meta.url))) await main();
