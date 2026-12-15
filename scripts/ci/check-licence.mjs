#!/usr/bin/env node
// Licence gate of this public repository: every tracked Solidity file carries an SPDX licence line, AGPL-3.0
// everywhere except the generated zk verifier outputs (GPL-3.0, from snarkjs). The test files that ship in the
// public tree (.test.mjs, .test.ts, test_*.py) carry AGPL-3.0 as well. Judge the index, never the working copy:
// what is published carries the licence, not what an editor shows.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AGPL = 'AGPL-3.0';
const GPL = 'GPL-3.0';

/** The licence a path must carry: GPL-3.0 for a generated zk verifier output, AGPL-3.0 elsewhere. */
export function licenceNeeded(rel) {
  if (rel.startsWith('contracts/verifiers-zk/') || rel.includes('/ceremony-output/')) return GPL;
  return AGPL;
}

/** Whether this file is a shipped source file whose licence the owner's "Tout AGPL" covers. */
export function isSource(rel) {
  return /\.(sol|mjs|ts|tsx|js|py)$/.test(rel);
}

/** Whether this file must carry its licence line (a missing one is a refusal): Solidity and shipped test files. */
export function isChecked(rel) {
  if (rel.endsWith('.sol')) return true;
  if (rel.endsWith('.test.mjs') || rel.endsWith('.test.ts')) return true;
  if (/(^|\/)test_[^/]*\.py$/.test(rel)) return true;
  return false;
}

/** The SPDX licence a blob declares, or null: the licence named on an SPDX line within its first lines. */
export function spdxOf(text) {
  const head = text.split('\n').slice(0, 8).join('\n');
  const m = head.match(/SPDX-License-Identifier:\s*([A-Za-z0-9.-]+)/);
  return m ? m[1] : null;
}

function git(args, opts = {}) { return spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts }); }

function main() {
  const top = git(['rev-parse', '--show-toplevel']);
  if (top.status !== 0) { console.error('check-licence: not inside a git work tree'); process.exit(2); }
  const root = top.stdout.trim();

  const files = git(['-C', root, 'ls-files', '-z']).stdout.split('\0').filter(Boolean);
  const refusals = [];
  for (const rel of files) {
    if (!isSource(rel)) continue;
    const need = licenceNeeded(rel);
    const blob = git(['-C', root, 'show', `:${rel}`], { maxBuffer: 1 << 26 });
    const have = spdxOf(blob.stdout);
    if (have === null) {
      if (isChecked(rel)) refusals.push(`${rel} missing-SPDX (need ${need})`);
    } else if (have !== need) {
      refusals.push(`${rel} ${have} (need ${need})`);
    }
  }
  for (const r of refusals) console.error(`  REFUSED: ${r}`);
  console.log(`check-licence: ${files.length} files, ${refusals.length} refusal(s)`);
  process.exit(refusals.length ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
