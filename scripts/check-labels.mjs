// Aucun code de catalogue interne dans les ecrans de la demonstration : les controles portent les
// noms du whitepaper (table 1). La CI refuse tout libelle qui reviendrait aux codes du noeud.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const CODES = /\b(PC01|SAN01|SAN02|CFM01|TR01|AML01|PPV01|AA01|WS01|KYC01|VASPR01|QI01|WLST01|KYC-CP|KYC-HLD|SAN-CP)\b/;
const RACINES = ['app/src', 'docs/concept.html', 'docs/flow.html'];
const fautes = [];
function marcher(p) {
  if (statSync(p).isDirectory()) { for (const f of readdirSync(p)) marcher(join(p, f)); return; }
  if (!/\.(tsx?|html|css)$/.test(p)) return;
  readFileSync(p, 'utf8').split('\n').forEach((l, i) => { const m = l.match(CODES); if (m) fautes.push(`${p}:${i + 1} ${m[1]}`); });
}
for (const r of RACINES) marcher(r);
if (fautes.length) { console.error('codes internes dans les ecrans :\n  ' + fautes.join('\n  ')); process.exit(1); }
console.log('libelles : aucun code interne dans les ecrans');
