#!/usr/bin/env node
// Demonstration E2E, against the service (anvil in development, Hoodi in production):
//   node scripts/e2e-pc.mjs [--base http://127.0.0.1:4320] transfer | stablecoin | corridor | repo-a | repo-b
// transfer    : M2 -> M3 -> M4, then the refused half (an amount above the cap, REJECT, nothing presented).
// stablecoin  : M2 -> M3 -> M4, EURX and SGDX directly on Hoodi, two legs, then the refused half (16/09).
// repo-a   : M5 -> M6 -> M7 (opening), M8 (price, re-evaluation, closing).
// repo-b   : M5 -> M6 -> M7, M9 (price fall, trigger, unidentified liquidator refused, identified
//            liquidator), then a refusal at evaluation (unidentified liquidator named in the envelope).
// Each step prints what the service did and the hash of each leg; an unmet expectation stops the run.
const args = process.argv.slice(2);
const base = (() => { const i = args.indexOf('--base'); return i >= 0 ? args[i + 1] : 'http://127.0.0.1:4320'; })();
const scenario = args.filter((a) => !a.startsWith('--') && a !== base)[0] ?? 'transfer';
const api = async (p, body) => {
  // no body : GET ; a body (even empty) : POST
  const r = await fetch(base + p, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${p}: ${j.error ?? r.status}`);
  return j;
};
// A CALL THAT MAY OUTLIVE THE RELAY. Settling a transfer takes two minutes fifty measured on 16 September
// (the two bridge crossings, one minute each, in series), and the nginx relay cuts at 300 s: the margin is thin,
// and it would vanish the day a crossing drags. A 504 does not say the operation failed, only that we stopped
// listening: the service itself carries on and concludes. So we re-read the operation until its terminal state
// instead of declaring a failure the chain would deny. The service itself is not exposed: its scenarios call its
// routes on 127.0.0.1.
const LONG_MS = Number(process.env.PC_E2E_TIMEOUT_MS ?? 9 * 60_000);
const apiLong = async (path, body, reRead, finished) => {
  try {
    const j = await api(path, body);
    if (finished(j)) return j;
    console.log(`     (${path} answered without concluding: re-reading the operation)`);
  } catch (e) {
    console.log(`     (${path} did not return its answer: ${String(e.message).slice(0, 70)} ; re-reading the operation)`);
  }
  const end = Date.now() + LONG_MS;
  while (Date.now() < end) {
    await new Promise((x) => setTimeout(x, 5000));
    const j = await api(reRead).catch(() => null);
    if (j && finished(j)) return j;
  }
  throw new Error(`${path}: the operation did not conclude in ${Math.round(LONG_MS / 60000)} min`);
};
const expect = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); process.exit(1); } console.log(`  ✓ ${msg}`); };
const printLegs = (x) => x.legs.forEach((l) => console.log(`     leg ${l.name} ${l.tx.slice(0, 12)}… block ${l.block ?? '?'}`));
const enc = (id) => encodeURIComponent(id);
const health = await api('/health');
console.log(`PC service ${health.version} · ${health.mode} · hoodi ${health.hoodi?.bloc ?? '?'} · scenario ${scenario}`);

// THE CFM01 CAP IS CONSUMED, AND A PASS THAT DOES NOT REPLENISH IT IS NOT REPLAYABLE. `used_limit_amount`
// is monotonic: each transfer draws on it, and when it reaches the cap, CFM01 returns FAIL. The attestation
// is then REJECT and the transfer refused BEFORE any write, which reads as a broken check when it is an
// exhausted allocation. Measure of 17 September: 9,988.27 of 10,000 after a night of passes, and four
// diagnostics sent to the rail before thinking of it.
//
// WE CALL THE NODE'S RUNNER, WE DO NOT REWRITE IT. The reset belongs to the node (it holds the counters)
// and `settlement-node/scripts/reset-cfm-limits.mjs` has done it since 3 September, with its traps in the
// header. A second runner that works is worse than a missing runner: it diverges.
// It skips cleanly if it is not found, but it SAYS SO: a reset that fails silently made five corridors count
// red on 2026-09-03.
if (!process.env.PC_E2E_SANS_RESET_CFM) {
  const { existsSync, readFileSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const { join } = await import('node:path');
  const root = process.env.PC_NODE_ROOT;
  const envOnchain = process.env.PC_ONCHAIN;
  let password = process.env.PC_ADMIN_PASSWORD;
  if (!password && envOnchain && existsSync(join(envOnchain, '.env.local'))) {
    const l = readFileSync(join(envOnchain, '.env.local'), 'utf8').split('\n').find((x) => x.startsWith('PC_ADMIN_PASSWORD='));
    if (l) password = l.slice(l.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  const runner = root ? join(root, 'scripts', 'reset-cfm-limits.mjs') : '';
  if (!root) console.log('  (reset CFM01 skipped : PC_NODE_ROOT absent ; the cap may be exhausted)');
  else if (!existsSync(runner)) console.log(`  (reset CFM01 skipped : ${runner} not found ; the cap may be exhausted)`);
  else if (!password) console.log('  (reset CFM01 skipped : PC_ADMIN_PASSWORD absent ; the cap may be exhausted)');
  else {
    try {
      execFileSync(process.execPath, [runner], { cwd: root, env: { ...process.env, PC_ADMIN_PASSWORD: password }, stdio: 'pipe' });
      console.log('  reset CFM01 done');
    } catch (e) {
      console.log('  (reset CFM01 UNAVAILABLE ; the cap may be exhausted)');
      console.log(String(e.stdout ?? '').split('\n').filter(Boolean).slice(-3).map((x) => '    | ' + x).join('\n'));
    }
  }
}

if (scenario === 'transfer') {
  // the transfer targets the corridor's destination wrapper (wCBDC-SGD), not the first in the list
  const ws = await api('/api/wrappers'); const w = ws.find((x) => x.symbol === 'wCBDC-SGD') ?? ws[0];
  let t = await api('/api/transfer', { originator: 'FRBK', beneficiary: 'SGBK', wrapper: w.symbol, amount: '50', purpose: 'GDDS' });
  expect(t.status === 'constructed' && t.envelope.parties.length === 2, `M2 envelope ${t.id.slice(0, 10)}… two Party Packets`);
  t = await api(`/api/transfer/${t.id}/evaluate`, {});
  expect(t.attestation?.outcome === 'PASS', `M3 attestation ${t.attestation?.id} PASS (${t.attestation?.results.map((r) => r.check + ' ' + r.outcome).join(', ')})`);
  t = await apiLong(`/api/transfer/${t.id}/settle`, {}, `/api/transfer/${t.id}`, (x) => x.status === 'settled' || x.status === 'refused');
  expect(t.status === 'settled', `M4 settled, ${t.legs.length} legs`); printLegs(t);
  if (health.mode.startsWith('development')) {
    let r = await api('/api/transfer', { originator: 'FRBK', beneficiary: 'SGBK', wrapper: w.symbol, amount: '9000000', purpose: 'GDDS' });
    r = await api(`/api/transfer/${r.id}/evaluate`, {});
    expect(r.attestation?.outcome === 'REJECT' && r.status === 'rejected', `refused twin: REJECT above the cap, nothing presented`);
  }
} else if (scenario === 'stablecoin') {
  let s = await api('/api/stablecoin', { amount: '50' });
  expect(s.status === 'constructed' && s.envelope.parties.length === 3, `M2 envelope ${s.id.slice(0, 10)}… three Party Packets · ${s.amount} ${s.symbolEurx} instructed, delivered as ${s.delivered} ${s.symbolSgdx}`);
  s = await api(`/api/stablecoin/${s.id}/evaluate`, {});
  expect(s.status === 'evaluated' && s.attestations.length === 2, `M3 two attestations PASS (${s.attestations.map((a) => `${a.leg}: ${a.attestation.outcome}`).join(' · ')})`);
  s = await apiLong(`/api/stablecoin/${s.id}/settle`, {}, `/api/stablecoin/${s.id}`, (x) => x.status === 'settled' || x.status === 'refused');
  expect(s.status === 'settled', `M4 settled, ${s.legs.length} legs, directly on Hoodi`); printLegs(s);
  if (health.mode.startsWith('development')) {
    let r = await api('/api/stablecoin', { amount: '9000000' });
    r = await api(`/api/stablecoin/${r.id}/evaluate`, {});
    expect(r.status === 'rejected' && r.attestations.every((a) => a.attestation.outcome === 'REJECT'), `refused twin: REJECT above the cap on both legs, nothing presented`);
  }
} else if (scenario === 'repo-a') {
  let r = await api('/api/repo', { variant: 'A', collateralQuantity: '45', rate: '3.25' });
  expect(r.status === 'constructed' && r.envelope.parties.length === 2, `M5 ${r.id} · ${r.cash.amount} ${r.cash.symbol} against ${r.collateral.quantity} ${r.collateral.symbol} · price ${r.price.value} ${r.price.currency} scale 1e${r.price.scale.length - 1}`);
  r = await api(`/api/repo/${enc(r.id)}/evaluate`, {});
  expect(r.status === 'evaluated' && r.attestations.length === 2, `M6 two attestations PASS (${r.attestations.map((a) => a.leg + ': ' + a.attestation.results.map((x) => x.check).join('/')).join(' · ')})`);
  r = await apiLong(`/api/repo/${enc(r.id)}/settle`, {}, `/api/repo/${enc(r.id)}`, (x) => x.status === 'open' || x.status === 'refused');
  expect(r.status === 'open', `M7 OPEN, LTV ${(r.health.ltvBps / 100).toFixed(2)} %`); printLegs(r);
  r = await api(`/api/repo/${enc(r.id)}/price`, { value: (Number(r.price.value) * 1.001).toFixed(4) });
  expect(r.health.isHealthy, `M8 price refreshed ${r.price.value}, isHealthy true, LTV ${(r.health.ltvBps / 100).toFixed(2)} %`);
  r = await apiLong(`/api/repo/${enc(r.id)}/close`, {}, `/api/repo/${enc(r.id)}`, (x) => x.status === 'closed' || x.status === 'refused');
  expect(r.status === 'closed', `M8 CLOSED, debt ${r.health.debt} ${r.cash.symbol} returned, re-evaluation ${r.attestations.slice(-2).map((a) => a.attestation.id).join(', ')}`); printLegs(r);
} else if (scenario === 'repo-b') {
  let r = await api('/api/repo', { variant: 'B', collateralQuantity: '100', rate: '2.90', liquidator: 'LQFI' });
  expect(r.status === 'constructed' && r.envelope.parties.length === 3, `M5b ${r.id} · three Party Packets · ${r.cash.amount} ${r.cash.symbol} against ${r.collateral.quantity} ${r.collateral.symbol}`);
  r = await api(`/api/repo/${enc(r.id)}/evaluate`, {});
  expect(r.status === 'evaluated', `M6b two attestations PASS`);
  r = await apiLong(`/api/repo/${enc(r.id)}/settle`, {}, `/api/repo/${enc(r.id)}`, (x) => x.status === 'open' || x.status === 'refused');
  expect(r.status === 'open', `M7 OPEN`); printLegs(r);
  r = await api(`/api/repo/${enc(r.id)}/price`, { value: (Number(r.price.value) * 0.96).toFixed(4) });
  expect(!r.health.isHealthy && r.liquidation?.trigger, `M9 price fell to ${r.price.value}, LTV ${(r.health.ltvBps / 100).toFixed(2)} % above ${(r.lltvBps / 100).toFixed(2)} %, trigger ${r.liquidation?.trigger?.record}`);
  r = await api(`/api/repo/${enc(r.id)}/liquidate`, { liquidator: 'unidentified' });
  expect(r.status === 'open' && r.liquidation.attempts.at(-1).outcome.startsWith('not submitted'), `M9 replay: unidentified liquidator refused at evaluation (${r.liquidation.attempts.at(-1).record})`);
  r = await apiLong(`/api/repo/${enc(r.id)}/liquidate`, { liquidator: 'LQFI' }, `/api/repo/${enc(r.id)}`, (x) => x.status === 'liquidated' || !!x.refusal);
  expect(r.status === 'liquidated', `M9 LIQUIDATED by the identified liquidator`); printLegs(r);
} else if (scenario === 'corridor') {
  // Corridor VASP FR->SG on the node's REAL UC2c rail: three ramps, verdict and settlement by the node.
  let c = await api('/api/corridor', {});
  expect(c.status === 'constructed' && c.ramps.length === 3, `M2 corridor ${c.id.slice(0, 10)}… three VASP ramps (on-ramp, crossing, off-ramp), USDX`);
  c = await api(`/api/corridor/${enc(c.id)}/evaluate`, {});
  expect(c.status === 'evaluated' && c.ramps.every((r) => r.complianceOutcome === 'COMPLIANT'), `M3 node verdict COMPLIANT on every ramp (${c.ramps.map((r) => `${r.ramp}: ${r.complianceOutcome}`).join(' · ')})`);
  c = await apiLong(`/api/corridor/${enc(c.id)}/settle`, {}, `/api/corridor/${enc(c.id)}`, (x) => x.status === 'settled' || x.status === 'refused');
  expect(c.status === 'settled', `M4 settled by the node, ${c.legs.length} legs (USDX)`); printLegs(c);
} else { console.log(`unknown scenario ${scenario}`); process.exit(2); }
console.log('done');
