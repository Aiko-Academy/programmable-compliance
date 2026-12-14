// SPDX-License-Identifier: AGPL-3.0
// Red tests of R2b-6 that a forge test cannot see (plan section 3 "R2b-6", section 4, section 6 steps 3 to 7, 19, 20, 22):
//   1. test-layerzero/RedeployBase.sol and test-layerzero/RedeployDest.s.sol carry no envOr anywhere (plan: "a grep
//      finds no envOr in these files"), and call no removePolicy (comments aside);
//   2. the committed step tables (examples/corridor-fx/update-tracker-set.mjs STEPS, test-layerzero/run-step.mjs) name
//      RedeployDest.s.sol:RedeployDest and functions the compiled contract has, and the POSE names they expect are the
//      pin's successor names;
//   3. the destination steps, run as run-step runs them: `forge script test-layerzero/RedeployDest.s.sol:RedeployDest
//      --sig <function>() --sender <S> --force --use <solc> --offline --broadcast --slow` (R2b-3e: run-step's argv, the
//      solc the one test-layerzero/solc-pin.json records for this platform, found where svm installs it under HOME as
//      run-step finds it, by its sha256; --unlocked added, S being unlocked by anvil in place of a keystore), profile lz,
//      an environment of PATH, HOME, TMPDIR, the RPC
//      in FOUNDRY_ETH_RPC_URL, SIGNER and the step's variables only. They run on a throwaway local fork (anvil) of
//      Arbitrum Sepolia at the block ForkBase pins, S unlocked by anvil, forge's broadcast files in a temporary folder.
//      Each CREATE step prints exactly one line `POSE <successor name>=<address>` in the form update-tracker-set reads,
//      the address being S's CREATE at its nonce, and sends one transaction, a CREATE, recorded in the broadcast file
//      update-tracker-set opens (<script>/421614/<function>-latest.json, from its STEPS). The configuration steps create
//      nothing and print no POSE line; a second pass of them sends nothing.
// Needs PC_RPC_421614 (an archive RPC of Arbitrum Sepolia, no default), forge and anvil: a missing one fails and says
// so, it never skips. anvil reaches that RPC through a forwarder inside this test, so the URL is on no command line.
// Nothing is sent to a public chain.
// Run: PC_RPC_421614=<archive RPC> node --test test-layerzero/fork/redeploy-dest.steps.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { mkdtempSync, readFileSync, existsSync, rmSync, accessSync, statSync, realpathSync, constants } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { getAddress, getCreateAddress, Interface, Wallet } from 'ethers';
import { STEPS } from '../../examples/corridor-fx/update-tracker-set.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_FILE = 'test-layerzero/RedeployDest.s.sol';
const BASE_FILE = 'test-layerzero/RedeployBase.sol';
const SCRIPT = `${SCRIPT_FILE}:RedeployDest`;
const PIN = JSON.parse(readFileSync(join(ROOT, 'test-layerzero', 'deployments-leg', 'redeploy-neutral-tag.json'), 'utf8'));

const ARBITRUM = 421614;
const FORK_BLOCK = 337075136; // ARBITRUM_SEPOLIA_FORK_BLOCK of test-layerzero/fork/ForkBase.sol
// S, the previous deployer (deployments/560048.json "owner"), and what the old generation held at FORK_BLOCK
const PREVIOUS_DEPLOYER = '0x0012b89181499aA91ddc868828bf6025977A08f0';
const ENDPOINT = '0x6EDCE65403992e310A62460808c4b910D972f10f';
const EURX = '0x939731bADd5c55070f563CD0a5293e835586C91F';
const MODEL_RESERVE = 1000n * 10n ** 18n; // the EURX RECV_ADAPTER_EUR held at FORK_BLOCK
// update-tracker-set's POSE_LINE: the only form of a POSE line it reads
const POSE_LINE = /^\s*POSE ([A-Za-z_][A-Za-z0-9_]*)=(0x[0-9a-fA-F]{40})\s*$/;
const ABI = new Interface([
  'function owner() view returns (address)',
  'function delegates(address) view returns (address)',
  'function composers(address) view returns (bool)',
  'function balanceOf(address) view returns (uint256)',
]);

/** A tool on PATH, or in Foundry's own folder; null when absent. */
function tool(name) {
  for (const d of [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.foundry', 'bin')]) {
    if (!d) continue;
    const p = join(d, name);
    try { accessSync(p, constants.X_OK); if (statSync(p).isFile()) return p; } catch { /* next folder */ }
  }
  return null;
}

const hostOf = (url) => { try { return new URL(url).host; } catch { return 'an unparsable URL'; } };

/** The solc run-step hands forge (R2b-3e): where svm installs it under `home` ($HOME/.svm when it exists, else the
 *  platform's data folder), its sha256 the one test-layerzero/solc-pin.json records for this platform. Its physical
 *  path. */
function pinnedSolc(home) {
  const version = '0.8.28';
  const platform = `${process.platform}-${process.arch}`;
  const record = JSON.parse(readFileSync(join(ROOT, 'test-layerzero', 'solc-pin.json'), 'utf8')).solc?.[platform];
  assert.ok(record?.version === version && /^[0-9a-f]{64}$/.test(record?.sha256 ?? ''), `test-layerzero/solc-pin.json records no solc ${version} for ${platform}`);
  const data = { darwin: ['Library', 'Application Support', 'svm'], linux: ['.local', 'share', 'svm'] }[process.platform];
  const svm = existsSync(join(home, '.svm')) ? join(home, '.svm') : data && join(home, ...data);
  const file = svm && join(svm, version, `solc-${version}`);
  assert.ok(file && existsSync(file), `solc ${version} is not where svm installs it under HOME: install it (a forge build of profile lz does); this test never skips`);
  assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), record.sha256,
    `the solc ${version} under HOME does not have the sha256 test-layerzero/solc-pin.json records for ${platform}`);
  return realpathSync.native(file);
}

function run(cmd, args, { cwd, env, timeout = 300000 }) {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { cwd, env });
    let out = '', err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('error', (e) => { clearTimeout(timer); ok({ status: 127, out, err: err + e.message }); });
    p.on('close', (status) => { clearTimeout(timer); ok({ status, out, err }); });
  });
}

const tail = (s, n = 14) => s.trim().split('\n').slice(-n).join('\n');

function freePort() {
  return new Promise((ok, ko) => {
    const s = createNetServer();
    s.on('error', ko);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

async function rpc(url, method, params = []) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(60000) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

async function call(url, to, fn, args = []) {
  const data = ABI.encodeFunctionData(fn, args);
  return ABI.decodeFunctionResult(fn, await rpc(url, 'eth_call', [{ to, data }, 'latest']))[0];
}

/** A local forwarder to the upstream RPC, so that its URL (which may carry a key) is on no command line. A shared
 *  keyless gateway may refuse a burst (429) or drop a connection: the request is sent again after a wait, at most six
 *  times, never to another endpoint; the last failure reaches anvil as a 502 naming the host only. */
function forwarder(upstream) {
  const send = async (body) => {
    let last = '';
    for (let attempt = 0; attempt < 6; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      try {
        const r = await fetch(upstream, { method: 'POST', headers: { 'content-type': 'application/json' }, body,
          signal: AbortSignal.timeout(120000) });
        const bytes = Buffer.from(await r.arrayBuffer());
        if (r.status !== 429 && r.status < 500) return { status: r.status, bytes };
        last = `HTTP ${r.status}`;
      } catch (e) {
        last = `${e.cause?.code ?? ''} ${String(e.message).split(upstream).join(hostOf(upstream))}`.trim();
      }
    }
    return { status: 502, bytes: Buffer.from(`forwarder: ${hostOf(upstream)} did not answer: ${last}`) };
  };
  return new Promise((ok, ko) => {
    const server = createHttpServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        const { status, bytes } = await send(Buffer.concat(chunks));
        res.writeHead(status, { 'content-type': status === 502 ? 'text/plain' : 'application/json' });
        res.end(bytes);
      });
    });
    server.on('error', ko);
    server.listen(0, '127.0.0.1', () => ok(server));
  });
}

/** Code with its comments removed, for a search that a comment must not trip. */
function code(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function readSource(rel) {
  const p = join(ROOT, rel);
  assert.ok(existsSync(p), `${rel} is required (R2b-6) and is absent`);
  return readFileSync(p, 'utf8');
}

// ------------------------------------------------------------------------------------------------ 1. the source

test('RedeployBase.sol and RedeployDest.s.sol carry no envOr, and call no removePolicy', () => {
  for (const rel of [BASE_FILE, SCRIPT_FILE]) {
    const text = readSource(rel);
    const lines = text.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => l.includes('envOr')).map(([n]) => n);
    assert.deepEqual(lines, [], `${rel}: envOr at line(s) ${lines.join(', ')}; every value comes from the pin or the chain`);
    assert.ok(!code(text).includes('removePolicy'), `${rel}: removePolicy is called; R2 never removes a policy from a reused manager`);
  }
});

// ------------------------------------------------------------------------------------------------ 2. the tables

test('the committed step tables name RedeployDest.s.sol:RedeployDest and functions the compiled contract has', async () => {
  // what the tables hold today (committed by wave 1; R2b-12 adds the configuration steps)
  const expected = {
    'dest-wrap-sgd': { name: 'WRAP_SGD', fn: 'wrapper' },
    'dest-wrap-eur': { name: 'WRAP_EUR', fn: 'wrapper' },
    'dest-adapter': { name: 'RECV_ADAPTER_EUR', fn: 'adapter' },
    'dest-composer': { name: 'COMPOSER_ARBITRUM_FX', fn: 'composer' },
  };
  for (const [step, { name, fn }] of Object.entries(expected)) {
    const s = STEPS[step];
    assert.ok(s, `update-tracker-set STEPS has no ${step}`);
    assert.equal(s.chain, ARBITRUM, `${step}: chain`);
    assert.equal(s.script, 'RedeployDest.s.sol', `${step}: script`);
    assert.equal(s.fn, fn, `${step}: function`);
    assert.equal(s.name, name, `${step}: the successor it records`);
    assert.deepEqual(s.pose, [name], `${step}: the POSE name it reads`);
    assert.ok(Object.hasOwn(PIN.successor[String(ARBITRUM)], name), `${step}: ${name} is a successor name of the pin`);
  }
  const row = (await import('../run-step-table.mjs')).ROWS.find((r) => r.id === 'dest-wrap-sgd');
  assert.deepEqual(row && [row.chain, row.script, row.sig, row.creates], [ARBITRUM, SCRIPT, 'wrapper()', 'WRAP_SGD'],
    "run-step's table (test-layerzero/run-step-table.mjs): the dest-wrap-sgd row runs RedeployDest.s.sol:RedeployDest wrapper() on 421614 and creates WRAP_SGD");

  const forge = tool('forge');
  assert.ok(forge, 'forge is missing (neither on PATH nor in ~/.foundry/bin): install Foundry; this test never skips');
  const env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? homedir(), TMPDIR: tmpdir(), FOUNDRY_PROFILE: 'lz' };
  const r = await run(forge, ['inspect', SCRIPT, 'methodIdentifiers', '--json'], { cwd: ROOT, env });
  assert.equal(r.status, 0, `forge inspect ${SCRIPT} failed:\n${tail(r.err || r.out)}`);
  const methods = Object.keys(JSON.parse(r.out));
  for (const m of ['wrapper()', 'gate()', 'admit()', 'adapter()', 'composer()', 'reserve()']) {
    assert.ok(methods.includes(m), `RedeployDest has no ${m} (it has ${methods.join(', ')})`);
  }
  for (const [step, { fn }] of Object.entries(expected)) {
    assert.ok(methods.includes(`${fn}()`), `${step}: STEPS names ${fn}(), which RedeployDest lacks`);
  }
});

// ------------------------------------------------------------------------------------------------ 3. the steps

test('the destination steps on a local fork: one POSE line and one CREATE per CREATE step, nothing on a second pass', { timeout: 1800000 }, async () => {
  const upstream = process.env.PC_RPC_421614 ?? '';
  assert.ok(upstream, 'PC_RPC_421614 is required: an archive RPC of Arbitrum Sepolia, no default; this test never skips');
  const forge = tool('forge');
  const anvil = tool('anvil');
  assert.ok(forge, 'forge is missing (neither on PATH nor in ~/.foundry/bin): install Foundry; this test never skips');
  assert.ok(anvil, 'anvil is missing (neither on PATH nor in ~/.foundry/bin): install Foundry; this test never skips');

  const work = mkdtempSync(join(tmpdir(), 'redeploy-dest-steps-'));
  const broadcastDir = join(work, 'broadcast');
  const proxy = await forwarder(upstream);
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const chain = spawn(anvil, ['--fork-url', `http://127.0.0.1:${proxy.address().port}`, '--fork-block-number', String(FORK_BLOCK),
    '--port', String(port), '--auto-impersonate', '--silent'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let anvilErr = '';
  chain.stderr.on('data', (c) => { anvilErr += c; });
  try {
    let id = null;
    for (let i = 0; i < 120 && id === null; i++) {
      try { id = Number(await rpc(url, 'eth_chainId')); } catch { await new Promise((r) => setTimeout(r, 500)); }
    }
    assert.equal(id, ARBITRUM, `anvil did not fork ${hostOf(upstream)} at block ${FORK_BLOCK}:\n${tail(anvilErr)}`);

    const pred = PIN.predecessor[String(ARBITRUM)];
    const S = getAddress(await call(url, pred.MANAGER_DST, 'owner'));
    assert.equal(S, PREVIOUS_DEPLOYER, 'S, read as the destination manager owner() on the fork');
    await rpc(url, 'anvil_setBalance', [S, '0x56BC75E2D63100000']); // 100 ETH, on the local fork only

    const base = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? homedir(), TMPDIR: tmpdir(), FOUNDRY_PROFILE: 'lz',
      FOUNDRY_ETH_RPC_URL: url, FOUNDRY_BROADCAST: broadcastDir, SIGNER: S };
    const nonceOf = async () => Number(await rpc(url, 'eth_getTransactionCount', [S, 'latest']));
    // run-step hands forge the solc it checked, with --offline, and --force (R2b-3e)
    const solc = pinnedSolc(base.HOME);

    /** One step, as run-step runs it; returns the POSE lines, the nonces and the broadcast file's transactions. */
    async function step(id, fn, vars) {
      const nonce = await nonceOf();
      const r = await run(forge, ['script', SCRIPT, '--sig', `${fn}()`, '--sender', S, '--force', '--use', solc, '--offline', '--unlocked', '--broadcast', '--slow'],
        { cwd: ROOT, env: { ...base, ...vars } });
      const absent = existsSync(join(ROOT, SCRIPT_FILE)) ? '' : ` (${SCRIPT_FILE} is absent)`;
      assert.equal(r.status, 0, `${id}: forge script ${SCRIPT} --sig ${fn}() exited ${r.status}${absent}:\n${tail(r.err || r.out)}`);
      const lines = r.out.split('\n');
      const loose = lines.filter((l) => /^\s*POSE\b/.test(l) && !POSE_LINE.test(l) && !/^\s*POSE chainid/.test(l));
      assert.deepEqual(loose, [], `${id}: a POSE line update-tracker-set cannot read (form: POSE NAME=0x<40 hex>, one string)`);
      const pose = lines.map((l) => POSE_LINE.exec(l)).filter(Boolean).map((m) => ({ name: m[1], address: getAddress(m[2]) }));
      const file = join(broadcastDir, 'RedeployDest.s.sol', String(ARBITRUM), `${fn}-latest.json`);
      const txs = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).transactions ?? [] : [];
      return { pose, nonce, sent: (await nonceOf()) - nonce, txs, file, out: r.out };
    }

    async function createStep(id, vars) {
      const s = STEPS[id];
      const r = await step(id, s.fn, { ...vars, POSE_NAME: s.name });
      assert.deepEqual(r.pose.map((p) => p.name), [s.name], `${id}: exactly one POSE line, POSE ${s.name}=`);
      const created = r.pose[0].address;
      assert.equal(created, getCreateAddress({ from: S, nonce: r.nonce }), `${id}: the POSE address is S's CREATE at nonce ${r.nonce}`);
      assert.equal(r.sent, 1, `${id}: one transaction per broadcast, ${r.sent} sent`);
      assert.notEqual(await rpc(url, 'eth_getCode', [created, 'latest']), '0x', `${id}: code at the POSE address`);
      assert.ok(existsSync(r.file), `${id}: forge wrote no ${s.script}/${ARBITRUM}/${s.fn}-latest.json, the file update-tracker-set opens`);
      assert.equal(r.txs.length, 1, `${id}: the broadcast file holds one transaction`);
      assert.equal(r.txs[0].transactionType, 'CREATE', `${id}: that transaction is a CREATE`);
      assert.equal(getAddress(r.txs[0].contractAddress), created, `${id}: the broadcast file's contract is the POSE address`);
      return created;
    }

    async function configStep(id, fn, vars, { first }) {
      const r = await step(id, fn, vars);
      assert.deepEqual(r.pose, [], `${id}: a configuration step prints no POSE line`);
      if (first) assert.ok(r.sent > 0, `${id}: the first pass sends its configuration`);
      else assert.equal(r.sent, 0, `${id}: a second pass sends nothing, ${r.sent} sent`);
      if (r.sent > 0) assert.ok(r.txs.every((t) => t.transactionType !== 'CREATE'), `${id}: a configuration step creates nothing`);
    }

    // plan section 6, the destination steps in their order
    const wrapSgd = await createStep('dest-wrap-sgd', { MODEL_WRAP: pred.WRAP_SGD });
    const wrapEur = await createStep('dest-wrap-eur', { MODEL_WRAP: pred.WRAP_EUR });
    const gateSgd = { MODEL_WRAP: pred.WRAP_SGD, NEW_WRAP: wrapSgd, COUNT: '3' };
    const gateEur = { MODEL_WRAP: pred.WRAP_EUR, NEW_WRAP: wrapEur, COUNT: '3' };
    await configStep('dest-gate-sgd', 'gate', gateSgd, { first: true });
    await configStep('dest-gate-eur', 'gate', gateEur, { first: true });
    const adapter = await createStep('dest-adapter', { MODEL_ADAPTER: pred.RECV_ADAPTER_EUR, NEW_WRAP: wrapEur });
    const composer = await createStep('dest-composer', {
      MODEL_COMPOSER: pred.COMPOSER_ARBITRUM_FX, MODEL_RECV: pred.RECV_ADAPTER_EUR, NEW_ADAPTER: adapter,
      NEW_WRAP_EUR: wrapEur, NEW_WRAP_SGD: wrapSgd, NEW_RETURN_RECEIVER: Wallet.createRandom().address,
    });
    const admit = { ADAPTER: adapter, COMPOSER: composer };
    const reserve = { MODEL_ADAPTER: pred.RECV_ADAPTER_EUR, NEW_ADAPTER: adapter };
    await configStep('dest-admit-composer', 'admit', admit, { first: true });
    await configStep('dest-reserve', 'reserve', reserve, { first: true });

    // the runbook's readbacks, in separate calls
    assert.equal(getAddress(await call(url, wrapSgd, 'owner')), S, 'new wSGDX: owner S');
    assert.equal(getAddress(await call(url, wrapEur, 'owner')), S, 'new reception wEURX: owner S');
    assert.equal(getAddress(await call(url, adapter, 'owner')), S, 'new adapter: owner S');
    assert.equal(getAddress(await call(url, ENDPOINT, 'delegates', [adapter])), S, 'new adapter: endpoint delegate S');
    assert.equal(await call(url, adapter, 'composers', [composer]), true, 'new composer admitted on the new adapter');
    assert.equal(await call(url, EURX, 'balanceOf', [adapter]), MODEL_RESERVE, 'new reserve: the old adapter\'s 1,000 EURX');

    // a second pass of every configuration step sends nothing
    await configStep('dest-gate-sgd again', 'gate', gateSgd, { first: false });
    await configStep('dest-gate-eur again', 'gate', gateEur, { first: false });
    await configStep('dest-admit-composer again', 'admit', admit, { first: false });
    await configStep('dest-reserve again', 'reserve', reserve, { first: false });
  } finally {
    chain.kill('SIGKILL');
    proxy.close();
    rmSync(work, { recursive: true, force: true });
  }
});
