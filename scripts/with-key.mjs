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
import { spawn } from 'node:child_process';
import { lstatSync, mkdtempSync, writeFileSync, rmSync, realpathSync, readdirSync, readlinkSync } from 'node:fs';
import { tmpdir, constants } from 'node:os';
import { join, dirname, basename, sep, isAbsolute } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Wallet } from 'ethers';
import { cleDepuis } from '../examples/corridor-fx/key-file.mjs';

const LIENS_MAX = 8;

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
