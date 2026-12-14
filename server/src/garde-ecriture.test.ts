// SPDX-License-Identifier: AGPL-3.0
// Witness of the write guard (owner, 2026-11-23: close the PC write routes now, security T01 to T03 of
// aiko-academy docs/agentic-demo/security/THREATS.md): every route other than GET, HEAD and OPTIONS answers 403 to a
// caller outside the fleet and the tailnet, under the root and under the mount the environment names, before anything
// runs; a repo run can be
// bound to its frame id. A FAKE repo API stands in for repo.ts: nothing reaches a chain.
// Run: npm test -w server (node --import tsx --test).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Request, Response, NextFunction } from 'express';
import express from 'express';
import { gardeEcriture } from './garde.js';
import { routeur as scenarios } from './scenarios.js';

const PUBLIC = '203.0.113.5';
const TAILNET = '192.0.2.2';
const OPEN_OLD = 'GMRA-SGBK-FRBK-0003/0004';
// The guard reads its CIDR list from the environment (fail-closed); the tests address the tailnet TEST-NET-1.
process.env.PC_WRITE_ALLOWED_NETS = '192.0.2.0/24';
// The mount the service reads (PC_MOUNT_PREFIXES): a neutral value, so the test proves it mounts what the environment
// says, not a fixed name. The request paths below derive from this same value.
process.env.PC_MOUNT_PREFIXES = '/console';
const MONTAGE = process.env.PC_MOUNT_PREFIXES.split(',').map((s) => s.trim())[0];
const OPEN_NEW = 'GMRA-SGBK-FRBK-0003/0009';
const CLOSED = 'GMRA-SGBK-FRBK-0003/0002';

// ---------- the middleware alone ----------
function call(method: string, peer: string, headers: Record<string, string> = {}) {
  let status = 0; let body: unknown = null; let passed = false;
  const req = { method, socket: { remoteAddress: peer }, headers } as unknown as Request;
  const res = { status(c: number) { status = c; return this; }, json(b: unknown) { body = b; return this; } } as unknown as Response;
  gardeEcriture(req, res, (() => { passed = true; }) as NextFunction);
  return { status, body: body as { error?: string } | null, passed };
}

test('a write from a public address relayed by nginx: 403, nothing runs', () => {
  const r = call('POST', '127.0.0.1', { 'x-real-ip': PUBLIC });
  assert.equal(r.passed, false);
  assert.equal(r.status, 403);
  assert.match(r.body?.error ?? '', /demo network only/);
});

test('the tailnet, the Azure vnet and a direct local call pass', () => {
  assert.equal(call('POST', '127.0.0.1', { 'x-real-ip': TAILNET }).passed, true);
  assert.equal(call('POST', '192.0.2.6').passed, true);
  assert.equal(call('POST', '127.0.0.1').passed, true);
  assert.equal(call('PUT', '::ffff:127.0.0.1').passed, true);
});

test('reads stay public: GET, HEAD, OPTIONS pass from anywhere', () => {
  for (const m of ['GET', 'HEAD', 'OPTIONS']) assert.equal(call(m, '127.0.0.1', { 'x-real-ip': PUBLIC }).passed, true, m);
});

test('every write verb is guarded', () => {
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(call(m, '127.0.0.1', { 'x-real-ip': PUBLIC }).status, 403, m);
});

test('a header claiming the tailnet from a non-local peer is ignored: 403', () => {
  const r = call('POST', '198.51.100.7', { 'x-real-ip': TAILNET, 'x-forwarded-for': TAILNET });
  assert.equal(r.passed, false);
  assert.equal(r.status, 403);
});

// ---------- mounted as the service mounts it, with a fake repo API ----------
type Repo = { id: string; uetr: string; status: string; variant: string; health: { ltvBps: number; isHealthy: boolean; debt: string }; cash: { symbol: string }; legs: unknown[]; liquidation?: { attempts: { outcome: string }[] }; refusal?: { reason: string }; price?: { value: string; currency: string } };
const repo = (id: string, status: string): Repo => ({ id, uetr: '0x' + 'ab'.repeat(16), status, variant: 'D', health: { ltvBps: 9739, isHealthy: false, debt: '867.30' }, cash: { symbol: 'wEURX' }, legs: [], price: { value: '89.0493', currency: 'EUR' } });
let repos: Repo[] = [];
const acted: string[] = [];
const writes: string[] = [];
let base = '';
let server: ReturnType<express.Express['listen']>;

before(async () => {
  const fake = express.Router();
  fake.get('/api/repo', (_q, s) => { s.json(repos); });
  fake.post('/api/repo', (_q, s) => { writes.push('create'); s.json(repo('GMRA-X', 'constructed')); });
  fake.post('/api/repo/:id/liquidate', (q, s) => {
    acted.push(`liquidate ${q.params.id}`);
    const r = repos.find((x) => x.id === q.params.id)!; r.status = 'liquidated'; r.liquidation = { attempts: [{ outcome: 'liquidated' }] }; s.json(r);
  });
  fake.post('/api/repo/:id/close', (q, s) => {
    acted.push(`close ${q.params.id}`);
    const r = repos.find((x) => x.id === q.params.id)!; r.status = 'closed'; s.json(r);
  });
  const app = express();
  app.use(express.json());
  app.use(gardeEcriture);
  const MONTAGES = ['', ...(process.env.PC_MOUNT_PREFIXES?.split(',').map((s) => s.trim()).filter(Boolean) ?? [])];
  for (const p of MONTAGES) { app.use(p || '/', fake); app.use(p || '/', scenarios); }
  await new Promise<void>((ok) => { server = app.listen(0, '127.0.0.1', () => ok()); });
  const port = (server.address() as AddressInfo).port;
  process.env.PORT = String(port);
  base = `http://127.0.0.1:${port}`;
});
after(() => { server.close(); });

async function post(path: string, body: unknown = {}, ip?: string) {
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(ip ? { 'X-Real-IP': ip } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as { id?: string; error?: string } };
}
async function settled() {
  for (let i = 0; i < 200; i++) {
    const j = (await (await fetch(base + '/api/run')).json()) as { current: unknown; runs: { id: string; ok?: boolean; lines: { text: string }[] }[] };
    if (!j.current) return j.runs.at(-1)!;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('run did not end');
}

test('mounted: a public POST to a run, under the root and under the env mount, is refused and starts no run', async () => {
  repos = [repo(OPEN_NEW, 'open'), repo(OPEN_OLD, 'open')];
  const before = ((await (await fetch(base + '/api/run')).json()) as { runs: unknown[] }).runs.length;
  for (const p of ['/api/run/repo:liquidate', `${MONTAGE}/api/run/repo:liquidate`, '/api/run/repo:price-down']) {
    const r = await post(p, {}, PUBLIC);
    assert.equal(r.status, 403, p);
  }
  const after = ((await (await fetch(base + '/api/run')).json()) as { runs: unknown[] }).runs.length;
  assert.equal(after, before);
  assert.deepEqual(acted, []);
});

test('mounted: a public POST to the repo API itself is refused', async () => {
  for (const p of ['/api/repo', `${MONTAGE}/api/repo`]) assert.equal((await post(p, { variant: 'D' }, PUBLIC)).status, 403, p);
  assert.deepEqual(writes, []);
});

test('the env mount reaches the router: a tailnet POST under the env prefix acts', async () => {
  repos = [repo(OPEN_NEW, 'open'), repo(OPEN_OLD, 'open')]; acted.length = 0;
  const r = await post(`${MONTAGE}/api/run/repo:liquidate`, { id: OPEN_OLD }, TAILNET);
  assert.equal(r.status, 202);
  const run = await settled();
  assert.equal(run.ok, true);
  assert.deepEqual(acted, [`liquidate ${OPEN_OLD}`]);
});

test('a liquidation bound to its frame id acts on that frame, not on the newest open one', async () => {
  repos = [repo(OPEN_NEW, 'open'), repo(OPEN_OLD, 'open')]; acted.length = 0;
  const r = await post('/api/run/repo:liquidate', { id: OPEN_OLD }, TAILNET);
  assert.equal(r.status, 202);
  const run = await settled();
  assert.equal(run.ok, true);
  assert.deepEqual(acted, [`liquidate ${OPEN_OLD}`]);
});

test('a close bound to its frame id acts on that frame', async () => {
  repos = [repo(OPEN_NEW, 'open'), repo(OPEN_OLD, 'open')]; acted.length = 0;
  const r = await post('/api/run/repo:close', { id: OPEN_OLD }, TAILNET);
  assert.equal(r.status, 202);
  await settled();
  assert.deepEqual(acted, [`close ${OPEN_OLD}`]);
});

test('a frame that is not open: the run ends refused, nothing is sent', async () => {
  repos = [repo(OPEN_NEW, 'open'), repo(CLOSED, 'closed')]; acted.length = 0;
  const r = await post('/api/run/repo:liquidate', { id: CLOSED }, TAILNET);
  assert.equal(r.status, 202);
  const run = await settled();
  assert.equal(run.ok, false);
  assert.ok(run.lines.some((l) => l.text.includes(CLOSED)), 'the refusal names the frame');
  assert.deepEqual(acted, []);
});

test('a malformed frame id: 400 before any run', async () => {
  acted.length = 0;
  for (const id of ['GMRA-X', '../admin', 'GMRA-SGBK-FRBK-0003/0004; drop']) {
    const r = await post('/api/run/repo:liquidate', { id }, TAILNET);
    assert.equal(r.status, 400, id);
  }
  assert.deepEqual(acted, []);
});

test('without a frame id, the run keeps today\'s rule: the newest open frame', async () => {
  repos = [repo(OPEN_NEW, 'open'), repo(OPEN_OLD, 'open')]; acted.length = 0;
  assert.equal((await post('/api/run/repo:close', {}, TAILNET)).status, 202);
  await settled();
  assert.deepEqual(acted, [`close ${OPEN_NEW}`]);
});

test('the service mounts the guard before any router (index.ts)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  const guard = src.indexOf('app.use(gardeEcriture)');
  const firstRouter = src.search(/app\.use\(prefixe \|\| '\/', /);
  assert.ok(guard > 0, 'index.ts mounts gardeEcriture');
  assert.ok(firstRouter > 0 && guard < firstRouter, 'the guard comes before the first router');
});
