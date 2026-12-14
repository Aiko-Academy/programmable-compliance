#!/usr/bin/env node
// Witness of the deployed service: the routes the service serves (health, the app, the map and the toolkit screens)
// must answer 200 under the base URL, so that a deployment serving the app but not the map is refused. The base
// comes from argv (without the trailing slash); the list is read once here, never from the served HTML.
const base = (process.argv[2] ?? '').replace(/\/+$/, '');
if (!base) { console.error('served-routes: pass the base URL'); process.exit(2); }

const ROUTES = [
  '/health',
  '/',
  '/concept/', '/concept/transfer', '/concept/stablecoin',
  '/concept/carte/',
  '/concept/repo', '/concept/corridor', '/concept/payment',
  '/flow/',
  '/transfer', '/repo', '/stablecoin', '/policy-manager', '/records', '/toolkit',
];

let refusals = 0;
for (const r of ROUTES) {
  try {
    const rep = await fetch(base + r, { method: 'GET', redirect: 'manual' });
    if (rep.status !== 200) { console.error(`  REFUS: ${r} -> ${rep.status}`); refusals++; }
  } catch (e) {
    console.error(`  REFUS: ${r} -> ${e instanceof Error ? e.message : String(e)}`);
    refusals++;
  }
}
if (refusals) process.exit(1);
console.log(`served-routes: ${ROUTES.length} routes under ${base}`);
process.exit(0);
