// SPDX-License-Identifier: AGPL-3.0
// Witness of the repo holder books (E-PC-3 of aiko-academy docs/agentic-demo/specs/STEP-EVENT.md section 3.1), written
// before the code: the rows of maps repo-2a to repo-2d are the rows the replay shows (docs/carte/mock-repo.js
// window.MOCK.books), built from what the service knows (its two wallet sets, its wrappers on both ledgers, the two market
// trackers of case 2D), never typed. Run: npm test -w server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookRows, INTERNATIONAL as I, EUROSYSTEM as E, type BookSources } from './livre.js';

const A = (n: number) => `0x${String(n).padStart(40, '0')}`;
const W = (symbol: string, address: string, underlying: string, underlyingSymbol: string, chainId?: number) => ({ symbol, address, underlying, underlyingSymbol, ...(chainId ? { chainId } : {}) });
const SRC: BookSources = {
  parties: { FRBK: A(1), SGBK: A(2), FXD: A(3), LQFI: A(4) },
  repoParties: { FRBK: A(11), SGBK: A(12), LQFI: A(4) },
  wrappers: [
    W('wtEUTBL', A(20), A(21), 't-EUTBL'), W('wCBDC-SGD', A(22), A(23), 'wSGD'), W('wCBDC-EUR', A(24), A(25), 'wEUR'),
    W('wFUND', A(26), A(27), 'FUND'), W('wEURX', A(28), A(29), 'EURX'),
    W('wtEUR-CB', A(30), A(31), 'tEUR-CB', 6565), W('wtEUR-TD', A(32), A(33), 'tEUR-TD', 6565),
  ],
  node: [], sgdRail: null,
  markets: { wrapped: { Morpho: A(40), loanToken: A(28), collateralToken: A(26) }, unwrap: { Morpho: A(40), loanToken: A(29), collateralToken: A(27) } },
};
const show = (map: string, s: BookSources = SRC) => bookRows(map, s)!.map((r) => `${r.ledger}|${r.holder}|${r.role}|${r.symbol}|${r.address}|${r.token}`);

test('repo-2d: the nine rows of the replay on the repo wallets, then the unwrap market\'s EURX and FUND', () => {
  assert.deepEqual(show('repo-2d'), [
    `${I}|sg|Singapore FI|FUND|${A(12)}|${A(27)}`, `${I}|sg|Singapore FI|wFUND|${A(12)}|${A(26)}`, `${I}|sg|Singapore FI|wEURX|${A(12)}|${A(28)}`,
    `${I}|fr|French FI|wEURX|${A(11)}|${A(28)}`,
    `${I}|lq|Authorised FI|EURX|${A(4)}|${A(29)}`, `${I}|lq|Authorised FI|wEURX|${A(4)}|${A(28)}`, `${I}|lq|Authorised FI|wFUND|${A(4)}|${A(26)}`,
    `${I}|mkt|Morpho Blue market|wEURX|${A(40)}|${A(28)}`, `${I}|mkt|Morpho Blue market|wFUND|${A(40)}|${A(26)}`,
    `${I}|mkt|Morpho Blue market|EURX|${A(40)}|${A(29)}`, `${I}|mkt|Morpho Blue market|FUND|${A(40)}|${A(27)}`]);
  const rows = bookRows('repo-2d', SRC)!;
  assert.ok(rows.every((r) => r.chainId === 560048));
});

test('repo-2d without the repo wallet set or the unwrap tracker: the common wallets, no unwrap rows, never a guess', () => {
  const s = { ...SRC, repoParties: null, markets: { wrapped: SRC.markets!.wrapped, unwrap: null } };
  const rows = show('repo-2d', s);
  assert.equal(rows.length, 9);
  assert.ok(rows[0].includes(`|${A(2)}|`), 'the common Singapore FI wallet');
  assert.ok(!rows.some((r) => r.includes('|EURX|') && r.includes('Morpho')), 'no unwrap market row');
  assert.ok(!show('repo-2d', { ...SRC, markets: undefined }).some((r) => r.includes('Morpho')), 'no tracker: no market row');
});

test('repo-2a and repo-2b: the common wallets, the replay\'s rows in order', () => {
  assert.deepEqual(show('repo-2a').map((r) => r.split('|').slice(2, 4).join(' ')), [
    'French FI t-EUTBL', 'French FI wtEUTBL', 'French FI wCBDC-SGD', 'Singapore FI wSGD', 'Singapore FI wCBDC-SGD', 'Singapore FI wtEUTBL']);
  assert.ok(show('repo-2a')[0].includes(`|${A(1)}|`));
  assert.deepEqual(show('repo-2b').map((r) => r.split('|').slice(2, 4).join(' ')), [
    'Singapore FI FUND', 'Singapore FI wFUND', 'Singapore FI wCBDC-EUR', 'French FI wCBDC-EUR', 'French FI wFUND',
    'Authorised FI wEUR', 'Authorised FI wCBDC-EUR', 'Authorised FI wFUND']);
});

test('repo-2c: wFUND on the International ledger, the euro on the Shared ledger testnet, repo wallets', () => {
  const rows = bookRows('repo-2c', SRC)!;
  assert.deepEqual(rows.map((r) => `${r.chainId} ${r.role} ${r.symbol}`), [
    '560048 Singapore FI FUND', '560048 Singapore FI wFUND', '560048 French FI wFUND', '560048 Authorised FI wFUND',
    '6565 French FI wtEUR-CB', '6565 French FI wtEUR-TD', '6565 Singapore FI wtEUR-CB', '6565 Singapore FI wtEUR-TD',
    '6565 Authorised FI tEUR-CB', '6565 Authorised FI wtEUR-CB', '6565 Authorised FI tEUR-TD', '6565 Authorised FI wtEUR-TD']);
  assert.ok(rows.filter((r) => r.chainId === 6565).every((r) => r.ledger === E));
  assert.equal(rows.find((r) => r.symbol === 'tEUR-CB')!.token, A(31));
});
