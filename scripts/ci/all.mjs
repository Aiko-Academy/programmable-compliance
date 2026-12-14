#!/usr/bin/env node
// Chains the OFFLINE gates of the exposure surface. --fast joins neither the chain nor a
// neighbouring repository: it can therefore refuse BEFORE a push, in one second. The ONLINE gates
// (deployed bytecode against the source) live in the RUNBOOK, not here.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const gates = [['check-handoff', 'check-handoff.mjs'], ['check-traceur', 'check-traceur.mjs'], ['check-surface', 'check-surface.mjs'], ['check-licence', 'check-licence.mjs']];
let failures = 0;
for (const [name, script] of gates) {
  console.log(`\n# ${name}`);
  const r = spawnSync(process.execPath, [join(HERE, script)], { stdio: 'inherit' });
  if (r.status !== 0) failures++;
}
process.exit(failures ? 1 : 0);
