#!/usr/bin/env node
// Witness of the deployed service: the routes the service serves (health, the app, the map and the toolkit screens)
// must answer 200 under the base URL, so that a deployment serving the app but not the map is refused. The base
// comes from argv (without the trailing slash); the list is read once here, never from the served HTML. The corridor
// ledger the map reads is read too: routes answering 200 do not prove the service serves its data.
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
    if (rep.status !== 200) { console.error(`  REFUSED: ${r} -> ${rep.status}`); refusals++; }
  } catch (e) {
    console.error(`  REFUSED: ${r} -> ${e instanceof Error ? e.message : String(e)}`);
    refusals++;
  }
}
// The corridor ledger (the route GET /api/demo/book?map=corridor): on 2026-12-14 every route answered 200 while it
// answered 500 (the service read a stale tracer). Twelve rows from the tracer, the payer's and the payee's among them;
// the balances are not judged, since a gateway that does not answer leaves them null and the row stays.
const BOOK = '/api/demo/book?map=corridor';
let bookRows = 0;
try {
  const rep = await fetch(base + BOOK, { method: 'GET', redirect: 'manual' });
  if (rep.status !== 200) { console.error(`  REFUSED: ${BOOK} -> ${rep.status}`); refusals++; } else {
    const rows = (await rep.json())?.rows;
    const list = Array.isArray(rows) ? rows : [];
    const holders = new Set(list.map((x) => x && x.holder));
    bookRows = list.length;
    if (bookRows !== 12) { console.error(`  REFUSED: corridor book: ${bookRows} rows, 12 expected`); refusals++; }
    for (const h of ['payer', 'payee']) if (!holders.has(h)) { console.error(`  REFUSED: corridor book: no ${h} row`); refusals++; }
  }
} catch (e) {
  console.error(`  REFUSED: ${BOOK} -> ${e instanceof Error ? e.message : String(e)}`);
  refusals++;
}
if (refusals) process.exit(1);
console.log(`served-routes: ${ROUTES.length} routes under ${base}, corridor book ${bookRows} rows`);
process.exit(0);
