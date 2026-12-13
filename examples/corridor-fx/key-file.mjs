// The one reader of a key file by name (`--key-from FILE:NAME`), shared by sanctions-roots.mjs (the keeper of the
// sanctions root) and vlei/attester/attester.mjs (the keeper of the vLEI wallet bindings). A value is returned, never
// printed; it reaches a wallet only once it is known to be 64 hex digits, so no library error can echo it.
import { readFileSync, lstatSync, realpathSync, statSync, accessSync, constants } from 'node:fs';
import { join, dirname, delimiter, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));

// git runs as test-layerzero/run-step.mjs runs it: the first git of an absolute folder of PATH (a relative entry would
// be read from the caller's folder), with the caller's PATH and HOME and nothing else of the caller's environment (no
// ENV_FILE, no key under a key's name, no GIT_DIR or GIT_CONFIG_PARAMETERS), no global or system configuration, no lazy
// fetch, no optional lock, and no fsmonitor, ignore file or attributes file of a configuration: check-ignore runs the
// core.fsmonitor the repository's config names unless told not to.
const GIT_OVERRIDES = ['-c', 'core.fsmonitor=false', '-c', 'core.excludesFile=/dev/null', '-c', 'core.attributesFile=/dev/null'];

function gitRun(args) {
  const git = (process.env.PATH ?? '').split(delimiter).filter((d) => isAbsolute(d)).map((d) => join(d, 'git'))
    .find((p) => { try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; } });
  if (!git) throw new Error('--key-from: no git in the absolute folders of PATH, to ask whether the key file is ignored');
  const env = { GIT_NO_LAZY_FETCH: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0' };
  for (const k of ['PATH', 'HOME']) if (process.env[k] !== undefined) env[k] = process.env[k];
  return spawnSync(git, [...GIT_OVERRIDES, ...args], { env, stdio: 'ignore' });
}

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
    && gitRun(['-C', racine, 'check-ignore', '-q', '--', realpathSync(fichier)]).status !== 0) {
    throw new Error(`--key-from: ${fichier} lies in this tree and is not ignored by git`);
  }
  const m = readFileSync(fichier, 'utf8').match(new RegExp(`^${nom}=(.*)$`, 'm'));
  const v = m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
  if (!v) throw new Error(`variable ${nom} introuvable dans ${fichier} (lue par nom)`);
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(v)) throw new Error(`variable ${nom}: not a private key (64 hex digits); its value is not shown`);
  return v;
}
