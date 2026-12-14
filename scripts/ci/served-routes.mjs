#!/usr/bin/env node
// Temoin du service deploye : les routes que le service sert (la sante, l'app, la carte et les ecrans du toolkit)
// doivent repondre 200 sous l'URL de base, pour qu'un deploiement qui sert l'app mais pas la carte soit refuse. La
// base vient de argv (sans slash final) ; la liste est lue une fois ici, jamais depuis le HTML servi.
const base = (process.argv[2] ?? '').replace(/\/+$/, '');
if (!base) { console.error('served-routes: passez l\'URL de base'); process.exit(2); }

const ROUTES = [
  '/health',
  '/',
  '/concept/', '/concept/transfer', '/concept/stablecoin',
  '/concept/carte/',
  '/concept/repo', '/concept/corridor', '/concept/payment',
  '/flow/',
  '/transfer', '/repo', '/stablecoin', '/policy-manager', '/records', '/toolkit',
];

let refus = 0;
for (const r of ROUTES) {
  try {
    const rep = await fetch(base + r, { method: 'GET', redirect: 'manual' });
    if (rep.status !== 200) { console.error(`  REFUS: ${r} -> ${rep.status}`); refus++; }
  } catch (e) {
    console.error(`  REFUS: ${r} -> ${e instanceof Error ? e.message : String(e)}`);
    refus++;
  }
}
if (refus) process.exit(1);
console.log(`served-routes: ${ROUTES.length} routes sous ${base}`);
process.exit(0);
