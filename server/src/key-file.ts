// SPDX-License-Identifier: AGPL-3.0
// The service's key files under PC_DATA_DIR, as their two loaders read them: signer.key (dev-signer.key in dev-keys mode)
// by chargerSignataire in regles.ts, oracle.key by oracle() in repo.ts. The routes answer a loader's refusal with its
// message in an HTTP 500 body, so a refusal names the file by its base name under PC_DATA_DIR only: a failure of node:fs
// is refused by a plain Error naming Node's error code, never Node's own error (its message and properties carry the
// absolute path). The read goes through a descriptor opened read-only and non-blocking and checked with fstat before any
// byte is read, so a directory or a FIFO at the path is refused at once, nothing read from it.
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A key file of the service, as its loader names it in a refusal. */
export interface KeyFile {
  /** The folder of the service's key files: PC_DATA_DIR. */
  dir: string;
  /** The file's base name, the only name a refusal gives. */
  name: string;
  /** What the file is, as its refusals open: "the oracle key file". */
  what: string;
}

/** The loader's refusal of an entry at the key path that is not a regular file (a dangling link, a directory, a FIFO). */
const notAFile = (k: KeyFile) => new Error(`${k.what} (${k.name} under PC_DATA_DIR) is not a regular file (a symbolic link to no file, or another entry): no key is created through it, and it is left as it is`);

/** The refusal of a failure of node:fs on the key file: its base name under PC_DATA_DIR and Node's error code only (no
 *  path, no cause, no other property). */
const fsRefusal = (k: KeyFile, e: unknown) => {
  const code = (e as { code?: unknown } | null | undefined)?.code;
  const told = typeof code === 'string' && /^E[A-Z0-9_]+$/.test(code) ? code : 'without a code';
  return new Error(`${k.what} (${k.name} under PC_DATA_DIR) cannot be loaded: file system error ${told} (no path is shown)`);
};

/** One call of node:fs on the key file, its failure refused by fsRefusal. */
function fsCall<T>(k: KeyFile, call: () => T): T {
  try { return call(); } catch (e) { throw fsRefusal(k, e); }
}

/**
 * Makes the data folder, mode 0700 when it is missing (an existing folder keeps its mode), and looks at the key path (an
 * lstat): a missing key file is born here with `make()` as its text, with flag 'wx' (O_CREAT|O_EXCL, so a link at the path
 * is never followed) and mode 0600; true when it was. A link that resolves to no file is refused and left as it is. When
 * another writer creates the path in the window, a regular file is left for readKeyFile, as if it had been found, and
 * anything else is refused.
 */
export function prepareKeyFile(k: KeyFile, make: () => string): boolean {
  fsCall(k, () => mkdirSync(k.dir, { recursive: true, mode: 0o700 }));
  const f = join(k.dir, k.name);
  const st = fsCall(k, () => lstatSync(f, { throwIfNoEntry: false }));
  if (st?.isSymbolicLink() && !existsSync(f)) throw notAFile(k);
  if (st) return false;
  const text = make();
  try { writeFileSync(f, text, { mode: 0o600, flag: 'wx' }); return true; } catch (e) {
    if ((e as { code?: unknown } | null | undefined)?.code !== 'EEXIST') throw fsRefusal(k, e);
  }
  if (!fsCall(k, () => lstatSync(f, { throwIfNoEntry: false }))?.isFile()) throw notAFile(k);
  return false;
}

/**
 * The text of the key file, read through a descriptor opened read-only and non-blocking (a link is followed, so a link to
 * a regular file is read through it, and a dangling one gives ENOENT) and checked with fstat to be a regular file before
 * any byte is read: anything else is refused like a dangling link, nothing read from it. The descriptor is closed in
 * every path.
 */
export function readKeyFile(k: KeyFile): string {
  const fd = fsCall(k, () => openSync(join(k.dir, k.name), constants.O_RDONLY | constants.O_NONBLOCK));
  try {
    if (!fsCall(k, () => fstatSync(fd)).isFile()) throw notAFile(k);
    return fsCall(k, () => readFileSync(fd, 'utf8'));
  } finally {
    fsCall(k, () => closeSync(fd));
  }
}
