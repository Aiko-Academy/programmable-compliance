// Le service de la demonstration PC : il sert l'application (app/dist), la page de concept et les
// maquettes, et repond a la sonde de sante des coques de la plateforme sous <chemin>/health.
// Derriere nginx, la location du prefixe de la plateforme est relayee vers ce port sans retirer le
// prefixe ; le service sert donc a la racine ET sous le prefixe (PC_MOUNT_PREFIXES) pour que les memes
// URL marchent en direct (port 4320) et a travers le relais. Aucun secret ici : les cles restent dans
// .env.production, hors depot.
import express from 'express';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sante } from './sante.js';
import { routeur as transfert, modeDev } from './transfert.js';
import { routeur as policyManager } from './policy-manager.js';
import { routeur as repo } from './repo.js';
import { routeur as stablecoin } from './stablecoin.js';
import { routeur as corridor } from './corridor.js';
import { routeur as scenarios } from './scenarios.js';
import { routeur as livre } from './livre.js';
import { gardeEcriture } from './garde.js';

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = resolve(ICI, '..', '..');
const DIST = join(RACINE, 'app', 'dist');
const DOCS = join(RACINE, 'docs');
const PORT = Number(process.env.PORT ?? 4320);
const HOTE = process.env.HOST ?? '127.0.0.1';
const PAGES = { concept: '2026-09-14-concept-pc.html', screens: '2026-09-14-maquettes-pc.html', flow: '2026-09-15-flow-pc.html' } as const;
const ECRANS = ['transfer', 'repo', 'stablecoin', 'policy-manager', 'records', 'toolkit'];
// The mount prefixes: the root always, plus PC_MOUNT_PREFIXES (comma-separated) when set. The platform
// path is injected by the host's service unit, never hardcoded in the public tree.
const MONTAGES = ['', ...(process.env.PC_MOUNT_PREFIXES?.split(',').map((s) => s.trim()).filter(Boolean) ?? [])];

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));
// Every write answers only the fleet and the tailnet (garde.ts, owner 2026-11-23); reads stay public.
app.use(gardeEcriture);
// L'API du service, servie a la racine et sous le prefixe de la plateforme comme le reste.
for (const prefixe of MONTAGES) {
  app.use(prefixe || '/', transfert);
  app.use(prefixe || '/', policyManager);
  app.use(prefixe || '/', repo);
  app.use(prefixe || '/', stablecoin);
  app.use(prefixe || '/', corridor);
  app.use(prefixe || '/', scenarios);
  app.use(prefixe || '/', livre);
}

// La sante sous n'importe quel chemin : la coque de la plateforme interroge <chemin de la console>/health.
app.get(/\/health$/, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ...(await sante()), mode: modeDev ? 'development (anvil, example rules engine)' : 'production' });
});

function servirPage(nom: keyof typeof PAGES) {
  return (_req: express.Request, res: express.Response) => {
    const f = join(DOCS, PAGES[nom]);
    if (!existsSync(f)) { res.status(404).type('text/plain').send(`${PAGES[nom]} absent`); return; }
    // Les pages sont ecrites sans squelette (title et style en tete) : on le pose ici.
    res.type('html');
    res.write('<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0">');
    createReadStream(f).on('end', () => res.end('</body></html>')).pipe(res, { end: false });
  };
}
for (const prefixe of MONTAGES) {
  // The project maps (owner, 2026-11-06, settlement-node docs/NEXT-project-pages-image-maps.md): /concept/repo,
  // /concept/repo-close and /concept/repo-liquidation answer the Les gardiennes map of the FUND booth film
  // (docs/carte/index.html), and /concept/corridor the cross-chain programmable compliance map (renamed 2026-11-14), with
  // or without ?detail: the repo cases of the concept page are retired (gate G8, 2026-11-07). The map's files are served
  // under /concept/carte.
  app.use(`${prefixe}/concept/carte`, express.static(join(DOCS, 'carte'), { maxAge: '5m', index: 'index.html' }));
  // /concept/payment: the cross-border payment with Chainlink and vLEI in the storyboard's views (owner, 2026-11-12,
  // docs/DESIGN-pc-maps-storyboard-views.md), cases 1A and 1B (?v=1b)
  app.get(['repo', 'repo-close', 'repo-liquidation', 'corridor', 'payment'].flatMap((c) => [`${prefixe}/concept/${c}`, `${prefixe}/concept/${c}/`]), (_req, res) => {
    res.sendFile(join(DOCS, 'carte', 'index.html'));
  });
  // The former case pages 2C (two ledgers) and 2D (gated Morpho market) open the map's matching scene, the query kept. The
  // target is relative, so it holds under any prefix the proxy adds.
  for (const [ancien, scene] of [['repo-ledgers', '2c'], ['repo-market', '']] as const) {
    app.get([`${prefixe}/concept/${ancien}`, `${prefixe}/concept/${ancien}/`], (req, res) => {
      const i = req.originalUrl.indexOf('?');
      const q = new URLSearchParams(i < 0 ? '' : req.originalUrl.slice(i + 1));
      if (scene) q.set('v', scene);
      const s = q.toString().replace(/=(&|$)/g, '$1');
      res.redirect(302, `${req.path.endsWith('/') ? '../' : ''}repo${s ? `?${s}` : ''}`);
    });
  }
  // La page de concept : la vue d'ensemble sous /concept (use case 1 since G8), et UNE PAGE PAR CAS sous /concept/transfer
  // et /concept/stablecoin (proprietaire, 15 septembre au soir) ; le meme fichier lit le cas dans son chemin.
  app.get([`${prefixe}/concept`, `${prefixe}/concept/`, `${prefixe}/concept/transfer`, `${prefixe}/concept/transfer/`, `${prefixe}/concept/stablecoin`, `${prefixe}/concept/stablecoin/`], servirPage('concept'));
  app.get([`${prefixe}/screens`, `${prefixe}/screens/`], servirPage('screens'));
  // Le parcours d'une transaction (?ref=<UETR ou cadre GMRA>&kind=transfer|repo) : une bande par acteur, un pas par temoin.
  app.get([`${prefixe}/flow`, `${prefixe}/flow/`], servirPage('flow'));
  if (existsSync(DIST)) {
    app.use(prefixe || '/', express.static(DIST, { index: 'index.html', maxAge: '1h' }));
    // Les routes de l'application rendent index.html ; le routeur du navigateur fait le reste.
    app.get(ECRANS.map((e) => `${prefixe}/${e}`), (_req, res) => res.sendFile(join(DIST, 'index.html')));
  }
}
if (!existsSync(DIST)) {
  app.get(['/', ...MONTAGES.filter(Boolean).flatMap((p) => [p, `${p}/`])], (_req, res) => res.type('text/plain').send('app/dist absent : npm run build -w app'));
}

app.listen(PORT, HOTE, () => {
  const version = JSON.parse(readFileSync(join(RACINE, 'package.json'), 'utf8')).version as string;
  console.log(`PC demo server ${version} sur http://${HOTE}:${PORT} (app ${existsSync(DIST) ? 'servie' : 'absente'})`);
});
