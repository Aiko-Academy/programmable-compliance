// SPDX-License-Identifier: AGPL-3.0
// The service's key files under PC_DATA_DIR, as their two loaders read them: signer.key (dev-signer.key in dev-keys mode)
// by chargerSignataire in regles.ts, oracle.key by oracle() in repo.ts. The routes answer a loader's refusal with its
// message in an HTTP 500 body, so a refusal names the file by its base name under PC_DATA_DIR only: a failure of node:fs
// is refused by a plain Error naming Node's error code, never Node's own error (its message and properties carry the
// absolute path). The read goes through a descriptor opened read-only and non-blocking and checked with fstat before any
// byte is read, so a directory or a FIFO at the path is refused at once, nothing read from it. That read, readRegularFile,
// is also the one of the pack trackers (lire in config.ts), each reader naming its file in its own refusals, and, through
// readRegularFileOrNull, of the corridor tracker (livre.ts) and the corridor pass checks (lz-pass.ts).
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

/** Node's error code of a failure of node:fs, as a refusal tells it: the code when it has the shape of one (EACCES,
 *  ELOOP...), else "without a code"; nothing else the error carries. */
export const fsCodeOf = (e: unknown): string => {
  const code = (e as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && /^E[A-Z0-9_]+$/.test(code) ? code : 'without a code';
};

/** The refusal of a failure of node:fs on the key file: its base name under PC_DATA_DIR and Node's error code only (no
 *  path, no cause, no other property). */
const fsRefusal = (k: KeyFile, e: unknown) =>
  new Error(`${k.what} (${k.name} under PC_DATA_DIR) cannot be loaded: file system error ${fsCodeOf(e)} (no path is shown)`);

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

/** How a reader of a file refuses: a failure of node:fs (given that failure), and an entry that is not a regular file. */
export interface FileRefusals { fs: (e: unknown) => Error; notAFile: () => Error }

/**
 * The text of the file at `path`, read through a descriptor opened read-only and non-blocking (a link is followed, so a
 * link to a regular file is read through it) and checked with fstat to be a regular file before any byte is read:
 * anything else is refused by `r.notAFile`, nothing read from it. Null when the open finds no entry (ENOENT: nothing at
 * the path, a dangling link, a missing folder); any other failure of node:fs is refused by `r.fs`. The descriptor is
 * closed in every path.
 */
export function readRegularFile(path: string, r: FileRefusals): string | null {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK); } catch (e) {
    if ((e as { code?: unknown } | null | undefined)?.code === 'ENOENT') return null;
    throw r.fs(e);
  }
  const call = <T>(f: () => T): T => { try { return f(); } catch (e) { throw r.fs(e); } };
  try {
    if (!call(() => fstatSync(fd)).isFile()) throw r.notAFile();
    return call(() => readFileSync(fd, 'utf8'));
  } finally {
    call(() => closeSync(fd));
  }
}

/**
 * The text of the regular file at `path`, read by readRegularFile, or null for anything else: nothing at the path, an
 * entry that is not a regular file (a directory, a FIFO: refused before any byte is read, so the read never waits on
 * one), or any other failure of node:fs. For the readers whose every failure is one value: the corridor tracker
 * (corridorSource in livre.ts), the vLEI roots and the launcher's lock (lz-pass.ts).
 */
export function readRegularFileOrNull(path: string): string | null {
  const refused = () => new Error('not read');
  try { return readRegularFile(path, { fs: refused, notAFile: refused }); } catch { return null; }
}

/**
 * The text of the key file, read by readRegularFile: an entry that is not a regular file is refused like a dangling
 * link, and nothing at the path (the file was prepared before) is a failure of node:fs like any other, ENOENT.
 */
export function readKeyFile(k: KeyFile): string {
  const text = readRegularFile(join(k.dir, k.name), { fs: (e) => fsRefusal(k, e), notAFile: () => notAFile(k) });
  if (text === null) throw fsRefusal(k, { code: 'ENOENT' });
  return text;
}
