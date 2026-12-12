// SPDX-License-Identifier: AGPL-3.0
// Witness of examples/corridor-fx/shown.mjs: the one rule by which corridor-env.mjs, update-tracker-set.mjs,
// scripts/check-bytecode-corridor.mjs and scripts/fetch-corridor-deps.mjs name an argument or a path they refuse (R2b-2g,
// lead's contract, ruling R1 to R3, the round-2 ruling on paths, and the R2b-2h rulings). A refusal goes to stderr, and
// from there to a log, so it names what it was given only when it has one of the shapes below, and withholds anything
// else. A shape bounds what a refusal can print; it proves nothing about a secret that happens to have it. An argument
// is named as typed:
//   R1 a bare word (a step, a bare option, a flag) only when it is kebab, /^-{0,2}[a-z]+(?:-[a-z]+)*$/ (words of
//      lower-case letters joined by single hyphens, no digit, 40 characters at most after its leading dashes), or an
//      environment name holding at least one underscore, /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/ (40 characters at most),
//      and holds no run of 16 hex digits; R2b-2h (security review f250f574, S2): a kebab word holding a digit, such as
//      a lower-case UUID key, an alphanumeric token or a passphrase with digits, is withheld;
//   R2 a pair k=v: k is name-shaped when it has one of R1's shapes or /^[A-Za-z]+(?:[_-][A-Za-z]+)+$/ (each segment
//      letters only, 40 characters at most, no run of 16 hex digits; R2b-2h, S3: a short padded base64url is withheld
//      whole); v is shown only when empty or an address. k name-shaped and v shown: the pair whole; k name-shaped and v
//      not: "k"=<value withheld>; k empty and v an address: the pair whole; anything else is withheld whole;
//   R3 a withheld argument holding a character outside ASCII says so ("holds a character outside ASCII letters, digits
//      and punctuation: an en or em dash from a copied text?"); any other withheld argument says which shape it misses
//      ("a bare argument that is not name-shaped", "an argument whose part before "=" is not name-shaped");
//   R4 an empty argument is named as "" (it can hold nothing; R2b-2h).
// corridor-env.mjs also names its own exported names that hold no underscore (PAYER, BENEFICIARY), bare or before "=":
// that is its command line's rule, tested in update-tracker-set.test.mjs; shown(argument) alone withholds them.
//   P  a path (a step log, forge's broadcast file) is named only by its basename, and only when that basename ends in
//      ".log" or ".json", is made of letters, digits, ".", "-" and "_", holds no run of 16 hex digits and is 100
//      characters at most; the refusal around it names the position (the log, forge's broadcast file).
// Every withheld text says "withheld" and shows nothing of the value. shown.mjs exports shown(argument) and
// shownPath(path), pure functions returning the text a refusal puts in place of the argument or the path.
// The secret-shaped values are drawn at run time, never written in this file; a failing assertion shows the text with
// the value veiled. For a hex value no run of 16 of its digits may be shown; for any other value no window of 12 of its
// characters.
// Run: node --test examples/corridor-fx/shown.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const HERE = dirname(fileURLToPath(import.meta.url));

// The module is loaded once. Today it does not exist: each test then fails on the missing export, never on the import.
const loading = import('./shown.mjs').then((m) => ({ m }), (e) => ({ e }));
async function rule() {
  const { m, e } = await loading;
  assert.equal(typeof m?.shown, 'function',
    'examples/corridor-fx/shown.mjs exports shown(argument)' + (e ? ` (importing it threw: ${String(e.message).split('\n')[0]})` : ''));
  return m.shown;
}
async function rulePath() {
  const { m, e } = await loading;
  assert.equal(typeof m?.shownPath, 'function',
    'examples/corridor-fx/shown.mjs exports shownPath(path)' + (e ? ` (importing it threw: ${String(e.message).split('\n')[0]})` : ''));
  return m.shownPath;
}

// ---------------------------------------------------------------------------------------------------------- the draws

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = LOWER.toUpperCase();
const DIGITS = '0123456789';
const drawFrom = (alphabet, n) => Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join('');
/** A draw without a run of 16 hex digits: the old rule withheld such a run, so a value without one measures the rule
 *  for a secret that is not hex, and a name drawn this way stays a name. */
const withoutHexRun = (draw) => { for (;;) { const v = draw(); if (!/[0-9a-fA-F]{16}/.test(v)) return v; } };
const hex64 = () => randomBytes(32).toString('hex');
const hex16 = () => randomBytes(8).toString('hex');
const address = () => `0x${randomBytes(20).toString('hex')}`;
/** Twelve words of 3 to 8 lower-case letters, the shape of a wallet's recovery phrase, joined by `sep`. */
const mnemonic = (sep = ' ') => Array.from({ length: 12 }, () => drawFrom(LOWER, 3 + (randomBytes(1)[0] % 6))).join(sep);
const base64Padded = () => withoutHexRun(() => randomBytes(32).toString('base64')); // 44 characters, one "="
const base64PaddedTwice = () => withoutHexRun(() => randomBytes(31).toString('base64')); // 44 characters, "=="
const base64Unpadded = () => withoutHexRun(() => randomBytes(32).toString('base64url')); // 43 characters
const keyedUrl = () => `https://${drawFrom(LOWER, 8)}.example.invalid/v2/${withoutHexRun(() => drawFrom(UPPER + LOWER + DIGITS, 32))}`;
/** 40 upper-case letters and digits, a capital first, no underscore: an API key, never an environment name. */
const apiKey = () => withoutHexRun(() => drawFrom(UPPER, 1) + drawFrom(UPPER + DIGITS, 39));
/** Names of exactly `n` characters: kebab (words of lower-case letters joined by single hyphens, no digit), an
 *  environment name with one underscore, the mixed shape of R2 (letters only in each segment). R2b-2h: kebab and the
 *  mixed shape drew digits before rulings 1 and 2, which withhold such a word. */
const kebab = (n) => withoutHexRun(() => {
  let s = drawFrom(LOWER, 1);
  while (s.length < n) s += s.length < n - 1 && !s.endsWith('-') && randomBytes(1)[0] % 5 === 0 ? '-' : drawFrom(LOWER, 1);
  return s;
});
const envName = (n) => withoutHexRun(() => drawFrom(UPPER, 1) + drawFrom(UPPER + DIGITS, n - 12) + '_' + drawFrom(UPPER + DIGITS, 10));
const mixedName = (n) => withoutHexRun(() => drawFrom(UPPER + LOWER, n - 12) + '_' + drawFrom(UPPER + LOWER, 5) + '-' + drawFrom(UPPER + LOWER, 5));
const KEY_NAME = ['deployer', 'key'].join('_');
const FORGE_FLAG = ['--private', 'key'].join('-');
const EN_DASH = String.fromCodePoint(0x2013);
const EM_DASH = String.fromCodePoint(0x2014);
const NBSP = String.fromCodePoint(0xa0);

const NON_ASCII_REASON = /holds a character outside ASCII letters, digits and punctuation/;
const BARE_REASON = /a bare argument that is not name-shaped/;
const PAIR_REASON = /an argument whose part before "=" is not name-shaped/;

const isHex = (v) => /^(0x)?[0-9a-fA-F]+$/.test(v);
/** The parts of `value` that `text` shows: runs of 16 of its hex digits (any case) for a hex value, else windows of 12
 *  of its characters (the whole value when it is shorter). */
function partsShown(text, value) {
  const t = String(text);
  if (isHex(value)) {
    const d = value.replace(/^0x/, '').toLowerCase();
    return Array.from({ length: Math.max(0, d.length - 15) }, (_, i) => d.slice(i, i + 16)).filter((w) => t.toLowerCase().includes(w));
  }
  if (value.length < 12) return value && t.includes(value) ? [value] : [];
  return Array.from({ length: value.length - 11 }, (_, i) => value.slice(i, i + 12)).filter((w) => t.includes(w));
}
function veil(text, value) {
  let t = String(text);
  for (const w of [value, ...partsShown(t, value)]) if (w) t = t.split(w).join('<part of the value>');
  return t.replace(/[0-9a-fA-F]{16,}/g, (m) => `<${m.length} hex digits>`).replace(/[A-Za-z0-9+/_-]{24,}/g, (m) => `<${m.length} characters>`);
}
/** What a withheld argument looks like: a text that says so, gives `reason` when one is named, and shows no part of
 *  the secret. */
function assertWithheld(out, secret, what, reason = null) {
  assert.equal(typeof out, 'string', `${what}: shown() returns a text`);
  assert.ok(out.length > 0, `${what}: the text says what kind of argument it was`);
  const parts = partsShown(out, secret);
  assert.equal(parts.length, 0, `${what}: the text shows ${parts.length} part(s) of the secret: ${veil(out, secret)}`);
  assert.match(out, /withheld/i, `${what}: the text says the argument is withheld (${veil(out, secret)})`);
  if (reason) assert.match(out, reason, `${what}: the text gives the reason ${reason} (${veil(out, secret)})`);
}
const named = (shown, arg, what) => {
  const out = shown(arg);
  assert.equal(typeof out, 'string', `${what}: a text`);
  assert.ok(out.includes(arg), `${what}: ${JSON.stringify(arg)} is named as typed (got ${JSON.stringify(out)})`);
};

// ------------------------------------------------------------------------------------- secrets that are not names

// [what, draw]: the secrets of the reviews (U2 c2540864, R2b-2e 1b5f0094), hex and not hex.
const SECRETS = [
  ['a twelve-word mnemonic in one argument', () => mnemonic()],
  ['a twelve-word mnemonic joined by hyphens (every character of a kebab name, longer than 40)', () => mnemonic('-')],
  ['a padded base64 of 44 characters ending in "="', base64Padded],
  ['a padded base64 of 44 characters ending in "=="', base64PaddedTwice],
  ['an unpadded base64 of 43 characters', base64Unpadded],
  ['an https URL with a key of 32 characters in its path', keyedUrl],
  ['an upper-case API key of 40 characters, a capital first, no underscore', apiKey],
  ['64 hex digits', hex64],
  ['0x and 64 hex digits', () => `0x${hex64()}`],
];

for (const [what, draw] of SECRETS) {
  test(`shown(): ${what}, typed as a step, a bare option or a flag, is withheld and never shown, the shape it misses said`, async () => {
    const shown = await rule();
    const secret = draw();
    for (const [where, arg] of [['as a step', secret], ['as a bare option --', `--${secret}`], ['as a flag -', `-${secret}`]]) {
      const out = shown(arg);
      assertWithheld(out, secret, `${what}, ${where}`, arg.includes('=') ? PAIR_REASON : BARE_REASON);
      assert.doesNotMatch(out, NON_ASCII_REASON, `${what}, ${where}: every character is ASCII, so the text does not say otherwise`);
      assert.notEqual(out, JSON.stringify(arg), `${what}, ${where}: not the argument as typed`);
    }
  });
}

test('shown(): a padded base64 never shows its part before "=" while saying the value is withheld (the R2b-2e and U2 finding)', async () => {
  const shown = await rule();
  for (const draw of [base64Padded, base64PaddedTwice]) {
    const secret = draw();
    const before = secret.slice(0, secret.indexOf('='));
    for (const arg of [secret, `--${secret}`]) {
      const out = shown(arg);
      assertWithheld(out, before, `${secret.length} characters ending in ${secret.slice(secret.indexOf('='))}${arg === secret ? '' : ', after --'}`, PAIR_REASON);
    }
  }
});

// ------------------------------------------------------------------------------------------- bare words: R1's shapes

test('shown(): a bare word of R1\'s shapes is named as typed: kebab (src-unknown, --bogus, --exectue, -x, a step id, 40 characters with and without dashes) and an environment name holding an underscore (RETURN_RECEIVER, EXTRA_TWO, A_1, 40 characters)', async () => {
  const shown = await rule();
  const forty = kebab(40);
  const env40 = envName(40);
  assert.equal(env40.length, 40, 'fixture: an environment name of 40 characters');
  for (const word of ['src-unknown', '--bogus', '--exectue', '-x', 'dest-wrap-sgd', 'redeploy', '--reprise', 'a', forty, `--${forty}`, `-${forty}`,
    'RETURN_RECEIVER', 'EXTRA_TWO', 'EXTRA_2', 'A_1', 'MODEL_WRAP_SGD', env40]) {
    named(shown, word, `the bare word ${word.length} characters long`);
  }
});

test('shown(): a bare word outside R1\'s shapes is withheld, the shape it misses said (41 characters, three dashes, a capital in kebab, a leading digit, a space, a dot, a newline after a name, a run of 16 hex digits in a kebab or an environment name, an environment name of 41 characters, without an underscore, with a leading, trailing or double underscore, in lower or mixed case)', async () => {
  const shown = await rule();
  const fortyOne = kebab(41);
  const cases = [
    ['41 kebab characters', fortyOne],
    ['-- and 41 kebab characters', `--${fortyOne}`],
    ['three dashes', '---bogus'],
    ['a capital in a kebab word', '--Bogus'],
    ['a leading digit', '1bogus'],
    ['a dash then a digit', '--1bogus'],
    ['a space inside', 'src unknown'],
    ['a dot inside', 'src.unknown'],
    ['a newline after a name', '--bogus\n'],
    ['a kebab word holding a run of 16 hex digits', `key-${hex16()}`],
    ['an option holding a run of 16 hex digits', `--key-${hex16()}`],
    ['an environment name holding a run of 16 hex digits', `KEY_${hex16().toUpperCase()}`],
    ['an environment name of 41 characters', envName(41)],
    ['an environment name without an underscore', 'PAYER'],
    ['an environment name with a trailing underscore', 'RETURN_'],
    ['an environment name with a leading underscore', '_RETURN'],
    ['an environment name with a double underscore', 'RETURN__RECEIVER'],
    ['an environment name in lower case', 'return_receiver'],
    ['an environment name in mixed case', 'Return_Receiver'],
  ];
  for (const [what, word] of cases) {
    const out = shown(word);
    assert.equal(typeof out, 'string', `${what}: a text`);
    assert.ok(!out.includes(word), `${what} (${JSON.stringify(word)}) is withheld, never named (got ${JSON.stringify(out)})`);
    assert.match(out, /withheld/i, `${what}: the text says the argument is withheld (got ${JSON.stringify(out)})`);
    assert.match(out, BARE_REASON, `${what}: the text says the bare argument is not name-shaped (got ${JSON.stringify(out)})`);
  }
});

// R2b-2h, lead's ruling 1 (security review f250f574, S2): kebab named a lower-case word of up to 40 characters even when
// it held digits, so a lower-case UUID key starting with a letter, an alphanumeric token or a short passphrase with a
// digit group, typed as a step, a bare option, a flag or before "=", was printed whole. A kebab word is named only when
// it holds no digit.
/** A lower-case UUID key that starts with a letter: no run of 16 hex digits (its groups are 8, 4, 4, 4 and 12 long). */
const uuidKey = () => {
  for (;;) {
    const h = randomBytes(16).toString('hex');
    const u = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    if (/^[a-f]/.test(u)) return u;
  }
};
/** `n` lower-case letters and digits, a letter first and a digit last. */
const alnumToken = (n) => withoutHexRun(() => drawFrom(LOWER, 1) + drawFrom(LOWER + DIGITS, n - 2) + drawFrom(DIGITS, 1));
const digitPassphrase = () => withoutHexRun(() => [drawFrom(LOWER, 5), drawFrom(LOWER, 6), drawFrom(DIGITS, 3), drawFrom(LOWER, 4)].join('-'));
const LOWER_SECRETS = [
  ['a lower-case UUID key starting with a letter', uuidKey],
  ['a lower-case alphanumeric token of 32 characters', () => alnumToken(32)],
  ['a lower-case alphanumeric token of 40 characters', () => alnumToken(40)],
  ['a short passphrase with a digit group, its words joined by hyphens', digitPassphrase],
];

for (const [what, draw] of LOWER_SECRETS) {
  test(`shown(): ${what}, typed as a step, a bare option, a flag or before "=", is withheld, the shape it misses said (R2b-2h, ruling 1)`, async () => {
    const shown = await rule();
    const secret = draw();
    const a = address();
    for (const [where, arg, reason] of [
      ['as a step', secret, BARE_REASON],
      ['as a bare option --', `--${secret}`, BARE_REASON],
      ['as a flag -', `-${secret}`, BARE_REASON],
      ['before "=", an address after it', `${secret}=${a}`, PAIR_REASON],
      ['before "=", nothing after it', `${secret}=`, PAIR_REASON],
    ]) {
      const out = shown(arg);
      assertWithheld(out, secret, `${what}, ${where}`, reason);
      assert.notEqual(out, JSON.stringify(arg), `${what}, ${where}: not the argument as typed`);
    }
  });
}

test('shown(): R1\'s kebab after R2b-2h: a word or flag holding one digit, a double hyphen inside and a trailing hyphen are withheld, the shape it misses said', async () => {
  const shown = await rule();
  for (const word of ['src2', 'v2', '--v2', '-x1', 'dest-wrap-sgd2', 'src-wrap-2', '--rpc2', 'src--unknown', 'src-', '--bogus-']) {
    const out = shown(word);
    assert.equal(typeof out, 'string', `${JSON.stringify(word)}: a text`);
    assert.ok(!out.includes(word), `${JSON.stringify(word)} is withheld, never named (got ${JSON.stringify(out)})`);
    assert.match(out, /withheld/i, `${JSON.stringify(word)}: the text says the argument is withheld (got ${JSON.stringify(out)})`);
    assert.match(out, BARE_REASON, `${JSON.stringify(word)}: the text says the bare argument is not name-shaped (got ${JSON.stringify(out)})`);
  }
});

test('control: every step and flag these scripts take is kebab without a digit and stays named (update-tracker-set, corridor-env, check-bytecode-corridor, fetch-corridor-deps)', async () => {
  const shown = await rule();
  // typed from the scripts' usage lines, not read from them
  const words = ['pin', 'seal-source', 'dest-wrap-sgd', 'dest-wrap-eur', 'dest-adapter', 'src-wrap', 'src-adapter', 'src-receiver',
    'src-mirror-gate', 'dest-composer', 'dest-vlei-deploy', 'src-vlei-deploy', 'source', 'dest', 'composeur', 'miroir', 'adaptateur',
    '--execute', '--broadcast', '--redeploy', '--extra', '--check', '--pins', '--root', '--reference', '--out', '--no-build'];
  for (const word of words) named(shown, word, `the step or flag ${word}`);
});

// --------------------------------------------------------------------------------------------------------- pairs k=v

test('shown(): a pair whose part before "=" is name-shaped (R1\'s shapes or the mixed shape) and whose value is empty or an address is named whole, as is "=" followed by an address', async () => {
  const shown = await rule();
  const a = address();
  const [env40, mixed40, kebab40] = [envName(40), mixedName(40), kebab(40)];
  assert.equal(mixed40.length, 40, 'fixture: a mixed name of 40 characters');
  const pairs = [
    `RETURN_RECEIVER=${a}`, `RETURN_RECEIVER=0x${a.slice(2).toUpperCase()}`, 'RETURN_RECEIVER=', `${env40}=${a}`, `${env40}=`,
    `EXTRA_2=${a}`, '--flag=', `--signer=${a}`, `-x=${a}`, `src-unknown=${a}`, `${kebab40}=${a}`,
    `return_receiver=${a}`, `Return_Receiver=${a}`, `RETURN-RECEIVER=${a}`, `${KEY_NAME}=`, 'Deployer_Key=', `DEPLOYER-KEY=${a}`,
    `${mixed40}=${a}`, `${mixed40}=`, `=${a}`,
  ];
  for (const pair of pairs) named(shown, pair, `the pair ${pair.length} characters long`);
});

test('shown(): a pair whose part before "=" is name-shaped and whose value is neither empty nor an address names that part as "k"=<value withheld>', async () => {
  const shown = await rule();
  const a = address();
  const cases = [
    [FORGE_FLAG, `0x${hex64()}`],
    ['--flag', hex64()],
    ['DEPLOYER_KEY', `0x${hex64()}`],
    ['DEPLOYER_KEY', base64Padded()],
    ['SEED_PHRASE', mnemonic()],
    ['RPC_URL', keyedUrl()],
    ['--rpc-url', keyedUrl()],
    [KEY_NAME, `0x${hex64()}`],
    ['Deployer_Key', `0x${hex64().toUpperCase()}`],
    ['DEPLOYER-KEY', hex64()],
    ['EXTRA_ONE', `${a} ${mnemonic()}`],
    ['EXTRA_ONE', `${a}${hex64()}`],
    ['EXTRA_ONE', `${a}\nexport PATH=/nowhere${hex64()}`],
    ['EXTRA_ONE', `x${a}${hex64()}`],
    ['EXTRA_ONE', `${a}=${hex64()}`],
  ];
  for (const [k, v] of cases) {
    const out = shown(`${k}=${v}`);
    assertWithheld(out, v, `${k}=<a value of ${v.length} characters>`);
    assert.ok(out.includes(`"${k}"=<value withheld>`), `${k}: named as "${k}"=<value withheld> (got ${veil(out, v)})`);
  }
});

test('shown(): a pair whose part before "=" is not name-shaped is withheld whole, the shape it misses said (--<64 hex>=1, 64 hex digits before "=", a padded base64, a keyed URL with a query, a mnemonic, names of 41 characters, a name holding 16 hex digits, "=" and a value that is not an address)', async () => {
  const shown = await rule();
  const a = address();
  const cases = [
    ['--<64 hex digits>=1', `--${hex64()}=1`],
    ['--0x<64 hex digits>=x', `--0x${hex64()}=x`],
    ['<64 hex digits>= (an empty value)', `${hex64()}=`],
    ['<64 hex digits>=<an address>', `${hex64()}=${a}`],
    ['a padded base64 (=)', base64Padded()],
    ['a padded base64 (==)', base64PaddedTwice()],
    ['-- and a padded base64', `--${base64Padded()}`],
    ['an https URL whose key sits in its query', (() => {
      const host = drawFrom(LOWER, 10);
      return `https://${host}.example.invalid/v3?${host}=${withoutHexRun(() => drawFrom(UPPER + LOWER + DIGITS, 32))}`;
    })()],
    ['a mnemonic, then "=" and a word', `${mnemonic()}=word`],
    ['an environment name of 41 characters, then an address', `${envName(41)}=${a}`],
    ['a mixed name of 41 characters, then an address', `${mixedName(41)}=${a}`],
    ['a kebab option of 41 characters, then an empty value', `--${kebab(41)}=`],
    ['a kebab name holding a run of 16 hex digits', `key-${hex16()}=1`],
    ['a mixed name holding a run of 16 hex digits', `Key_${hex16()}=${a}`],
    ['an upper-case API key, then "="', `${apiKey()}=`],
    ['20 letters of mixed case without a separator, then "=" (a short base64)',
      `${withoutHexRun(() => drawFrom(UPPER, 1) + drawFrom(LOWER, 1) + drawFrom(UPPER + LOWER, 18))}=`],
    ['"=" and 64 hex digits (nothing before "=", a value that is not an address)', `=0x${hex64()}`],
    ['a name that starts with a digit', `1RETURN_RECEIVER=${a}`],
    ['a name with a space', `RETURN RECEIVER=${a}`],
  ];
  for (const [what, arg] of cases) assertWithheld(shown(arg), arg, what, PAIR_REASON);
});

// R2b-2h, lead's ruling 2 (security review f250f574, S3): the mixed shape took digits in its segments, so a padded
// base64url secret of up to 29 bytes whose part before "=" had that shape was named whole with one "=" (read as a pair
// with an empty value), and as "<that part>"=<value withheld> with "==". A part before "=" of the mixed shape is named
// only when each of its segments is letters only.
const MIXED_WITH_DIGITS = /^[A-Za-z]+(?:[_-][A-Za-z0-9]+)+$/;
/** A padded base64url secret of `bytes` bytes whose part before "=" has the mixed shape with digits and holds a digit. */
const shortBase64url = (bytes) => withoutHexRun(() => {
  for (;;) {
    const body = randomBytes(bytes).toString('base64url');
    if (MIXED_WITH_DIGITS.test(body) && /[0-9]/.test(body)) return body + '='.repeat((3 - (bytes % 3)) % 3);
  }
});

test('shown(): a short padded base64url secret whose part before "=" has the mixed shape with a digit (16, 19, 20 and 29 bytes, ending in "=" or "==") is withheld whole, its part before "=" never shown, the shape it misses said (R2b-2h, ruling 2)', async () => {
  const shown = await rule();
  for (const bytes of [16, 19, 20, 29]) {
    const secret = shortBase64url(bytes);
    const before = secret.slice(0, secret.indexOf('='));
    assert.ok(before.length <= 40 && MIXED_WITH_DIGITS.test(before), `fixture: ${bytes} bytes, the part before "=" has the old mixed shape`);
    assert.match(secret, bytes % 3 === 1 ? /[^=]==$/ : /[^=]=$/, `fixture: ${bytes} bytes end in ${bytes % 3 === 1 ? '"=="' : '"="'}`);
    for (const [where, arg] of [['as typed', secret], ['after --', `--${secret}`]]) {
      const out = shown(arg);
      assertWithheld(out, before, `${bytes} bytes of base64url ${where}`, PAIR_REASON);
      assert.ok(!out.includes('<value withheld>'), `${bytes} bytes of base64url ${where}: withheld whole, not as "k"=<value withheld> (got ${veil(out, before)})`);
    }
  }
});

test('shown(): a part before "=" of the mixed shape holding a digit in a segment is withheld whole (Deployer_Key2, Rpc-Url2, deployer_key2, Key_v2); letters-only segments and environment names with digits stay named', async () => {
  const shown = await rule();
  const a = address();
  for (const k of ['Deployer_Key2', 'Rpc-Url2', 'deployer_key2', 'Key_v2', 'Seed_Phrase_12']) {
    for (const v of [a, '', `0x${hex64()}`]) assertWithheld(shown(`${k}=${v}`), `${k}=${v}`, `${k}=<${v === '' ? 'nothing' : `${v.length} characters`}>`, PAIR_REASON);
  }
  const mixed40 = mixedName(40);
  for (const pair of [`Deployer_Key=${a}`, 'Deployer_Key=', `Return_Receiver=${a}`, `RETURN-RECEIVER=${a}`, `return_receiver=${a}`, `${mixed40}=`, `${mixed40}=${a}`,
    `EXTRA_2=${a}`, 'A_1=', `LZ_ENDPOINT_V2=${a}`]) {
    named(shown, pair, `the pair ${pair.length} characters long`);
  }
});

test('shown(): an empty argument is named as "" (it can hold nothing; R2b-2h, ruling 4)', async () => {
  const shown = await rule();
  let out;
  assert.doesNotThrow(() => { out = shown(''); }, 'shown("") does not throw');
  assert.equal(typeof out, 'string', 'shown(""): a text');
  assert.ok(out.includes('""'), `shown(""): the empty argument is named as "" (got ${JSON.stringify(out)})`);
  assert.doesNotMatch(out, /withheld/i, `shown(""): nothing is withheld from an empty argument (got ${JSON.stringify(out)})`);
});

// The edges the lead's ruling settled (R1 to R3), where the old rule and the first contract disagreed.
test('shown(): the ruling\'s edges: RETURN_RECEIVER and EXTRA_TWO typed bare stay named, a lower-case or mixed-case environment name typed bare and a name without an underscore are withheld; deployer_key, Deployer_Key, DEPLOYER-KEY, return_receiver, Return_Receiver and RETURN-RECEIVER are name-shaped before "="; 1RETURN_RECEIVER and "RETURN RECEIVER" are not; "=" and an address is named whole', async () => {
  const shown = await rule();
  for (const word of ['RETURN_RECEIVER', 'EXTRA_TWO']) named(shown, word, `the bare word ${word}`);
  for (const word of ['return_receiver', 'Return_Receiver', 'Extra_Two', 'PAYER', 'REDEPLOY']) {
    const out = shown(word);
    assert.ok(!out.includes(word), `the bare word ${word} is withheld (got ${JSON.stringify(out)})`);
    assert.match(out, BARE_REASON, `the bare word ${word}: the shape it misses is said (got ${JSON.stringify(out)})`);
  }
  const a = address();
  for (const k of [KEY_NAME, 'Deployer_Key', 'DEPLOYER-KEY', 'return_receiver', 'Return_Receiver', 'RETURN-RECEIVER']) {
    named(shown, `${k}=${a}`, `${k}=<an address>`);
    const v = `0x${hex64()}`;
    const out = shown(`${k}=${v}`);
    assertWithheld(out, v, `${k}=<64 hex digits>`);
    assert.ok(out.includes(`"${k}"=<value withheld>`), `${k}=<64 hex digits>: named as "${k}"=<value withheld> (got ${veil(out, v)})`);
  }
  for (const k of ['1RETURN_RECEIVER', 'RETURN RECEIVER']) {
    for (const v of [a, `0x${hex64()}`]) assertWithheld(shown(`${k}=${v}`), `${k}=${v}`, `${JSON.stringify(k)}=<value>`, PAIR_REASON);
  }
  named(shown, `=${a}`, 'nothing before "=" and an address');
});

test('shown(): an argument holding a character outside ASCII (an en or em dash, a non-breaking space, an accented letter, a lone surrogate) is withheld whole, the text saying so; bare, as a flag, or before "="', async () => {
  const shown = await rule();
  const a = address();
  const cases = [
    ['a flag typed with an en dash', `${EN_DASH}redeploy`],
    ['a flag typed with an em dash', `${EM_DASH}redeploy`],
    ['a step with an em dash inside', `seal${EM_DASH}source`],
    ['an option with an en dash after its dash', `-${EN_DASH}execute`],
    ['a word with a non-breaking space', `src${NBSP}unknown`],
    ['a word with an accented letter', `d${String.fromCodePoint(0xe9)}ploy`],
    ['a word with a lone surrogate', `--bo${'\ud800'}gus`],
    ['an em-dash flag with a 64-hex value', `${EM_DASH}signer=0x${hex64()}`],
    ['an en-dash flag with an address', `${EN_DASH}signer=${a}`],
    ['an environment name with a non-breaking space before "="', `RETURN${NBSP}RECEIVER=${a}`],
  ];
  for (const [what, arg] of cases) {
    const out = shown(arg);
    assertWithheld(out, arg, what, NON_ASCII_REASON);
    assert.match(out, /en or em dash/, `${what}: the text names the likely cause, a dash from a copied text (got ${JSON.stringify(out)})`);
  }
});

// ------------------------------------------------------------------------------------- absurd and oversized input

// R2b-2h, ruling 4: the empty argument left this list; it is named as "" (its own test above).
test('shown(): absurd and oversized arguments give a text and show nothing of the value ("=", "==", NUL, a lone surrogate, 100 000 characters)', async () => {
  const shown = await rule();
  for (const arg of ['=', '==', '\u0000', `--bo\u0000gus`, '\ud800', `--${'\ud800'}x`]) {
    let out;
    assert.doesNotThrow(() => { out = shown(arg); }, `${JSON.stringify(arg)}: shown() does not throw`);
    assert.equal(typeof out, 'string', `${JSON.stringify(arg)}: a text`);
    assert.ok(out.length > 0, `${JSON.stringify(arg)}: the text says what kind of argument it was`);
    assert.match(out, /withheld/i, `${JSON.stringify(arg)}: the text says it is withheld (got ${JSON.stringify(out)})`);
  }
  const letters = drawFrom(LOWER, 100000);
  const digits = randomBytes(50000).toString('hex');
  const seed = randomBytes(75000).toString('base64');
  for (const [what, big, secret] of [
    ['100 000 lower-case letters', letters, letters],
    ['100 000 hex digits', digits, digits],
    ['SEED_PHRASE= and 100 000 characters of base64', `SEED_PHRASE=${seed}`, seed],
  ]) {
    assertWithheld(shown(big), secret, what);
  }
});

// ------------------------------------------------------------------------- paths: shownPath(), the round-2 ruling
// Security review f250f574, S1: shownPath named any path of letters, digits, ".", "/", "-" and "_" without a run of 16
// hex digits, so a base64url key, an upper-case API key, a JWT or a hyphen-joined mnemonic typed where a log or forge's
// file goes was printed whole.

/** A JWT's shape: three base64url parts joined by dots, the header and payload JSON. Built at run time. */
const jwtShape = () => withoutHexRun(() => [
  Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: drawFrom(LOWER + DIGITS, 12), iat: 1765472400 + randomBytes(2).readUInt16BE() })).toString('base64url'),
  randomBytes(32).toString('base64url'),
].join('.'));
const apiKey34 = () => withoutHexRun(() => drawFrom(UPPER, 1) + drawFrom(UPPER + DIGITS, 33));
// [what, draw]: what an operator might paste where a path goes
const PATH_SECRETS = [
  ['a 32-byte base64url key', base64Unpadded],
  ['an upper-case API key of 34 characters', apiKey34],
  ['a JWT shape', jwtShape],
  ['a twelve-word mnemonic joined by hyphens', () => mnemonic('-')],
  ['a padded base64 (it may hold "/" and "+")', base64Padded],
  ['0x and 64 hex digits', () => `0x${hex64()}`],
];
/** A withheld path: a text saying so that shows no part of `secret`. */
function assertPathWithheld(out, secret, what) {
  assert.equal(typeof out, 'string', `${what}: shownPath() returns a text`);
  const parts = partsShown(out, secret);
  assert.equal(parts.length, 0, `${what}: the text shows ${parts.length} part(s) of it: ${veil(out, secret)}`);
  assert.match(out, /withheld/i, `${what}: the text says the path is withheld (${veil(out, secret)})`);
}
/** A path named by its basename `base` only: the basename is in the text, the folder `dir` is not. */
function assertNamedByBasename(out, base, dir, what) {
  assert.equal(typeof out, 'string', `${what}: shownPath() returns a text`);
  assert.ok(out.includes(base), `${what}: the basename ${JSON.stringify(base)} is named (got ${JSON.stringify(out)})`);
  if (dir) assert.ok(!out.includes(dir), `${what}: the folder ${JSON.stringify(dir)} is not named (got ${JSON.stringify(out)})`);
  assert.doesNotMatch(out, /withheld/i, `${what}: nothing withheld (got ${JSON.stringify(out)})`);
}
const stem = (n = 10) => withoutHexRun(() => drawFrom(LOWER, n));

test('shownPath(): the names the scripts read are named by their basename only: run-step\'s logs, a legacy log, forge\'s files, the pin; a basename of 100 characters, one holding 15 hex digits, one under a folder of 64 hex digits', async () => {
  const shownPath = await rulePath();
  const now = `${new Date().toISOString().replace(/:/g, '')}-src-wrap-11155111-broadcast.log`;
  const cases = [
    [now, now, null],
    [`/private/var/folders/xy/T/run-step-logs/${now}`, now, 'run-step-logs'],
    ['/home/operator/step-logs/2026-12-12T18-02-11Z-dest-wrap-sgd-421614-sim.log', '2026-12-12T18-02-11Z-dest-wrap-sgd-421614-sim.log', 'step-logs'],
    ['logs/dest-run.log', 'dest-run.log', 'logs/'],
    ['broadcast/RedeployDest.s.sol/421614/wrapper-0.json', 'wrapper-0.json', 'RedeployDest.s.sol'],
    ['broadcast/RedeploySource.s.sol/11155111/run-latest.json', 'run-latest.json', 'RedeploySource.s.sol'],
    ['../../broadcast/RedeployDest.s.sol/421614/wrapper-1765472400.json', 'wrapper-1765472400.json', 'RedeployDest.s.sol'],
    ['test-layerzero/deployments-leg/redeploy-neutral-tag.json', 'redeploy-neutral-tag.json', 'deployments-leg'],
    ['run_step.LOG.log', 'run_step.LOG.log', null],
  ];
  const hundred = `${stem(96)}.log`;
  const fifteen = `${randomBytes(8).toString('hex').slice(0, 15)}.json`;
  const hexFolder = hex64();
  cases.push([hundred, hundred, null], [fifteen, fifteen, null], [`/tmp/${hexFolder}/run.log`, 'run.log', hexFolder.slice(0, 16)]);
  assert.equal(hundred.length, 100, 'fixture: a basename of 100 characters');
  for (const [path, base, dir] of cases) assertNamedByBasename(shownPath(path), base, dir, `${path.length > 60 ? `${path.slice(0, 40)}...` : path}`);
});

test('shownPath(): a basename that does not end in ".log" or ".json" is withheld (no extension, .txt, .log.bak, .logs, .jsonl, .LOG, .JSON, "log" without its dot)', async () => {
  const shownPath = await rulePath();
  for (const ext of ['', '.txt', '.log.bak', '.logs', '.jsonl', '.LOG', '.JSON', 'log', 'json', '.log~', '.json.tmp-412']) {
    const base = `${stem(12)}${ext}`;
    for (const path of [base, `logs/${base}`]) assertPathWithheld(shownPath(path), base, `${JSON.stringify(path)}`);
  }
});

test('shownPath(): a basename holding a character outside letters, digits, ".", "-" and "_" is withheld (a space, +, =, :, @, ~, %, a quote, a backslash, a newline, a NUL, a non-ASCII letter, an en dash)', async () => {
  const shownPath = await rulePath();
  for (const c of [' ', '+', '=', ':', '@', '~', '%', '"', '\\', '\n', '\u0000', String.fromCodePoint(0xe9), EN_DASH]) {
    const base = `${stem(8)}${c}${stem(8)}.log`;
    for (const path of [base, `logs/${base}`]) assertPathWithheld(shownPath(path), base, `a basename holding ${JSON.stringify(c)}, ${path === base ? 'alone' : 'under logs/'}`);
  }
});

test('shownPath(): a basename holding a run of 16 hex digits is withheld (lower case, upper case, 0x and 64 hex digits, a key between words)', async () => {
  const shownPath = await rulePath();
  for (const [what, base, secret] of [
    ['16 hex digits in a log name', ...(() => { const h = hex16(); return [`run-${h}.log`, h]; })()],
    ['16 upper-case hex digits in a forge file name', ...(() => { const h = hex16().toUpperCase(); return [`wrapper-${h}.json`, h]; })()],
    ['0x and 64 hex digits, as a JSON file', ...(() => { const h = `0x${hex64()}`; return [`${h}.json`, h]; })()],
    ['64 hex digits between two words', ...(() => { const h = hex64(); return [`step-${h}-broadcast.log`, h]; })()],
  ]) {
    for (const path of [base, `broadcast/${base}`]) assertPathWithheld(shownPath(path), secret, `${what}${path === base ? '' : ', under broadcast/'}`);
  }
});

test('shownPath(): a basename longer than 100 characters is withheld (101, 10 000)', async () => {
  const shownPath = await rulePath();
  for (const base of [`${stem(97)}.log`, `${stem(9995)}.json`]) {
    assert.ok(base.length === 101 || base.length === 10000, 'fixture: 101 or 10 000 characters');
    for (const path of [base, `logs/${base}`]) assertPathWithheld(shownPath(path), base, `a basename of ${base.length} characters`);
  }
});

for (const [what, draw] of PATH_SECRETS) {
  test(`shownPath(): ${what}, typed where a path goes, is withheld; as a folder over a log or forge file, only the basename is named`, async () => {
    const shownPath = await rulePath();
    const secret = draw();
    for (const path of [secret, `./${secret}`, `logs/${secret}`]) assertPathWithheld(shownPath(path), secret, `${what}, as ${path === secret ? 'the path' : JSON.stringify(path.replace(secret, '<the value>'))}`);
    for (const base of ['run.log', 'wrapper-0.json']) {
      const out = shownPath(`${secret}/${base}`);
      assert.ok(out.includes(base), `${what}/${base}: the basename is named (got ${veil(out, secret)})`);
      assert.equal(partsShown(out, secret).length, 0, `${what}/${base}: the folder is not shown (got ${veil(out, secret)})`);
    }
  });
}

test('shownPath(): what is not a path gives a text and shows nothing (empty, "/", ".", "..", a folder, undefined, null, a number, an object)', async () => {
  const shownPath = await rulePath();
  for (const p of ['', '/', '.', '..', 'logs/', undefined, null, 412, { path: 'run.log' }]) {
    let out;
    assert.doesNotThrow(() => { out = shownPath(p); }, `${JSON.stringify(p)}: shownPath() does not throw`);
    assert.equal(typeof out, 'string', `${JSON.stringify(p)}: a text`);
    assert.match(out, /withheld/i, `${JSON.stringify(p)}: the text says it is withheld (got ${JSON.stringify(out)})`);
  }
});

// ------------------------------------------------------------------------------------- one rule, in both scripts

const read = (name) => readFileSync(join(HERE, name), 'utf8');

test('corridor-env.mjs and update-tracker-set.mjs keep no copy of the rule: neither defines shown or LONG_HEX, both import from ./shown.mjs', () => {
  for (const name of ['corridor-env.mjs', 'update-tracker-set.mjs']) {
    const src = read(name);
    assert.doesNotMatch(src, /\bfunction\s+shown\s*\(/, `${name} defines a function shown()`);
    assert.doesNotMatch(src, /\b(?:const|let|var)\s+shown\s*=/, `${name} defines a variable shown`);
    assert.doesNotMatch(src, /\b(?:const|let|var)\s+LONG_HEX\b/, `${name} defines LONG_HEX`);
    assert.match(src, /^import\s[^;]*\sfrom\s+['"]\.\/shown\.mjs['"]/m, `${name} imports the rule from ./shown.mjs`);
  }
});

test('shown.mjs is pure: it reads no process state, no file and runs no command', () => {
  let src;
  try { src = read('shown.mjs'); } catch (e) { assert.fail(`examples/corridor-fx/shown.mjs cannot be read (${e.code})`); }
  assert.doesNotMatch(src, /\bprocess\s*\./, 'shown.mjs reads process state');
  assert.doesNotMatch(src, /from\s+['"](?:node:)?(?:fs|child_process|net|http|https|os)(?:\/promises)?['"]/, 'shown.mjs imports a module that reads or runs');
  assert.doesNotMatch(src, /\bimport\s*\(/, 'shown.mjs imports a module at run time');
});

// Both scripts refuse an unknown option with the text shown() gives. They are run from this folder with arguments refused
// before anything is read (corridor-env refuses its unknown flag first; update-tracker-set's `pin <option>` is refused by
// its option reader, and no --execute is given), from a working folder outside the tree, without PC_* variables.
test('both scripts name an unknown option with the text shown() gives: corridor-env\'s unknown flag and update-tracker-set\'s unknown option', async () => {
  const shown = await rule();
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^PC_/.test(k)));
  const args = ['--bogus', '--exectue', `--${base64Unpadded()}`, `--${base64Padded()}`, `--${apiKey()}`, `--${mnemonic('-')}`,
    `${FORGE_FLAG}=0x${hex64()}`, `--${hex64()}=1`, `--signer=${address()}`, '--flag=', `-${EM_DASH}execute`];
  for (const arg of args) {
    const expected = shown(arg);
    for (const [script, argv] of [['corridor-env.mjs', [arg]], ['update-tracker-set.mjs', ['pin', arg]]]) {
      const r = spawnSync(process.execPath, [join(HERE, script), ...argv], { cwd: tmpdir(), encoding: 'utf8', env });
      assert.equal(r.status, 2, `${script} ${veil(arg, arg)}: exit 2 (stderr: ${veil(r.stderr, arg)})`);
      assert.equal(r.stdout, '', `${script}: nothing on stdout`);
      assert.ok(r.stderr.includes(expected), `${script}: the refusal carries shown()'s text ${veil(expected, arg)} (stderr: ${veil(r.stderr, arg)})`);
    }
  }
});
