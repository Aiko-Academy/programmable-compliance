#!/usr/bin/env node
// Judges a commit message file by the surface rules (scripts/ci/surface-rules.mjs), as the commit-msg hook hands it:
// comment lines and the scissors part are dropped first. Prints the rule names only, never the words. Exit 1 on any.
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRules, messageHits } from './surface-rules.mjs';

const file = process.argv[2];
if (!file) { console.error('usage: check-message.mjs <message file>'); process.exit(2); }
const { line } = await loadRules(dirname(fileURLToPath(import.meta.url)));
const hits = messageHits(readFileSync(file, 'utf8'), line, { editor: true });
for (const h of hits) console.error(`commit-msg REFUSE: ${h} (see scripts/ci/surface-rules.mjs)`);
process.exit(hits.length ? 1 : 0);
