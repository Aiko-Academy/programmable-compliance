// SPDX-License-Identifier: AGPL-3.0
// Witness of the corridor's lz: operations (server/src/lz-pass.ts and the route of scenarios.ts), with a FAKE launcher
// that prints what the real one prints (examples/corridor-fx/live-pass-launcher.mjs and the runner live-pass.mjs).
// Run: npm test -w server (node --import tsx --test). Nothing reaches a chain.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { routeur } from './scenarios.js';
import { abonner, type Evenement } from './evenements.js';
import { allowed, clientAddress, launchedBy, translate, redact, secretValues, lzHost, lzUnavailable } from './lz-pass.js';

const SECRET = '0x' + '5ec7'.repeat(16);
const H = (c: string) => '0x' + c.repeat(64);
const root = mkdtempSync(join(tmpdir(), 'pc-lz-'));
const archive = join(root, 'archive');
// the deployed tree's root layout (the deploy installs the runners and the vLEI state at the root, no toolkit/ copy)
const launcher = join(root, 'examples', 'corridor-fx', 'live-pass-launcher.mjs');
const STATE = join(root, 'vlei', '.etat', 'registre.json');
const PINNED = join(root, 'vlei', 'sorties', 'config-verificateur.json');
const KEYSTORE_EN1X = '{"aids":{"racine":"EN1X"}}';
let base = '';
let server: ReturnType<express.Express['listen']>;

// The fake launcher: its case from FAKE_CASE, a marker file proves it ran.
const FAKE = `
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const mode = process.argv[2], c = process.env.FAKE_CASE || 'pass';
writeFileSync(join(process.env.PC_ROOT, 'spawned-' + mode), c);
const say = (m) => console.log(m);
const end = (o, code) => { say('PC_LIVE_PASS=' + JSON.stringify({ at: new Date().toISOString(), mode, ...o })); process.exit(code); };
say('pc-live-pass: vLEI witnesses and schema server up on 127.0.0.1, root EN1X');
if (c === 'crash') { console.error('live-pass : boom at the gated send'); end({ executed: true, exit: 1, txs: [] }, 1); }
if (c === 'busy') end({ mode, refused: 'another pass is running (pid 1)' }, 75);
if (c === 'secret') { say('ARRIVAL REFUSED: signer ' + process.env.BANK_FR_PRIVATE_KEY); say('raw debug ' + process.env.BANK_FR_PRIVATE_KEY.slice(2)); end({ executed: true, exit: 1, txs: [] }, 1); }
if (mode === 'compliant') {
  say('pc-live-pass: start position 1/2: corridor reset (pc-fx-init --execute)');
  say('pc-live-pass: dry read: compliant');
  say('KYC_CP by FI SG1 on FI FR : OK (fi-fr-payeur, LEI DEMO00FIFRPAYER00119)');
  say('KYC_CP by FI FR on FI SG1 : OK (fi-sg1-beneficiaire, LEI DEMO00FISG1BENEF0172)');
  say('route 0 (direct 1469.271919090606194224, pivot 1469.05) ; expected output 1469.271919090606194224 SGDX ; rate 1.469272 ; gap to the reference -4.65 bps ; plancher 1454.57');
  say('{'); say('  "payer_wEURX": "1000.0",'); say('}');
  say('pc-live-pass: broadcast: compliant --execute');
  say('PC_BALANCES=' + JSON.stringify({ phase: 'before', time: '2026-11-11T12:53:01.000Z', payer_EURX: '1000.0', pool_SGDX: '95592.914765071655211358', note: 'x', 'bad key': '1' }));
  say('PC_TX=' + JSON.stringify({ leg: 'wrap', chainId: 11155111, tx: '${H('a')}', status: 'ok' }));
  say('PC_TX=' + JSON.stringify({ leg: 'transfer-source', chainId: 11155111, tx: '${H('b')}', status: 'ok' }));
  say('PC_TX=' + JSON.stringify({ leg: 'wrap', chainId: 1, tx: '${H('f')}' }));
  say('KYC_CP by FI SG1 on FI FR : OK (fi-fr-payeur, LEI DEMO00FIFRPAYER00119)');
  say('native LayerZero fees: 0.000569335377837917 ETH');
  say('sent, guid 0xabcdef0123456789abcdef. Waiting for the LayerZero delivery to Arbitrum...');
  say('written live-result.json (issue : delivered)');
  say('PC_TX=' + JSON.stringify({ leg: 'swap', chainId: 421614, tx: '${H('c')}', status: 'ok' }));
  say('PC_BALANCES=' + JSON.stringify({ phase: 'after', time: '2026-11-11T12:56:05.000Z', payer_EURX: '0.0', pool_SGDX: '94123.857134303696282333' }));
  end({ executed: true, exit: 0, retried: false, txs: [
    { chainId: 11155111, tx: '${H('a')}', leg: 'wrap' }, { chainId: 11155111, tx: '${H('b')}', leg: 'transfer-source' },
    { chainId: 421614, tx: '${H('c')}', leg: 'swap' }, { chainId: 421614, tx: '${H('d')}', leg: 'unwrap' } ] }, 0);
}
if (mode === 'agent') {
  say('pc-live-pass: start position 1/2: corridor reset (pc-fx-init --execute)');
  say('KYC_CP by FI SG1 on FI FR : OK (fi-fr-agent-mandate, LEI DEMO00FIFRPAYER00119 / expected DEMO00FIFRPAYER00119, MANDAT Head of Payments, TEL issued)');
  say('KYC_CP by FI FR on FI SG1 : OK (fi-sg1-beneficiaire, LEI DEMO00FISG1BENEF0172 / expected DEMO00FISG1BENEF0172, OOR Head of Treasury, TEL issued)');
  say('pc-live-pass: broadcast: agent --execute');
  say('PC_TX=' + JSON.stringify({ leg: 'wrap', chainId: 11155111, tx: '${H('1')}', status: 'ok' }));
  say('PC_TX=' + JSON.stringify({ leg: 'transfer-source', chainId: 11155111, tx: '${H('2')}', status: 'ok' }));
  say('written live-result-agent.json (issue : delivered)');
  end({ executed: true, exit: 0, retried: false, txs: [{ chainId: 11155111, tx: '${H('1')}', leg: 'wrap' }, { chainId: 11155111, tx: '${H('2')}', leg: 'transfer-source' }, { chainId: 421614, tx: '${H('3')}', leg: 'swap' }] }, 0);
}
if (mode === 'agent-out-of-mandate') {
  say('pc-live-pass: dry read: agent-out-of-mandate');
  say('attester, agent for 300,000.0 EURX : amount 300000.0 greater than maxAmount 250000.00');
  say('source runFor, attestation within the mandate presented for 300,000.0: PolicyRejected(VleiAttestationPolicy: amount above the mandate); control for 1,000.0: Continue');
  say('pc-live-pass: broadcast: agent-out-of-mandate --execute');
  say('no funds moved: true ; written live-result-agent-out-of-mandate.json');
  end({ executed: true, exit: 0, txs: [] }, 0);
}
if (mode === 'refusal-sanctions') {
  say('client precheck (runFor, source): ZkSanctions: proof bound to another identifier');
  say('no funds moved: true ; written live-result-sanctions-refusal.json');
  end({ executed: true, exit: 0, txs: [{ chainId: 11155111, tx: '${H('e')}', leg: 'send-refuse' }] }, 0);
}
end({ executed: true, exit: 0, txs: [] }, 0);
`;

const runs = new Map<string, Evenement[]>();
const unsubscribe = abonner((e) => {
  const id = String((e.detail as { runId?: string } | undefined)?.runId ?? '');
  if (!id) return;
  if (!runs.has(id)) runs.set(id, []);
  runs.get(id)!.push(e);
});
async function post(op: string, headers: Record<string, string> = {}) {
  const r = await fetch(`${base}/api/run/${encodeURIComponent(op)}`, { method: 'POST', headers });
  return { status: r.status, body: (await r.json()) as { id?: string; error?: string } };
}
async function done(runId: string, ms = 10_000) {
  const t0 = Date.now();
  for (;;) {
    const ev = runs.get(runId) ?? [];
    const end = ev.find((e) => e.type === 'run-done');
    if (end) return { lines: ev.filter((e) => e.type === 'run').map((e) => String((e.detail as { text: string }).text)), end: end.detail as { ok: boolean; txs?: { chainId: number; hash: string; leg: string }[] } };
    if (Date.now() - t0 > ms) throw new Error(`no run-done for ${runId}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
const spawned = (mode: string) => existsSync(join(root, `spawned-${mode}`));
const clearMarks = () => { for (const m of ['compliant', 'refusal-sanctions', 'refusal-vlei', 'agent', 'agent-out-of-mandate']) rmSync(join(root, `spawned-${m}`), { force: true }); };

before(async () => {
  mkdirSync(join(root, 'examples', 'corridor-fx'), { recursive: true });
  mkdirSync(join(root, 'vlei', '.etat'), { recursive: true });
  mkdirSync(join(root, 'vlei', 'sorties'), { recursive: true });
  mkdirSync(archive, { recursive: true });
  writeFileSync(STATE, KEYSTORE_EN1X);
  writeFileSync(PINNED, '{"rootAid":"EN1X"}');
  writeFileSync(launcher, FAKE);
  Object.assign(process.env, { PC_ROOT: root, PC_LIVE_PASS_ARCHIVE: archive, BANK_FR_PRIVATE_KEY: SECRET, PC_WRITE_ALLOWED_NETS: '192.0.2.0/24' });
  const app = express();
  app.use(express.json());
  app.use(routeur);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { unsubscribe(); server?.close(); rmSync(root, { recursive: true, force: true }); });

test('the guard: fail-closed with no list, then the fleet and the tailnet from PC_WRITE_ALLOWED_NETS', () => {
  // no configured list: loopback only, every remote address refused
  const none = { PC_WRITE_ALLOWED_NETS: '' };
  assert.equal(allowed('127.0.0.1', none), true);
  assert.equal(allowed('::1', none), true);
  assert.equal(allowed('::ffff:127.0.0.1', none), true);
  assert.equal(allowed('192.0.2.6', none), false, 'no list: the guard fails closed');
  assert.equal(allowed('198.51.100.45', none), false);
  // a configured list: loopback plus the listed CIDRs (test-net placeholders for the fleet and the tailnet)
  const env = { PC_WRITE_ALLOWED_NETS: '198.51.100.0/24,192.0.2.0/24' };
  assert.equal(allowed('192.0.2.6', env), true, 'the test-net /24');
  assert.equal(allowed('192.0.2.255', env), true);
  assert.equal(allowed('198.51.100.45', env), true, 'the second test-net /24');
  assert.equal(allowed('172.32.0.1', env), false);
  assert.equal(allowed('100.128.0.1', env), false, 'outside the listed ranges');
  assert.equal(allowed('203.0.113.5', env), false);
  assert.equal(allowed('2001:db8::1', env), false);
  assert.equal(allowed('', env), false);
  // malformed entries are dropped, not fatal
  assert.equal(allowed('192.0.2.60', { PC_WRITE_ALLOWED_NETS: '192.0.2.0/24, not-a-cidr, 300.0.0.1/8' }), true);
  assert.equal(clientAddress('127.0.0.1', { 'x-real-ip': '203.0.113.5' }), '203.0.113.5', 'behind nginx: the address it states');
  assert.equal(clientAddress('127.0.0.1', { 'x-forwarded-for': '100.1.1.1, 203.0.113.5' }), '203.0.113.5', 'the entry nginx appended, never the client\'s own');
  assert.equal(clientAddress('127.0.0.1', {}), '127.0.0.1', 'a direct local call is the host');
  assert.equal(clientAddress('203.0.113.9', { 'x-real-ip': '127.0.0.1' }), '203.0.113.9', 'a header from a non-local peer is not believed');
});

test('who launched: the api-server\'s header, on a direct local call only (D2, 2026-11-11)', () => {
  const id = '0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0';
  assert.equal(launchedBy('127.0.0.1', { 'x-launched-by': id }), id);
  assert.equal(launchedBy('::ffff:127.0.0.1', { 'x-launched-by': id.toUpperCase() }), id);
  assert.equal(launchedBy('127.0.0.1', { 'x-launched-by': id, 'x-real-ip': '203.0.113.5' }), null, 'relayed by nginx: a visitor wrote it');
  assert.equal(launchedBy('127.0.0.1', { 'x-launched-by': id, 'x-forwarded-for': '203.0.113.5' }), null);
  assert.equal(launchedBy('192.0.2.53', { 'x-launched-by': id }), null, 'the tailnet is not the api-server');
  assert.equal(launchedBy('127.0.0.1', { 'x-launched-by': 'admin@example.com' }), null, 'a user id only');
  assert.equal(launchedBy('127.0.0.1', {}), null);
});

test('a line is translated or kept in the log; a secret never leaves', () => {
  assert.match(translate('KYC_CP by FI SG1 on FI FR : OK (x)')!, /the Singapore FI checks the French FI/);
  assert.equal(translate('client precheck (runFor, source): PolicyRejected(ZkSanctionsWrapperPolicy: SAN01 sanctions proof is not valid for this transfer)'),
    'Sepolia · the payer presents a sanctions proof made for another party; the source wrapper\'s precheck answers: SAN01 sanctions proof is not valid for this transfer', 'the line measured on the MacBook, 2026-11-10 19:52 UTC');
  assert.match(translate('listed party: prover code 3 ; prove-sanctions: from 0x7e57 : the identifier is in the list')!, /a listed party obtains no proof/);
  // the lines of the the host witness, 2026-11-10 20:30 UTC
  assert.equal(translate('pc-live-pass: broadcast: refusal-vlei --execute', 'refusal-vlei'), 'record · the refusal is recorded; nothing is sent on chain');
  assert.equal(translate('pc-live-pass: broadcast: compliant --execute', 'compliant'), 'broadcast · the pass is sent on Sepolia');
  assert.equal(translate('attester, revoked OOR: presentation: EBxi (OOR): revoked ; wallet attachment: holder signature KERI: OOR presentation refused: EBxi (OOR): revoked'),
    'vLEI · a former Head of Operations of the French FI presents its test credential: the verifier reads it revoked and signs no attestation');
  assert.equal(translate('source runFor, context without vLEI proof: PolicyRejected(VleiAttestationPolicy: no vLEI attestation supplied)'),
    'Sepolia · the source wrapper, asked without an attestation, answers: no vLEI attestation supplied');
  // the two prechecks of a compliant pass, measured on the host on 2026-11-16 19:59 and 20:00 UTC (prompt 21)
  assert.equal(translate('vLEI precheck (runFor): source Continue ; arrival Continue'), 'vLEI · both Policy Wrappers accept the attestations, one per party');
  assert.equal(translate('vLEI precheck (real contexts): source Continue ; arrival Continue'), 'vLEI · both Policy Wrappers accept the attestations, one per party');
  assert.equal(translate('sanctions precheck: source Continue ; arrival Continue'), 'sanctions · both Policy Wrappers accept the sanctions proofs, one per party');
  assert.equal(translate('vLEI precheck (runFor): source Reject ; arrival Continue'), null, 'a refused precheck is not told as accepted');
  assert.equal(translate('{'), null);
  assert.equal(translate('  "payer_wEURX": "1000.0",'), null);
  const secrets = secretValues({ BANK_FR_PRIVATE_KEY: SECRET, PORT: '4320', VLEI_ATTESTER_PRIVATE_KEY: 'short' });
  assert.deepEqual(secrets, [SECRET], 'by name, and long enough to be a key');
  assert.equal(redact(`a ${SECRET} b ${SECRET.slice(2)}`, secrets), 'a [redacted] b [redacted]');
});

test('400 lists the lz: operations', async () => {
  const r = await post('lz:unknown');
  assert.equal(r.status, 400);
  assert.match(r.body.error!, /lz:compliant, lz:refusal-sanctions, lz:refusal-vlei, lz:agent, lz:agent-out-of-mandate/);
});

test('a pass: 202 at once, readable steps, the transactions in run-done', async () => {
  clearMarks(); process.env.FAKE_CASE = 'pass';
  const r = await post('lz:compliant');
  assert.equal(r.status, 202);
  const { lines, end } = await done(r.body.id!);
  assert.equal(end.ok, true);
  assert.equal(lines.filter((l) => /the Singapore FI checks the French FI/.test(l)).length, 1, 'a line the dry read and the broadcast both print is shown once');
  for (const re of [/started on the demo host/, /start position · the corridor is reset/, /route direct · 1,469.27 SGDX expected, 1.4693 SGD per EUR/,
    /LayerZero · fee quoted 0.000569 test ETH/, /Sepolia · EURX wrapped, sent under the source wrapper and locked/, /Arbitrum Sepolia · changed into SGDX and delivered/, /^pass complete/]) {
    assert.ok(lines.some((l) => re.test(l)), `missing ${re}`);
  }
  assert.ok(!lines.some((l) => /PC_LIVE_PASS|PC_TX|PC_BALANCES|^\{|payer_wEURX/.test(l)), 'no raw runner output on the page');
  assert.deepEqual(end.txs!.map((t) => [t.chainId, t.leg]), [[11155111, 'wrap'], [11155111, 'transfer-source'], [421614, 'swap'], [421614, 'unwrap']]);
  // as the pass goes (2026-11-11): each transaction, then each balance read, in the order the runner announced them
  const ev = runs.get(r.body.id!)!;
  const live = ev.filter((e) => e.type === 'run-tx').map((e) => e.detail as { chainId: number; hash: string; leg: string });
  assert.deepEqual(live.map((t) => [t.chainId, t.hash, t.leg]), [[11155111, H('a'), 'wrap'], [11155111, H('b'), 'transfer-source'], [421614, H('c'), 'swap']], 'a transaction on another chain is dropped');
  const iTx = ev.findIndex((e) => e.type === 'run-tx'), iDone = ev.findIndex((e) => e.type === 'run-done');
  assert.ok(iTx >= 0 && iTx < iDone, 'the first transaction is sent before the end');
  const bal = ev.filter((e) => e.type === 'run-balances').map((e) => e.detail as { phase: string; at: string | null; balances: Record<string, string> });
  assert.deepEqual(bal.map((b) => b.phase), ['before', 'after']);
  assert.deepEqual(bal[0].balances, { payer_EURX: '1000.0', pool_SGDX: '95592.914765071655211358' }, 'holders and decimal amounts only');
  assert.equal(bal[0].at, '2026-11-11T12:53:01.000Z');
  const endBal = (end as { balances?: { before?: Record<string, string>; after?: Record<string, string> } }).balances!;
  assert.equal(endBal.after!.payer_EURX, '0.0', 'run-done carries both reads');
  assert.equal(endBal.before!.pool_SGDX, '95592.914765071655211358');
});

test('a refusal mode: the reducer\'s refusal words, its reverted transaction', async () => {
  process.env.FAKE_CASE = 'pass';
  const r = await post('lz:refusal-sanctions');
  assert.equal(r.status, 202);
  const { lines, end } = await done(r.body.id!);
  assert.equal(end.ok, true, 'a refusal mode that refused as announced is a success');
  assert.ok(lines.some((l) => l.startsWith('refused on chain, as intended')));
  assert.ok(lines.some((l) => /made for another party; the source wrapper's precheck answers: ZkSanctions/.test(l)));
  assert.deepEqual(end.txs, [{ chainId: 11155111, hash: H('e'), leg: 'send-refuse' }]);
});

// The launcher's lock is in the tree it plays: the archive folder PC_LIVE_PASS_ARCHIVE names is history only.
const treeLock = () => join(root, 'examples', 'corridor-fx', '.live-pass.lock');
test('the lock: a held lock answers 409 before anything runs; an exit 75 ends the run stopped', async () => {
  clearMarks();
  writeFileSync(treeLock(), String(process.pid));
  const r = await post('lz:compliant');
  assert.equal(r.status, 409);
  assert.match(r.body.error!, /one pass at a time/);
  assert.equal(spawned('compliant'), false, 'nothing spawned');
  rmSync(treeLock());
  process.env.FAKE_CASE = 'busy';
  const r2 = await post('lz:compliant');
  assert.equal(r2.status, 202);
  const { lines, end } = await done(r2.body.id!);
  assert.equal(end.ok, false);
  assert.match(lines.at(-1)!, /one pass at a time: another pass is running on this host/);
});

test('a crash: the run ends stopped with the runner\'s reason', async () => {
  process.env.FAKE_CASE = 'crash';
  const r = await post('lz:compliant');
  const { lines, end } = await done(r.body.id!);
  assert.equal(end.ok, false);
  assert.ok(lines.includes('error · boom at the gated send'));
  assert.equal(lines.at(-1), 'the pass stopped (exit 1): boom at the gated send');
});

test('no secret in a line, nor in the service log', async () => {
  process.env.FAKE_CASE = 'secret';
  const logged: string[] = [];
  const orig = console.log;
  console.log = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
  try {
    const r = await post('lz:compliant');
    const { lines } = await done(r.body.id!);
    const all = [...lines, ...logged].join('\n');
    assert.ok(!all.includes(SECRET.slice(2)), 'the key value never appears');
    // the line's text is the launcher's: the value redaction shows [redacted] there; the page's own stop line
    // carries the scrubbed text instead, which the run-page test of agentic-run.test.ts TE-07 witnesses
    assert.ok(lines.some((l) => l === 'refused at arrival · signer [redacted]'));
  } finally { console.log = orig; }
});

test('the guard answers 403 before anything runs; the tailnet passes', async () => {
  clearMarks(); process.env.FAKE_CASE = 'pass';
  const r = await post('lz:refusal-vlei', { 'X-Real-IP': '203.0.113.5' });
  assert.equal(r.status, 403);
  assert.match(r.body.error!, /demo network only/);
  assert.equal(spawned('refusal-vlei'), false);
  const ok = await post('lz:refusal-vlei', { 'X-Real-IP': '192.0.2.2' });
  assert.equal(ok.status, 202);
  const { end, lines } = await done(ok.body.id!);
  assert.equal(end.ok, true);
  assert.ok(lines.some((l) => l.startsWith('refused at evaluation')));
  assert.equal(spawned('refusal-vlei'), true);
});

test('no runner on this host: 503, the page offers the replay', async () => {
  process.env.PC_LZ_LAUNCHER = join(root, 'absent.mjs');
  try {
    const r = await post('lz:compliant');
    assert.equal(r.status, 503);
    assert.match(r.body.error!, /no corridor runner on this host/);
  } finally { delete process.env.PC_LZ_LAUNCHER; }
  rmSync(STATE);
  try {
    const r2 = await post('lz:compliant');
    assert.equal(r2.status, 503);
    assert.match(r2.body.error!, /no vLEI state on this host/);
  } finally { writeFileSync(STATE, KEYSTORE_EN1X); } // the next tests need it
});

test('a keystore on another root than the verifier pins: 503 before anything is spawned, the page offers the replay', async () => {
  clearMarks(); process.env.FAKE_CASE = 'pass';
  writeFileSync(PINNED, '{"rootAid":"EE5C"}');
  try {
    const r = await post('lz:compliant');
    assert.equal(r.status, 503);
    assert.match(r.body.error!, /not on the pinned root/);
    assert.doesNotMatch(r.body.error!, /EN1X|EE5C/, 'the reason names no AID');
    assert.equal(spawned('compliant'), false, 'the launcher must not run');
  } finally { writeFileSync(PINNED, '{"rootAid":"EN1X"}'); }
});

// lzHost and lzUnavailable read the deployed tree's ROOT layout: the stale toolkit/ copy is never where a pass is looked for.
test('lzHost: the launcher at <root>/examples/corridor-fx/, PC_ROOT and PC_LZ_LAUNCHER keep their meaning', () => {
  const h = lzHost({ PC_ROOT: '/srv/pc', PC_LIVE_PASS_ARCHIVE: '/srv/arch' });
  assert.equal(h.root, '/srv/pc');
  assert.equal(h.launcher, join('/srv/pc', 'examples', 'corridor-fx', 'live-pass-launcher.mjs'));
  // OA Spec 3: the lock is the tree's, the archive folder named or not
  assert.equal(h.lock, join('/srv/pc', 'examples', 'corridor-fx', '.live-pass.lock'));
  assert.equal(lzHost({ PC_ROOT: '/srv/pc' }).lock, join('/srv/pc', 'examples', 'corridor-fx', '.live-pass.lock'));
  assert.equal(lzHost({ PC_ROOT: '/srv/pc', PC_LZ_LAUNCHER: '/opt/other/l.mjs' }).launcher, '/opt/other/l.mjs');
  assert.equal(lzHost({}).root, process.cwd());
  assert.equal(lzHost({}).launcher, join(process.cwd(), 'examples', 'corridor-fx', 'live-pass-launcher.mjs'));
});

test('lzUnavailable: runner, vLEI state at <root>/vlei/.etat, and the keystore root equal to the pinned root', () => {
  const t = mkdtempSync(join(tmpdir(), 'pc-lz-host-'));
  try {
    const at = (...p: string[]) => join(t, ...p);
    const put = (f: string, body: string) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, body); };
    const h = { root: t, launcher: at('examples', 'corridor-fx', 'live-pass-launcher.mjs'), lock: at('arch', '.lock') };
    const state = at('vlei', '.etat', 'registre.json');
    const pinned = at('vlei', 'sorties', 'config-verificateur.json');

    // the stale layout alone: a launcher and a state under toolkit/ only, nothing at the root
    put(at('toolkit', 'examples', 'corridor-fx', 'live-pass-launcher.mjs'), '');
    put(at('toolkit', 'vlei', '.etat', 'registre.json'), KEYSTORE_EN1X);
    assert.match(lzUnavailable(h) ?? '', /no corridor runner on this host/);

    // the launcher at the root, the state still under toolkit/ only
    put(h.launcher, '');
    assert.match(lzUnavailable(h) ?? '', /no vLEI state on this host/);

    // the state at the root, no pinned verifier configuration
    put(state, KEYSTORE_EN1X);
    assert.match(lzUnavailable(h) ?? '', /not on the pinned root/);

    // both present and equal: available
    put(pinned, '{"rootAid":"EN1X","other":1}');
    assert.equal(lzUnavailable(h), null);

    // the public tree re-issued under a new root while the host keeps the old keystore
    put(pinned, '{"rootAid":"EE5C"}');
    assert.match(lzUnavailable(h) ?? '', /not on the pinned root/);

    // unreadable, missing or non-string roots on either side never pass and never throw
    const bad: [string, string][] = [
      [KEYSTORE_EN1X, 'not json'], ['not json', '{"rootAid":"EN1X"}'],
      ['{"aids":{}}', '{"rootAid":""}'], ['{}', '{}'], ['{"aids":{"racine":""}}', '{"rootAid":""}'],
      ['{"aids":{"racine":7}}', '{"rootAid":7}'], ['{"aids":null}', '{"rootAid":null}'], ['null', 'null'],
    ];
    for (const [s, c] of bad) {
      put(state, s); put(pinned, c);
      assert.match(lzUnavailable(h) ?? '', /not on the pinned root/, `state ${s}, pinned ${c}`);
    }
  } finally { rmSync(t, { recursive: true, force: true }); }
});

// G-PC-8 (owner gate 2026-11-23 14:02 UTC): the runner's vLEI agent modes, exposed as run ops behind the same guard
test('G-PC-8 lz:agent: the compliant pass paid by the agent under the French FI\'s mandate, its credential checked', async () => {
  clearMarks(); process.env.FAKE_CASE = 'pass';
  const r = await post('lz:agent');
  assert.equal(r.status, 202);
  const { lines, end } = await done(r.body.id!);
  assert.equal(end.ok, true);
  assert.equal(spawned('agent'), true);
  assert.ok(lines.includes('vLEI · the Singapore FI checks the French FI\'s agent: its mandate under the Head of Payments, LEI as expected, not revoked'), lines.join('\n'));
  assert.ok(lines.some((l) => l.startsWith('pass complete')));
  assert.deepEqual(end.txs!.map((t) => t.leg), ['wrap', 'transfer-source', 'swap']);
});

test('G-PC-8 lz:agent-out-of-mandate: refused before any send, in its own words; nothing broadcast', async () => {
  clearMarks(); process.env.FAKE_CASE = 'pass';
  const r = await post('lz:agent-out-of-mandate');
  assert.equal(r.status, 202);
  const { lines, end } = await done(r.body.id!);
  assert.equal(end.ok, true, 'a refusal that refused as announced is a success');
  assert.ok(lines.includes('vLEI · the French FI\'s agent asks for 300,000.0 EURX, beyond its mandate of 250,000.00: the verifier signs no attestation'), lines.join('\n'));
  assert.ok(lines.includes('Sepolia · an attestation within the mandate, presented for 300,000.0 EURX, is refused by the source wrapper: amount above the mandate; within the mandate it passes'), lines.join('\n'));
  assert.ok(lines.includes('record · the refusal is recorded; nothing is sent on chain'), 'never told as a broadcast');
  assert.ok(lines.some((l) => l.startsWith('refused at evaluation · the agent asks beyond its mandate')));
  assert.deepEqual(end.txs, []);
  assert.equal((runs.get(r.body.id!) ?? []).filter((e) => e.type === 'run-tx').length, 0);
});

test('G-PC-8 the agent modes stand behind the guard', async () => {
  clearMarks(); process.env.FAKE_CASE = 'pass';
  for (const op of ['lz:agent', 'lz:agent-out-of-mandate']) {
    const r = await post(op, { 'X-Real-IP': '203.0.113.5' });
    assert.equal(r.status, 403, op);
  }
  assert.equal(spawned('agent') || spawned('agent-out-of-mandate'), false);
});

// Unit RO (2026-12-16): the text of the STEPS error row (server/src/lz-pass.ts, the row
// /^(?:live-pass : |Fatal: |Error: )(.+)/ -> `error · <text>`) goes through publicText AFTER the value redaction of
// show (the register's ruling of 2026-12-16: the opposite order would make the [redacted] of :274+ unreachable), so the
// page's error line keeps the child's words and carries no file path, no URL and no host path (the contract).

test('RO a child that dies on a Node error: the page keeps the code, never the file path', async () => {
  // the fake path, built at run time (a real path shape, not a literal): the fixture tree's marker name lives
  // under a separate distinctive segment; the file is never created, so the ENOENT the stub prints is true to that tree
  const fake = join(root, 'ro-fake-tree-' + randomBytes(6).toString('hex'), 'handler.mjs');
  const distinctive = 'ro-fake-tree-';
  const FAKE_PATH = JSON.stringify(fake);
  const child = `
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
writeFileSync(join(process.env.PC_ROOT, 'spawned-ro-path'), 'ro-path');
console.error("Error: ENOENT: no such file or directory, open '" + ${FAKE_PATH} + "'");
process.exit(1);
`;
  writeFileSync(join(root, 'examples', 'corridor-fx', 'live-pass-ro-path.mjs'), child);
  process.env.PC_LZ_LAUNCHER = join(root, 'examples', 'corridor-fx', 'live-pass-ro-path.mjs');
  try {
    const r = await post('lz:compliant');
    assert.equal(r.status, 202);
    const { lines, end } = await done(r.body.id!);
    assert.equal(end.ok, false, 'the child exits 1, so the run ends stopped');
    // pinned by the STEPS error row of server/src/lz-pass.ts (the last row, `error · ${m[1]}`): the page's line starts
    // `error · ` for a child line starting Error:
    const errLine = lines.find((l) => l.startsWith('error · '));
    assert.ok(errLine, `no error line on the page: ${lines.join(' | ')}`);
    assert.ok(errLine.includes('ENOENT'), 'the page keeps the domain word of the error (the contract: keeps the runner\'s own words)');
    // pinned by the contract: the shown error line holds no file path in a Node error form. On the base the path
    // passes through whole, so this fails.
    assert.ok(!lines.some((l) => l.includes(distinctive)), `a collected line carries the fake path's distinctive segment: ${lines.join(' | ')}`);
    assert.ok(!errLine.includes(fake), 'the error line does not hold the fake path whole');
    // the general property: no /-rooted absolute path token survives on any collected line
    assert.ok(!lines.some((l) => /(^|\s)\/\S+/.test(l)), `a collected line holds an absolute path token: ${lines.join(' | ')}`);
  } finally { delete process.env.PC_LZ_LAUNCHER; }
});

test('RO a fatal with a raw RPC URL and a canary no secret holds: the page keeps the words, never the URL or the canary', async () => {
  // the canary is made at run time, never an env value, so the value redaction of show cannot blank it (the
  // pattern scrub, not the value redaction, is what must remove the URL); it is also too short to be a secret name's
  // value under secretValues, and the loop below proves it stands in no env var the server redacts
  const canary = randomUUID().replace(/-/g, '').toUpperCase();
  for (const [, v] of Object.entries(process.env)) assert.ok(!v || !v.includes(canary), 'the canary must not be an env value');
  const FAKE_URL = JSON.stringify('https://rpc.example-invalid.test/path-' + canary);
  const child = `
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
writeFileSync(join(process.env.PC_ROOT, 'spawned-ro-url'), 'ro-url');
console.error('live-pass : fatal: connect to ' + ${FAKE_URL});
process.exit(1);
`;
  writeFileSync(join(root, 'examples', 'corridor-fx', 'live-pass-ro-url.mjs'), child);
  process.env.PC_LZ_LAUNCHER = join(root, 'examples', 'corridor-fx', 'live-pass-ro-url.mjs');
  try {
    const r = await post('lz:compliant');
    assert.equal(r.status, 202);
    const { lines, end } = await done(r.body.id!);
    assert.equal(end.ok, false, 'the child exits 1, so the run ends stopped');
    // pinned by the contract: the line keeps the launcher's own words. The host itself may be kept or scrubbed to a
    // marker (the scrub prints <url>); the fatal's own words must stand (publicText removes URLs, not words), so on
    // the base, where the error row's text passes through with the URL whole, the absence assertions below fail.
    assert.ok(lines.some((l) => l.startsWith('error · ') && /fatal|connect/.test(l)),
      `no error line keeps a domain word of the fatal: ${lines.join(' | ')}`);
    assert.ok(!lines.some((l) => l.includes(canary)), 'a collected line carries the canary');
    assert.ok(!lines.some((l) => l.includes('/path-' + canary)), 'a collected line carries the URL with its path and the canary');
    assert.ok(!lines.some((l) => /example-invalid\.test\/\S/.test(l)), 'a collected line carries a URL with a path after the host');
  } finally { delete process.env.PC_LZ_LAUNCHER; }
});
