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

/** True when a variable's NAME looks like a key value pasted in its place: hexadecimal digits only, 32 or more, any
 *  case, with or without a leading 0x or 0X. Such a NAME is refused and never shown. */
export function looksLikeKey(name) {
  return typeof name === 'string' && /^(0[xX])?[0-9a-fA-F]{32,}$/.test(name);
}

/** True when a variable's NAME may be shown in an error: upper case letters, digits and _, and not a key value. */
export function isShowableName(name) {
  return typeof name === 'string' && /^[A-Z0-9_]+$/.test(name) && !looksLikeKey(name);
}

/** Reads `NAME` in `FILE` for `--key-from FILE:NAME`. Trust rule C: FILE is a regular file of this user, mode 600, not a
 *  link, and ignored by git when it lies in this tree. The value is returned, never printed, and an error names the
 *  variable only.  */
export function cleDepuis(spec) {
  const i = spec.lastIndexOf(':');
  if (i < 1) throw new Error('--key-from expected: FILE:NAME');
  const file = spec.slice(0, i), name = spec.slice(i + 1);
  if (looksLikeKey(name)) throw new Error("--key-from: the NAME looks like a key value, not a variable's name; it is not shown");
  if (!isShowableName(name)) throw new Error('--key-from: the NAME is upper case letters, digits and _');
  const s = lstatSync(file);
  if (!s.isFile()) throw new Error(`--key-from: ${file} is not a regular file (a link is refused)`);
  if (typeof process.getuid === 'function' && s.uid !== process.getuid()) throw new Error(`--key-from: ${file} is not this user's`);
  if ((s.mode & 0o777) !== 0o600) throw new Error(`--key-from: ${file} must have mode 600`);
  const root = realpathSync(join(here, '..', '..'));
  if (realpathSync(file).startsWith(root + '/')
    && gitRun(['-C', root, 'check-ignore', '-q', '--', realpathSync(file)]).status !== 0) {
    throw new Error(`--key-from: ${file} lies in this tree and is not ignored by git`);
  }
  const m = readFileSync(file, 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'));
  const v = m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
  if (!v) throw new Error(`variable ${name} not found in ${file} (read by name)`);
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(v)) throw new Error(`variable ${name}: not a private key (64 hex digits); its value is not shown`);
  return v;
}
