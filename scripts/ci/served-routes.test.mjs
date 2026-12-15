// SPDX-License-Identifier: AGPL-3.0
// Two-sided test of the served-routes witness: a base is required, a service that answers 200 on every route passes,
// and any non-200 route refuses with the route named. A catch-all server stands in, so the list of routes is not
// duplicated here. The child is spawned async (never spawnSync, which would block this server's loop). A refusal line
// is matched by its whole token at the start of the line, `  REFUSED: `, and the former token must no longer be printed.
// Run: node --test scripts/ci/served-routes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'served-routes.mjs');
const f = (...p) => p.join('');
// The token the witness printed before REFUSED, built from fragments: no refusal line may still carry it (the colon
// right after its last letter keeps REFUSED: from matching).
const OLD_TOKEN = new RegExp(f('REF', 'US:'));

// The corridor ledger as the service answers it (GET /api/demo/book?map=corridor): twelve rows from the tracer, the
// payer's and the payee's among them; a balance the chain does not give stays null, the row stays.
const A = (n) => `0x${String(n).padStart(40, '0')}`;
const HOLDERS = ['payer', 'payer', 'lock', 'reserve', 'pool', 'pool', 'pool-eu', 'pool-eu', 'pool-us', 'pool-us', 'payee', 'payee'];
const BOOK = { map: 'corridor', at: '2026-12-14T21:47:00.000Z', rows: HOLDERS.map((holder, i) => ({ holder, address: A(i + 1), symbol: 'EURX', amount: null })) };

/** A catch-all service: every route answers `status`; the corridor ledger answers `book` (status and a JSON body, or a
 *  raw text body as a fallback page would). */
function serve(status, book = { status: 200, body: BOOK }) {
  return new Promise((ok, ko) => {
    const s = createServer((q, r) => {
      if ((q.url || '').startsWith('/api/demo/book')) {
        r.statusCode = book.status;
        if (typeof book.raw === 'string') { r.setHeader('content-type', 'text/html'); r.end(book.raw); return; }
        r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(book.body)); return;
      }
      r.statusCode = status; r.end('ok');
    });
    s.on('error', ko);
    s.listen(0, '127.0.0.1', () => ok(s));
  });
}
function run(args) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ status: code, out }));
  });
}
/** A refusal: exit 1, every expected line present whole, the former token absent. */
function expectRefusal(r, ...lines) {
  assert.equal(r.status, 1, r.out);
  for (const line of lines) assert.match(r.out, line, `no line ${line}:\n${r.out}`);
  assert.doesNotMatch(r.out, OLD_TOKEN, `the former token is still printed:\n${r.out}`);
}

test('a base is required', async () => {
  const r = await run([]);
  assert.equal(r.status, 2);
  assert.match(r.out, /base/);
});

test('every route answering 200 passes', async () => {
  const s = await serve(200);
  const r = await run([`http://127.0.0.1:${s.address().port}`]);
  s.closeAllConnections(); s.close();
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /routes under/);
  assert.match(r.out, /corridor book 12 rows/);
});

// The routes answering 200 do not prove the service serves its data: on 2026-12-14 every route answered 200 while the
// corridor ledger answered 500 (the service read a stale tracer). The ledger is read too, by what the map needs.
test('a corridor ledger answering 500 refuses and names it', async () => {
  const s = await serve(200, { status: 500, body: { error: 'stale tracer' } });
  const r = await run([`http://127.0.0.1:${s.address().port}`]);
  s.closeAllConnections(); s.close();
  expectRefusal(r, /^  REFUSED: \/api\/demo\/book\?map=corridor -> 500$/m);
});

test('a corridor ledger without the payer or the payee, or with other than twelve rows, refuses', async () => {
  const without = (holder) => ({ ...BOOK, rows: BOOK.rows.map((x) => (x.holder === holder ? { ...x, holder: 'pool' } : x)) });
  const short = { ...BOOK, rows: BOOK.rows.slice(0, 11) };
  const long = { ...BOOK, rows: [...BOOK.rows, { ...BOOK.rows[4], address: A(13) }] };
  for (const [body, why] of [[without('payee'), /^  REFUSED: corridor book: no payee row$/m], [without('payer'), /^  REFUSED: corridor book: no payer row$/m],
    [short, /^  REFUSED: corridor book: 11 rows, 12 expected$/m], [long, /^  REFUSED: corridor book: 13 rows, 12 expected$/m]]) {
    const s = await serve(200, { status: 200, body });
    const r = await run([`http://127.0.0.1:${s.address().port}`]);
    s.closeAllConnections(); s.close();
    expectRefusal(r, why);
  }
});

test('a corridor ledger answering 200 with a page, not JSON, refuses and names the route', async () => {
  // a web server's fallback can answer the page's HTML on any path, with 200: the ledger is judged by its body
  const s = await serve(200, { status: 200, raw: '<!doctype html><html><body>app</body></html>' });
  const r = await run([`http://127.0.0.1:${s.address().port}`]);
  s.closeAllConnections(); s.close();
  expectRefusal(r, /^  REFUSED: \/api\/demo\/book\?map=corridor -> \S.*$/m);
});

test('a non-200 route refuses and names it', async () => {
  const s = await serve(404);
  const r = await run([`http://127.0.0.1:${s.address().port}`]);
  s.closeAllConnections(); s.close();
  expectRefusal(r, /^  REFUSED: \/health -> 404$/m);
});

// A service that accepts the connection and drops it before answering: the request itself fails, so no status is
// read. Each route and the ledger still refuse, each named with the error the request gave.
test('a service that drops every connection refuses each route and the ledger, naming them', async () => {
  const s = await new Promise((ok, ko) => {
    const srv = createServer((q) => { q.socket.destroy(); });
    srv.on('error', ko);
    srv.listen(0, '127.0.0.1', () => ok(srv));
  });
  const r = await run([`http://127.0.0.1:${s.address().port}`]);
  s.closeAllConnections(); s.close();
  expectRefusal(r, /^  REFUSED: \/health -> \S.*$/m, /^  REFUSED: \/api\/demo\/book\?map=corridor -> \S.*$/m);
  assert.doesNotMatch(r.out, /routes under/, r.out);
});
