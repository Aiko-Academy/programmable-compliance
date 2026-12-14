// SPDX-License-Identifier: AGPL-3.0
// The static pages of the service: the PAGES map must name files that exist in docs/, and nothing may still name the
// maquettes page dropped at the import (the /concept/ and /flow/ routes answered 404 while the map kept the dated
// names). Run: npm test -w server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ICI = dirname(fileURLToPath(import.meta.url));
const DOCS = join(ICI, '..', '..', 'docs');
const src = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');

test('the PAGES map names the pages that exist and no dropped page', () => {
  const m = src.match(/PAGES = \{([^}]*)\}/);
  assert.ok(m, 'index.ts carries the PAGES map');
  const noms = [...m[1].matchAll(/'([^']+\.html)'/g)].map((x) => x[1]);
  assert.ok(noms.length >= 2, 'the PAGES map names the pages');
  for (const n of noms) assert.ok(existsSync(join(DOCS, n)), `docs/${n} must exist`);
  assert.ok(!noms.some((n) => n.includes('maquette')), 'PAGES names no maquettes page');
});
