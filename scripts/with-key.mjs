#!/usr/bin/env node
// Runs one command with signing keys and without a key on any command line (trust rule F).
//
//   node scripts/with-key.mjs --env-file FILE --key NAME [--key NAME ...] -- <command> [arguments ...]
//
// Each NAME is read in FILE by examples/corridor-fx/key-file.mjs (the file is the user's, mode 600, not a link,
// ignored by git when it lies in this tree; the value is a private key), and every folder from / to FILE must belong
// to root or the user and be writable by neither group nor others (a sticky folder of root excepted). Each key becomes an encrypted keystore in a private
// temporary folder, with one random password written to a file there. The command then runs with, in its
// environment:
//   ETH_KEYSTORE, ETH_PASSWORD   the first key's keystore and the password FILE (the variables Foundry's forge and
//                                cast read: `forge script --broadcast` and `cast send` sign with them, no flag needed)
//   ETH_FROM                     the first key's address
//   PC_KEYSTORE_<NAME>, PC_ADDRESS_<NAME>   each key's keystore and address (for a command that signs with several)
// A variable of the caller's environment named like a key, or whose name holds PRIVATE_KEY or MNEMONIC, is removed.
// Only the addresses are printed. The temporary folder (its parent checked like the key file's folders) is removed
// when the command ends, and a folder left by a helper that died is removed at the next start. Exit: the command's code; 2 on a refusal, before anything runs.
import { spawn } from 'node:child_process';
import { lstatSync, mkdtempSync, writeFileSync, rmSync, realpathSync, readdirSync } from 'node:fs';
import { tmpdir, constants } from 'node:os';
import { join, dirname, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Wallet } from 'ethers';
import { cleDepuis } from '../examples/corridor-fx/key-file.mjs';

function refuse(message) {
  console.error(`with-key: refused: ${message}`);
  process.exit(2);
}

/** Every folder from / to `dossier` belongs to root or the user and is writable by neither group nor others, except a
 *  sticky folder of root. */
function cheminSur(dossier) {
  let reel;
  try { reel = realpathSync(dossier); } catch { refuse(`${dossier} cannot be read`); }
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  let courant = sep;
  for (const part of ['', ...reel.split(sep).filter(Boolean)]) {
    courant = part ? join(courant, part) : courant;
    const s = lstatSync(courant);
    if (!s.isDirectory()) refuse(`${courant} is not a directory`);
    if (uid !== null && s.uid !== 0 && s.uid !== uid) refuse(`${courant} belongs to another user`);
    // a folder of root with the sticky bit (/tmp, /Users) is accepted: no one else may rename or remove what is not theirs
    if ((s.mode & 0o022) && !(s.uid === 0 && (s.mode & 0o1000))) refuse(`${courant} is writable by group or others`);
  }
}

const argv = process.argv.slice(2);
const fin = argv.indexOf('--');
const options = fin >= 0 ? argv.slice(0, fin) : argv;
const commande = fin >= 0 ? argv.slice(fin + 1) : [];
let envFile = null;
const noms = [];
for (let i = 0; i < options.length; i++) {
  if (options[i] === '--env-file') envFile = options[++i];
  else if (options[i] === '--key') noms.push(options[++i]);
  else refuse(`unknown option ${options[i]}`);
}
if (!envFile) refuse('--env-file FILE is required (no default)');
if (!noms.length) refuse('at least one --key NAME is required');
if (!commande.length) refuse('a command is required after --');
if (new Set(noms).size !== noms.length) refuse('a key is named twice');

cheminSur(dirname(envFile));
const TMP = tmpdir();
cheminSur(TMP); // the keystores and their password live there for the command's life
const cles = [];
for (const nom of noms) {
  try { cles.push({ nom, cle: cleDepuis(`${envFile}:${nom}`) }); } catch (e) { refuse(e.message); }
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
    const fichier = join(dossier, `${nom}.json`);
    writeFileSync(fichier, JSON.stringify(json), { mode: 0o600 });
    env[`PC_KEYSTORE_${nom}`] = fichier;
    env[`PC_ADDRESS_${nom}`] = w.address;
    if (i === 0) { env.ETH_KEYSTORE = fichier; env.ETH_PASSWORD = fichierMdp; env.ETH_FROM = w.address; }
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
