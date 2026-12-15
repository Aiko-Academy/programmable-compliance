// SPDX-License-Identifier: AGPL-3.0
// Witness of the data folder's mode (unit M, fix/data-folder-mode), written before the code. PC_DATA_DIR holds the
// service's key files (signer.key, or dev-signer.key in dev-keys mode, and oracle.key) and its records (*.jsonl). It has
// two creators, and the first one to run decides its mode: the record store (the Collection constructor of magasin.ts,
// run at module load by the top-level collections) and the key file helper (prepareKeyFile of key-file.ts, through
// chargerSignataire in regles.ts and oracle() in repo.ts). Today both create it with no mode, so it is born 0777 less the
// umask: 0775 under umask 002, and a member of the service's group could place a key file in it before the first load,
// which a loader would then adopt (a regular file found at the key path is read, by design).
// Pinned (the owner chose "creation only", 2026-12-15 17:33 UTC): when the data folder is missing, each creator makes it
// with mode 0700, under umask 002 and under umask 022 alike; an existing data folder keeps its mode (0755 here) after
// each of them runs. This file runs in the signer.key mode (dev keys off, on the served chain Hoodi);
// dev-data-folder-mode.test.ts runs it again in the dev-keys mode (dev-signer.key on a dev chain).
// How: the umask is set by process.umask for each case and given back after it; the data folder is removed before each
// case so the creator under test is the one that makes it. Keys are made by the loaders themselves and never read or
// shown here; nothing leaves the machine (PC_RPC points at a closed port on 127.0.0.1 and no call reaches it).
// Run: cd server && node --import tsx --test src/data-folder-mode.test.ts src/dev-data-folder-mode.test.ts
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { id } from 'ethers';

const DEV = (globalThis as Record<symbol, unknown>)[Symbol.for('pc.data-folder-mode.mode')] === 'dev-keys';

const root = mkdtempSync(join(tmpdir(), DEV ? 'pc-dev-data-mode-' : 'pc-data-mode-'));
const DATA = join(root, 'data');
const DEPLOYMENTS = join(root, 'deployments');
const CHAIN = DEV ? 31337 : 560048;
const SIGNER_FILE = join(DATA, DEV ? 'dev-signer.key' : 'signer.key');
const ORACLE_FILE = join(DATA, 'oracle.key');
const A = (n: number) => `0x${String(n).padStart(40, '0')}`;
const KEY_VARIABLE = /^PC_(?:DEV_|REPO_)?KEY_/;

// the environment the modules read when they load: the data and the pack deployment under the temporary folder, no key
// of the calling shell, no settlement node, an RPC on a closed local port; dev keys on a dev chain, or off on the served
// chain with its trust tracker (the signer's org)
for (const k of Object.keys(process.env)) if (KEY_VARIABLE.test(k)) delete process.env[k];
if (DEV) process.env.PC_DEV_KEYS = '1';
else delete process.env.PC_DEV_KEYS;
Object.assign(process.env, { PC_DATA_DIR: DATA, PC_DEPLOYMENTS_DIR: DEPLOYMENTS, PC_CHAIN_ID: String(CHAIN), PC_RPC: 'http://127.0.0.1:9' });
delete process.env.PC_NODE_URL;
mkdirSync(DEPLOYMENTS, { recursive: true });
writeFileSync(join(DEPLOYMENTS, `${CHAIN}.json`), JSON.stringify({ chainId: CHAIN, block: 1, owner: A(40), PolicyManager: A(50), InstitutionSignatureVerifier: A(51) }));
if (!DEV) writeFileSync(join(DEPLOYMENTS, `${CHAIN}-trust.json`), JSON.stringify({ attestationDomain: A(51), serviceSignerOrg: id('unit M: the service signer org'), block: 1 }));

const { Collection } = await import('./magasin.js');
const { chargerSignataire } = await import('./regles.js');
const { oracle } = await import('./repo.js');

after(() => { rmSync(root, { recursive: true, force: true }); });

/** The permission bits of `p`, or undefined when nothing stands there. */
const modeOf = (p: string) => { const st = lstatSync(p, { throwIfNoEntry: false }); return st === undefined ? undefined : st.mode & 0o777; };
const octal = (m: number | undefined) => (m === undefined ? 'absent' : `0${m.toString(8)}`);
/** Runs `f` under `mask`, the process umask given back whatever happens. */
const underUmask = <T>(mask: number, f: () => T): T => { const was = process.umask(mask); try { return f(); } finally { process.umask(was); } };

/** The three creators of the data folder, each called the way the service calls it. */
const CREATORS: { label: string; run: () => void; keyFile?: string }[] = [
  { label: 'the record store (new Collection)', run: () => { new Collection<{ id: string }>('unit-m-probe'); } },
  { label: `chargerSignataire (${DEV ? 'dev-signer.key' : 'signer.key'})`, run: () => { chargerSignataire(); }, keyFile: SIGNER_FILE },
  { label: 'oracle() (oracle.key)', run: () => { oracle(); }, keyFile: ORACLE_FILE },
];
// oracle.key is the same file in both modes: its creator runs once, in the signer.key mode
const RUN = DEV ? CREATORS.filter((c) => !c.label.startsWith('oracle')) : CREATORS;

for (const c of RUN) {
  for (const mask of [0o002, 0o022]) {
    test(`${c.label} creates a missing data folder with mode 0700 under umask ${octal(mask)}`, () => {
      rmSync(DATA, { recursive: true, force: true });
      underUmask(mask, c.run);
      assert.deepEqual(
        { dataFolder: octal(modeOf(DATA)), ...(c.keyFile ? { keyFile: octal(modeOf(c.keyFile)) } : {}) },
        {
          dataFolder: '0700', // unit M spec 1 (NEED.md): a data folder the service creates is 0700 whatever the umask
          ...(c.keyFile ? { keyFile: '0600' } : {}), // pinned by key-reads.test.ts (unit O: a missing file still created 0600) and key-file.ts:50
        },
      );
    });
  }
}

test(`an existing data folder with mode 0755 keeps it after ${RUN.map((c) => c.label).join(', ')} (creation only)`, () => {
  rmSync(DATA, { recursive: true, force: true });
  mkdirSync(DATA);
  chmodSync(DATA, 0o755);
  const seen = RUN.map((c) => { underUmask(0o002, c.run); return { creator: c.label, dataFolder: octal(modeOf(DATA)) }; });
  // unit M spec 2 (NEED.md, owner 2026-12-15 17:33 UTC "Creation only"): an existing data folder is left as it is
  assert.deepEqual(seen, RUN.map((c) => ({ creator: c.label, dataFolder: '0755' })));
});
