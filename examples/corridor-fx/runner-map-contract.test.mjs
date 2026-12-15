// SPDX-License-Identifier: AGPL-3.0
// Contract between what the corridor runners print and what the served map reads. The service relays the runners'
// lines to the page (server/src/lz-pass.ts, translate and its STEPS), and the map reads words in the relayed text
// (docs/carte/run-view.js): a word changed in a runner's print can move the beat the map lights, or make it report a
// compliance refusal, and no gate sees it. Each case takes the runner's real text (its exported function, or the word
// read from its source when the printer is not exported), relays it through translate, and pins the map's reading.
// Run: node --test examples/corridor-fx/runner-map-contract.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'tsx/esm/api';
import { Wallet } from 'ethers';
import { verifyKey } from './reset-plan.mjs';
import { beatOf, storyRefusal } from '../../docs/carte/run-view.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
register();
const { translate } = await import(pathToFileURL(join(ROOT, 'server', 'src', 'lz-pass.ts')).href);

// the map's default beats (env, idm, pm, cre, att): identity is 1, the rules engine 3; -1 is no beat
const IDENTITY = 1, RULES = 3;
const read = (text) => { const lines = [{ text, ok: true }]; return { beat: beatOf({ lines }), refusal: storyRefusal(lines) }; };
const source = (file) => readFileSync(join(HERE, file), 'utf8');

test('the KYC verdict a runner prints reaches the map as an identity check, never as a compliance refusal', () => {
  const m = source('live-pass.mjs').match(/verdict \? '([A-Z]+)' : '([A-Z]+)'/);
  assert.ok(m, 'live-pass.mjs prints the KYC verdict as one word per outcome');
  const [, accepted, refused] = m;
  for (const [word, party] of [[accepted, 'fi-fr-agent-mandate'], [refused, 'fi-fr-ancien-revoque']]) {
    const page = translate(`KYC_CP by FI SG1 on FI FR : ${word} (${party}, OOR Head of Operations, TEL revoked) : revoked`, 'refusal-vlei');
    assert.ok(page && page.startsWith('vLEI · '), `the service relays the ${word} verdict: ${page}`);
    assert.deepEqual(read(page), { beat: IDENTITY, refusal: null }, `the ${word} verdict, as the map reads it: ${page}`);
  }
});

test('a stale key at the reset reaches the map as an error, never as a compliance refusal', () => {
  assert.match(source('reset.mjs'), /console\.error\('Fatal:', e\.message \|\| e\)/, 'reset.mjs prints its error as « Fatal: <message> »');
  let message = null;
  try { verifyKey(Wallet.createRandom().privateKey, `0x${'9'.repeat(40)}`, 'the payer'); } catch (e) { message = e.message; }
  assert.ok(message, 'verifyKey refuses a key that derives another address');
  const page = translate(`Fatal: ${message}`, 'compliant');
  assert.ok(page && page.startsWith('error · '), `the service relays the reset error: ${page}`);
  assert.deepEqual(read(page), { beat: -1, refusal: null }, `the reset error, as the map reads it: ${page}`);
});

test('control: a compliance refusal is read as one, which is why a relayed word must not take its form', () => {
  assert.notEqual(read('M3 · REFUSED · SAN01 FAIL').refusal, null, 'a refusal at evaluation');
  assert.equal(read('M3 · REFUSED · SAN01 FAIL').beat, RULES);
  const relayed = read('vLEI · FI SG1 on FI FR: REFUSED (fi-fr-ancien-revoque, OOR Head of Operations, TEL revoked)');
  assert.notEqual(relayed.refusal, null, 'a KYC verdict written REFUSED would read as a compliance refusal');
  assert.equal(relayed.beat, RULES, 'and would move the beat to the rules engine');
});
