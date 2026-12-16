// SPDX-License-Identifier: AGPL-3.0
// Witness of the one text a route sends for a caught exception (server/src/public-error.ts, publicError): the service's
// error bodies are public, and a failing RPC call puts its address, or its whole request URL with any key it holds, in
// the exception's message.
// - A network or RPC failure (a Node network code, on the error or its cause, or an ethers NETWORK_ERROR, SERVER_ERROR
//   or TIMEOUT) gives one fixed text; one line goes to the service log (stderr): the code and the message with each URL
//   reduced to its origin, so a key in an RPC URL's path is never logged either.
// - It runs in linear time: a request body can carry a long value that a library copies into its message.
// - Any other message keeps its text, its URLs and IPv4 addresses removed; a domain refusal without either is returned
//   unchanged, and nothing is logged for it.
// - No server source outside the tests sends an exception's message in a response body: every site answers with
//   publicError.
// The failures are real where they can be made offline: a refused socket, and an ethers provider whose RPC answers 401
// at a URL holding a key made at run time (a canary, never a literal); the other codes are shaped as Node and ethers
// shape them, with documentation addresses (RFC 5737). Nothing leaves the machine.
// Run: cd server && node --import tsx --test src/public-error.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { JsonRpcProvider } from 'ethers';

const HERE = dirname(fileURLToPath(import.meta.url));
/** The fixed text of a network or RPC failure (Spec 2). */
const RPC_DOWN = 'the chain RPC did not answer; the detail is in the service log';
/** The module under test, or null when it does not exist yet: each test then fails on its own. */
const mod = (await import('./public-error.js').catch(() => null)) as null | { publicError: (e: unknown) => string };
const publicError = (e: unknown): string => {
  assert.ok(mod && typeof mod.publicError === 'function', 'server/src/public-error.ts exports publicError');
  return mod.publicError(e);
};
/** A key-shaped canary made at run time. */
const canary = () => randomBytes(12).toString('hex');

/** The lines written to stderr while `fn` runs. */
function stderrDuring<T>(fn: () => T): { value: T; lines: string } {
  const orig = process.stderr.write.bind(process.stderr);
  let lines = '';
  (process.stderr as unknown as { write: (c: unknown, ...a: unknown[]) => boolean }).write = (c: unknown) => { lines += String(c); return true; };
  try { return { value: fn(), lines }; } finally { (process.stderr as unknown as { write: typeof orig }).write = orig; }
}
/** A real refused connection: a port that was just listened on, then closed. */
async function refusedError(): Promise<Error> {
  const srv: Server = createServer();
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const { port } = srv.address() as AddressInfo;
  await new Promise<void>((r) => srv.close(() => r()));
  return new Promise((resolve) => { const s = connect(port, '127.0.0.1'); s.on('error', (e) => resolve(e)); });
}
/** A real ethers SERVER_ERROR: an RPC answering 401 at a URL holding `key`; with the RPC's port. */
async function rpc401(key: string): Promise<{ e: Error; port: number }> {
  const srv = createServer((_q, r) => { r.statusCode = 401; r.end('{"error":"unauthorized"}'); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const { port } = srv.address() as AddressInfo;
  try {
    await new JsonRpcProvider(`http://127.0.0.1:${port}/v2/${key}`, 560048, { staticNetwork: true }).getBlockNumber();
    throw new Error('the RPC answered: no error to test');
  } catch (e) { return { e: e as Error, port }; } finally { srv.close(); }
}
const rpc401Error = async (key: string): Promise<Error> => (await rpc401(key)).e;

test('a refused connection (a real socket error) gives the fixed text, with no address', async () => {
  const e = await refusedError();
  assert.equal((e as NodeJS.ErrnoException).code, 'ECONNREFUSED', 'the fixture is a refused connection');
  const out = publicError(e);
  assert.equal(out, RPC_DOWN);
  assert.ok(!out.includes('127.0.0.1'), 'no address');
});

test('an RPC answering 401 (a real ethers SERVER_ERROR) gives the fixed text, with no URL and no key', async () => {
  const key = canary();
  const e = await rpc401Error(key);
  assert.ok(e.message.includes(key), 'the fixture carries the key in its message, as ethers builds it');
  const out = publicError(e);
  assert.equal(out, RPC_DOWN);
  assert.ok(!out.includes(key) && !out.includes('127.0.0.1'), 'no key and no address');
});

test('a fetch failure whose cause is a network code gives the fixed text', async () => {
  const e = new TypeError('fetch failed', { cause: await refusedError() });
  assert.equal(publicError(e), RPC_DOWN);
});

test('every network code of the spec, on the error itself, gives the fixed text', () => {
  const key = canary();
  for (const code of ['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE']) {
    const e = Object.assign(new Error(`connect ${code} 198.51.100.40:8545`), { code, syscall: 'connect', address: '198.51.100.40', port: 8545 });
    assert.equal(publicError(e), RPC_DOWN, code);
  }
  for (const code of ['NETWORK_ERROR', 'SERVER_ERROR', 'TIMEOUT']) {
    const e = Object.assign(new Error(`request failed (info={ "requestUrl": "https://rpc.example.invalid/v2/${key}" }, code=${code}, version=6.17.0)`), { code });
    const out = publicError(e);
    assert.equal(out, RPC_DOWN, code);
    assert.ok(!out.includes(key), `${code}: no key`);
  }
});

test('a domain refusal is returned unchanged, and nothing is logged for it', () => {
  const refusal = 'PolicyRejected(VleiAttestationPolicy: amount above the mandate)';
  const { value, lines } = stderrDuring(() => publicError(new Error(refusal)));
  assert.equal(value, refusal);
  assert.equal(lines, '', 'nothing written to the service log');
  assert.equal(publicError(new Error('unknown party: fi-xx')), 'unknown party: fi-xx');
});

test('any other message keeps its text, its URLs and IPv4 addresses removed', () => {
  const key = canary();
  const e = new Error(`tracker read at https://host.example.invalid/v2/${key} from 203.0.113.3:8545 and 192.0.2.7 failed`);
  assert.equal(publicError(e), 'tracker read at <url> from <address> and <address> failed');
});

// Unit SI (Spec 1): the scrub blanks an IPv6 address like an IPv4 one, in the bracketed forms (an optional port, inside
// a URL or on its own) and in the bracketless form (two or more colon runs of hex groups); documentation addresses only
// (RFC 3849 2001:db8::/32, and the loopback ::1).
const V6_SHAPES: Array<{ label: string; message: string; words: string[] }> = [
  { label: 'bracketed host in a URL', message: 'connect to http://[2001:db8::1]:8545 failed', words: ['connect', 'failed'] },
  { label: 'bracketed address with a port', message: 'listen on [::1]:8545 refused', words: ['listen', 'refused'] },
  { label: 'bracketless address', message: 'route via 2001:db8::1 timed out', words: ['route', 'timed out'] },
  { label: 'IPv4 mapped in v6', message: 'peer ::ffff:192.0.2.1 down', words: ['peer', 'down'] },
  { label: 'address glued after a colon', message: 'host:2001:db8::1 unreachable', words: ['host', 'unreachable'] },
  { label: 'address glued after a dot', message: 'via gateway.2001:db8::2 failed', words: ['gateway', 'failed'] },
  { label: 'hex-only label before the dot', message: 'via abc.2001:db8::1 failed', words: ['via', 'failed'] },
  { label: 'hex-only word before the colon', message: 'via deadbeef:2001:db8::1 failed', words: ['via', 'failed'] },
];
for (const { label, message, words } of V6_SHAPES) {
  test(`publicError: an IPv6 address (${label}) is blanked, its words kept`, () => {
    const out = publicError(new Error(message));
    assert.ok(!out.includes('db8'), `no documentation address: ${out}`);
    assert.ok(!out.includes('::'), `no colon run of the address left: ${out}`);
    assert.ok(!out.includes('2001:db8::1'), `no whole address: ${out}`);
    // pinned by the brief's contract: "the failure words stay"
    assert.ok(words.every((w) => out.includes(w)), `the words stay (${words.join(', ')}): ${out}`);
    // pinned by the brief's contract: "no IPv6 address reaches an output"; the v6 pattern blanks the whole span, so the
    // embedded IPv4 is gone with it (the brief: "192.0.2.1 alone must not survive either").
    assert.ok(!out.includes('192.0.2.1'), `no embedded IPv4 survives: ${out}`);
    // pinned by the brief's fact row, scoped: "the log line's URL part removal gains no bracketless form (none of its
    // inputs can carry one)", and by public-error.ts logLine keeping the URL's host. So the bracketless case pins only
    // the body (above); the log-line pin below holds for the bracketed and mapped forms, whose address is a whole span
    // the scrub owns. The exact marker a writer leaves in a URL (the URL whole, or <url>, or <address> for the host) is
    // the writer's: the body pin above already proves the scrub blanks the span, so no exact string is demanded here.
    if (label !== 'bracketless address') {
      const { lines } = stderrDuring(() => publicError(new Error(message)));
      assert.ok(!lines.includes('db8') && !lines.includes('192.0.2.1'), `the log line carries no address: ${lines}`);
    }
  });
}

test('publicError: a bracketless IPv6 leaves no bare ::1 token, with its words kept', () => {
  const out = publicError(new Error('route via 2001:db8::1 timed out'));
  // pinned by the brief's contract: "absence of the address and of a bare ::1 token is the pin"; the output is not
  // asserted beyond that (a writer may blank the whole span or rewrite it).
  assert.ok(!out.includes('2001:db8::1'), `the address absent: ${out}`);
  assert.ok(!out.includes('::1'), `no bare ::1 token: ${out}`);
  assert.ok(out.includes('route') && out.includes('timed out'), `the words stay: ${out}`);
});

test('publicError: a v4-mapped IPv6 after a hex-only dot label is blanked with its IPv4 tail', () => {
  const out = publicError(new Error('via abc.::ffff:192.0.2.1 failed'));
  assert.equal(out, 'via abc.<address> failed', 'the whole mapped address is one <address>, no trailing octets');
});

test('publicError: ordinary colon text is left unchanged (time, ratio, version, C++ scope)', () => {
  const text = 'time 12:30:45, ratio 1:2, version 2:3, std::vector';
  assert.equal(publicError(new Error(text)), text, 'no address-like colon run is altered');
});

test('the service log gets one line with the code and the RPC\'s origin, never the key in its path', async () => {
  const key = canary();
  const { e, port } = await rpc401(key);
  const { value, lines } = stderrDuring(() => publicError(e));
  assert.equal(value, RPC_DOWN);
  assert.equal(lines.trim().split('\n').length, 1, 'one line written to stderr');
  assert.match(lines, /SERVER_ERROR/, 'the code, for the operator');
  assert.ok(lines.includes(`http://127.0.0.1:${port}`), 'the RPC\'s origin, for the operator');
  assert.ok(!lines.includes(key), 'never the key held in the URL\'s path');
});

// The bound catches a quadratic pattern (about 30 s for this length) with room for a loaded host running the whole suite
// in parallel (a linear scrub takes about 20 ms; 300 ms was seen once under load).
test('a long message (256 KiB of letters, with or without a scheme separator at its end) is answered in under 1 s', () => {
  for (const message of ['x'.repeat(262144), `${'x'.repeat(262144)}://`]) {
    const t0 = process.hrtime.bigint();
    stderrDuring(() => publicError(new Error(message)));
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(ms < 1000, `${message.length} characters answered in ${ms.toFixed(0)} ms`);
  }
});

// The sites, by file: each answers with publicError, as many times as it has sites (a response body, and in repo.ts
// the gap record, in scenarios.ts the run's stop line).
const SITES: Record<string, number> = {
  'corridor.ts': 3, 'livre.ts': 1, 'policy-manager.ts': 2, 'repo.ts': 8, 'stablecoin.ts': 3, 'transfert.ts': 7, 'scenarios.ts': 2,
};
test('no server source sends an exception\'s message in a response body: every site answers with publicError', () => {
  const sources = readdirSync(HERE).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const raw = /error:\s*\(\s*e(?:rr)?\s+as\s+Error\s*\)\.message|error:\s*String\(\s*e(?:rr)?\s*\)/;
  const left = sources.filter((f) => raw.test(readFileSync(join(HERE, f), 'utf8')));
  assert.deepEqual(left, [], 'files still sending an exception\'s message in a body');
  for (const [file, n] of Object.entries(SITES)) {
    const calls = (readFileSync(join(HERE, file), 'utf8').match(/publicError\(/g) || []).length;
    assert.equal(calls, n, `${file}: ${n} site(s) answer with publicError`);
  }
});
