/* The cross-border payment with Chainlink and vLEI (PC use case 1) in the grammar of the ledger view's settlement views (owner,
   2026-11-13: « s'inspirer des schémas d'the ledger view sur settlement »; docs/DESIGN-pc-live-after-render-9.md section 5), with the
   words of render 9 of the PC Dialogue film. Case 1A, a tokenised deposit settled in cash tokens across three
   ledgers, and case 1B, stablecoins on the International ledger (docs/DESIGN-pc-maps-storyboard-views.md 4.1). Two views:
   Evaluation (the PC model, off chain: the settlement node runs the checks of both cases, signed per FI) and Enforcement (the
   Policy Wrapper opened, one lane per ledger). Ledgers by role, never a chain name. Zones run the service's scenarios
   (server/src/scenarios.ts). Drawn by ledger-views.js (settlement-node's, byte for byte) through views-bridge.js.
   Global: window.STORY.payment. */
(function () {
  var S = window.STORY = window.STORY || {};
  var INT = 'International ledger', EUROSYS = 'Shared ledger testnet', SGDT = 'SGD testnet';
  var STAR = 'Status, Transaction, Asset, Reporting';
  var LEGEND = ['Takes part in the evaluation', 'Not part of these runs', 'Request and data shared', 'Attestation and proofs returned'];
  // the design pass of 2026-11 (PC-pc prompt 20, gate D1), after the corridor: Administrative Control and the legend strip
  // share the last row, under the actors; the band and the panel take the column the legend left, x 40 to 1740 (the right
  // column holds the delivery and the payee's coin, the payer's coin sits on its left side, clear of the panel). 1A sets
  // the height: its two bridge lanes carry their label beside their one chip, the International lane its label above its
  // three chips. The actors' row at y 656, the last row at y 843 (the node's spaced line clears it); the window [37, 899]
  // fits the 888 px frame of a 1920 x 1080 screen with the platform's menu open
  var Y = 656;
  var LG = Y + 187;
  var LEGEND_AT = [560, LG], LEGEND_W = 1320;
  // the film's five beats (render 9, paragraph 8), lit as the run reaches them (run-view.js beatOf)
  var BAND = { x: 40, y: 40, w: 1700, h: 400, title: 'Evaluation', sub: 'the PC model, off chain, at the settlement node', idle: 'Waiting for a payment' };
  var BEATS = [
    { id: 'env', short: 'envelope' }, { id: 'idm', short: 'identity', tag: 'S' }, { id: 'pm', short: 'policy' },
    { id: 'cre', short: 'rules engine', tag: 'S T' }, { id: 'att', short: 'attestation' },
  ];
  // one row of actors, the same in both views and both cases. Blue only for what runs checks: in 1A and in 1B the verdict
  // is the settlement node's (the service's transfer and stablecoin evaluation, production branch: the node client's
  // evaluation call, one result per check code over the participants the node returns, each with its BIC). The FIs and
  // the FX dealer run no check of these runs: grey. The payer and the payee are FIs: drawn as an FI, as on the corridor and
  // the repo map (prompt 20, D0)
  var actors = function (fxSub) {
    return [
      { id: 'payer', kind: 'fi', x: 130, y: Y, name: 'French FI', sub: 'payer', coin: [-64, -20, 'EUR'] },
      { id: 'node', kind: 'node', x: 700, y: Y, name: 'settlement node', sub: 'Compliance Rules Engine', who: 'checks signed per FI' },
      { id: 'fxd', kind: 'system', x: 1230, y: Y, name: 'FX dealer', sub: fxSub },
      { id: 'payee', kind: 'fi', x: 1770, y: Y, name: 'Singapore FI', sub: 'payee', coin: [52, -62, 'SGD'] },
      // the wrappers' controls (contracts/PolicyWrapper.sol restrict, freeze, pause, COMPLIANCE_ROLE): no run uses
      // them; in the last row, left of the legend, as on the corridor
      { id: 'admin', kind: 'node', part: false, x: 100, y: LG, labelAt: 'right', name: 'Administrative Control', sub: 'restrict, freeze, pause', tag: 'A' },
    ];
  };
  var common = function (att) {
    return [
      { id: 'env', from: 'payer', to: 'node', off: -13, label: 'Transaction Envelope' },
      { id: 'att', from: 'node', to: 'payer', off: -13, style: 'dotted', label: att, labelSide: 'below' },
    ];
  };
  // the zones that mirror an actor or a beat's dot: around the payer (its number up right, its coin up left), around the
  // node, on the band's « rules engine » and « attestation » dots (the dot of beat i at x B.x + 22 + (B.w - 44) / 5 * (i +
  // 0.5), y B.y + B.h - 99 when a step carries a tag, ledger-views.js bandSvg), each box over the dot, its label and its tag,
  // the number up left of the dot, clear of the dot and of the label
  var dot = function (i) { return [Math.round(BAND.x + 22 + (BAND.w - 44) / 5 * (i + 0.5)), BAND.y + BAND.h - 99]; };
  var CRE = dot(3), ATT = dot(4);
  var ZONE = {
    payer: [28, Y - 104, 200, 232], payerNum: [194, Y - 66], payerTx: [44, Y + 136],
    node: [590, Y - 84, 220, 262], nodeNum: [604, Y - 70], nodeTx: [604, Y + 150],
    cre: [CRE[0] - 96, CRE[1] - 34, 192, 130], creNum: [CRE[0] - 50, CRE[1] - 18], creTx: [CRE[0] - 60, CRE[1] + 106],
    att: [ATT[0] - 96, ATT[1] - 34, 192, 130], attNum: [ATT[0] - 50, ATT[1] - 18], attTx: [ATT[0] - 60, ATT[1] + 106],
  };

  // ---------- case 1A: tokenised deposit, settled in cash tokens ----------
  // the node settles (the service's transfer settlement, production branch: the node's settle call): the EUR vault
  // deposit on the Shared ledger testnet, the SGD vault deposit on the SGD testnet by the FX dealer, then the four legs in
  // one transaction through the UC2a orchestrator, each wrapper verifying its proof (one PolicyRunComplete per wrapper,
  // run.test.mjs proofsOf on the recorded settlement); the lanes in that order
  var WRAPS_1A = ['DT-EUR', 'CB-EUR', 'CB-SGD', 'DT-SGD'];
  var A = {
    id: '1a', label: '1A, tokenised deposit', viewTitle: 'Case 1A: tokenised deposit, settled in cash tokens',
    book: 'payment-1a', mock: 'opsPay', console: { path: 'transfer', name: 'the PC console, transfer' },
    chains: 'the International ledger, the Shared ledger testnet and the SGD testnet, testnets',
    pre: {
      band: BAND, steps: BEATS, actors: actors('on-chain provider'), arrows: common('Compliance Attestation'),
      legendWords: LEGEND, star: STAR, legendAt: LEGEND_AT, legendW: LEGEND_W,
    },
    settle: {
      // three lanes under the title: each bridge lane's label beside its one chip, on the row of the chip's name; the
      // International lane's label above its three chips, which share the height the wrappers' chip needs for its text, its
      // seals and its tag under them, clear of the seals' codes (248); the orchestrator wide enough for its link
      panel: {
        x: 40, y: 40, w: 1700, h: 529, title: 'Policy Wrapper', subAt: 226, sub: 'opened: the contracts on chain, live',
        lanes: [
          { label: EUROSYS, y: 129, chips: [
            { id: 'eurv', x: 450, y: 94, w: 1270, h: 80, name: 'EUR vault, gated bridge', call: 'deposit: CBDC-EUR of the French FI locked, minted on the International ledger' },
          ] },
          { label: SGDT, y: 227, chips: [
            { id: 'sgdv', x: 450, y: 192, w: 1270, h: 80, name: 'SGD vault, gated bridge', call: 'deposit: wSGD of the FX dealer locked, minted on the International ledger' },
          ] },
          { label: INT, y: 285, chips: [
            { id: 'wraps', x: 60, y: 305, w: 660, h: 248, name: 'Policy Wrappers', call: 'verify proof, transfer', note: 'wDT-EUR, wCBDC-EUR, wCBDC-SGD, wDT-SGD', seals: WRAPS_1A, tag: 'A' },
            { id: 'fx', x: 740, y: 305, w: 510, h: 248, name: 'FX dealer', call: 'on-chain provider', note: 'EUR to SGD' },
            { id: 'orch', x: 1270, y: 305, w: 450, h: 248, name: 'UC2a orchestrator', call: 'settleTDClearing', note: 'four legs, one transaction' },
          ] },
        ],
      },
      actors: actors('on-chain provider'),
      arrows: common('Compliance Attestation').concat([
        { id: 'instr', from: [700, Y - 64], to: [700, 559], style: 'dotted', label: 'Settlement instruction + attestation', labelAt: [940, 592, 0], blueLabel: true },
        { id: 'fxleg', from: [1230, 559], to: [1230, Y - 58], style: 'dotted' },
        { id: 'deliver', path: 'M1726 430 H1770 V' + (Y - 60), from: [0, 0], to: [0, 0], style: 'dotted', label: 'SGD delivered', labelAt: [1612, Y - 30, 0], blueLabel: true },
      ]),
      legendWords: LEGEND, star: STAR, legendAt: LEGEND_AT, legendW: LEGEND_W,
    },
    flow: { evaluate: ['env', 'att'], enforce: ['instr', 'fxleg', 'deliver'] },
    chipsOf: { orch: ['wraps', 'fx', 'orch'], eurv: ['eurv'], sgdv: ['sgdv'] },
    wrapperOf: { 'wDT-EUR': 'wraps', 'wCBDC-EUR': 'wraps', 'wCBDC-SGD': 'wraps', 'wDT-SGD': 'wraps' },
    sealOf: { 'wDT-EUR': 'DT-EUR', 'wCBDC-EUR': 'CB-EUR', 'wCBDC-SGD': 'CB-SGD', 'wDT-SGD': 'DT-SGD' },
    sealsOf: { orch: WRAPS_1A },
    // a reverted settlement: nothing is delivered
    past: { orch: { arrows: ['deliver'] } },
    // where each transaction's link lands (stage pixels), on its chip: a bridge's at its top right, beside the name; the
    // settlement's under the orchestrator's lines, right-aligned (the link and its receipt mark take about 370)
    slots: { eurv: [1664, 95, 'end'], sgdv: [1664, 193, 'end'], orch: [1704, 426, 'end'] },
    chipOf: function (t) {
      if (/^EUR bridge/.test(t.label)) return 'eurv';
      if (/^SGD bridge|^unwrap/.test(t.label)) return 'sgdv';
      return 'orch';
    },
    zones: [
      { id: 'initiate', op: 'transfer:initiate', step: 'evaluate', title: 'The French FI instructs', what: 'Construction: the instruction becomes a Transaction Envelope with the party details of the two FIs; the off-ledger data is hashed, the hash will go on chain.',
        offchain: 'no transaction at this step: the envelope is built off chain', box: ZONE.payer, num: ZONE.payerNum, tx: ZONE.payerTx },
      { id: 'evaluate', op: 'transfer:evaluate', step: 'evaluate', title: 'The checks run', what: 'Evaluation: the node checks customer due diligence, sanctions, the transaction threshold and the Travel Rule, signs each result; one Compliance Attestation.',
        offchain: 'no transaction at this step: the checks run at the node', box: ZONE.node, num: ZONE.nodeNum, tx: ZONE.nodeTx },
      { id: 'refused', op: 'transfer:refused', step: 'evaluate', twin: true, title: 'Above the threshold', what: 'The same envelope above the transaction threshold: the attestation is REJECT, nothing reaches the Policy Wrapper, nothing goes on chain.',
        offchain: 'refused at evaluation: nothing presented to the Policy Wrapper, nothing on chain', box: ZONE.cre, num: ZONE.creNum, tx: ZONE.creTx },
      { id: 'settle', op: 'transfer:settle', step: 'enforce', title: 'The legs settle under policy', what: 'Enforcement: euro locked on the Shared ledger testnet, Singapore dollars on the SGD testnet; four legs in one transaction, each Policy Wrapper verifying its proof on chain.',
        box: [40, 40, 1700, 529], num: [1712, 60], tx: [1704, 426] },
    ],
    cards: [{ op: 'transfer', title: 'The whole flow', what: 'Construction, evaluation, then enforcement, in one run (two to four minutes: the bridges).' }],
    balances: [INT, EUROSYS, SGDT],
  };

  // ---------- case 1B: stablecoins, on the International ledger ----------
  // each leg presented by its sender under its own key, what is short wrapped first (server/src/stablecoin.ts settle):
  // leg 1 by the French FI to the FX dealer, leg 2 by the FX dealer to the Singapore FI; one attestation per leg
  // (scenarios.ts M3 « 2 attestations »), each transcribing the node's verdict
  var B = {
    id: '1b', label: '1B, stablecoins', viewTitle: 'Case 1B: stablecoins, on the public network',
    book: 'payment-1b', mock: 'opsPay', console: { path: 'stablecoin', name: 'the PC console, stablecoin transfer' },
    chains: 'the International ledger, testnet',
    pre: {
      band: BAND, steps: BEATS, actors: actors('intermediary'), arrows: common('Compliance Attestation, one per leg'),
      legendWords: LEGEND, star: STAR, legendAt: LEGEND_AT, legendW: LEGEND_W,
    },
    settle: {
      // one lane in 1A's frame, so the panel stays put from case to case and the legs' arrows keep their length; the two
      // wrappers meet over the FX dealer, their legs' links under their lines (the chips cover two thirds of the panel)
      panel: {
        x: 40, y: 40, w: 1700, h: 529, title: 'Policy Wrapper', subAt: 226, sub: 'opened: the contracts on chain, live',
        lanes: [
          { label: INT, y: 112, chips: [
            { id: 'weurx', x: 60, y: 132, w: 1146, h: 421, name: 'wEURX', call: 'wrap, verify proof, transfer', note: 'leg 1: the French FI to the FX dealer', tag: 'A' },
            { id: 'wsgdx', x: 1226, y: 132, w: 494, h: 421, name: 'wSGDX', call: 'wrap, verify proof, transfer', note: 'leg 2: to the Singapore FI', tag: 'A' },
          ] },
        ],
      },
      actors: actors('intermediary'),
      arrows: common('Compliance Attestation, one per leg').concat([
        // the payer's leg goes up into its wrapper, right of its coin; the legs' labels between the panel and the row
        { id: 'instr', path: 'M130 ' + (Y - 58) + ' V559', from: [0, 0], to: [0, 0], style: 'dotted', label: 'leg 1 + attestation', labelAt: [264, 589, 0], blueLabel: true },
        { id: 'leg1', path: 'M1196 559 V' + (Y - 60), from: [0, 0], to: [0, 0], style: 'dotted', label: 'wEURX to the FX dealer', labelAt: [1022, 589, 0], blueLabel: true },
        { id: 'leg2', path: 'M1256 ' + (Y - 60) + ' V559', from: [0, 0], to: [0, 0], style: 'dotted', label: 'leg 2 + attestation', labelAt: [1394, 589, 0], blueLabel: true },
        { id: 'deliver', path: 'M1726 342 H1770 V' + (Y - 60), from: [0, 0], to: [0, 0], style: 'dotted', label: 'wSGDX delivered', labelAt: [1602, Y - 30, 0], blueLabel: true },
      ]),
      legendWords: LEGEND, star: STAR, legendAt: LEGEND_AT, legendW: LEGEND_W,
    },
    flow: { evaluate: ['env', 'att'], enforce: ['instr', 'leg1', 'leg2', 'deliver'] },
    chipsOf: { weurx: ['weurx'], wsgdx: ['wsgdx'] },
    wrapperOf: { wEURX: 'weurx', wSGDX: 'wsgdx' },
    // past a refusal on leg 1 nothing moves on leg 2
    past: { weurx: { chips: ['wsgdx'], arrows: ['leg1', 'leg2', 'deliver'] }, wsgdx: { arrows: ['deliver'] } },
    slots: { weurx: [76, 256], wsgdx: [1238, 256] },
    chipOf: function (t) { return /EURX|^leg 1/.test(t.label) ? 'weurx' : 'wsgdx'; },
    zones: [
      { id: 'initiate', op: 'stablecoin:initiate', step: 'evaluate', title: 'The French FI instructs', what: 'Construction: an envelope and the party details of the originator, the FX dealer as intermediary and the beneficiary.',
        offchain: 'no transaction at this step: the envelope is built off chain', box: ZONE.payer, num: ZONE.payerNum, tx: ZONE.payerTx },
      { id: 'evaluate', op: 'stablecoin:evaluate', step: 'evaluate', title: 'The checks run, per leg', what: 'Evaluation: three checks on each leg, one Compliance Attestation per leg.',
        offchain: 'no transaction at this step: the checks run at the node', box: ZONE.node, num: ZONE.nodeNum, tx: ZONE.nodeTx },
      { id: 'refused', op: 'stablecoin:refused', step: 'evaluate', twin: true, title: 'Above the threshold', what: 'The same envelope above the transaction threshold: REJECT at evaluation, nothing reaches the Policy Wrappers.',
        offchain: 'refused at evaluation: nothing presented to the Policy Wrappers, nothing on chain', box: ZONE.cre, num: ZONE.creNum, tx: ZONE.creTx },
      { id: 'review', op: 'stablecoin:review', step: 'evaluate', replay: false, title: 'A manual review', what: 'Above the review threshold and under the cap: the automatic chain stops and hands over to a compliance officer; nothing goes on chain.',
        offchain: 'handed to a compliance officer: nothing presented on chain', box: ZONE.att, num: ZONE.attNum, tx: ZONE.attTx },
      { id: 'settle', op: 'stablecoin:settle', step: 'enforce', title: 'Each leg under policy', what: 'Enforcement: what is short is wrapped, then each leg moves under policy, its Policy Wrapper verifying its proof on chain.',
        box: [40, 40, 1700, 529], num: [1712, 60], tx: [76, 256] },
    ],
    cards: [{ op: 'stablecoin', title: 'The whole flow', what: 'Construction, evaluation per leg, then enforcement, in one run.' }],
    balances: [INT],
  };

  // the ledger view of 1A (aiko-academy docs/agentic-demo, step C of NEXT-pc-other-cases.md, 2026-11-23): three ledgers,
  // one lane each, in the pilot's grammar. The two bridge lanes side by side on top (the EUR vault deposit on the
  // Shared ledger testnet, the SGD vault deposit on the SGD testnet), each linked down to what it mints on the
  // International ledger, where the four legs settle in one transaction; the node's four checks seal the wrappers. Two
  // launch points: the whole payment, the refusal above the threshold.
  var NODE_CHECKS = ['Customer due diligence', 'Sanctions screening', 'Transaction threshold', 'Travel Rule packet'];
  A.ledgerTitle = 'Cross-border payment, tokenised deposit';
  A.ledger = {
    viewBox: [1000, 630], actorY: 450, useCase: 'pc.payment.1a',
    lanes: [
      { x: 16, y: 16, w: 476, h: 142, title: EUROSYS },
      { x: 508, y: 16, w: 476, h: 142, title: SGDT },
      { x: 16, y: 170, w: 968, h: 190, title: INT },
    ],
    chips: {
      eurv: { kind: 'contract', lane: 0, x: 36, y: 60, w: 436, h: 86, name: 'EUR vault, gated bridge' },
      sgdv: { kind: 'contract', lane: 1, x: 528, y: 60, w: 436, h: 86, name: 'SGD vault, gated bridge' },
      wraps: { kind: 'wrapper', lane: 2, x: 36, y: 216, w: 440, h: 132, name: 'Policy Wrappers', sub: 'four legs, one transaction', seals: NODE_CHECKS, countX: 136 },
      orch: { kind: 'contract', lane: 2, x: 500, y: 216, w: 464, h: 132, name: 'UC2a orchestrator', sub: 'settleTDClearing' },
    },
    links: [{ d: 'M254 146 V212', when: 'eurv', dash: '2 8' }, { d: 'M746 146 V212', when: 'sgdv', dash: '2 8' }],
    legs: [{ actor: 'fr', to: 356 }, { actor: 'fxd', to: 356 }, { actor: 'sg', to: 356 }],
    actors: [
      { id: 'fr', x: 130, kind: 'fi', badge: 'Agent', name: 'French FI', role: 'payer' },
      { id: 'node', x: 340, kind: 'node', name: 'settlement node', role: 'checks' },
      { id: 'fxd', x: 600, kind: 'fi', name: 'FX dealer', role: 'on-chain provider' },
      { id: 'sg', x: 880, kind: 'fi', name: 'Singapore FI', role: 'payee' },
    ],
    pins: [
      { n: 1, op: 'card-transfer', name: 'Pay', at: [380, 202] },
      { n: 2, op: 'refused', name: 'Above the threshold', at: [172, 394] },
    ],
    beats: ['Envelope', 'Identity', 'Policy', 'Rules engine', 'Attestation'],
    evalLinks: [{ d: 'M170 440 H294', dash: 'none' }, { d: 'M294 460 H170' }],
    runAll: ['card-transfer'],
    state: {
      ops: ['card-transfer', 'refused'], chips: { eurv: 1, sgdv: 1, wraps: 1, orch: 1 },
      wrapperOf: { 'wDT-EUR': 'wraps', 'wCBDC-EUR': 'wraps', 'wCBDC-SGD': 'wraps', 'wDT-SGD': 'wraps' },
      route: function (t) { var l = String(t.label || ''); return /^EUR bridge/i.test(l) ? 'eurv' : /^SGD bridge|^unwrap|release/i.test(l) ? 'sgdv' : 'orch'; },
      refusalOp: 'refused', attestationsFrom: ['card-transfer'],
    },
  };

  // the ledger view of 1B (aiko-academy docs/agentic-demo, step C of NEXT-pc-other-cases.md, 2026-11-23): drawn by
  // LDV.ledger when the platform frames the map beside the treasury agent's column (?layout=agent), in the pilot's grammar
  // (scene-repo.js V2D.ledger); every other layout keeps the ledger view's two views above. One lane, the two wrappers meeting over
  // the FX dealer; the payer carries the agent. Three launch points: the whole payment, the refusal above the threshold,
  // the review that hands over to a compliance officer.
  var LEG_CHECKS = ['Customer due diligence', 'Sanctions screening', 'Transaction threshold'];
  B.ledgerTitle = 'Cross-border payment, stablecoins';
  B.ledger = {
    viewBox: [1000, 600], actorY: 420, useCase: 'pc.payment.1b',
    lane: { x: 16, y: 16, w: 968, h: 324, title: INT },
    chips: {
      weurx: { kind: 'wrapper', x: 36, y: 72, w: 470, h: 150, name: 'wEURX', sub: 'Policy Wrapper', seals: LEG_CHECKS },
      wsgdx: { kind: 'wrapper', x: 530, y: 72, w: 434, h: 150, name: 'wSGDX', sub: 'Policy Wrapper', seals: LEG_CHECKS },
    },
    links: [{ d: 'M506 147 H522', when: 'wsgdx' }],
    legs: [{ actor: 'fr', to: 230 }, { actor: 'fxd', d: 'M506 380 V230' }, { actor: 'fxd', d: 'M534 380 V230' }, { actor: 'sg', to: 230 }],
    actors: [
      { id: 'fr', x: 130, kind: 'fi', badge: 'Agent', name: 'French FI', role: 'payer' },
      { id: 'node', x: 320, kind: 'node', name: 'settlement node', role: 'checks' },
      { id: 'fxd', x: 520, kind: 'fi', name: 'FX dealer', role: 'intermediary' },
      { id: 'sg', x: 880, kind: 'fi', name: 'Singapore FI', role: 'payee' },
    ],
    pins: [
      { n: 1, op: 'card-stablecoin', name: 'Pay', at: [380, 50] },
      { n: 2, op: 'refused', name: 'Above the threshold', at: [172, 296] },
      { n: 3, op: 'review', name: 'Review', at: [600, 296] },
    ],
    beats: ['Envelope', 'Identity', 'Policy', 'Rules engine', 'Attestation'],
    evalLinks: [{ d: 'M170 410 H274', dash: 'none' }, { d: 'M274 430 H170' }],
    runAll: ['card-stablecoin'],
    state: {
      ops: ['card-stablecoin', 'refused', 'review'], chips: { weurx: 1, wsgdx: 1 }, wrapperOf: { wEURX: 'weurx', wSGDX: 'wsgdx' },
      route: function (t) { return /sgdx|leg ?2/i.test(String(t.label || '')) ? 'wsgdx' : 'weurx'; },
      refusalOp: 'refused', attestationsFrom: ['card-stablecoin'],
    },
  };

  S.payment = {
    title: 'Cross-border payment', subtitle: 'with Chainlink and vLEI, France to Singapore, cases 1A and 1B',
    view: [37, LG + 56], recorded: '26 October 2026', variants: [A, B],
  };
})();
