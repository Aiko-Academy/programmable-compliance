/* The cross-border repo (PC use case 2, the Les gardiennes map) in the grammar of the ledger view's settlement views (owner, 2026-11-13:
   « trop compliqué. S'inspirer des schémas d'the ledger view sur settlement »; docs/DESIGN-pc-live-after-render-9.md section 5), with the
   words of render 9 of the PC Dialogue film. Replaces scene-repo-story.js: same variants, zones, cards, books, replays and
   chipOf; only the drawing changes. Four variants share one layout: the borrower, the PC service (the one node that runs
   checks, blue: server/src/repo.ts attester(), one evaluation per leg and one for the liquidator), the named liquidator
   (2B to 2D) and the lender, all grey; Administrative Control grey (contracts/PolicyWrapper.sol restrict, freeze,
   pause under COMPLIANCE_ROLE; no run uses them). Two views: Evaluation (the five beats of render 9) and Enforcement (the
   Policy Wrapper opened: the collateral leg's wrapper top left, the cash leg's bottom right; 2A to 2C the repo position and
   the signed price, both held off chain by the PC service (server/src/repo.ts header and price route); 2D the Morpho Blue
   market reached through MarketGate and the SignedPriceOracle, on chain). Ledgers by role. Drawn by ledger-views.js
   (settlement-node's, byte for byte) through views-bridge.js. Global: window.STORY.repo. */
(function () {
  var S = window.STORY = window.STORY || {};
  var INTL = 'International ledger', EURO = 'Shared ledger testnet';
  var STAR = 'Status, Transaction, Asset, Reporting';
  // the FIs are grey: they send the legs, the PC service alone runs the checks
  var LEGEND = ['Takes part in the evaluation', 'Not part of the evaluation', 'Request and data shared', 'Attestation and proofs returned'];
  // the design pass of 2026-11 (PC-pc prompt 20, gate D1), after the corridor: Administrative Control and the legend strip
  // share the last row, under the actors; the band and the panel take x 250 to 1740 (the left column holds the borrower's
  // collateral leg, the right one the lender's cash leg). 2C sets the height: two lanes, two rows of chips 248 high (a
  // wrapper's text, its seal and its tag under the seal's code), the International lane's label beside its first row, the
  // Eurosystem lane's label above the position, the cash wrapper beside them at full height. The actors' row at y 686, the
  // borrower right of Administrative Control's disc so the last row rises to y 850; the window [37, 906] fits the 888 px
  // frame of a 1920 x 1080 screen with the platform's menu open
  var BAND = { x: 250, y: 40, w: 1490, h: 400, title: 'Evaluation', sub: 'the PC model, off chain, leg by leg', idle: 'Waiting for a repo step' };
  // render 9's five beats (run-view.js beatOf); STAR letters as on the corridor (owner, G1 of 2026-11-13)
  var BEATS = [
    { id: 'env', short: 'envelope' }, { id: 'idm', short: 'identity', tag: 'S' }, { id: 'pm', short: 'policy' },
    { id: 'cre', short: 'rules engine', tag: 'S T' }, { id: 'att', short: 'attestation' },
  ];
  var Y = 686;
  var LG = Y + 164;
  var LEGEND_AT = [560, LG], LEGEND_W = 1320;
  var actors = function (c) {
    var a = [
      { id: 'bor', kind: 'fi', x: 206, y: Y, name: c.bor, sub: 'borrower' },
      { id: 'pc', kind: 'node', x: 700, y: Y, name: 'PC compliance', sub: 'the PC service' },
      { id: 'len', kind: 'fi', x: 1770, y: Y, name: c.len, sub: 'lender' },
      // in the last row, left of the legend, as on the corridor
      { id: 'admin', kind: 'node', part: false, x: 100, y: LG, labelAt: 'right', name: 'Administrative Control', sub: 'restrict, freeze, pause', tag: 'A' },
    ];
    if (c.liq) a.splice(2, 0, { id: 'liq', kind: 'fi', x: 1180, y: Y, name: 'Authorised FI', sub: 'the named liquidator' });
    return a;
  };
  // Evaluation: the borrower's Transaction Envelope; one Compliance Attestation per leg (M6), to the party that sends it; the
  // liquidator's party details enrich the envelope and its own legs are evaluated (server/src/repo.ts, liquidate route)
  var common = function (c) {
    var a = [
      { id: 'env', from: 'bor', to: 'pc', off: -13, label: 'Transaction Envelope' },
      { id: 'att', from: 'pc', to: 'bor', off: -13, style: 'dotted', label: 'Compliance Attestation', labelSide: 'below' },
    ];
    if (!c.liq) return a.concat([{ id: 'attc', from: 'pc', to: 'len', style: 'dotted', label: 'Compliance Attestation' }]);
    return a.concat([
      { id: 'attq', from: 'pc', to: 'liq', off: -13, style: 'dotted', label: 'Compliance Attestation' },
      { id: 'pd', from: 'liq', to: 'pc', off: -13, label: 'party details', labelSide: 'below' },
    ]);
  };
  // with a liquidator on the row, the lender's attestation goes over it (the ledger view's « Deal Matching » path, ledger-uc3.js)
  var OVER = { id: 'attc', path: 'M700 ' + (Y - 70) + ' V' + (Y - 120) + ' H1770 V' + (Y - 56), from: [0, 0], to: [0, 0], style: 'dotted', label: 'Compliance Attestation', labelAt: [1480, Y - 138, 0] };
  // Enforcement: each party presents its leg with its attestation to the leg's Policy Wrapper; the borrower's goes up the
  // left column and under the International lane's label into the collateral wrapper, the lender's up the right column
  // into the cash wrapper, their labels along them; the liquidator's label beside it, right of its disc
  var LEGS = function (c) {
    var a = [
      { id: 'bcol', path: 'M206 ' + (Y - 56) + ' V' + (A + 100) + ' H' + (L.x - 6), from: [0, 0], to: [0, 0], style: 'dotted', label: 'Collateral leg + attestation', labelAt: [178, Math.round((A + 100 + Y - 56) / 2), -90], blueLabel: true },
      { id: 'lcash', path: 'M1770 ' + (Y - 56) + ' V' + (B + H / 2) + ' H1726', from: [0, 0], to: [0, 0], style: 'dotted', label: 'Cash leg + attestation', labelAt: [1802, 490, -90], blueLabel: true },
    ];
    if (c.liq) a.push({ id: 'qliq', from: [1180, Y - 54], to: [1180, B + H + 6], style: 'dotted', label: 'Liquidation legs + attestation', labelAt: [1432, Y - 30, 0], blueLabel: true });
    return a;
  };
  // the opened Policy Wrapper: the collateral leg's wrapper top left, the cash leg's bottom right (where the borrower's and
  // the lender's paths arrive), the price top right, the position bottom left. Two rows of chips 248 high: a wrapper's text,
  // its seal and its tag under the seal (ledger-views.js chipH, the tag clear of the seal's code); each row's chips share that
  // height, and their lower part holds their transactions' links: a wrapper wide enough for its longest link (« close-
  // collateral leg », « close-withdrawal leg ») left of its seal, so the two rows split at different places. The
  // International lane's label sits beside the first row (the wraps' links under it); the position runs under that label
  // to the panel's left edge, or, in 2C, under the Eurosystem lane's label (POS2C). The rows are the same in every case so
  // a zone stays on its chip; PB, the panel's bottom
  var A = 94, B = 352, H = 248, L = { x: 600, w: 625 }, R = { x: 1241, w: 479 }, L2 = { x: 270, w: 859 }, R2 = { x: 1145, w: 575 }, PB = B + H + 16;
  var B2C = 390; // 2C: the position under the Eurosystem lane's label (the lane at y 372)
  var chip = function (id, side, y, name, call, note, more) {
    var c = { id: id, x: side.x, y: y, w: side.w, h: H, name: name, call: call, note: note };
    for (var k in more || {}) c[k] = more[k];
    return c;
  };
  var WRAP = function (id, side, y, sym, note, seal) { return chip(id, side, y, sym, 'verify proof, transfer', note, { seals: [seal], tag: 'A' }); };
  // 2A to 2C: the position (debt, signed price, LTV, threshold) is the service's, the price signed by its oracle key, off chain
  var POS = chip('pos', L2, B, 'Repo position', 'held off chain by the PC service', 'loan to value against its threshold');
  var POS2C = chip('pos', L2, B2C, 'Repo position', 'held off chain by the PC service', 'loan to value against its threshold', { h: B + H - B2C });
  var ORACLE = chip('oracle', R, A, 'Service oracle', 'signs the price, off chain', 'its hash in the record');
  var panel = function (lanes) {
    return { x: 250, y: 40, w: 1490, h: PB - 40, title: 'Policy Wrapper', subAt: 226, sub: 'opened: the contracts on chain, live', lanes: lanes };
  };
  var views = function (c, lanes) {
    return {
      pre: { band: BAND, steps: BEATS, actors: actors(c), arrows: common(c).concat(c.liq ? [OVER] : []), legendWords: LEGEND, star: STAR, legendAt: LEGEND_AT, legendW: LEGEND_W },
      settle: { panel: panel(lanes), actors: actors(c), arrows: common(c).concat(LEGS(c)), legendWords: LEGEND, star: STAR, legendAt: LEGEND_AT, legendW: LEGEND_W },
    };
  };
  var CONSOLE = { path: 'repo', name: 'the PC console, repo' };
  // a transaction's contract: the cash, the collateral, the liquidation, a wrap, the price or the market (run.js repoTxs)
  var LEG = function (t) {
    var l = t.label || '';
    if (/^liquidation-|^repayment|^collateral-return/.test(l)) return 'liq';
    if (/^wrap|^unwrap/.test(l)) return 'wrap';
    if (/^signed price/.test(l)) return 'price';
    if (/^approval|^market-authorization/.test(l)) return 'market';
    if (/collateral/.test(l)) return 'collat';
    return 'cash';
  };
  // where each slot's links land, in the lower part of their chip, under its lines: the collateral wrapper's, the price's,
  // the cash wrapper's (left of their seals); on the position's or the market's chip the liquidation's legs right-aligned
  // and the market's approvals (2D) on its left; what runs around the legs, the wraps (on either ledger), under the
  // International lane's label, left of the first row, under the borrower's leg
  var SLOTS = { collat: [L.x + 16, A + 120], price: [R.x + 16, A + 120], wrap: [276, A + 130], market: [L2.x + 16, B + 116], liq: [L2.x + L2.w - 12, B + 116, 'end'], cash: [R2.x + 16, B + 120] };
  var SLOTS_2C = { collat: SLOTS.collat, price: SLOTS.price, wrap: SLOTS.wrap, market: SLOTS.market, liq: [L2.x + L2.w - 12, B2C + 118, 'end'], cash: SLOTS.cash };
  // the seals of the two legs' wrappers: lit by a PolicyRunComplete for the wrapper, red when that leg's transaction reverted
  var SEALS_OF = { cash: ['cash'], collat: ['collat'], liq: ['cash', 'collat'] };
  // the open puts the collateral leg first, then the cash leg: past a refused collateral leg, the cash stays grey
  var PAST = { collat: { chips: ['wcash'], arrows: ['lcash'] } };
  // the boxes on the position's (or the market's) chip, the open on its left, the close on its right, the numbers on its top
  // line, right of the chip's lines; the price on the oracle's chip; the liquidator around its actor, its number right of
  // the disc, under the label of its arrow
  var BOXES = {
    open: { box: [L2.x - 4, B - 4, 560, H + 8], num: [L2.x + 540, B + 18], tx: SLOTS.collat },
    close: { box: [L2.x + 556, B - 4, L2.w - 552, H + 8], num: [L2.x + L2.w - 16, B + 18], tx: SLOTS.collat },
    openAlone: { box: [L2.x - 4, B - 4, L2.w + 8, H + 8], num: [L2.x + L2.w - 16, B + 18], tx: SLOTS.collat },
    // 2C: the position opens in cash tokens or in a tokenised deposit, and closes: three numbers along its top
    openCb: { box: [L2.x - 4, B2C - 4, 560, B + H - B2C + 8], num: [L2.x + 540, B2C + 18], tx: SLOTS.collat },
    openTd: { box: [L2.x + 556, B2C - 4, 170, B + H - B2C + 8], num: [L2.x + 710, B2C + 18], tx: SLOTS.cash },
    closeC: { box: [L2.x + 726, B2C - 4, L2.w - 722, B + H - B2C + 8], num: [L2.x + L2.w - 16, B2C + 18], tx: SLOTS.collat },
    price: { box: [R.x - 4, A - 4, R.w + 8, H + 8], num: [R.x + R.w - 20, A + 20], tx: SLOTS.price },
    liquidator: { box: [1070, Y - 58, 220, 194], num: [1252, Y + 22], tx: SLOTS.liq },
    // the attempt by anyone: the box on what the PC service evaluates, the liquidator's party details and the attestation
    // that does not come back, so the refusal never reads as the named Authorised FI's
    anyone: { box: [780, Y - 34, 344, 116], num: [1100, Y + 22], tx: SLOTS.liq },
  };
  var at = function (k, z) { var b = BOXES[k]; z.box = b.box; z.num = b.num; z.tx = b.tx; return z; };

  // ---------- 2A: the French FI borrows Singapore dollars against wtEUTBL, closed at maturity (slides 46 to 60) ----------
  var C2A = { bor: 'French FI', len: 'Singapore FI' };
  var V2A = {
    id: '2a', label: '2A, t-EUTBL, closed', viewTitle: 'Case 2A: t-EUTBL collateral, closed at maturity',
    book: 'repo-2a', mock: 'opsRepo2a', console: CONSOLE, chains: 'the International ledger, testnet',
    flow: { evaluate: ['env', 'att', 'attc'], enforce: ['bcol', 'lcash'] },
    chipsOf: { cash: ['wcash', 'pos'], collat: ['wcoll', 'pos'], liq: ['wcash', 'wcoll', 'pos'], wrap: [], price: ['oracle', 'pos'] },
    wrapperOf: { wtEUTBL: 'wcoll', 'wCBDC-SGD': 'wcash' },
    sealOf: { wtEUTBL: 'collat', 'wCBDC-SGD': 'cash' }, sealsOf: SEALS_OF, past: PAST,
    slots: SLOTS, chipOf: LEG,
    zones: [
      at('open', { id: 'open', op: 'repo:open-a', step: 'enforce', title: 'The French FI borrows', what: 'Construction, evaluation, then enforcement: one Compliance Attestation per leg, the collateral leg in wtEUTBL and the cash leg in wCBDC-SGD, each verified on chain.' }),
      at('price', { id: 'price', op: 'repo:price-up', step: 'enforce', title: 'A fresh price', what: 'The service oracle signs a fresh price, 0.1 % up: the position stays healthy. Signed off chain, its hash in the record.',
        offchain: 'no transaction: the price is signed off chain, its hash in the record' }),
      at('close', { id: 'close', op: 'repo:close', step: 'enforce', title: 'Closed at maturity', what: 'A fresh Compliance Attestation per leg, then the cash and interest back to the Singapore FI and the collateral back to the French FI.' }),
    ],
    cards: [{ op: 'repo-a', title: 'The whole repo', what: 'Opened, a fresh price, re-evaluated and closed at maturity, in one run.' }],
    balances: [INTL],
  };
  var v2a = views(C2A, [{ label: INTL, y: A + 35, chips: [
    WRAP('wcoll', L, A, 'wtEUTBL', 'collateral leg', 'collat'), ORACLE, POS, WRAP('wcash', R2, B, 'wCBDC-SGD', 'cash leg', 'cash'),
  ] }]);
  V2A.pre = v2a.pre; V2A.settle = v2a.settle;

  // ---------- 2B: the Singapore FI borrows euros against wFUND, liquidated on a price fall (slides 62 to 69) ----------
  var C2B = { bor: 'Singapore FI', len: 'French FI', liq: true };
  var LIQ_FLOW = { evaluate: ['env', 'att', 'attc', 'pd', 'attq'], enforce: ['bcol', 'lcash', 'qliq'], noAttestation: ['attq'] };
  var ANYONE = function (what) {
    return at('anyone', { id: 'anyone', op: 'repo:liquidate-unidentified', step: 'evaluate', twin: true, title: 'Anyone tries', what: what,
      offchain: 'refused at evaluation: nothing submitted on chain, the position stays open' });
  };
  var LIQ = function (what) { return at('liquidator', { id: 'liq', op: 'repo:liquidate', step: 'enforce', title: 'The named liquidator', what: what }); };
  var V2B = {
    id: '2b', label: '2B, FUND, liquidated', viewTitle: 'Case 2B: FUND collateral, liquidated on a price fall',
    book: 'repo-2b', mock: 'opsRepo2b', console: CONSOLE, chains: 'the International ledger, testnet',
    flow: LIQ_FLOW,
    chipsOf: { cash: ['wcash', 'pos'], collat: ['wcoll', 'pos'], liq: ['wcash', 'wcoll', 'pos'], wrap: [], price: ['oracle', 'pos'] },
    wrapperOf: { wFUND: 'wcoll', 'wCBDC-EUR': 'wcash' },
    sealOf: { wFUND: 'collat', 'wCBDC-EUR': 'cash' }, sealsOf: SEALS_OF, past: PAST,
    slots: SLOTS, chipOf: LEG,
    zones: [
      at('openAlone', { id: 'open', op: 'repo:open-b', step: 'enforce', title: 'The Singapore FI borrows', what: 'The Transaction Envelope names the liquidator; one Compliance Attestation per leg, the collateral leg in wFUND and the cash leg in wCBDC-EUR, each verified on chain.' }),
      at('price', { id: 'price', op: 'repo:price-down', step: 'enforce', title: 'The price falls', what: 'The service oracle signs a price 4 % lower: the loan to value passes the 96.50 % threshold and the trigger is recorded.',
        offchain: 'no transaction: the price is signed off chain, the trigger recorded' }),
      ANYONE('A liquidator Identity Management does not know tries: the evaluation fails on holder KYC and counterparty due diligence, nothing reaches the chain.'),
      LIQ('The Authorised FI passes the same checks, repays the French FI in wCBDC-EUR and receives the wFUND collateral, two legs under policy.'),
    ],
    cards: [
      { op: 'repo-b', title: 'The whole repo', what: 'Opened, the price falls, anyone is refused, the named liquidator liquidates.' },
      { op: 'repo-b-happy', title: 'The happy path', what: 'Opened, the price falls, the named liquidator liquidates.' },
      { op: 'repo-b-refused', title: 'The refusal only', what: 'Opened, the price falls, anyone is refused; the position stays open.' },
    ],
    balances: [INTL],
  };
  var v2b = views(C2B, [{ label: INTL, y: A + 35, chips: [
    WRAP('wcoll', L, A, 'wFUND', 'collateral leg', 'collat'), ORACLE, POS, WRAP('wcash', R2, B, 'wCBDC-EUR', 'cash leg', 'cash'),
  ] }]);
  V2B.pre = v2b.pre; V2B.settle = v2b.settle;

  // ---------- 2C: the same repo on two ledgers, the euro cash on the Shared ledger testnet (served case, after 2B) ----------
  var V2C = {
    id: '2c', label: '2C, two ledgers', viewTitle: 'Case 2B: FUND collateral, liquidated on a price fall',
    book: 'repo-2c', mock: 'opsRepo2c', console: CONSOLE, chains: 'the International ledger and the Shared ledger testnet, testnets',
    flow: LIQ_FLOW,
    chipsOf: { cash: ['wcash', 'pos'], collat: ['wcoll', 'pos'], liq: ['wcash', 'wcoll', 'pos'], wrap: [], price: ['oracle', 'pos'] },
    wrapperOf: { wFUND: 'wcoll', 'wtEUR-CB': 'wcash', 'wtEUR-TD': 'wcash' },
    sealOf: { wFUND: 'collat', 'wtEUR-CB': 'cash', 'wtEUR-TD': 'cash' }, sealsOf: SEALS_OF, past: PAST,
    slots: SLOTS_2C, chipOf: LEG,
    zones: [
      at('openCb', { id: 'open', op: 'repo:open-c', step: 'enforce', title: 'The repo opens on two ledgers', what: 'One Policy Wrapper on each ledger: the wFUND collateral moves on the International ledger, the euro cash in wtEUR-CB on the Shared ledger testnet, each leg verified on its own ledger.' }),
      at('openTd', { id: 'opentd', op: 'repo:open-c-td', step: 'enforce', title: 'In a tokenised deposit', what: 'The same repo with the cash as a tokenised deposit of the French FI, wtEUR-TD, on the Shared ledger testnet.' }),
      at('price', { id: 'price', op: 'repo:price-down', step: 'enforce', title: 'The price falls', what: 'The fund’s net asset value falls 4 %: the loan to value passes the threshold. On two ledgers the price is signed off chain, no market reads it.',
        offchain: 'no transaction: on two ledgers the price is signed off chain, no market reads it' }),
      ANYONE('A liquidator without a valid credential tries: the evaluation fails, nothing is submitted on either ledger.'),
      LIQ('The Authorised FI repays the French FI on the Shared ledger testnet and receives the collateral on the International ledger, one leg on each.'),
      at('closeC', { id: 'close', op: 'repo:close', step: 'enforce', title: 'The other ending: closed', what: 'On an open repo, at maturity: the cash back on the Shared ledger testnet, the collateral back on the International ledger.' }),
    ],
    cards: [
      { op: 'repo-c', replay: false, title: 'The whole repo', what: 'Opened in wtEUR-CB, the price falls, anyone is refused, the named liquidator liquidates.' },
      { op: 'repo-c-td', title: 'The whole repo, tokenised deposit', what: 'The same in wtEUR-TD, from the opening to the liquidation.' },
      { op: 'repo-c-happy', replay: false, title: 'The happy path', what: 'Opened, the price falls, the named liquidator liquidates.' },
      { op: 'repo-c-refused', replay: false, title: 'The refusal only', what: 'Opened, the price falls, anyone is refused; the position stays open.' },
    ],
    balances: [INTL, EURO],
  };
  var v2c = views(C2B, [
    { label: INTL, y: A + 35, chips: [WRAP('wcoll', L, A, 'wFUND', 'collateral leg', 'collat'), ORACLE] },
    // the second lane's label 6 under the first row, the position 18 under it (B2C), the cash wrapper at the row's top
    { label: EURO, y: B2C - 18, chips: [POS2C, WRAP('wcash', R2, B, 'wtEUR-CB or wtEUR-TD', 'cash leg', 'cash')] },
  ]);
  V2C.pre = v2c.pre; V2C.settle = v2c.settle;

  // ---------- 2D: Les gardiennes, everything on the International ledger, through a gated Morpho Blue market ----------
  // The owner's gate G3 (2026-11-06) keeps the film's marks: Morpho Blue on the market, a participating FI as FUND's issuer, named in words
  // (the builder draws no image). The market and the price are on chain (server/src/repo.ts: MarketGate, SignedPriceOracle,
  // the price relayed by the lender, signed by the service's oracle key).
  var V2D = {
    id: '2d', label: '2D, Les gardiennes', default: true, viewTitle: 'Case 2B: FUND collateral, liquidated on a price fall',
    book: 'repo-2d', mock: 'opsRepo2d', console: CONSOLE, chains: 'the International ledger, testnet',
    flow: LIQ_FLOW,
    chipsOf: { cash: ['wcash', 'mkt'], collat: ['wcoll', 'mkt'], liq: ['wcash', 'wcoll', 'mkt'], wrap: [], price: ['oracle', 'mkt'], market: ['mkt'] },
    wrapperOf: { wFUND: 'wcoll', wEURX: 'wcash' },
    sealOf: { wFUND: 'collat', wEURX: 'cash' }, sealsOf: SEALS_OF,
    slots: SLOTS, chipOf: LEG,
    zones: [
      at('open', { id: 'open', op: 'repo:open-d', step: 'enforce', title: 'The borrower opens', what: 'The Singapore FI posts the tokenised fund as collateral and the French FI lends through the gate; the Policy Wrappers check each leg: KYC, sanctions, investor eligibility.' }),
      at('price', { id: 'price', op: 'repo:price-down', step: 'enforce', title: 'The price falls', what: 'The fund’s signed price falls 4 % and is put on the market’s oracle: the loan to value passes the market’s threshold.' }),
      ANYONE('A liquidator without a valid credential tries to seize the collateral: the Compliance Rules Engine refuses it at evaluation, off chain, and nothing reaches the market.'),
      LIQ('The Authorised FI passes the same checks, repays the lender and takes the collateral it seizes; the surplus goes back to the borrower.'),
      at('close', { id: 'close', op: 'repo:close', step: 'enforce', title: 'The other ending: the repo closes', what: 'On an open repo, at maturity: the debt repaid through the gate, the collateral back to the borrower, the lender paid.' }),
    ],
    cards: [
      { op: 'repo-d', title: 'The whole repo', what: 'Opened, the price falls, anyone is refused, the named liquidator liquidates.' },
      { op: 'repo-d-happy', title: 'The happy path', what: 'Opened, the price falls, the named liquidator liquidates.' },
      { op: 'repo-d-refused', title: 'The refusal only', what: 'Opened, the price falls, anyone is refused; the position stays open.' },
      { op: 'repo-d-close', replay: false, title: 'Closed at maturity', what: 'Opened, a fresh price, repurchased through the gate at maturity.' },
    ],
    balances: [INTL],
  };
  var v2d = views(C2B, [{ label: INTL, y: A + 35, chips: [
    WRAP('wcoll', L, A, 'wFUND', 'collateral leg: FUND, issued by a participating FI', 'collat'),
    chip('oracle', R, A, 'SignedPriceOracle', 'price, read by the market', 'signed by the PC service, relayed on chain'),
    chip('mkt', L2, B, 'Morpho Blue market', 'through MarketGate only', 'the repo position, on chain'),
    WRAP('wcash', R2, B, 'wEURX', 'cash legs', 'cash'),
  ] }]);
  V2D.pre = v2d.pre; V2D.settle = v2d.settle;
  // the ledger view of 2D (aiko-academy docs/agentic-demo, owner 2026-11-23; design/DIRECTION.md section 5): drawn by
  // LDV.ledger when the platform frames the map beside its agent column (?layout=agent); every other layout keeps the ledger view's two
  // views above. Geometry in units of a 1000 x 600 drawing; the words of design/WORDS.md section 3.
  var CASH_CHECKS = ['Customer due diligence', 'Sanctions screening', 'Transaction threshold'];
  var COLL_CHECKS = ['Investor eligibility', 'Counterparty due diligence', 'Holder KYC attestation'];
  V2D.ledgerTitle = 'Les Gardiennes';
  V2D.ledger = {
    viewBox: [1000, 630], actorY: 450, line: 96.5, modes: true,
    lane: { x: 16, y: 16, w: 968, h: 324, title: INTL },
    chips: {
      wcoll: { kind: 'wrapper', x: 36, y: 80, w: 280, h: 146, name: 'wFUND', sub: 'Policy Wrapper', seals: COLL_CHECKS },
      mkt: { kind: 'market', x: 360, y: 80, w: 280, h: 146, name: 'Morpho Blue market', sub: 'MarketGate' },
      wcash: { kind: 'wrapper', x: 684, y: 80, w: 280, h: 146, name: 'wEURX', sub: 'Policy Wrapper', seals: CASH_CHECKS },
      oracle: { kind: 'oracle', x: 340, y: 240, w: 320, h: 92, name: 'SignedPriceOracle' },
    },
    links: [{ d: 'M316 153 H352', when: 'wcoll' }, { d: 'M684 153 H648', when: 'wcash' }],
    legs: [{ actor: 'sg', to: 230 }, { actor: 'fr', to: 230 }, { actor: 'lq', to: 230 }, { actor: 'un', to: 360, refusal: true }],
    actors: [
      { id: 'sg', x: 100, kind: 'fi', name: 'Singapore FI', role: 'borrower' },
      { id: 'pc', x: 300, kind: 'node', name: 'PC compliance', role: 'service' },
      { id: 'un', x: 520, kind: 'ghost', name: 'Unidentified', role: 'liquidator' },
      { id: 'lq', x: 720, kind: 'fi', badge: 'Agent', name: 'Authorised FI', role: 'named liquidator' },
      { id: 'fr', x: 900, kind: 'fi', name: 'French FI', role: 'lender' },
    ],
    pins: [
      // NEXT-maps-review step 2 (2026-11-24): the pins stand clear of the chips' glow, the oracle and the actors' halos in
      // the 770 px frame, where a pin is 43 units tall; the price falls beside the oracle, away from the liquidator's leg
      { n: 1, op: 'open', name: 'Open', at: [380, 46] }, { n: 2, op: 'price', name: 'Price falls', at: [154, 290] },
      // NEXT-maps-review-2 step B: each label 9 units or more from the legs beside it, so the lit leg and its pill pass clear
      { n: 3, op: 'anyone', name: 'Anyone tries', at: [489, 372], side: 'left' }, { n: 4, op: 'liq', name: 'Liquidate', at: [752, 372] },
      { n: 5, op: 'close', name: 'Close', at: [560, 46] },
    ],
    beats: ['Envelope', 'Identity', 'Policy', 'Rules engine', 'Attestation'],
    evalLinks: [
      { d: 'M140 440 H254', dash: 'none' }, { d: 'M254 460 H140' },
      { d: 'M480 440 H346', dash: 'none', refusal: true },
      { d: 'M900 410 V384 H308 V404' },
    ],
    evalCross: [410, 462],
  };

  // the ledger views of 2A to 2C (aiko-academy docs/agentic-demo, step C of NEXT-pc-other-cases.md, 2026-11-23), in the
  // pilot's grammar: no market, the legs move party to party on the Policy Wrappers, and the position and the signed price
  // are held off chain by the PC service, so its chip says so. Seals: the checks each wrapper requires (GET /api/wrappers).
  var CBDC_SGD_CHECKS = ['Customer due diligence', 'Sanctions screening', 'Transaction threshold'];
  var HOLDER_CHECKS = ['Counterparty due diligence', 'Holder KYC attestation'];
  var POSITION = { kind: 'market', x: 360, y: 80, w: 280, h: 146, name: 'Repo position', sub: 'PC service, off chain' };
  // a repo leg lands on its wrapper: by its words, a wrap by what it minted (the receipt), else by the zone
  var repoRoute = function (coll, cash) {
    return function (t, op, wrappers) {
      var l = String(t.label || '').toLowerCase();
      // a transfer leg moves its own wrapper's token: once the receipt is read, that token decides (live, both liquidation
      // legs are worded Liquidation); a wrap mints, so it is read below
      var moved = (t.transfers || []).filter(function (x) { return x.from !== '0x0000000000000000000000000000000000000000'; }).map(function (x) { return wrappers[x.token]; }).filter(Boolean);
      if (!/\bwrap\b/.test(l) && moved.length && moved.every(function (c) { return c === moved[0]; })) return moved[0];
      if (/\bwrap\b/.test(l)) {
        var mint = (t.transfers || []).find(function (x) { return x.from === '0x0000000000000000000000000000000000000000' && wrappers[x.token]; });
        if (mint) return wrappers[mint.token];
        return op === 'open' || op === 'opentd' ? coll : cash(t, op, wrappers);
      }
      if (/collateral/.test(l)) return coll;
      return cash(t, op, wrappers);
    };
  };
  var REPO_BEATS = ['Envelope', 'Identity', 'Policy', 'Rules engine', 'Attestation'];
  V2A.ledgerTitle = 'Repo 2A';
  V2A.ledger = {
    viewBox: [1000, 630], actorY: 450, line: 96.5, useCase: 'pc.repo.2a',
    lane: { x: 16, y: 16, w: 968, h: 324, title: INTL },
    chips: {
      wcoll: { kind: 'wrapper', x: 36, y: 80, w: 300, h: 146, name: 'wtEUTBL', sub: 'Policy Wrapper', seals: COLL_CHECKS },
      pos: POSITION,
      wcash: { kind: 'wrapper', x: 664, y: 80, w: 300, h: 146, name: 'wCBDC-SGD', sub: 'Policy Wrapper', seals: CBDC_SGD_CHECKS },
    },
    links: [{ d: 'M336 153 H352', when: 'wcoll' }, { d: 'M664 153 H648', when: 'wcash' }],
    legs: [{ actor: 'fr', to: 230 }, { actor: 'sg', to: 230 }],
    actors: [
      { id: 'fr', x: 150, kind: 'fi', badge: 'Agent', name: 'French FI', role: 'borrower' },
      { id: 'pc', x: 500, kind: 'node', name: 'PC compliance', role: 'service' },
      { id: 'sg', x: 850, kind: 'fi', name: 'Singapore FI', role: 'lender' },
    ],
    pins: [
      { n: 1, op: 'open', name: 'Open', at: [380, 46] }, { n: 2, op: 'price', name: 'Fresh price', at: [380, 270] },
      { n: 3, op: 'close', name: 'Close', at: [580, 46] },
    ],
    beats: REPO_BEATS,
    evalLinks: [{ d: 'M190 440 H454', dash: 'none' }, { d: 'M454 460 H190' }],
    runAll: ['open', 'price', 'close'],
    state: {
      ops: ['open', 'price', 'close'], chips: { wcoll: 1, pos: 1, wcash: 1 }, wrapperOf: { wtEUTBL: 'wcoll', 'wCBDC-SGD': 'wcash' },
      route: repoRoute('wcoll', function () { return 'wcash'; }),
      market: { open: ['open'], price: ['price'], liq: 'liq', close: 'close' }, attestationsFrom: ['open'],
    },
  };
  var LIQ_ACTORS = [
    { id: 'sg', x: 124, kind: 'fi', badge: 'Agent', name: 'Singapore FI', role: 'borrower' },
    { id: 'pc', x: 300, kind: 'node', name: 'PC compliance', role: 'service' },
    { id: 'un', x: 520, kind: 'ghost', name: 'Unidentified', role: 'liquidator' },
    { id: 'lq', x: 720, kind: 'fi', badge: 'Agent', name: 'Authorised FI', role: 'named liquidator' },
    { id: 'fr', x: 900, kind: 'fi', name: 'French FI', role: 'lender' },
  ];
  var LIQ_EVAL = [{ d: 'M164 440 H254', dash: 'none' }, { d: 'M254 460 H164' }, { d: 'M480 440 H346', dash: 'none', refusal: true }, { d: 'M900 410 V384 H308 V404' }];
  V2B.ledgerTitle = 'Repo 2B';
  V2B.ledger = {
    viewBox: [1000, 630], actorY: 450, line: 96.5, useCase: 'pc.repo.2b',
    lane: { x: 16, y: 16, w: 968, h: 324, title: INTL },
    chips: {
      wcoll: { kind: 'wrapper', x: 36, y: 80, w: 300, h: 146, name: 'wFUND', sub: 'Policy Wrapper', seals: COLL_CHECKS },
      pos: POSITION,
      wcash: { kind: 'wrapper', x: 664, y: 80, w: 300, h: 146, name: 'wCBDC-EUR', sub: 'Policy Wrapper', seals: HOLDER_CHECKS, countX: 70 },
    },
    links: [{ d: 'M336 153 H352', when: 'wcoll' }, { d: 'M664 153 H648', when: 'wcash' }],
    legs: [{ actor: 'sg', to: 230 }, { actor: 'fr', to: 230 }, { actor: 'lq', to: 230 }, { actor: 'un', to: 360, refusal: true }],
    actors: LIQ_ACTORS,
    pins: [
      { n: 1, op: 'open', name: 'Open', at: [380, 46] }, { n: 2, op: 'price', name: 'Price falls', at: [380, 270] },
      { n: 3, op: 'anyone', name: 'Anyone tries', at: [489, 372], side: 'left' }, { n: 4, op: 'liq', name: 'Liquidate', at: [752, 372] },
    ],
    beats: REPO_BEATS, evalLinks: LIQ_EVAL, evalCross: [410, 462],
    runAll: ['open', 'price', 'anyone', 'liq'],
    state: {
      ops: ['open', 'price', 'anyone', 'liq'], chips: { wcoll: 1, pos: 1, wcash: 1 }, wrapperOf: { wFUND: 'wcoll', 'wCBDC-EUR': 'wcash' },
      route: repoRoute('wcoll', function () { return 'wcash'; }), refusalOp: 'anyone',
      market: { open: ['open'], price: ['price'], liq: 'liq', close: 'close' }, attestationsFrom: ['open'],
    },
  };
  // 2C: two ledgers, one lane each; the euro cash in wtEUR-CB or, the other opening, in wtEUR-TD
  V2C.ledgerTitle = 'Repo 2C';
  V2C.ledger = {
    viewBox: [1000, 700], actorY: 516, line: 96.5, useCase: 'pc.repo.2c',
    lanes: [{ x: 16, y: 16, w: 476, h: 352, title: INTL }, { x: 508, y: 16, w: 476, h: 352, title: EURO }],
    evalLane: { x: 16, y: 16, w: 968, h: 352 },
    chips: {
      pos: { kind: 'market', lane: 0, x: 36, y: 70, w: 436, h: 132, name: 'Repo position', sub: 'PC service, off chain' },
      wcoll: { kind: 'wrapper', lane: 0, x: 36, y: 214, w: 436, h: 140, name: 'wFUND', sub: 'Policy Wrapper', seals: COLL_CHECKS },
      wcb: { kind: 'wrapper', lane: 1, x: 528, y: 70, w: 436, h: 136, name: 'wtEUR-CB', sub: 'Policy Wrapper', seals: HOLDER_CHECKS, countX: 70 },
      wtd: { kind: 'wrapper', lane: 1, x: 528, y: 218, w: 436, h: 136, name: 'wtEUR-TD', sub: 'Policy Wrapper', seals: HOLDER_CHECKS, countX: 70 },
    },
    legs: [{ actor: 'sg', to: 364 }, { actor: 'fr', to: 364 }, { actor: 'lq', to: 364 }, { actor: 'un', to: 388, refusal: true }],
    // spread wider than 2B's: the liquidator and the lender each change two tokens of long amounts
    actors: [
      { id: 'sg', x: 124, kind: 'fi', badge: 'Agent', name: 'Singapore FI', role: 'borrower' },
      { id: 'pc', x: 290, kind: 'node', name: 'PC compliance', role: 'service' },
      { id: 'un', x: 440, kind: 'ghost', name: 'Unidentified', role: 'liquidator' },
      { id: 'lq', x: 640, kind: 'fi', badge: 'Agent', name: 'Authorised FI', role: 'named liquidator' },
      { id: 'fr', x: 880, kind: 'fi', name: 'French FI', role: 'lender' },
    ],
    pins: [
      // NEXT-maps-review step 2 (2026-11-24): the pins between the lanes' edge and the actors' halos in the 770 px frame,
      // where a pin is 43 units tall, and each label clear of the next pin; NEXT-maps-review-2 step B: two rows, the actors
      // 40 units lower, so that every label stands 9 units or more from the legs beside it (the lit leg and its pill)
      { n: 1, op: 'open', name: 'Open', at: [330, 42] }, { n: 2, op: 'opentd', name: 'Open in TD', at: [820, 42] },
      { n: 3, op: 'price', name: 'Price falls', at: [190, 394] }, { n: 4, op: 'anyone', name: 'Anyone tries', at: [409, 446], side: 'left' },
      { n: 5, op: 'liq', name: 'Liquidate', at: [684, 394] }, { n: 6, op: 'close', name: 'Close', at: [849, 446], side: 'left' },
    ],
    beats: REPO_BEATS,
    evalLinks: [{ d: 'M164 506 H244', dash: 'none' }, { d: 'M244 526 H164' }, { d: 'M400 506 H336', dash: 'none', refusal: true }, { d: 'M880 476 V450 H298 V470' }],
    evalCross: [368, 528],
    runAll: ['open', 'price', 'anyone', 'liq'],
    state: {
      ops: ['open', 'opentd', 'price', 'anyone', 'liq', 'close'], chips: { pos: 1, wcoll: 1, wcb: 1, wtd: 1 },
      wrapperOf: { wFUND: 'wcoll', 'wtEUR-CB': 'wcb', 'wtEUR-TD': 'wtd' },
      route: repoRoute('wcoll', function (t, op, wrappers) {
        var hit = (t.transfers || []).find(function (x) { return wrappers[x.token] === 'wcb' || wrappers[x.token] === 'wtd'; });
        return hit ? wrappers[hit.token] : op === 'opentd' ? 'wtd' : 'wcb';
      }),
      exclusive: [['liq', 'close']], refusalOp: 'anyone',
      market: { open: ['open', 'opentd'], price: ['price'], liq: 'liq', close: 'close' }, attestationsFrom: ['open', 'opentd'],
    },
  };

  // what each step lights (run-view.js viewLight reads a zone's flow first): the liquidator's attempt and liquidation light
  // only the liquidator's arrows; the opening and the closing the borrower's and the lender's; the price none; the cards,
  // which run several steps, keep their variant's
  var ZONE_FLOW = {
    'repo:liquidate-unidentified': { evaluate: ['pd', 'attq'], enforce: [], noAttestation: ['attq'] },
    'repo:liquidate': { evaluate: ['pd', 'attq'], enforce: ['qliq'], noAttestation: ['attq'] },
    'repo:price-down': { evaluate: [], enforce: [] }, 'repo:price-up': { evaluate: [], enforce: [] },
  };
  [V2A, V2B, V2C, V2D].forEach(function (v) {
    v.zones.forEach(function (z) {
      z.flow = ZONE_FLOW[z.op] || { evaluate: ['env', 'att', 'attc'], enforce: ['bcol', 'lcash'], noAttestation: ['att', 'attc'] };
    });
  });

  S.repo = {
    title: 'Les Gardiennes', subtitle: 'tokenised repo: only a named, checked FI may liquidate; cases 2A to 2D',
    view: [37, LG + 56], recorded: '26 October to 6 November 2026', variants: [V2A, V2B, V2C, V2D],
  };
})();
