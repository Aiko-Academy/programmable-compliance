#!/usr/bin/env node
// E2E de la demonstration, contre le service (anvil en developpement, Hoodi en production) :
//   node scripts/e2e-pc.mjs [--base http://127.0.0.1:4320] transfer | stablecoin | corridor | repo-a | repo-b
// transfer    : M2 -> M3 -> M4, puis la moitie refusee (un montant au-dessus du plafond, REJECT, rien presente).
// stablecoin  : M2 -> M3 -> M4, EURX et SGDX directement sur Hoodi, deux jambes, puis la moitie refusee (16/09).
// repo-a   : M5 -> M6 -> M7 (ouverture), M8 (prix, reevaluation, cloture).
// repo-b   : M5 -> M6 -> M7, M9 (baisse du prix, declencheur, liquidateur non identifie refuse, liquidateur
//            identifie), puis un refus a l'evaluation (liquidateur non identifie nomme dans l'enveloppe).
// Chaque etape imprime ce que le service a fait et le hash de chaque jambe ; un attendu non tenu arrete le run.
const args = process.argv.slice(2);
const base = (() => { const i = args.indexOf('--base'); return i >= 0 ? args[i + 1] : 'http://127.0.0.1:4320'; })();
const scenario = args.filter((a) => !a.startsWith('--') && a !== base)[0] ?? 'transfer';
const api = async (p, body) => {
  // sans corps : GET ; un corps (meme vide) : POST
  const r = await fetch(base + p, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${p}: ${j.error ?? r.status}`);
  return j;
};
// UN APPEL QUI PEUT DURER PLUS LONGTEMPS QUE LE RELAIS. Le reglement d'un transfert prend deux minutes
// cinquante mesurees le 16 septembre (les deux traversees de pont, une minute chacune, en serie), et le relais
// nginx coupe a 300 s : la marge est mince, et elle disparaitrait le jour ou une traversee traine. Or un 504
// ne dit pas que l'operation a echoue, seulement qu'on a cesse d'ecouter : le service, lui, continue et
// conclut. On relit donc l'operation jusqu'a son etat terminal au lieu de declarer un echec que la chaine
// dementirait. Le service lui-meme n'est pas expose : ses scenarios appellent ses routes sur 127.0.0.1.
const LONG_MS = Number(process.env.PC_E2E_TIMEOUT_MS ?? 9 * 60_000);
const apiLong = async (chemin, corps, relire, fini) => {
  try {
    const j = await api(chemin, corps);
    if (fini(j)) return j;
    console.log(`     (${chemin} a repondu sans conclure : on relit l'operation)`);
  } catch (e) {
    console.log(`     (${chemin} n'a pas rendu sa reponse : ${String(e.message).slice(0, 70)} ; on relit l'operation)`);
  }
  const fin = Date.now() + LONG_MS;
  while (Date.now() < fin) {
    await new Promise((x) => setTimeout(x, 5000));
    const j = await api(relire).catch(() => null);
    if (j && fini(j)) return j;
  }
  throw new Error(`${chemin}: l'operation n'a pas conclu en ${Math.round(LONG_MS / 60000)} min`);
};
const attendu = (cond, msg) => { if (!cond) { console.log(`  ✗ ${msg}`); process.exit(1); } console.log(`  ✓ ${msg}`); };
const jambes = (x) => x.legs.forEach((l) => console.log(`     leg ${l.name} ${l.tx.slice(0, 12)}… block ${l.block ?? '?'}`));
const enc = (id) => encodeURIComponent(id);
const health = await api('/health');
console.log(`PC service ${health.version} · ${health.mode} · hoodi ${health.hoodi?.bloc ?? '?'} · scenario ${scenario}`);

// LE PLAFOND CFM01 SE CONSOMME, ET UNE PASSE QUI NE LE REPOSE PAS N'EST PAS REJOUABLE. `used_limit_amount`
// est monotone : chaque transfert l'entame, et quand il atteint le plafond, CFM01 rend FAIL. L'attestation
// est alors REJECT et le transfert refuse AVANT toute ecriture, ce qui se lit comme un controle casse alors
// que c'est une allocation epuisee. Mesure du 17 septembre : 9 988,27 sur 10 000 apres une nuit de passes,
// et quatre diagnostics partis sur le rail avant d'y penser.
//
// ON APPELLE LE RUNNER DU NOEUD, ON NE LE REECRIT PAS. Le reset appartient au noeud (il tient les
// compteurs) et `settlement-node/scripts/reset-cfm-limits.mjs` le fait depuis le 3 septembre, avec ses pieges
// en en-tete. Un second runner qui marche est pire qu'un runner absent : il diverge.
// Il se saute proprement s'il est introuvable, mais il le DIT : un reset qui echoue en silence a fait
// compter cinq corridors rouges le 2026-09-03.
if (!process.env.PC_E2E_SANS_RESET_CFM) {
  const { existsSync, readFileSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const { join } = await import('node:path');
  const racine = process.env.PC_NODE_ROOT;
  const envOnchain = process.env.PC_ONCHAIN;
  let motDePasse = process.env.PC_ADMIN_PASSWORD;
  if (!motDePasse && envOnchain && existsSync(join(envOnchain, '.env.local'))) {
    const l = readFileSync(join(envOnchain, '.env.local'), 'utf8').split('\n').find((x) => x.startsWith('PC_ADMIN_PASSWORD='));
    if (l) motDePasse = l.slice(l.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  const runner = racine ? join(racine, 'scripts', 'reset-cfm-limits.mjs') : '';
  if (!racine) console.log('  (reset CFM01 saute : PC_NODE_ROOT absent ; le plafond peut etre epuise)');
  else if (!existsSync(runner)) console.log(`  (reset CFM01 saute : ${runner} introuvable ; le plafond peut etre epuise)`);
  else if (!motDePasse) console.log('  (reset CFM01 saute : PC_ADMIN_PASSWORD absent ; le plafond peut etre epuise)');
  else {
    try {
      execFileSync(process.execPath, [runner], { cwd: racine, env: { ...process.env, PC_ADMIN_PASSWORD: motDePasse }, stdio: 'pipe' });
      console.log('  reset CFM01 fait');
    } catch (e) {
      console.log('  (reset CFM01 INDISPONIBLE ; le plafond peut etre epuise)');
      console.log(String(e.stdout ?? '').split('\n').filter(Boolean).slice(-3).map((x) => '    | ' + x).join('\n'));
    }
  }
}

if (scenario === 'transfer') {
  // le transfert vise le wrapper de destination du corridor (wCBDC-SGD), pas le premier de la liste
  const ws = await api('/api/wrappers'); const w = ws.find((x) => x.symbol === 'wCBDC-SGD') ?? ws[0];
  let t = await api('/api/transfer', { originator: 'FRBK', beneficiary: 'SGBK', wrapper: w.symbol, amount: '50', purpose: 'GDDS' });
  attendu(t.status === 'constructed' && t.envelope.parties.length === 2, `M2 envelope ${t.id.slice(0, 10)}… two Party Packets`);
  t = await api(`/api/transfer/${t.id}/evaluate`, {});
  attendu(t.attestation?.outcome === 'PASS', `M3 attestation ${t.attestation?.id} PASS (${t.attestation?.results.map((r) => r.check + ' ' + r.outcome).join(', ')})`);
  t = await apiLong(`/api/transfer/${t.id}/settle`, {}, `/api/transfer/${t.id}`, (x) => x.status === 'settled' || x.status === 'refused');
  attendu(t.status === 'settled', `M4 settled, ${t.legs.length} legs`); jambes(t);
  if (health.mode.startsWith('development')) {
    let r = await api('/api/transfer', { originator: 'FRBK', beneficiary: 'SGBK', wrapper: w.symbol, amount: '9000000', purpose: 'GDDS' });
    r = await api(`/api/transfer/${r.id}/evaluate`, {});
    attendu(r.attestation?.outcome === 'REJECT' && r.status === 'rejected', `refused twin: REJECT above the cap, nothing presented`);
  }
} else if (scenario === 'stablecoin') {
  let s = await api('/api/stablecoin', { amount: '50' });
  attendu(s.status === 'constructed' && s.envelope.parties.length === 3, `M2 envelope ${s.id.slice(0, 10)}… three Party Packets · ${s.amount} ${s.symbolEurx} instructed, delivered as ${s.delivered} ${s.symbolSgdx}`);
  s = await api(`/api/stablecoin/${s.id}/evaluate`, {});
  attendu(s.status === 'evaluated' && s.attestations.length === 2, `M3 two attestations PASS (${s.attestations.map((a) => `${a.leg}: ${a.attestation.outcome}`).join(' · ')})`);
  s = await apiLong(`/api/stablecoin/${s.id}/settle`, {}, `/api/stablecoin/${s.id}`, (x) => x.status === 'settled' || x.status === 'refused');
  attendu(s.status === 'settled', `M4 settled, ${s.legs.length} legs, directly on Hoodi`); jambes(s);
  if (health.mode.startsWith('development')) {
    let r = await api('/api/stablecoin', { amount: '9000000' });
    r = await api(`/api/stablecoin/${r.id}/evaluate`, {});
    attendu(r.status === 'rejected' && r.attestations.every((a) => a.attestation.outcome === 'REJECT'), `refused twin: REJECT above the cap on both legs, nothing presented`);
  }
} else if (scenario === 'repo-a') {
  let r = await api('/api/repo', { variant: 'A', collateralQuantity: '45', rate: '3.25' });
  attendu(r.status === 'constructed' && r.envelope.parties.length === 2, `M5 ${r.id} · ${r.cash.amount} ${r.cash.symbol} against ${r.collateral.quantity} ${r.collateral.symbol} · price ${r.price.value} ${r.price.currency} scale 1e${r.price.scale.length - 1}`);
  r = await api(`/api/repo/${enc(r.id)}/evaluate`, {});
  attendu(r.status === 'evaluated' && r.attestations.length === 2, `M6 two attestations PASS (${r.attestations.map((a) => a.leg + ': ' + a.attestation.results.map((x) => x.check).join('/')).join(' · ')})`);
  r = await apiLong(`/api/repo/${enc(r.id)}/settle`, {}, `/api/repo/${enc(r.id)}`, (x) => x.status === 'open' || x.status === 'refused');
  attendu(r.status === 'open', `M7 OPEN, LTV ${(r.health.ltvBps / 100).toFixed(2)} %`); jambes(r);
  r = await api(`/api/repo/${enc(r.id)}/price`, { value: (Number(r.price.value) * 1.001).toFixed(4) });
  attendu(r.health.isHealthy, `M8 price refreshed ${r.price.value}, isHealthy true, LTV ${(r.health.ltvBps / 100).toFixed(2)} %`);
  r = await apiLong(`/api/repo/${enc(r.id)}/close`, {}, `/api/repo/${enc(r.id)}`, (x) => x.status === 'closed' || x.status === 'refused');
  attendu(r.status === 'closed', `M8 CLOSED, debt ${r.health.debt} ${r.cash.symbol} returned, re-evaluation ${r.attestations.slice(-2).map((a) => a.attestation.id).join(', ')}`); jambes(r);
} else if (scenario === 'repo-b') {
  let r = await api('/api/repo', { variant: 'B', collateralQuantity: '100', rate: '2.90', liquidator: 'LQFI' });
  attendu(r.status === 'constructed' && r.envelope.parties.length === 3, `M5b ${r.id} · three Party Packets · ${r.cash.amount} ${r.cash.symbol} against ${r.collateral.quantity} ${r.collateral.symbol}`);
  r = await api(`/api/repo/${enc(r.id)}/evaluate`, {});
  attendu(r.status === 'evaluated', `M6b two attestations PASS`);
  r = await apiLong(`/api/repo/${enc(r.id)}/settle`, {}, `/api/repo/${enc(r.id)}`, (x) => x.status === 'open' || x.status === 'refused');
  attendu(r.status === 'open', `M7 OPEN`); jambes(r);
  r = await api(`/api/repo/${enc(r.id)}/price`, { value: (Number(r.price.value) * 0.96).toFixed(4) });
  attendu(!r.health.isHealthy && r.liquidation?.trigger, `M9 price fell to ${r.price.value}, LTV ${(r.health.ltvBps / 100).toFixed(2)} % above ${(r.lltvBps / 100).toFixed(2)} %, trigger ${r.liquidation?.trigger?.record}`);
  r = await api(`/api/repo/${enc(r.id)}/liquidate`, { liquidator: 'unidentified' });
  attendu(r.status === 'open' && r.liquidation.attempts.at(-1).outcome.startsWith('not submitted'), `M9 replay: unidentified liquidator refused at evaluation (${r.liquidation.attempts.at(-1).record})`);
  r = await apiLong(`/api/repo/${enc(r.id)}/liquidate`, { liquidator: 'LQFI' }, `/api/repo/${enc(r.id)}`, (x) => x.status === 'liquidated' || !!x.refusal);
  attendu(r.status === 'liquidated', `M9 LIQUIDATED by the identified liquidator`); jambes(r);
} else if (scenario === 'corridor') {
  // Corridor VASP FR->SG sur le rail UC2c REEL du noeud : trois rampes, verdict et reglement par le noeud.
  let c = await api('/api/corridor', {});
  attendu(c.status === 'constructed' && c.ramps.length === 3, `M2 corridor ${c.id.slice(0, 10)}… three VASP ramps (on-ramp, crossing, off-ramp), USDX`);
  c = await api(`/api/corridor/${enc(c.id)}/evaluate`, {});
  attendu(c.status === 'evaluated' && c.ramps.every((r) => r.complianceOutcome === 'COMPLIANT'), `M3 node verdict COMPLIANT on every ramp (${c.ramps.map((r) => `${r.ramp}: ${r.complianceOutcome}`).join(' · ')})`);
  c = await apiLong(`/api/corridor/${enc(c.id)}/settle`, {}, `/api/corridor/${enc(c.id)}`, (x) => x.status === 'settled' || x.status === 'refused');
  attendu(c.status === 'settled', `M4 settled by the node, ${c.legs.length} legs (USDX)`); jambes(c);
} else { console.log(`unknown scenario ${scenario}`); process.exit(2); }
console.log('done');
