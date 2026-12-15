// SPDX-License-Identifier: AGPL-3.0
// Witness of the server's key reader (unit D, fix/dev-key-reads), written before the code. The service builds signing
// wallets from raw key values, and ethers echoes a malformed value in its own error text, which the routes' catch-all
// returns in an HTTP body. The server compiles only server/src, so it carries its own reader, server/src/private-key.ts,
// with exactly the contract of the corridor's reader, examples/corridor-fx/private-key.mjs: isPrivateKey(value) and
// keyFrom(name, env). The reference is loaded from that file at run time and each input goes to both: the same value
// returned or the same message thrown. The server module is loaded at run time too, so a missing file or export fails
// an assertion, not the module link. Throwaway keys only (Wallet.createRandom at run time), no key file, no network.
// Run: cd server && node --import tsx --test src/private-key.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { Wallet } from 'ethers';

type Reader = { isPrivateKey: (value: unknown) => boolean; keyFrom: (name: unknown, env: unknown) => unknown };

// the reference contract: loaded by a computed URL, outside the server's rootDir, so the type check never follows it
const REFERENCE_URL = new URL('../../examples/corridor-fx/private-key.mjs', import.meta.url).href;
const reference = (await import(REFERENCE_URL)) as Reader;
const loaded = await import('./private-key.js').then((m) => ({ m: m as unknown, e: undefined }), (e: unknown) => ({ m: undefined, e }));

/** The server's reader, or an assertion failure that says why it is not there. */
const server = (): Reader => {
  const why = (loaded.e as { code?: string; message?: string } | undefined);
  assert.ok(loaded.m, `server/src/private-key.ts loads (${why?.code || why?.message || 'no error'})`);
  const m = loaded.m as Partial<Reader>;
  assert.equal(typeof m.isPrivateKey, 'function', 'server/src/private-key.ts exports isPrivateKey(value)');
  assert.equal(typeof m.keyFrom, 'function', 'server/src/private-key.ts exports keyFrom(name, env)');
  return m as Reader;
};

const fresh = () => Wallet.createRandom().privateKey;
/** Every run of 12 hex digits of a key (or of any text holding one). */
const runsOf = (s: string) => { const h = s.replace(/^0x/i, '').toLowerCase(); return Array.from({ length: Math.max(0, h.length - 11) }, (_, i) => h.slice(i, i + 12)).filter((r) => /^[0-9a-f]{12}$/.test(r)); };
const leakedRuns = (secrets: string[], text: string) => { const hay = text.toLowerCase(); return secrets.flatMap(runsOf).filter((r) => hay.includes(r)).length; };
/** What an error shows: its message, its stack and every own property. */
const shown = (e: unknown) => e instanceof Error
  ? [e.message, String(e.stack), ...Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message').map((p) => inspect((e as unknown as Record<string, unknown>)[p], { depth: 8 }))].join('\n')
  : inspect(e, { depth: 8 });
/** Any run of 8 hex digits masked: an outcome can be printed in a failure without printing a key. */
const mask = (s: string) => s.replace(/[0-9a-fA-F]{8,}/g, '<hex>').replace(/\r/g, '<CR>').replace(/\n/g, '<LF>');

/** The seven malformed shapes of a real key, each a value an operator or an editor can leave in an environment file. */
const SHAPES: [string, (k: string) => string][] = [
  ['leading space', (k) => ` ${k}`],
  ['trailing space', (k) => `${k} `],
  ['trailing carriage return', (k) => `${k}\r`],
  ['no 0x prefix', (k) => k.slice(2)],
  ['63 hex digits', (k) => k.slice(0, -1)],
  ['65 hex digits', (k) => `${k}f`],
  ['a non-hex character', (k) => `${k.slice(0, 40)}g${k.slice(41)}`],
];

/** What a call did, printable: the value given back unchanged, another value, or the message and extra fields of the error. */
const outcome = (f: () => unknown, given: unknown) => {
  try {
    const v = f();
    return { returned: v === given ? 'the value, unchanged' : `${typeof v}${typeof v === 'string' ? ` of length ${v.length}` : ''}` };
  } catch (e) {
    if (!(e instanceof Error)) return { threw: `a non-Error ${typeof e}` };
    return { threw: mask(e.message), extraFields: Object.getOwnPropertyNames(e).filter((p) => p !== 'stack' && p !== 'message') };
  }
};

test('isPrivateKey: the same verdict as the corridor reader on well-formed, malformed and absurd values', () => {
  const { isPrivateKey } = server();
  const k = fresh();
  const values: [string, unknown][] = [
    ['a well-formed key', k],
    ['a well-formed key in upper-case hex digits', `0x${k.slice(2).toUpperCase()}`],
    ...SHAPES.map(([label, f]): [string, unknown] => [label, f(fresh())]),
    ['a 0X prefix', `0X${k.slice(2)}`],
    ['66 hex digits', `${k}ab`],
    ['0x alone', '0x'],
    ['an empty string', ''],
    ['undefined', undefined],
    ['null', null],
    ['a number', 12345],
    ['the key as 32 bytes', Buffer.from(k.slice(2), 'hex')],
    ['a String object', new String(k)],
    ['an object whose text is the key', { toString: () => k }],
  ];
  const verdicts = (f: (v: unknown) => boolean) => values.map(([label, v]) => ({ label, verdict: outcome(() => f(v), undefined) }));
  assert.deepEqual(verdicts(isPrivateKey), verdicts(reference.isPrivateKey), 'isPrivateKey gives the corridor reader\'s verdict on each value');
  // pinned literally as well, so a change of the reference cannot make the two agree on a wrong answer
  assert.equal(isPrivateKey(k), true, 'a well-formed key reads as a key');
  assert.equal(isPrivateKey(`${k}\r`), false, 'a key with a trailing carriage return does not');
});

test('keyFrom: the same value or the same message as the corridor reader, for every value and name shape', () => {
  const { keyFrom } = server();
  const NAME = 'PC_KEY_FRBK';
  const k = fresh();
  const upperHex = fresh().slice(2).toUpperCase();
  const ONLY_IN_PROCESS = 'PC_UNIT_D_ONLY_IN_PROCESS_KEY';
  const cases: [string, unknown, unknown][] = [
    ['a well-formed key', NAME, { [NAME]: k }],
    ['a well-formed key in upper-case hex digits', NAME, { [NAME]: `0x${k.slice(2).toUpperCase()}` }],
    ...SHAPES.map(([label, f]): [string, unknown, unknown] => [label, NAME, { [NAME]: f(fresh()) }]),
    ['a 0X prefix', NAME, { [NAME]: `0X${k.slice(2)}` }],
    ['66 hex digits', NAME, { [NAME]: `${k}ab` }],
    ['a missing variable', NAME, {}],
    ['an empty variable', NAME, { [NAME]: '' }],
    ['a null variable', NAME, { [NAME]: null }],
    ['a non-string value', NAME, { [NAME]: 12345 }],
    ['no environment object', NAME, undefined],
    ['a variable set only in the process environment', ONLY_IN_PROCESS, {}],
    ['a malformed name: lower case', 'pc_key_frbk', { pc_key_frbk: k }],
    ['a malformed name: no underscore', 'PCKEY', { PCKEY: k }],
    ['a malformed name: a double underscore', 'PC__KEY', { PC__KEY: k }],
    ['a malformed name: a trailing underscore', 'PC_KEY_', { PC_KEY_: k }],
    ['a malformed name: a leading digit', '1PC_KEY', { '1PC_KEY': k }],
    ['a malformed name: a space', 'PC_KEY FRBK', { 'PC_KEY FRBK': k }],
    ['an empty name', '', { '': k }],
    ['a name that is an upper-case hex key', upperHex, { [upperHex]: k }],
    ['a name that is an upper-case hex key with 0X', `0X${upperHex}`, { [`0X${upperHex}`]: k }],
    ['a name that is not a string', 42, { 42: k }],
  ];
  const secrets = (env: unknown, name: unknown) => [k, upperHex, ...Object.values((env ?? {}) as Record<string, unknown>).filter((v): v is string => typeof v === 'string'), ...(typeof name === 'string' ? [name] : [])];
  const run = (f: Reader['keyFrom']) => cases.map(([label, name, env]) => {
    const given = (env as Record<string, unknown> | undefined)?.[name as string];
    return { label, outcome: outcome(() => f(name, env), given) };
  });
  process.env[ONLY_IN_PROCESS] = fresh();
  let ours, theirs;
  try { ours = run(keyFrom); theirs = run(reference.keyFrom); } finally { delete process.env[ONLY_IN_PROCESS]; }
  assert.deepEqual(ours, theirs, 'keyFrom returns what the corridor reader returns and throws what it throws, case by case');

  // nothing of a value or of a withheld name in anything the error carries (message, stack, fields)
  const leaks = cases.map(([label, name, env]) => {
    let error: unknown = null;
    try { keyFrom(name, env); } catch (e) { error = e; }
    return { label, leakedRuns: error ? leakedRuns(secrets(env, name), shown(error)) : 0 };
  });
  assert.deepEqual(leaks, cases.map(([label]) => ({ label, leakedRuns: 0 })), 'no run of 12 hex digits of a value or a withheld name in a refusal');
});
