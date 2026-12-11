// The one reader of a key file by name (`--key-from FILE:NAME`), shared by sanctions-roots.mjs (the keeper of the
// sanctions root) and vlei/attester/attester.mjs (the keeper of the vLEI wallet bindings). A value is returned, never
// printed; it reaches a wallet only once it is known to be 64 hex digits, so no library error can echo it.
import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));

/** Reads `NAME` in `FILE` for `--key-from FILE:NAME`. Trust rule C: FILE is a regular file of this user, mode 600, not a
 *  link, and ignored by git when it lies in this tree. The value is returned, never printed, and an error names the
 *  variable only.  */
export function cleDepuis(spec) {
  const i = spec.lastIndexOf(':');
  if (i < 1) throw new Error('--key-from expected: FILE:NAME');
  const fichier = spec.slice(0, i), nom = spec.slice(i + 1);
  if (!/^[A-Z0-9_]+$/.test(nom)) throw new Error('--key-from: the NAME is upper case letters, digits and _');
  const s = lstatSync(fichier);
  if (!s.isFile()) throw new Error(`--key-from: ${fichier} is not a regular file (a link is refused)`);
  if (typeof process.getuid === 'function' && s.uid !== process.getuid()) throw new Error(`--key-from: ${fichier} is not this user's`);
  if ((s.mode & 0o777) !== 0o600) throw new Error(`--key-from: ${fichier} must have mode 600`);
  const racine = realpathSync(join(here, '..', '..'));
  if (realpathSync(fichier).startsWith(racine + '/')
    && spawnSync('git', ['-C', racine, 'check-ignore', '-q', '--', realpathSync(fichier)]).status !== 0) {
    throw new Error(`--key-from: ${fichier} lies in this tree and is not ignored by git`);
  }
  const m = readFileSync(fichier, 'utf8').match(new RegExp(`^${nom}=(.*)$`, 'm'));
  const v = m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
  if (!v) throw new Error(`variable ${nom} introuvable dans ${fichier} (lue par nom)`);
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(v)) throw new Error(`variable ${nom}: not a private key (64 hex digits); its value is not shown`);
  return v;
}
