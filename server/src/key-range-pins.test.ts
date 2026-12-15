// SPDX-License-Identifier: AGPL-3.0
// Regression pins of the curve libraries' refusal of an out-of-range private key (unit N, fix/p256-range), written with
// the range witnesses of signer-key.test.ts and dev-signer-key.test.ts. The keys they cover: on P-256, the service signer
// key file (signer.key or dev-signer.key under PC_DATA_DIR, read by chargerSignataire, regles.ts), which reaches the SDK's
// InstitutionSigner (through @noble/curves, allowed as ^1.9.0); on secp256k1, the settlement keys read through keyFrom
// (private-key.ts) and the oracle key file (oracle.key under PC_DATA_DIR, read by oracle(), repo.ts), which reach ethers'
// Wallet (through the curve library ethers bundles). keyFrom checks the shape only, so a settlement key of the right
// shape outside [1, n - 1] still reaches ethers; the two key files are range-checked by their loaders with node:crypto
// (oracle.key from unit O, fix/oracle-key-range, witnessed by key-reads.test.ts). A library's error reaches the routes'
// 500 bodies. Both libraries refuse such a value today without quoting it; these pins fail the suite on the day a library
// upgrade starts quoting it, in hex or in decimal. The SDK is the build the server loads
// (programmable-compliance-toolkit), and ethers the one the server resolves.
// The curve orders are read at run time from OpenSSL's explicit curve parameters (an SPKI exported by node:crypto with
// paramEncoding 'explicit'), never written as a literal, and checked against the curve itself: (n - 1)G is -G. The values
// tried are public constants (0, n, 2^256 - 1), never a key. No network, chain or key file.
// Run: cd server && node --import tsx --test src/key-range-pins.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, generateKeyPairSync } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inspect } from 'node:util';
import { Wallet, id, version as ethersVersion } from 'ethers';
import { InstitutionSigner, type Hex } from 'programmable-compliance-toolkit';

/** One DER element at offset `o`: its tag and the bounds of its content (definite lengths, as OpenSSL writes them). */
const der = (b: Buffer, o: number) => {
  let len = b[o + 1], head = 2;
  if (len & 0x80) { const k = len & 0x7f; len = 0; for (let i = 0; i < k; i++) len = len * 256 + b[o + 2 + i]; head = 2 + k; }
  return { tag: b[o], start: o + head, end: o + head + len };
};
const children = (b: Buffer, node: { start: number; end: number }) => {
  const out: ReturnType<typeof der>[] = [];
  for (let o = node.start; o < node.end; o = out[out.length - 1].end) out.push(der(b, o));
  return out;
};
const integer = (b: Buffer, node: { start: number; end: number }) => BigInt(`0x${b.subarray(node.start, node.end).toString('hex')}`);
/** A named curve's parameters as OpenSSL states them (SEC 1, C.2): SubjectPublicKeyInfo ::= SEQUENCE { SEQUENCE { id-ecPublicKey,
 *  ECParameters }, BIT STRING }, ECParameters ::= SEQUENCE { version, fieldID SEQUENCE { prime-field, p }, curve, base, order,
 *  cofactor }. The key pair is thrown away: only the parameters are read. */
const curveParams = (curve: string) => {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: curve, paramEncoding: 'explicit' });
  const b = publicKey.export({ type: 'spki', format: 'der' });
  const [algorithm] = children(b, der(b, 0));
  const [, parameters] = children(b, algorithm);
  const [, fieldId, , base, order, cofactor] = children(b, parameters);
  const [, prime] = children(b, fieldId);
  const g = b.subarray(base.start, base.end).toString('hex'); // uncompressed: 04, x, y
  return { n: integer(b, order), h: integer(b, cofactor), p: integer(b, prime), gx: `0x${g.slice(2, 66)}`, gy: `0x${g.slice(66, 130)}` };
};
const P256 = curveParams('prime256v1');
const K1 = curveParams('secp256k1');
const MAX = (1n << 256n) - 1n;
/** A 256-bit integer as 0x and 64 hex digits: the shape of a key file and of a point coordinate. */
const hex64 = (v: bigint) => `0x${v.toString(16).padStart(64, '0')}`;
/** The public point of a scalar on a curve, computed by node:crypto (OpenSSL), never by a library under test. */
const pointOf = (curve: string, key: string) => {
  const e = createECDH(curve);
  e.setPrivateKey(Buffer.from(key.slice(2), 'hex'));
  const h = e.getPublicKey('hex');
  return { x: `0x${h.slice(2, 66)}`, y: `0x${h.slice(66, 130)}` };
};

/** What an error shows: its message, its stack and every own property. */
const shown = (e: unknown) => e instanceof Error
  ? [e.message, String(e.stack), ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message').map((p) => inspect((e as unknown as Record<string, unknown>)[p], { depth: 8 }))].join('\n')
  : inspect(e, { depth: 8 });
const runs = (digits: string) => Array.from({ length: Math.max(0, digits.length - 11) }, (_, i) => digits.slice(i, i + 12));
/** The runs of 12 digits of `v` found in `text`: its 64 hex digits, and its decimal digits (a range error may print a bigint). */
const quoted = (v: bigint, text: string) => {
  const hay = text.toLowerCase();
  return [...new Set([...runs(v.toString(16).padStart(64, '0')), ...runs(v.toString(10))])].filter((r) => hay.includes(r)).length;
};
/** Any run of 8 hex digits masked: an error can be shown in the test output without its value. */
const mask = (s: string) => s.replace(/[0-9a-fA-F]{8,}/g, '<hex>').replace(/\r/g, '<CR>').replace(/\n/g, '<LF>');

/** The version of the curve library a module resolves (a diagnostic: the pins hold for this version). */
const curvesVersion = (fromFile: string, subpath: string) => {
  try {
    let d = dirname(createRequire(fromFile).resolve(`@noble/curves/${subpath}`));
    while (!existsSync(join(d, 'package.json')) || (JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')) as { name?: string }).name !== '@noble/curves') d = dirname(d);
    return (JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')) as { version: string }).version;
  } catch (e) { return `not found (${mask(e instanceof Error ? e.message : String(e)).slice(0, 120)})`; }
};
const here = createRequire(import.meta.url);

test('the curve orders read from OpenSSL are the orders: 256-bit primes of cofactor 1, 1 gives G and n - 1 gives -G', () => {
  const seen = [], expected = [];
  for (const [curve, c] of [['prime256v1', P256], ['secp256k1', K1]] as const) {
    seen.push({ curve, bits: c.n.toString(2).length, cofactor: c.h, one: pointOf(curve, hex64(1n)), nMinusOne: pointOf(curve, hex64(c.n - 1n)) });
    expected.push({ curve, bits: 256, cofactor: 1n, one: { x: c.gx, y: c.gy }, nMinusOne: { x: c.gx, y: hex64(c.p - BigInt(c.gy)) } });
  }
  assert.deepEqual(seen, expected);
});

test('pin: the SDK\'s InstitutionSigner refuses 0, n and 2^256 - 1 on P-256 without quoting the value', (t) => {
  t.diagnostic(`@noble/curves as the SDK resolves it: ${curvesVersion(here.resolve('programmable-compliance-toolkit'), 'p256')}`);
  const org = id('unit N: a pin org') as Hex;
  const values: [string, bigint][] = [['0', 0n], ['n', P256.n], ['2^256 - 1', MAX]];
  const seen = values.map(([label, v]) => {
    try { new InstitutionSigner(hex64(v) as Hex, org); return { label, threw: false, quotedRuns: 0 }; } catch (e) {
      t.diagnostic(`${label}: ${mask(e instanceof Error ? e.message : String(e)).slice(0, 200)}`);
      return { label, threw: true, quotedRuns: quoted(v, shown(e)) };
    }
  });
  assert.deepEqual(seen, values.map(([label]) => ({ label, threw: true, quotedRuns: 0 })));
});

test('pin: ethers\' Wallet refuses 0, n and 2^256 - 1 on secp256k1 without quoting the value', (t) => {
  t.diagnostic(`ethers ${ethersVersion}; @noble/curves as ethers resolves it: ${curvesVersion(here.resolve('ethers'), 'secp256k1')}`);
  const values: [string, bigint][] = [['0', 0n], ['n', K1.n], ['2^256 - 1', MAX]];
  const seen = values.map(([label, v]) => {
    try { new Wallet(hex64(v)); return { label, threw: false, quotedRuns: 0 }; } catch (e) {
      t.diagnostic(`${label}: ${mask(e instanceof Error ? e.message : String(e)).slice(0, 200)}`);
      return { label, threw: true, quotedRuns: quoted(v, shown(e)) };
    }
  });
  assert.deepEqual(seen, values.map(([label]) => ({ label, threw: true, quotedRuns: 0 })));
});
