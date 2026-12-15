// SPDX-License-Identifier: AGPL-3.0
// The one reader of a private key by the name of its variable, shared by live-pass.mjs (keyFrom, re-exported there),
// reset.mjs and reset-plan.mjs (verifyKey reads a key's shape here before it derives). A value reaches a wallet only as
// 0x and 64 hex digits, as loaded, untrimmed, so no library error (ethers appends value="..." to its own) can echo it to
// stderr and the launcher's relay. Pure: it reads the object it is given, never the process environment itself.

/** True when `value` reads as a private key: a string of 0x and exactly 64 hex digits, nothing around it. */
export function isPrivateKey(value) {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value);
}

/** The private key in the variable `name` of `env`, an object of loaded variables (never the process environment itself).
 *  Every variable read here holds a private key. A refusal names the variable only when the name reads as a key variable
 *  name (upper-case words of letters and digits joined by single underscores, at least one underscore): an operator
 *  variable that should hold a name can hold a key, so any other name is withheld whole. A missing, empty or malformed
 *  value throws an Error that carries no part of the value (no cause, no value field). */
export function keyFrom(name, env) {
  if (typeof name !== 'string' || !/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(name)) {
    throw new Error('the variable name is malformed (upper-case words joined by single underscores expected; the name is not shown)');
  }
  const v = env?.[name];
  if (v === undefined || v === null || v === '') throw new Error(`variable ${name} not found (read by name)`);
  if (!isPrivateKey(v)) throw new Error(`variable ${name} is not a private key (0x and 64 hex digits expected; its value is not shown)`);
  return v;
}
