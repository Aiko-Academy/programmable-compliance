// SPDX-License-Identifier: AGPL-3.0
// The service's reader of a private key by the name of its variable, with the contract of the corridor's reader
// (examples/corridor-fx/private-key.mjs; the server compiles only server/src, so it carries its own copy). A value
// reaches a wallet only as 0x and 64 hex digits, as loaded, untrimmed, so no library error (ethers appends value="..."
// to its own) can echo it, and the routes' catch-all cannot return it in an HTTP body. Pure: it reads the object it is
// given, never the process environment itself.

/** True when `value` reads as a private key: a string of 0x and exactly 64 hex digits, nothing around it. */
export function isPrivateKey(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value);
}

/** The private key in the variable `name` of `env`, an object of loaded variables (the caller passes process.env).
 *  Every variable read here holds a private key. A refusal names the variable only when the name reads as a key variable
 *  name (upper-case words of letters and digits joined by single underscores, at least one underscore): any other name
 *  is withheld whole. A missing, empty or malformed value throws an Error that carries no part of the value (no cause,
 *  no value field). */
export function keyFrom(name: string, env: Readonly<Record<string, unknown>> | undefined): string {
  if (typeof name !== 'string' || !/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(name)) {
    throw new Error('the variable name is malformed (upper-case words joined by single underscores expected; the name is not shown)');
  }
  const v = env?.[name];
  if (v === undefined || v === null || v === '') throw new Error(`variable ${name} not found (read by name)`);
  if (!isPrivateKey(v)) throw new Error(`variable ${name} is not a private key (0x and 64 hex digits expected; its value is not shown)`);
  return v;
}
