// SPDX-License-Identifier: AGPL-3.0
// The one text a route sends for a caught exception. The service's error bodies are public, and a failing RPC call puts
// its address, or its whole request URL with any key the URL holds, in the exception's message. A network or RPC
// failure answers a fixed text; any other message keeps its text, its URLs and IPv4 and IPv6 addresses removed, so a
// domain refusal still shows. When the text sent differs from the message, one line goes to the service log (stderr):
// the error's code and its message with each URL reduced to its origin and each IPv6 address blanked, so a key in a
// URL's path is never logged either.
// Every pattern here is bounded at each start position (the scheme by 32 characters, an IPv6 candidate by 45), so a
// long message, which a request body can put in a library's error, is read in linear time.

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
/** An IPv6 address in brackets, with an optional port. */
const BRACKETED_IPV6_RE = /\[([0-9A-Fa-f:.]{2,45})\](?::\d{1,5})?/g;
/** A bracketless IPv6 candidate, bounded to 45 characters (an IPv6 address's longest textual form); validated before it
 *  is blanked, so a decimal literal or a two-group token is left alone. */
const IPV6_CANDIDATE_RE = /(?<!\w)(?=[0-9A-Fa-f:])[0-9A-Fa-f:.]{2,45}(?![\w:])/g;

/** True when `s` is an IPv6 address (with an optional embedded IPv4 tail), in any compressed form. */
function isIPv6(s: string): boolean {
  if (!s.includes(':')) return false;
  const sides = s.split('::');
  if (sides.length > 2) return false;
  let groups = 0;
  for (let i = 0; i < sides.length; i++) {
    const side = sides[i] as string;
    if (side === '') continue;
    const tokens = side.split(':');
    for (let j = 0; j < tokens.length; j++) {
      const token = tokens[j] as string;
      const last = i === sides.length - 1 && j === tokens.length - 1;
      if (token.includes('.')) {
        const octets = token.split('.');
        if (!last || octets.length !== 4 || !octets.every((o) => /^\d{1,3}$/.test(o) && Number(o) <= 255)) return false;
        groups += 2;
      } else if (/^[0-9A-Fa-f]{1,4}$/.test(token)) {
        groups += 1;
      } else return false;
    }
  }
  return sides.length === 2 ? groups <= 7 : groups === 8;
}

/** `match` (at most 45 characters) with each IPv6 address blanked: the leftmost-longest valid span starting at the match
 *  or after a '.' or ':' label, so a hex-only label, a dotted label or an embedded IPv4 tail keeps its place. */
function blankV6(match: string): string {
  if (isIPv6(match)) return '<address>';
  let out = '';
  let pos = 0;
  while (pos < match.length) {
    let start = -1;
    let end = -1;
    for (let i = pos; i < match.length && start < 0; i++) {
      if (i > pos && match[i - 1] !== '.' && match[i - 1] !== ':') continue;
      for (let j = match.length; j >= i + 2; j--) {
        if (isIPv6(match.slice(i, j))) { start = i; end = j; break; }
      }
    }
    if (start < 0) { out += match.slice(pos); break; }
    out += `${match.slice(pos, start)}<address>`;
    pos = end;
  }
  return out;
}

/** The text with each IPv6 address (bracketed, with an optional port, or bracketless) blanked. */
const blankIPv6 = (text: string): string =>
  text
    .replace(BRACKETED_IPV6_RE, (match: string, inner: string) => (isIPv6(inner) ? '<address>' : match))
    .replace(IPV6_CANDIDATE_RE, blankV6);

const MANAGER = new Interface(MANAGER_ERRORS);

/** The provider error codes of ethers, besides the network ones: the RPC answered, with a failure the pack cannot decode. */
const PROVIDER_CODES = new Set([
  'BAD_DATA', 'CALL_EXCEPTION', 'UNKNOWN_ERROR', 'INSUFFICIENT_FUNDS', 'NONCE_EXPIRED',
  'REPLACEMENT_UNDERPRICED', 'TRANSACTION_REPLACED', 'UNSUPPORTED_OPERATION',
]);

/** The `code` field of a value, when it has one. */
const codeOf = (v: unknown): unknown => (v !== null && typeof v === 'object' ? (v as { code?: unknown }).code : undefined);
/** The `cause` field of a value, when it has one. */
const causeOf = (v: unknown): unknown => (v !== null && typeof v === 'object' ? (v as { cause?: unknown }).cause : undefined);

/** True when the error, or its cause, carries the code of a network or RPC failure. */
function isNetworkFailure(e: unknown): boolean {
  return [codeOf(e), codeOf(causeOf(e))].some((c) => typeof c === 'string' && NETWORK_CODES.has(c));
}

/** The text without its URLs and IPv4 and IPv6 addresses. */
const scrub = (text: string): string => blankIPv6(text.replace(URL_RE, '<url>')).replace(IPV4_RE, '<address>');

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
  if (text !== message) console.error(`a route answered with a public error text; ${blankIPv6(logLine(e, message))}`);
  return text;
}

/** The text a route sends in its body for the caught exception `e`. */
export function publicError(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  const text = isNetworkFailure(e) ? RPC_DOWN : scrub(message);
  if (text !== message) {
    const detail = isProviderDetail(e) ? publicLog(providerDetail(e)) : blankIPv6(logLine(e, message));
    console.error(`a route answered with a public error text; ${detail}`);
  }
  return text;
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

/** The RPC response `info` an ethers error carries, when it has one. */
const infoOf = (e: unknown): { requestUrl?: unknown; error?: { code?: unknown } } | undefined => {
  const info = (e as { info?: unknown })?.info;
  return info !== null && typeof info === 'object' ? (info as { requestUrl?: unknown; error?: { code?: unknown } }) : undefined;
};

/** True when `e` carries the `info` of an RPC response or a provider error code: its message may quote the RPC body. */
function isProviderDetail(e: unknown): boolean {
  if (infoOf(e)) return true;
  const code = [codeOf(e), codeOf(causeOf(e))].find((c) => typeof c === 'string');
  return typeof code === 'string' && PROVIDER_CODES.has(code);
}

/** True when `e` is a provider error besides a network failure: an ethers provider code, or an RPC response `info`. */
function isProviderFailure(e: unknown): boolean {
  if (isNetworkFailure(e)) return false;
  const code = [codeOf(e), codeOf(causeOf(e))].find((c) => typeof c === 'string');
  if (typeof code === 'string' && PROVIDER_CODES.has(code)) return true;
  return infoOf(e) !== undefined;
}

/** A safe log detail for a provider error: its code, ethers' short message (never the raw message, which can quote the
 *  RPC body) and the request URL, which logLine cuts to its origin. */
function providerDetail(e: unknown): Error {
  const info = infoOf(e);
  const infoCode = info?.error?.code;
  const code = [codeOf(e), codeOf(causeOf(e))].find((c) => typeof c === 'string')
    ?? (typeof infoCode === 'number' && Number.isFinite(infoCode) ? String(infoCode) : 'RPC_ERROR');
  const short = (e as { shortMessage?: unknown })?.shortMessage;
  const words = typeof short === 'string' && short.length > 0 ? short : 'provider error';
  const url = typeof info?.requestUrl === 'string' && info.requestUrl.length > 0 ? ` at ${info.requestUrl}` : '';
  return Object.assign(new Error(`${words}${url}`), { code });
}

/** The refusal a route sends: a refusal the pack decodes is kept whole, a provider error the pack cannot decode gives
 *  the fixed text with a safe log line, any other error goes through publicError. */
export function publicRefusal(e: unknown): ReturnType<typeof describeRefusal> {
  if (decodedByPack(e)) return describeRefusal(e);
  if (isProviderFailure(e)) {
    console.error(`a route answered with a public error text; ${publicLog(providerDetail(e))}`);
    return { reason: RPC_DOWN };
  }
  return { reason: publicError(e) };
}
