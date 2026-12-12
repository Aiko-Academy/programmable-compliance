// SPDX-License-Identifier: AGPL-3.0
// scripts/demo/server-text.mjs
//
// The one filter of a node's text for the three demo readers (wiring-check, redeploy-parity, record-generation). A
// keyed provider carries its key in the URL's path or query, and a node may echo, in an error text, the URL it was
// sent, its path, one segment of it or one query value.
//
// textFilter() is told the endpoints a reader uses (add(url): each --rpc or PC_RPC value, or the default in its place).
// scrub(text) then replaces, wherever they appear in the text and letter case aside, the longest first:
//   - each endpoint's whole URL (as given, as parsed, and without its fragment) by its host;
//   - its path (when more than "/"), its path with its query, and its query with its "?", by "<withheld>";
//   - each path segment, each query value, and its query without its "?", of 8 characters or more (as written in the
//     URL and decoded), by "<withheld>".
// Longest first: two endpoints on one host, one URL a prefix of the other, leak nothing. Then any other http(s) URL in
// the text becomes its host. printable(text, cut) scrubs, writes each character outside printable ASCII as "?", and
// keeps the first `cut` characters (each reader its own cut).
//
// What it does not catch: a part shorter than 8 characters echoed alone (a segment such as "v2" or "rpc" stays
// readable), the name of a query parameter that has a value, a key echoed in another encoding than the URL's or its
// decoded form, or split by the node.
// No file, no network.

const FLOOR = 8;
const WITHHELD = '<withheld>';
const hostOf = (url) => { try { return new URL(url).host; } catch { return 'an unparsable URL'; } };
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const decoded = (s) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };

export function textFilter() {
  const rules = new Map(); // the text withheld, in lower case, to [the text, what replaces it]
  let ordered = [];
  const put = (text, by) => { if (text && !rules.has(text.toLowerCase())) rules.set(text.toLowerCase(), [text, by]); };

  /** Adds an endpoint the reader uses. A value that is not a URL adds nothing: fetch refuses it, so no node sees it. */
  function add(url) {
    let u = null;
    try { u = new URL(url); } catch { u = null; }
    if (!u) return;
    for (const whole of [String(url), u.href, u.origin + u.pathname + u.search]) put(whole, u.host);
    if (u.pathname !== '/') put(u.pathname + u.search, WITHHELD);
    if (u.pathname !== '/') put(u.pathname, WITHHELD);
    put(u.search, WITHHELD);
    const query = u.search.slice(1);
    const pieces = [query, ...u.pathname.split('/'), ...query.split('&').map((p) => p.slice(p.indexOf('=') + 1))];
    for (const piece of pieces) {
      for (const form of [piece, decoded(piece)]) if (form.length >= FLOOR) put(form, WITHHELD);
    }
    ordered = [...rules.values()].sort((a, b) => b[0].length - a[0].length)
      .map(([text, by]) => [new RegExp(escaped(text), 'gi'), by]);
  }

  /** The text with each endpoint's URL as its host and its path, query, segments and values withheld. */
  function scrub(s) {
    let t = String(s ?? '');
    for (const [re, by] of ordered) t = t.replace(re, () => by);
    return t.replace(/https?:\/\/\S+/gi, (u) => hostOf(u));
  }

  /** The text as a reader prints it: scrubbed, printable ASCII only, `cut` characters at most. */
  const printable = (s, cut) => scrub(s).replace(/[^\x20-\x7e]/g, '?').slice(0, cut);

  return { add, scrub, printable };
}
