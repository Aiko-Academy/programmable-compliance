// SPDX-License-Identifier: AGPL-3.0
// Witness that no raw error text reaches a public 200 body, a record, the event stream, the run page or the health
// probe. A refusal the service shows (GET /api/transfer, /api/repo, /api/records, the stablecoin and market pages, the
// event stream, the run lines) is either the chain's own decoded refusal, kept whole, or a caught error's text, which
// goes through the service's public text: a network or RPC failure gives a fixed text, any other text loses its URLs
// and IPv4 addresses, and the detail goes to the service log.
// - publicRefusal(e) (server/src/public-error.ts): a refusal the pack decodes (PolicyRunRejected with its policy and
//   reason, or another error of the pack with its arguments) is returned unchanged and nothing is logged; any other
//   error gives publicError's text, with no policy.
// - publicText(text): a text another service composed (the settlement node's error, its refusal, its failure reason)
//   keeps its words, its URLs and IPv4 addresses removed; a text without either is returned unchanged.
// - The settlement node client (regler, reglerUc2c) returns the node's error text through publicText, so the transfer
//   and corridor refusals built from it carry no URL and no address.
// - The health probe's detail carries no URL and no address: a refused RPC gives the fixed text.
// - At each site of the service that builds a refusal, a record or a run line from a caught error, the error goes through
//   publicRefusal or publicError (a scan of the sources).
// The node and the RPCs are local HTTP servers on this machine, and the refused port is one just listened on and closed;
// the key is made at run time (a canary, never a literal) and the addresses are documentation ranges (RFC 5737).
// Run: cd server && node --import tsx --test src/public-refusal.test.ts
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { Interface, JsonRpcProvider, getAddress } from 'ethers';
import { MANAGER_ERRORS } from 'programmable-compliance-toolkit';

const HERE = dirname(fileURLToPath(import.meta.url));
/** The fixed text of a network or RPC failure, as publicError gives it. */
const RPC_DOWN = 'the chain RPC did not answer; the detail is in the service log';
/** A key-shaped canary made at run time. */
const canary = () => randomBytes(12).toString('hex');
const KEY = canary();
/** A text carrying an address, a URL holding the key, and words that must stay. */
const LEAKY = `settlement leg failed: connect EHOSTUNREACH 198.51.100.40:8545 via https://rpc.example.invalid/v2/${KEY}`;
const LEAKY_PUBLIC = 'settlement leg failed: connect EHOSTUNREACH <address> via <url>';

/** A local HTTP server answering with `handler`; the caller closes it (`stop`). */
async function serve(handler: (q: IncomingMessage, r: ServerResponse, body: string) => void): Promise<{ port: number; srv: Server; stop: () => void }> {
  const srv = createServer((q, r) => { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => handler(q, r, b)); });
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', () => res()));
  return { port: (srv.address() as AddressInfo).port, srv, stop: () => { srv.closeAllConnections(); srv.close(); } };
}
const json = (r: ServerResponse, status: number, o: unknown) => { r.statusCode = status; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };
/** A port that was just listened on, then closed: a connection to it is refused. */
async function refusedPort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const { port } = srv.address() as AddressInfo;
  await new Promise<void>((r) => srv.close(() => r()));
  return port;
}

// ---------- the fake settlement node: one request per id, each a shape the node gives ----------
const NODE_REQUESTS: Record<string, Record<string, unknown>> = {
  'refusal-text': { status: 'VALIDATED', settlementStatus: 'REFUSED', refusal: LEAKY },
  'refusal-object': { status: 'VALIDATED', settlementStatus: 'REFUSED', refusal: { reason: LEAKY } },
  'failure-reason': { status: 'VALIDATED', settlementStatus: 'SETTLEMENT_FAILED', failureReason: LEAKY },
  'initiate-refused': { status: 'VALIDATED', settlementStatus: '' },
  'domain-refusal': { status: 'VALIDATED', settlementStatus: 'REFUSED', refusal: 'TRAVEL_RULE FAIL for the FR participant' },
};
const node = await serve((q, r) => {
  const url = q.url ?? '';
  if (q.method === 'POST' && url === '/api/auth/login') return json(r, 200, { token: 'test-token' });
  if (q.method === 'GET' && url === '/api/health') return json(r, 200, { status: 'UP' });
  const read = url.match(/^\/api\/pre-validation\/prevalidation-requests\/([^/?]+)$/);
  if (q.method === 'GET' && read && NODE_REQUESTS[read[1]]) return json(r, 200, { id: read[1], participants: [], ...NODE_REQUESTS[read[1]] });
  if (q.method === 'POST' && /^\/api\/settlement\/initiate\//.test(url)) return json(r, 409, { error: LEAKY });
  return json(r, 404, { error: 'not found' });
});
// ---------- the RPCs of the health probe: one refused, one answering a JSON-RPC error holding an address and a URL ----
const rpcError = await serve((_q, r) => json(r, 200, { jsonrpc: '2.0', id: 1, error: { code: -32000, message: LEAKY } }));
const refused = await refusedPort();
after(() => { node.stop(); rpcError.stop(); });

// The service reads these at import: set before the modules are loaded.
process.env.PC_NODE_URL = `http://127.0.0.1:${node.port}`;
process.env.PC_NODE_EMAIL = 'operator@example.invalid';
process.env.PC_NODE_PASSWORD = canary();
process.env.HOODI_RPC = `http://127.0.0.1:${refused}`;
process.env.SL_RPC = `http://127.0.0.1:${rpcError.port}`;
process.env.PC_PROBE_TIMEOUT_MS = '3000';

type Refusal = { policy?: string; reason: string };
const pe = (await import('./public-error.js')) as unknown as {
  publicRefusal?: (e: unknown) => Refusal; publicText?: (t: string) => string; publicLog?: (e: unknown) => string;
};
const publicRefusal = (e: unknown): Refusal => {
  assert.equal(typeof pe.publicRefusal, 'function', 'server/src/public-error.ts exports publicRefusal');
  return pe.publicRefusal!(e);
};
const publicText = (t: string): string => {
  assert.equal(typeof pe.publicText, 'function', 'server/src/public-error.ts exports publicText');
  return pe.publicText!(t);
};
const publicLog = (e: unknown): string => {
  assert.equal(typeof pe.publicLog, 'function', 'server/src/public-error.ts exports publicLog');
  return pe.publicLog!(e);
};
const noeud = await import('./noeud.js');
const { sante } = await import('./sante.js');

/** The lines written to stderr while `fn` runs. */
async function stderrDuring<T>(fn: () => T | Promise<T>): Promise<{ value: T; lines: string }> {
  const orig = process.stderr.write.bind(process.stderr);
  let lines = '';
  (process.stderr as unknown as { write: (c: unknown, ...a: unknown[]) => boolean }).write = (c: unknown) => { lines += String(c); return true; };
  try { return { value: await fn(), lines }; } finally { (process.stderr as unknown as { write: typeof orig }).write = orig; }
}
const MANAGER = new Interface(MANAGER_ERRORS);
/** An error shaped as ethers gives a revert: its revert data on `data`. */
const revert = (data: string) => Object.assign(new Error(`execution reverted (unknown custom error) (data="${data}", code=CALL_EXCEPTION, version=6.17.0)`), { code: 'CALL_EXCEPTION', data });
/** A real ethers SERVER_ERROR: an RPC answering 401 at a URL holding `key`. */
async function rpc401(key: string): Promise<Error> {
  const s = await serve((_q, r) => { r.statusCode = 401; r.end('{"error":"unauthorized"}'); });
  try {
    await new JsonRpcProvider(`http://127.0.0.1:${s.port}/v2/${key}`, 560048, { staticNetwork: true }).getBlockNumber();
    throw new Error('the RPC answered: no error to test');
  } catch (e) { return e as Error; } finally { s.stop(); }
}
/** No URL, no IPv4 address and no key in `text`. */
function assertNoHostData(text: string, label: string) {
  assert.ok(!text.includes(KEY), `${label}: no key`);
  assert.doesNotMatch(text, /[A-Za-z][A-Za-z0-9+.-]*:\/\//, `${label}: no URL`);
  assert.doesNotMatch(text, /\b(?:\d{1,3}\.){3}\d{1,3}\b/, `${label}: no IPv4 address`);
}
/** No IPv6 address in `text`, whole or in part (unit SI: the documentation range RFC 3849, and the loopback ::1). */
function assertNoV6Address(text: string, label: string) {
  assert.ok(!text.includes('db8'), `${label}: no documentation address`);
  assert.ok(!text.includes('::'), `${label}: no colon run of an address left`);
  assert.ok(!text.includes('2001:db8::1'), `${label}: no whole address`);
  assert.ok(!text.includes('192.0.2.1'), `${label}: no IPv4 embedded in v6 survives the v6 span`);
}
/** One non-empty line written to the service log. */
function assertOneLogLine(lines: string, label: string) {
  assert.ok(lines.trim().length > 0, `${label}: a line is written to the service log`);
  assert.equal(lines.trim().split('\n').length, 1, `${label}: one line to the service log`);
}
/** No canary, no RPC body words, no URL path and no address besides the loopback origin in `lines`. */
function assertNoProviderDetail(lines: string, label: string) {
  assert.ok(!lines.includes(KEY), `${label}: no canary`);
  assert.ok(!lines.includes('/v2/'), `${label}: no URL path`);
  assert.ok(!lines.includes('invalid api key'), `${label}: no RPC body`);
  assert.doesNotMatch(lines, /\b198\.51\.100\.\d+\b/, `${label}: no documentation address`);
  assert.doesNotMatch(lines, /\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}\b/, `${label}: no other IPv4 address`);
}

// ---------- publicRefusal ----------

test('a policy refusal the pack decodes is kept whole, with its policy, and nothing is logged', async () => {
  const policy = getAddress('0x00000000000000000000000000000000000000aa');
  const data = MANAGER.encodeErrorResult('PolicyRunRejected', ['0x12345678', policy, 'amount above the mandate']);
  const { value, lines } = await stderrDuring(() => publicRefusal(revert(data)));
  assert.deepEqual(value, { policy, reason: 'amount above the mandate' });
  assert.equal(lines, '', 'nothing written to the service log');
});

test('another error of the pack is kept whole, with its arguments', async () => {
  const account = getAddress('0x00000000000000000000000000000000000000bb');
  const data = MANAGER.encodeErrorResult('AccountRestricted', [account]);
  const { value, lines } = await stderrDuring(() => publicRefusal(revert(data)));
  assert.equal(value.reason, `AccountRestricted(${account})`);
  assert.equal(value.policy, undefined);
  assert.equal(lines, '', 'nothing written to the service log');
});

test('a refused connection gives the fixed text, with no policy and no address', async () => {
  const port = await refusedPort();
  const e = await fetch(`http://127.0.0.1:${port}/`).then(() => null, (x: unknown) => x);
  assert.ok(e, 'the fixture is a failed fetch');
  const { value } = await stderrDuring(() => publicRefusal(e));
  assert.deepEqual(value, { reason: RPC_DOWN });
});

test('an RPC answering 401 (a real ethers SERVER_ERROR) gives the fixed text, with no URL and no key', async () => {
  const e = await rpc401(KEY);
  assert.ok(e.message.includes(KEY), 'the fixture carries the key in its message, as ethers builds it');
  const { value, lines } = await stderrDuring(() => publicRefusal(e));
  assert.deepEqual(value, { reason: RPC_DOWN });
  assert.equal(lines.trim().split('\n').length, 1, 'one line to the service log');
  assert.ok(!lines.includes(KEY), 'never the key in the log');
});

test('an RPC answering 401 whose body echoes the key: the fixed text and a log line without the response body', async () => {
  const s = await serve((_q, r) => { r.statusCode = 401; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ error: `invalid api key ${KEY} from 198.51.100.23 via https://rpc.example.invalid/v2/${KEY}` })); });
  let e: Error;
  try {
    await new JsonRpcProvider(`http://127.0.0.1:${s.port}/v2/${KEY}`, 560048, { staticNetwork: true }).getBlockNumber();
    throw new Error('the RPC answered: no error to test');
  } catch (x) { e = x as Error; } finally { s.stop(); }
  assert.ok(e.message.includes(KEY), 'the fixture carries the key in the ethers message, quoted from the response body');
  const { value, lines } = await stderrDuring(() => publicRefusal(e));
  assert.deepEqual(value, { reason: RPC_DOWN });
  assertOneLogLine(lines, 'SERVER_ERROR with body');
  assertNoProviderDetail(lines, 'SERVER_ERROR with body');
});

test('any other error keeps its words, its URLs and IPv4 addresses removed; a plain domain text is unchanged', async () => {
  const { value } = await stderrDuring(() => publicRefusal(new Error(LEAKY)));
  assert.deepEqual(value, { reason: LEAKY_PUBLIC });
  const plain = 'insufficient funds for intrinsic transaction cost';
  const { value: v2, lines } = await stderrDuring(() => publicRefusal(new Error(plain)));
  assert.deepEqual(v2, { reason: plain });
  assert.equal(lines, '', 'nothing logged for a text sent unchanged');
});

test('a provider BAD_DATA error quoting an RPC body gives the fixed text; the log keeps no key, path or address', async () => {
  const message = `invalid api key ${KEY} from 198.51.100.23 via https://rpc.example.invalid/v2/${KEY}`;
  // A stand-in answering 200 with `{ error: ... }` and no JSON-RPC id: ethers raises BAD_DATA quoting the body.
  const rpc = await serve((_q, r) => json(r, 200, { error: { code: -32000, message } }));
  let e: unknown;
  try {
    const provider = new JsonRpcProvider(`http://127.0.0.1:${rpc.port}/v2/${KEY}`, 560048, { staticNetwork: true });
    await provider.call({ to: getAddress('0x00000000000000000000000000000000000000aa'), data: '0x12345678' });
    throw new Error('the RPC answered: no error to test');
  } catch (x) { e = x; } finally { rpc.stop(); }
  assert.equal((e as { code?: string }).code, 'BAD_DATA', 'the fixture is ethers BAD_DATA quoting the body');
  assert.ok((e as Error).message.includes(KEY), 'the fixture carries the key in its message, as ethers builds it');
  const { value, lines } = await stderrDuring(() => publicRefusal(e));
  assert.equal(value.reason, RPC_DOWN); // Spec 1: "the refusal is `{ reason: RPC_DOWN }`"
  assert.equal(value.policy, undefined); // Spec 1: `{ reason: RPC_DOWN }` carries no policy
  assertOneLogLine(lines, 'BAD_DATA'); // Spec 1: "one line goes to the service log through publicLog(e)"
  assertNoProviderDetail(lines, 'BAD_DATA'); // Spec 1: "never holding the RPC body, a canary key, or a URL path"
  // Owner's choice: "the detail goes to the service log line"; keep an error word or the origin.
  assert.ok(/error|bad[_ ]?data|call_exception|rpc/i.test(lines) || lines.includes(`127.0.0.1:${rpc.port}`), `the log keeps an error word or the RPC origin: ${lines}`);
});

test('a CALL_EXCEPTION from a real RPC whose revert data parses no pack error gives the fixed text, with one log line', async () => {
  const message = `execution reverted: invalid api key ${KEY} from 198.51.100.23 via https://rpc.example.invalid/v2/${KEY}`;
  // Answer the eth_call with revert data 0xdeadbeef, which MANAGER_ERRORS.parseError does not parse.
  const rpc = await serve((_q, r, body) => {
    const id = (JSON.parse(body) as { id?: number }).id;
    json(r, 200, { jsonrpc: '2.0', id, error: { code: 3, message, data: '0xdeadbeef' } });
  });
  let e: unknown;
  try {
    const provider = new JsonRpcProvider(`http://127.0.0.1:${rpc.port}`, 560048, { staticNetwork: true });
    await provider.call({ to: getAddress('0x00000000000000000000000000000000000000aa'), data: '0x12345678' });
    throw new Error('the RPC answered: no error to test');
  } catch (x) { e = x; } finally { rpc.stop(); }
  assert.equal((e as { code?: string }).code, 'CALL_EXCEPTION', 'the fixture is ethers CALL_EXCEPTION');
  assert.equal((e as { data?: string }).data, '0xdeadbeef', 'the fixture carries revert data MANAGER_ERRORS does not parse');
  assert.ok(JSON.stringify((e as { info?: unknown }).info).includes(KEY), 'the fixture carries the key in the RPC info, as ethers builds it');
  const { value, lines } = await stderrDuring(() => publicRefusal(e));
  assert.equal(value.reason, RPC_DOWN); // Spec 1: "an ethers error whose code is a provider error other than the NETWORK_CODES ... e.g. BAD_DATA or CALL_EXCEPTION"
  assert.equal(value.policy, undefined); // Spec 1: `{ reason: RPC_DOWN }` carries no policy
  assertOneLogLine(lines, 'CALL_EXCEPTION'); // Spec 1: "one line goes to the service log through publicLog(e)"
  assertNoProviderDetail(lines, 'CALL_EXCEPTION'); // Spec 1: "never holding the RPC body, a canary key, or a URL path"
});

test('a CALL_EXCEPTION-shaped error whose revert data parses no pack error gives the fixed text and never the body', async () => {
  const message = `execution reverted: invalid api key ${KEY} from 198.51.100.23 via https://rpc.example.invalid/v2/${KEY} (data="0xdeadbeef", code=CALL_EXCEPTION, version=6.17.0)`;
  const e = Object.assign(new Error(message), { code: 'CALL_EXCEPTION', data: '0xdeadbeef' });
  assert.ok(e.message.includes(KEY), 'the fixture carries the key in its message');
  const { value, lines } = await stderrDuring(() => publicRefusal(e));
  assert.equal(value.reason, RPC_DOWN); // Spec 1: "a CALL_EXCEPTION whose revert data parses no pack error ... the refusal is `{ reason: RPC_DOWN }`"
  assert.equal(value.policy, undefined); // Spec 1: `{ reason: RPC_DOWN }` carries no policy
  assertOneLogLine(lines, 'CALL_EXCEPTION shaped'); // Spec 1: "one line goes to the service log through publicLog(e)"
  assertNoProviderDetail(lines, 'CALL_EXCEPTION shaped'); // Spec 1: "never holding the RPC body, a canary key, or a URL path"
});

test('an error carrying the RPC response info, with no provider code, gives the fixed text too', async () => {
  const e = Object.assign(new Error('request failed'), { info: { error: { code: -32000, message: LEAKY } } });
  const { value, lines } = await stderrDuring(() => publicRefusal(e));
  assert.equal(value.reason, RPC_DOWN); // Spec 1: "or an error carrying `info` from the RPC response ... the refusal is `{ reason: RPC_DOWN }`"
  assert.equal(value.policy, undefined); // Spec 1: `{ reason: RPC_DOWN }` carries no policy
  assertOneLogLine(lines, 'info'); // Spec 1: "one line goes to the service log through publicLog(e)"
  assertNoProviderDetail(lines, 'info'); // Spec 1: "never holding the RPC body, a canary key, or a URL path"
});

test('an ordinary error keeps its words, with no fixed text and nothing logged', async () => {
  const reason = 'TRAVEL_RULE FAIL for the FR participant';
  const { value, lines } = await stderrDuring(() => publicRefusal(new Error(reason)));
  assert.equal(value.reason, reason); // public-error.ts `publicRefusal`: decodedByPack false -> publicError(e); scrub leaves plain text unchanged
  assert.equal(value.policy, undefined); // public-error.ts `publicRefusal`: `{ reason: publicError(e) }` carries no policy
  assert.equal(lines, '', 'nothing written to the service log'); // public-error.ts `report`: logs only when text !== message
});

// ---------- publicText ----------

test('a text another service composed keeps its words, its URLs and IPv4 addresses removed', async () => {
  const { value } = await stderrDuring(() => publicText(LEAKY));
  assert.equal(value, LEAKY_PUBLIC);
  const { value: v2, lines } = await stderrDuring(() => publicText('TRAVEL_RULE FAIL for the FR participant'));
  assert.equal(v2, 'TRAVEL_RULE FAIL for the FR participant');
  assert.equal(lines, '', 'nothing logged for a text sent unchanged');
});

// ---------- unit SI: an IPv6 address reaches nothing public ----------
// The four shapes of the brief's contract, through publicRefusal and publicText; documentation addresses (RFC 3849
// 2001:db8::/32, the loopback ::1). The property is the pin (the address absent), not a demanded marker; on the three
// bracketed or URL cases the scrubbed text equals the message with the address span replaced, pinned by the brief's
// contract ("the output equals the text with the address span replaced"); the bracketless case pins absence only, per
// the brief ("a writer may blank the whole span or rewrite it").
const V6_SHAPES: Array<{ label: string; message: string; words: string[]; scrubbed?: string }> = [
  { label: 'bracketed host in a URL', message: 'connect to http://[2001:db8::1]:8545 failed', words: ['connect', 'failed'], scrubbed: 'connect to <url> failed' },
  { label: 'bracketed address with a port', message: 'listen on [::1]:8545 refused', words: ['listen', 'refused'], scrubbed: 'listen on <address> refused' },
  { label: 'bracketless address', message: 'route via 2001:db8::1 timed out', words: ['route', 'timed out'] },
  { label: 'IPv4 mapped in v6', message: 'peer ::ffff:192.0.2.1 down', words: ['peer', 'down'], scrubbed: 'peer <address> down' },
];
for (const { label, message, words, scrubbed } of V6_SHAPES) {
  test(`publicRefusal: an IPv6 address (${label}) reaches no reason, its words kept`, async () => {
    const { value } = await stderrDuring(() => publicRefusal(new Error(message)));
    assertNoV6Address(value.reason, `publicRefusal (${label})`);
    // pinned by the brief's contract: "the failure words stay".
    for (const w of words) assert.ok(value.reason.includes(w), `the words stay: ${value.reason}`);
    if (scrubbed !== undefined) assert.equal(value.reason, scrubbed, `the text with the span replaced: ${value.reason}`);
    else assert.ok(!value.reason.includes('::1'), `no bare ::1 token: ${value.reason}`); // pinned by the brief's contract
  });
  test(`publicText: an IPv6 address (${label}) reaches no text, its words kept`, async () => {
    const { value } = await stderrDuring(() => publicText(message));
    assertNoV6Address(value, `publicText (${label})`);
    for (const w of words) assert.ok(value.includes(w), `the words stay: ${value}`); // pinned by the brief's contract
    if (scrubbed !== undefined) assert.equal(value, scrubbed, `the text with the span replaced: ${value}`);
    else assert.ok(!value.includes('::1'), `no bare ::1 token: ${value}`); // pinned by the brief's contract
  });
}

// An RPC that answers an error message holding a bracketed IPv6 URL: an error thrown by the RPC, the shape the canary
// fixtures above already stand in (a real local server, a real ethers error), never a literal standing alone.
const V6_URL = `http://[2001:db8::1]:${node.port}/v2/${KEY}`; // built in a variable: the body shape carries brackets
const v6RpcError = await serve((_q, r) => json(r, 200, { jsonrpc: '2.0', id: 1, error: { code: -32000, message: `RPC connect to ${V6_URL} failed` } }));
after(() => { v6RpcError.stop(); });
test('an RPC whose error message holds a bracketed IPv6 URL: no address in the body or the log line', async () => {
  const e = await new JsonRpcProvider(`http://127.0.0.1:${v6RpcError.port}`, 560048, { staticNetwork: true }).getBlockNumber()
    .then(() => null, (x: unknown) => x as Error);
  assert.ok(e && e.message.includes('2001:db8::1'), 'the fixture carries the address in its message, as an RPC error builds it');
  const { value, lines } = await stderrDuring(() => publicRefusal(e));
  assertNoV6Address(value.reason, 'body of the RPC v6 error');
  // pinned by the brief's fact row ("the log line's URL part removal gains no bracketless form", the bracketed form's
  // port part kept by URL_PARTS_RE) and by the brief's contract ("no IPv6 address reaches an output"): a whole bracketed
  // address span is the scrub's, so the log line of the same message holds no address; the marker a writer leaves in
  // the URL is the writer's, no exact string demanded.
  assert.ok(!lines.includes('db8') && !lines.includes('2001:db8::1'), `the log line carries no address: ${lines}`);
  assert.ok(!value.reason.includes(KEY) && !lines.includes(KEY), 'never the key');
});

test('publicLog gives one line with the code and the origin, never the key in the URL\'s path', () => {
  const e = Object.assign(new Error(`RPC failed at https://rpc.example.invalid/v2/${KEY}\nsecond line`), { code: 'SERVER_ERROR' });
  const line = publicLog(e);
  assert.equal(line.trim().split('\n').length, 1, 'one line'); // public-error.ts line 50: newlines flattened to spaces
  assert.match(line, /^code=SERVER_ERROR /, 'the code first'); // public-error.ts line 49: `code=${code} ${message}`
  assert.ok(line.includes('https://rpc.example.invalid'), 'the origin kept'); // public-error.ts line 50: URL_PARTS_RE keeps scheme and host
  assert.ok(!line.includes(KEY), 'never the key in the URL\'s path'); // public-error.ts line 50: URL_PARTS_RE drops the path
});

// ---------- the settlement node client ----------

for (const id of ['refusal-text', 'failure-reason', 'initiate-refused']) {
  test(`regler: the node's error text (${id}) reaches the refusal with no URL and no address`, async () => {
    const { value: r } = await stderrDuring(() => noeud.regler(id, undefined, 2000));
    assert.equal(r.ok, false);
    assert.equal(r.error, LEAKY_PUBLIC, `the node's words kept, its URL and address removed: ${r.error}`);
  });
}

test('regler: a refusal object the node gives is shown with no URL and no address', async () => {
  const { value: r } = await stderrDuring(() => noeud.regler('refusal-object', undefined, 2000));
  assert.equal(r.ok, false);
  assertNoHostData(r.error ?? '', 'refusal object');
  assert.ok((r.error ?? '').includes('settlement leg failed'), `the node's words kept: ${r.error}`);
});

test('regler: a domain refusal of the node is unchanged', async () => {
  const { value: r } = await stderrDuring(() => noeud.regler('domain-refusal', undefined, 2000));
  assert.deepEqual({ ok: r.ok, source: r.source, error: r.error }, { ok: false, source: 'policy', error: 'TRAVEL_RULE FAIL for the FR participant' });
});

for (const id of ['refusal-text', 'failure-reason']) {
  test(`reglerUc2c: the node's error text (${id}) reaches the corridor refusal with no URL and no address`, async () => {
    const { value: r } = await stderrDuring(() => noeud.reglerUc2c(id, 2000));
    assert.equal(r.ok, false);
    assert.equal(r.error, LEAKY_PUBLIC, `the node's words kept, its URL and address removed: ${r.error}`);
  });
}

// ---------- the health probe ----------

test('the health probe names no URL and no address: a refused RPC gives the fixed text, an RPC error text is cleaned', async () => {
  const { value: h } = await stderrDuring(() => sante());
  assert.equal(h.hoodi.ok, false);
  assert.equal(h.hoodi.detail, RPC_DOWN, `a refused RPC: ${h.hoodi.detail}`);
  assert.equal(h.sharedLedger.ok, false);
  assert.equal(h.sharedLedger.detail, LEAKY_PUBLIC, `an RPC's error text: ${h.sharedLedger.detail}`);
  assert.equal(h.noeud.ok, true, 'the node answers its health route: the control, no detail');
});

// ---------- the sites ----------

/** The calls each source makes, by file: every refusal from a caught error through publicRefusal. */
const REFUSAL_SITES: Record<string, number> = { 'transfert.ts': 1, 'repo.ts': 2, 'stablecoin.ts': 1, 'marche.ts': 2 };
test('every refusal built from a caught error goes through publicRefusal; no source calls describeRefusal itself', () => {
  const sources = readdirSync(HERE).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'public-error.ts');
  const direct = sources.filter((f) => /\bdescribeRefusal\(/.test(readFileSync(join(HERE, f), 'utf8')));
  assert.deepEqual(direct, [], 'files calling describeRefusal outside public-error.ts');
  for (const [file, n] of Object.entries(REFUSAL_SITES)) {
    const calls = (readFileSync(join(HERE, file), 'utf8').match(/\bpublicRefusal\(/g) || []).length;
    assert.equal(calls, n, `${file}: ${n} refusal site(s) through publicRefusal`);
  }
});

test('the gap record and the run\'s stop line carry publicError\'s text, never an exception\'s message', () => {
  const repo = readFileSync(join(HERE, 'repo.ts'), 'utf8');
  assert.doesNotMatch(repo, /gap not measured: \$\{\(e as Error\)\.message\}/, 'repo.ts: the gap record');
  assert.match(repo, /gap not measured: \$\{publicError\(e\)\}/, 'repo.ts: the gap record through publicError');
  const scenarios = readFileSync(join(HERE, 'scenarios.ts'), 'utf8');
  assert.doesNotMatch(scenarios, /ligne\(run, false, e\.message/, 'scenarios.ts: the run\'s stop line');
  assert.match(scenarios, /ligne\(run, false, publicError\(e\)/, 'scenarios.ts: the run\'s stop line through publicError');
  const health = readFileSync(join(HERE, 'sante.ts'), 'utf8');
  assert.doesNotMatch(health, /e instanceof Error \? e\.message : String\(e\)/, 'sante.ts: no caught message as a detail');
});
