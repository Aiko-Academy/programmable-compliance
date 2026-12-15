// SPDX-License-Identifier: AGPL-3.0
// Ratchet of the service's signing wallets built from a raw key value (unit D, fix/dev-key-reads). ethers echoes a
// malformed value in its own error text, so each such site was reviewed: transfert.ts (the dev key of the settle route),
// repo.ts (oracle() and signataire()), stablecoin.ts (signataire()) read their key through keyFrom
// (server/src/private-key.ts); livre.ts (corridorSource) swallows its error and keeps only the address. The SDK's P-256
// signer joined the count with unit S (fix/signer-key-file): its constructor hands a raw key to ethers' getBytes, which
// echoes a malformed one; regles.ts (chargerSignataire) checks the content of its key file with isPrivateKey first. A new
// site, or one moved to another file, fails here until it is reviewed and listed. Counted on the non-test sources of
// server/src, comments removed: `new Wallet(`, `new SigningKey(`, `new BaseWallet(`, `new HDNodeWallet(`, the Wallet.from*
// readers of key material, and `new InstitutionSigner(` (bare or through a namespace import). Wallet.createRandom() and
// InstitutionSigner.random() take no value and are not counted.
// Run: cd server && node --import tsx --test src/wallet-sites.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = dirname(fileURLToPath(import.meta.url));
/** The reviewed sites, per file (paths relative to server/src). */
const LISTED: Record<string, number> = { 'livre.ts': 1, 'regles.ts': 1, 'repo.ts': 2, 'stablecoin.ts': 1, 'transfert.ts': 1 };

const SITE = /\bnew\s+(?:ethers\s*\.\s*)?(?:Wallet|SigningKey|BaseWallet|HDNodeWallet)\s*\(|\b(?:Wallet|HDNodeWallet)\s*\.\s*(?:fromPhrase|fromEncryptedJson|fromEncryptedJsonSync|fromExtendedKey|fromSeed|fromMnemonic)\s*\(|\bnew\s+(?:[A-Za-z_$][\w$]*\s*\.\s*)?InstitutionSigner\s*\(/g;
/** Block comments, then line comments (a `//` after a colon or a quote is a URL in a string, kept). */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'node_modules' ? [] : sources(p);
    return /\.(?:ts|mts|cts|js|mjs)$/.test(f) && !/\.test\.[cm]?[tj]s$/.test(f) && !f.endsWith('.d.ts') ? [p] : [];
  });
}

test('the service builds signing wallets from raw values only at the reviewed sites', () => {
  const found: Record<string, number> = {};
  for (const f of sources(SRC)) {
    const n = (code(readFileSync(f, 'utf8')).match(SITE) ?? []).length;
    if (n) found[relative(SRC, f)] = n;
  }
  assert.deepEqual(found, LISTED, 'a wallet or signer built from a raw value outside the reviewed list: read its key through keyFrom (a key file: check it with isPrivateKey), then list the site here');
});

test('the count sees an InstitutionSigner built from a value, and not one born at random or in a comment', () => {
  const count = (s: string) => (code(s).match(SITE) ?? []).length;
  const samples = [
    'new InstitutionSigner(cle as Hex, org)',
    'const s = new  InstitutionSigner (cle, org);',
    'new toolkit.InstitutionSigner(cle, org)',
    'InstitutionSigner.random(org)',
    '// new InstitutionSigner(cle, org)',
    'new Wallet(cle)',
    'Wallet.createRandom()',
  ];
  assert.deepEqual(samples.map(count), [1, 1, 1, 0, 0, 1, 0]);
});
