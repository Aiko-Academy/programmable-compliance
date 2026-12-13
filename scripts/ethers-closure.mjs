#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0
// Writes scripts/ethers-closure.json, the record of node_modules that scripts/with-key.mjs loadEthers (and so
// test-layerzero/run-step.mjs) checks before any module of ethers loads and before any key is read:
//
//   npm ci --ignore-scripts && node scripts/ethers-closure.mjs
//
// The record names each package of ethers' closure in package-lock.json (ethers, then the dependencies and optional
// dependencies of each, resolved as node resolves them: node_modules/<name> nested in the package's own folder first,
// then in each folder above it), by its lockfile key, the lockfile's version and the digest of its folder as
// node_modules holds it (with-key.mjs packageDigest). Two fresh `npm ci --ignore-scripts` of one package-lock.json give
// the same record. A dependency the lockfile lacks is refused, unless it is optional.
import { readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageDigest } from './with-key.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RECORD = join(ROOT, 'scripts', 'ethers-closure.json');
const NOTE = 'node_modules as scripts/with-key.mjs loads ethers from it: each package of ethers\' closure in package-lock.json, '
  + 'its version and the digest of its files (with-key.mjs packageDigest); checked before any module of ethers loads';
const REGENERATE = 'npm ci --ignore-scripts && node scripts/ethers-closure.mjs';

const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'));

/** The lockfile key node resolves `name` to from the package at key `at`: <at>/node_modules/<name>, then the same in
 *  each folder above it, up to the top. null when none holds it. */
function resolved(at, name) {
  for (let p = at; ;) {
    const key = `${p ? `${p}/` : ''}node_modules/${name}`;
    if (lock.packages?.[key]) return key;
    if (!p) return null;
    const i = p.lastIndexOf('/node_modules/');
    p = i < 0 ? '' : p.slice(0, i);
  }
}

const packages = {};
const top = resolved('', 'ethers');
if (!top) throw new Error('package-lock.json holds no node_modules/ethers');
for (const todo = [top]; todo.length;) {
  const key = todo.pop();
  if (Object.hasOwn(packages, key)) continue;
  const entry = lock.packages[key];
  packages[key] = { version: entry.version, digest: packageDigest(join(ROOT, key)) };
  const optional = Object.keys(entry.optionalDependencies ?? {});
  for (const name of [...Object.keys(entry.dependencies ?? {}), ...optional]) {
    const r = resolved(key, name);
    if (r) todo.push(r);
    else if (!optional.includes(name)) throw new Error(`package-lock.json resolves no ${name}, a dependency of ${key}`);
  }
}

const sorted = Object.fromEntries(Object.keys(packages).sort().map((k) => [k, packages[k]]));
writeFileSync(RECORD, `${JSON.stringify({ note: NOTE, regenerate: REGENERATE, packages: sorted }, null, 2)}\n`);
// a record that group or others may write is refused: whatever the umask
chmodSync(RECORD, 0o644);
console.log(`${Object.keys(sorted).length} packages recorded in scripts/ethers-closure.json`);
