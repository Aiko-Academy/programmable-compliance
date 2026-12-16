// SPDX-License-Identifier: AGPL-3.0
// The one text a route sends for a caught exception. The service's error bodies are public, and a failing RPC call puts
// its address, or its whole request URL with any key the URL holds, in the exception's message. A network or RPC
// failure answers a fixed text; any other message keeps its text, its URLs and IPv4 addresses removed, so a domain
// refusal still shows. When the text sent differs from the message, one line goes to the service log (stderr): the
// error's code and its message with each URL reduced to its origin, so a key in a URL's path is never logged either.
// Every pattern here is bounded at each start position (the scheme by 32 characters), so a long message, which a request
// body can put in a library's error, is read in linear time.

import { Interface } from 'ethers';
import { describeRefusal, MANAGER_ERRORS } from 'programmable-compliance-toolkit';

/** The text sent for a network or RPC failure. */
const RPC_DOWN = 'the chain RPC did not answer; the detail is in the service log';

/** The codes of a network or RPC failure: Node's network codes, and ethers' NETWORK_ERROR, SERVER_ERROR and TIMEOUT. */
const NETWORK_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE',
  'NETWORK_ERROR', 'SERVER_ERROR', 'TIMEOUT',
]);

/** A URL: a scheme of at most 32 characters followed by ://, up to whitespace or a quote. */
const URL_RE = /[A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/[^\s"'`]*/g;
/** A URL in three parts: its scheme and ://, its user part (up to the last @ before the path), its host and port; the
 *  rest (path, query, fragment) is matched and dropped. */
const URL_PARTS_RE = /([A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/)(?:[^\s"'`/?#]*@)?([^\s"'`/?#]*)[^\s"'`]*/g;
/** An IPv4 address, with an optional port. */
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g;

const MANAGER = new Interface(MANAGER_ERRORS);

/** The `code` field of a value, when it has one. */
const codeOf = (v: unknown): unknown => (v !== null && typeof v === 'object' ? (v as { code?: unknown }).code : undefined);
/** The `cause` field of a value, when it has one. */
const causeOf = (v: unknown): unknown => (v !== null && typeof v === 'object' ? (v as { cause?: unknown }).cause : undefined);

/** True when the error, or its cause, carries the code of a network or RPC failure. */
function isNetworkFailure(e: unknown): boolean {
  return [codeOf(e), codeOf(causeOf(e))].some((c) => typeof c === 'string' && NETWORK_CODES.has(c));
}

/** The text without its URLs and IPv4 addresses. */
const scrub = (text: string): string => text.replace(URL_RE, '<url>').replace(IPV4_RE, '<address>');

/** The service log's line for `e`: its code (or its cause's) when it has one, and its message with each URL reduced to
 *  its origin, on one line. */
function logLine(e: unknown, message: string): string {
  const code = [codeOf(e), codeOf(causeOf(e))].find((c) => typeof c === 'string');
  const line = `${code === undefined ? '' : `code=${code as string} `}${message}`;
  return line.replace(URL_PARTS_RE, '$1$2').replace(/[\r\n\u2028\u2029]+/g, ' ');
}

/** The service log's one line for `e`: its code (or its cause's) and its message with each URL cut to its origin. */
export function publicLog(e: unknown): string {
  return logLine(e, e instanceof Error ? e.message : String(e));
}

/** Logs one line when `text` differs from `message`, and returns `text`. */
function report(e: unknown, message: string, text: string): string {
  if (text !== message) console.error(`a route answered with a public error text; ${logLine(e, message)}`);
  return text;
}

/** The text a route sends in its body for the caught exception `e`. */
export function publicError(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  return report(e, message, isNetworkFailure(e) ? RPC_DOWN : scrub(message));
}

/** A text another service composed: its URLs and IPv4 addresses removed, one log line when it differs. */
export function publicText(text: string): string {
  return report(undefined, text, scrub(text));
}

/** True when `e` carries revert data that the pack's errors parse. */
function decodedByPack(e: unknown): boolean {
  const data = (e as { data?: string })?.data ?? (e as { info?: { error?: { data?: string } } })?.info?.error?.data;
  if (!data) return false;
  try { return !!MANAGER.parseError(data); } catch { return false; }
}

/** The refusal a route sends: a refusal the pack decodes is kept whole, any other error goes through publicError. */
export function publicRefusal(e: unknown): ReturnType<typeof describeRefusal> {
  return decodedByPack(e) ? describeRefusal(e) : { reason: publicError(e) };
}
