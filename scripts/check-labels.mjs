// No internal catalogue code in the demonstration screens: the checks carry the whitepaper's names
// (table 1). The CI refuses any label that would fall back to the node's codes.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const CODES = /\b(PC01|SAN01|SAN02|CFM01|TR01|AML01|PPV01|AA01|WS01|KYC01|VASPR01|QI01|WLST01|KYC-CP|KYC-HLD|SAN-CP)\b/;
const ROOTS = ['app/src', 'docs/concept.html', 'docs/flow.html'];
const faults = [];
function walk(p) {
  if (statSync(p).isDirectory()) { for (const f of readdirSync(p)) walk(join(p, f)); return; }
  if (!/\.(tsx?|html|css)$/.test(p)) return;
  readFileSync(p, 'utf8').split('\n').forEach((l, i) => { const m = l.match(CODES); if (m) faults.push(`${p}:${i + 1} ${m[1]}`); });
}
for (const r of ROOTS) walk(r);
if (faults.length) { console.error('internal codes in the screens :\n  ' + faults.join('\n  ')); process.exit(1); }
console.log('labels : no internal code in the screens');
