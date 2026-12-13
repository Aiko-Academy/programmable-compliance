// SPDX-License-Identifier: AGPL-3.0
// The one rule by which corridor-env.mjs, update-tracker-set.mjs, scripts/check-bytecode-corridor.mjs and
// scripts/fetch-corridor-deps.mjs name what they were given in a refusal. A refusal goes to stderr, and from there to a
// log: a key typed by mistake, or expanded by the shell from a variable, must not reach it. So an argument is named as
// typed only when it has the shape of the names these scripts take; anything else is withheld, the text saying why and
// showing nothing of it. Pure: no state, no file, no command.
//
// shown(argument, own), for a command-line argument:
//   - an empty argument is named as "" (it can hold nothing);
//   - a bare word (a step, a bare option, a flag) is named as typed only when it is kebab, /^-{0,2}[a-z]+(?:-[a-z]+)*$/
//     (words of lower-case letters joined by single hyphens, no digit, 40 characters at most after its leading
//     dashes), or an environment name holding an underscore, /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/ (40 characters at
//     most), or one of the caller's own names `own` (a list, empty by default: corridor-env passes the names it
//     exports that hold no underscore);
//   - a pair k=v (split at its first "="): k is name-shaped when it has one of these shapes or the mixed shape
//     /^[A-Za-z]+(?:[_-][A-Za-z]+)+$/ (letters only in each segment, 40 characters at most); v is shown only when
//     empty or an address. k of one of the bare shapes and v shown: the pair as typed; k of one of the bare shapes
//     and v not: "k"=<value withheld>; k of the mixed shape only and v an address: the pair as typed; k of the mixed
//     shape only and v empty or not an address: withheld whole, one text (a short padded base64url secret has that
//     shape before its "="); nothing before "=" and an address: the pair as typed; anything else is withheld whole;
//   - no name holds a run of 16 hex digits;
//   - an argument withheld whole says that it holds a character outside ASCII (an en or em dash from a copied text),
//     or else which shape it misses.
// shownPath(path), for a path a refusal names (a step log, forge's broadcast file): only its basename (what follows the
// last "/"), and only when that basename is made of letters, digits, ".", "-" and "_", ends in ".log" or ".json", holds
// no run of 16 hex digits and is 100 characters at most; the folder is never shown. The refusal around the text names
// the position (the log, forge's broadcast file).
// A shape bounds what a refusal can print; it proves nothing about a secret that happens to have it. Two residuals
// remain. A lower-case letters-only word of 40 characters at most (a passphrase, a base32 token without digits, a
// mnemonic word) is kebab and named as typed, bare or before "=". An upper-case word of letters, digits and single
// underscores (one at least) of 40 characters at most, without a run of 16 hex digits, has the environment-name shape
// and is named as typed, bare or before "=": a passphrase like WORDS_JOINED_9 typed bare is printed whole, and a padded
// base64url secret whose body has that shape is printed whole with one "=" and named as "BODY"=<value withheld> with
// "==".

const LONG_HEX = /[0-9a-fA-F]{16}/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const KEBAB = /^-{0,2}[a-z]+(?:-[a-z]+)*$/;
const ENVIRONMENT = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const MIXED = /^[A-Za-z]+(?:[_-][A-Za-z]+)+$/;
const NOT_ASCII = /[^\x00-\x7f]/;
const FILE_NAME = /^[A-Za-z0-9._-]+\.(?:log|json)$/;

const NOT_ASCII_TEXT = 'an argument that holds a character outside ASCII letters, digits and punctuation: an en or em dash from a copied text? (withheld)';
const BARE_TEXT = 'a bare argument that is not name-shaped (withheld)';
const PAIR_TEXT = 'an argument whose part before "=" is not name-shaped (withheld)';
const MIXED_TEXT = 'an argument whose part before "=" has the mixed shape only, named before an address only (withheld)';
const PATH_TEXT = '<withheld: a path is named only by a .log or .json file name of letters, digits, ".", "-" and "_", 100 characters at most, without a run of 16 hex digits>';

/** R1: a bare word's shapes, kebab (40 characters at most after its leading dashes) or an environment name, without a
 *  run of 16 hex digits; or one of the caller's own names. */
const bareName = (w, own) =>
  ((KEBAB.test(w) && w.replace(/^-{1,2}/, '').length <= 40) || (w.length <= 40 && ENVIRONMENT.test(w)) || own.includes(w))
  && !LONG_HEX.test(w);
/** R2: the part before "=" also takes the mixed shape, 40 characters at most, without a run of 16 hex digits; such a
 *  part is named only before an address. */
const mixedName = (k) => k.length <= 40 && MIXED.test(k) && !LONG_HEX.test(k);
const withheld = (a, text) => (NOT_ASCII.test(a) ? NOT_ASCII_TEXT : text);

/** The text a refusal puts in place of the argument `a`; `own`: the caller's own names, named as typed. */
export function shown(a, own = []) {
  if (a === '') return '""';
  const eq = a.indexOf('=');
  if (eq < 0) return bareName(a, own) ? JSON.stringify(a) : withheld(a, BARE_TEXT);
  const k = a.slice(0, eq);
  const v = a.slice(eq + 1);
  if (bareName(k, own)) return v === '' || ADDRESS.test(v) ? JSON.stringify(a) : `${JSON.stringify(k)}=<value withheld>`;
  if (mixedName(k)) return ADDRESS.test(v) ? JSON.stringify(a) : withheld(a, MIXED_TEXT);
  if (k === '' && ADDRESS.test(v)) return JSON.stringify(a);
  return withheld(a, PAIR_TEXT);
}

/** The text a refusal puts in place of the path `p`: its basename, or a text saying it is withheld. */
export function shownPath(p) {
  if (typeof p !== 'string') return PATH_TEXT;
  const base = p.slice(p.lastIndexOf('/') + 1);
  return base.length <= 100 && FILE_NAME.test(base) && !LONG_HEX.test(base) ? base : PATH_TEXT;
}
