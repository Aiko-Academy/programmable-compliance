// SPDX-License-Identifier: AGPL-3.0
// Witness that the settlement node client (server/src/noeud.ts) puts no URL path and no IPv4 address from the node's
// own data into the texts it builds and the checks it reads, while the domain words stay.
// - A check's proof read by lire() is a string from the node: it goes through publicText, so a URL with a run-time
//   canary path and a documentation IPv4 address are removed and the domain word stays; a proof of another shape is
//   left as read.
// - regler and reglerUc2c build `node settlement <etat>` from the node's settlementStatus: a settlementStatus holding
//   a URL and an address gives an error with neither, keeping `node settlement` and the domain word.
// - A settling request (status VALIDATING, no settlementStatus) whose wait is exhausted gives the fixed text
//   `the node is still settling: try again`, unchanged.
// - The node's initiate 500 with a JSON error body holding a URL and an address: regler's refusal carries neither.
// The node is a local HTTP server on 127.0.0.1; the addresses are documentation ranges (RFC 5737); the canary is made
// at run time and never a literal.
// Run: cd server && node --import tsx --test src/noeud-texts.test.ts
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';

/** A key-shaped canary made at run time: never a literal in this file. */
const KEY = randomBytes(12).toString('hex');

/** A proof string the node gives: a URL with a canary path, a documentation IPv4 address, and a domain word. */
const PROOF_LEAK = `TRAVEL_RULE check passed: model scored via https://checks.example.invalid/api/proof/${KEY} from 198.51.100.31`;
/** A settlementStatus the node gives, longer than the terminal states so `node settlement <etat>` is built. */
const SETTLEMENT_STATUS_LEAK = `SETTLEMENT_STALLED at https://node.example.invalid/api/settlement/${KEY} on 198.51.100.25`;
/** The error body of a failing initiate: a URL with a canary path, a documentation address, and a domain word. */
const INITIATE_LEAK = `INITIATION_FAILED: the node at 198.51.100.50 sent https://node.example.invalid/api/initiate/${KEY}`;
/** A proof of another shape, left as read. */
const PROOF_OBJECT = { rule: 'TRAVEL_RULE', score: 42 };

/** A local HTTP server answering with `handler`; the caller closes it (`stop`). */
async function serve(handler: (q: IncomingMessage, r: ServerResponse, body: string) => void): Promise<{ port: number; srv: Server; stop: () => void }> {
  const srv = createServer((q, r) => { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => handler(q, r, b)); });
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', () => res()));
  return { port: (srv.address() as AddressInfo).port, srv, stop: () => { srv.closeAllConnections(); srv.close(); } };
}
const json = (r: ServerResponse, status: number, o: unknown) => { r.statusCode = status; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };

// ---------- the fake settlement node: one pre-validation request per id, each a shape the node gives ----------
const NODE_REQUESTS: Record<string, Record<string, unknown>> = {
  'proof-string': {
    status: 'VALIDATED',
    participants: [{ bic: 'FRXXFRPP001', checkOutcomes: [{ checkCode: 'TRAVEL_RULE', verifiedResult: true, status: 'PASSED', proof: PROOF_LEAK }] }],
  },
  'proof-object': {
    status: 'VALIDATED',
    participants: [{ bic: 'FRXXFRPP001', checkOutcomes: [{ checkCode: 'TRAVEL_RULE', verifiedResult: true, status: 'PASSED', proof: PROOF_OBJECT }] }],
  },
  'settlement-status-url': { status: 'VALIDATED', settlementStatus: SETTLEMENT_STATUS_LEAK, participants: [] },
  'settling-timeout': { status: 'VALIDATING', participants: [] },
  'initiate-500': { status: 'VALIDATED', settlementStatus: 'PENDING', participants: [] },
};
const node = await serve((q, r) => {
  const url = q.url ?? '';
  if (q.method === 'POST' && url === '/api/auth/login') return json(r, 200, { token: 'test-token' });
  if (q.method === 'GET' && url === '/api/health') return json(r, 200, { status: 'UP' });
  const read = url.match(/^\/api\/pre-validation\/prevalidation-requests\/([^/?]+)$/);
  if (q.method === 'GET' && read && NODE_REQUESTS[read[1]]) return json(r, 200, { id: read[1], participants: [], ...NODE_REQUESTS[read[1]] });
  if (q.method === 'POST' && url === '/api/settlement/initiate/initiate-500') return json(r, 500, { error: INITIATE_LEAK });
  if (q.method === 'POST' && /^\/api\/settlement\/initiate\//.test(url)) return json(r, 202, {});
  return json(r, 404, { error: 'not found' });
});
after(() => { node.stop(); });

// The service reads these at import: set before the module is loaded.
process.env.PC_NODE_URL = `http://127.0.0.1:${node.port}`;
process.env.PC_NODE_EMAIL = 'operator@example.invalid';
process.env.PC_NODE_PASSWORD = KEY;
const noeud = await import('./noeud.js');

/** The lines written to stderr while `fn` runs (publicText logs one line when it scrubs a text). */
async function stderrDuring<T>(fn: () => T | Promise<T>): Promise<{ value: T; lines: string }> {
  const orig = process.stderr.write.bind(process.stderr);
  let lines = '';
  (process.stderr as unknown as { write: (c: unknown, ...a: unknown[]) => boolean }).write = (c: unknown) => { lines += String(c); return true; };
  try { return { value: await fn(), lines }; } finally { (process.stderr as unknown as { write: typeof orig }).write = orig; }
}

/** No run-time canary, no URL, no URL path and no IPv4 address in `text`.
 *  Pinned by server/src/public-error.ts publicText/scrub (URL_RE, IPV4_RE) and the brief's property:
 *  "no URL path and no IPv4 address from the node's own data reaches the texts noeud.ts builds or the checks it reads;
 *  domain words stay." */
function assertNoNodeDetail(text: string, label: string) {
  assert.ok(!text.includes(KEY), `${label}: no canary`);
  assert.doesNotMatch(text, /[A-Za-z][A-Za-z0-9+.-]*:\/\//, `${label}: no URL`);
  assert.doesNotMatch(text, /\/(?:api|settlement|proof)\//, `${label}: no URL path`);
  assert.doesNotMatch(text, /\b(?:\d{1,3}\.){3}\d{1,3}\b/, `${label}: no IPv4 address`);
}

// ---------- the check's proof read by lire ----------

test('lire: a string proof loses its URL path, canary and IPv4 address, and keeps the domain word', async () => {
  const { value: r } = await stderrDuring(() => noeud.lire('proof-string'));
  const check = r.checks[0];
  assert.ok(check, 'the check is read');
  assert.equal(check.code, 'TRAVEL_RULE');
  assert.equal(typeof check.proof, 'string', 'a string proof stays a string');
  const proof = check.proof as string;
  // Pinned by the brief's case 1: "assert the returned check's proof carries no URL path, no canary, no IPv4 address,
  // and keeps the domain word." The unit adds publicText in noeud.ts lire() (base line 75 passes `proof: c.proof`).
  assert.ok(proof.includes('TRAVEL_RULE'), `the domain word stays: ${proof}`);
  assertNoNodeDetail(proof, 'lire proof');
  assert.ok(!proof.includes('/api/proof/'), `no proof path: ${proof}`);
});

test('lire: a proof of another shape is left as read', async () => {
  const { value: r } = await stderrDuring(() => noeud.lire('proof-object'));
  // Pinned by the brief's case "a proof of another shape is left as read" and noeud.ts lire() line 75 (`proof: c.proof`).
  assert.deepEqual(r.checks[0]?.proof, PROOF_OBJECT);
});

// ---------- the texts regler and reglerUc2c build ----------

for (const [name, regler] of [['regler', () => noeud.regler('settlement-status-url', undefined, 0)], ['reglerUc2c', () => noeud.reglerUc2c('settlement-status-url', 0)]] as const) {
  test(`${name}: node settlement <etat> carrying a URL and an address keeps its words and drops both`, async () => {
    const { value: r } = await stderrDuring(() => regler());
    assert.equal(r.ok, false);
    assert.equal(r.source, 'node');
    const error = r.error ?? '';
    // Pinned by the brief's case 2: "regler returns an error text with neither URL path/canary nor address, keeping
    // `node settlement`" and noeud.ts line 140/268 `node settlement ${etat(d)}`.
    assert.ok(error.includes('node settlement'), `keeps the node settlement prefix: ${error}`);
    assert.ok(error.includes('SETTLEMENT_STALLED'), `keeps the node's domain word: ${error}`);
    assertNoNodeDetail(error, `${name} settlementStatus`);
    assert.ok(!error.includes('/api/settlement/'), `no settlement path: ${error}`);
  });
}

test('regler: a settling request that times out gives the fixed settling text unchanged', async () => {
  const { value: r } = await stderrDuring(() => noeud.regler('settling-timeout', undefined, 0));
  // Pinned by noeud.ts regler() line 140 ('the node is still settling: try again'; source 'node' line 139) and the
  // brief's case 3: "the error is the fixed settling text unchanged (no rewrite)".
  assert.deepEqual({ ok: r.ok, source: r.source, error: r.error }, { ok: false, source: 'node', error: 'the node is still settling: try again' });
});

test('regler: an initiate 500 whose JSON error body holds a URL and an address gives a refusal with neither', async () => {
  const { value: r } = await stderrDuring(() => noeud.regler('initiate-500', undefined, 0));
  assert.equal(r.ok, false);
  assert.equal(r.source, 'node');
  const error = r.error ?? '';
  // Pinned by noeud.ts regler() line 125 (`j.error !== undefined ? publicText(j.error)`) and the brief's case 4:
  // "the refusal text from regler has neither".
  assert.ok(error.includes('INITIATION_FAILED'), `keeps the node's domain word: ${error}`);
  assertNoNodeDetail(error, 'initiate 500');
  assert.ok(!error.includes('/api/initiate/'), `no initiate path: ${error}`);
});
