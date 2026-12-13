/* The cross-border, cross-currency, cross-chain payment of the PC FX corridor, in the grammar of the ledger view's settlement views
   (owner, 2026-11-13: « s'inspirer des schémas d'the ledger view sur settlement »; docs/DESIGN-pc-live-after-render-9.md). The header and
   the Evaluation band speak the film AUT projects on 19/11, V10 « Cross-chain programmable compliance demonstration »
   (motion-design programmable-compliance-with-partners-and-layerzero, SCRIPT.md « V10 subtitles »; owner, G1 and G2 of
   2026-11-14, design section 6; V10 words from 2026-11-15); the chips and arrows keep render 9's words (G1). Two views: Evaluation (off chain, at each
   FI: the Transaction Envelope, each FI checks the other's vLEI, the verification service's attestation, one per party, the
   sanctions proof per party) and Enforcement (the Policy Wrapper opened on the two jurisdictional ledgers; LayerZero carries the
   compliance passport). Ledgers by role, never a chain name. The zones run the
   runner's modes through the service (lz:<mode>, server/src/lz-pass.ts). Drawn by ledger-views.js (settlement-node's, byte for
   byte) through views-bridge.js. Global: window.STORY.corridor. */
(function () {
// public testnet addresses of the recorded book, read on 2026-11-12
var ADDR = {
  deliveryTo: '0x85711D76479fcB145Fa98de4322CA361b129BAe0',
  fr: '0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38',
  lock: '0x6ad8F75cfef4BA21499106acE487c3273902eD91',
  poolEurxSgdx: '0x224a6c394d6B5307964E18E6A43Bb3b7984fe9AD',
  poolEurxUsdx: '0x179F7c1d4B351303f487A86340B0911ACd41A0c3',
  poolUsdxSgdx: '0x3D7C07FA75E7FdD5d9b019Ad45102e0f11B5D9d9',
  reserve: '0xbC2060BE78E637E16cD09a856dF2eE2534A59a80',
  sg: '0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde',
};
var TOK = {
  eurx: '0x9731d7b334612e71cf79d3bd37b5e94499cba818',
  eurxArrival: '0x939731bADd5c55070f563CD0a5293e835586C91F',
  sgdx: '0x48660bd73791264d1ced1b3451e313a85d58c15b',
  usdx: '0xb8d6E96387e099f91CD972d9fDEb16F804A45ac0',
  weurx: '0x738DE4A03a18891e07Ff001323cA4d150d4B2C84',
  wsgdx: '0xd8b0f8795141a0B2736BeF452726A39d55638f40',
};
  var S = window.STORY = window.STORY || {};
  var EUR = 'EUR jurisdictional ledger', SGD = 'SGD jurisdictional ledger';
  var STAR = 'Status, Transaction, Asset, Reporting';
  var LEGEND = ['Takes part in the evaluation', 'Not part of these runs', 'Request and data shared', 'Attestation and proofs returned'];
  // the film's four beats, in its order (G1 of 2026-11-14; render 10 names no rules engine; V10's words of 2026-11-15): the
  // Transaction Envelope; each FI checks who is on the other side (02b); a verification service that both ledgers recognise
  // signs one attestation per party, accepted once within one hour (02e); the paying FI attaches one sanctions proof per
  // party, « the institution screens, and the ledger checks the proof » (03, 04). Lit as the
  // run reaches them (run-view.js beatOf with this variant's beats); STAR letters: Status for who takes part, Transaction
  // for what a payment must meet
  // the design pass of 2026-11 (prompt 20, D0 and D1): the two notes sit in the band they describe; the Policy Wrapper's chips
  // cover two thirds of it, the LayerZero label on the row of the SGD lane's name; Administrative Control and the legend strip
  // share the last row; the map fits the 888 px frame of a 1920 x 1080 screen with the platform's menu open
  var Y = 700;
  var BAND = { x: 380, y: 100, w: 1360, h: 300, title: 'Evaluation', sub: 'off chain, at each FI', idle: 'Waiting for a payment' };
  var BEATS = [
    { id: 'env', short: 'envelope' }, { id: 'idm', short: 'vLEI', tag: 'S' }, { id: 'att', short: 'attestation', tag: 'S' },
    { id: 'san', short: 'sanctions proof', tag: 'T' },
  ];
  var BEAT_WORDS = {
    env: 'Transaction Envelope: minimal details of the parties',
    idm: 'Each FI checks who is on the other side: its vLEI',
    att: 'A verification service signs one attestation per party',
    san: 'The institution screens: one sanctions proof per party',
  };
  var actors = function () {
    return [
      // the payer and the payee are FIs: drawn as an FI, as on the repo map (prompt 20, D0)
      { id: 'payer', kind: 'fi', x: 130, y: Y, name: 'French FI', sub: 'payer', coin: [52, -62, 'EUR'] },
      { id: 'fr', kind: 'node', x: 720, y: Y, name: 'French FI', sub: 'PC compliance', who: 'EUR jurisdiction' },
      { id: 'sg', kind: 'node', x: 1360, y: Y, name: 'Singapore FI', sub: 'PC compliance', who: 'SGD jurisdiction' },
      { id: 'payee', kind: 'fi', x: 1770, y: Y, name: 'Singapore FI', sub: 'payee', coin: [52, -62, 'SGD'] },
      // the wrappers' controls (contracts/PolicyWrapper.sol restrict, freeze, pause, COMPLIANCE_ROLE): no pass uses them
      { id: 'admin', kind: 'node', part: false, x: 100, y: Y + 190, labelAt: 'right', name: 'Administrative Control', sub: 'restrict, freeze, pause', tag: 'A' },
    ];
  };
  var common = [
    { id: 'env', from: 'payer', to: 'fr', off: -13, label: 'Transaction Envelope' },
    { id: 'att', from: 'fr', to: 'payer', off: -13, style: 'dotted', label: 'vLEI attestation, bound to this payment', labelSide: 'below' },
    { id: 'vfr', from: 'fr', to: 'sg', off: -13, label: 'vLEI of the French FI' },
    { id: 'vsg', from: 'sg', to: 'fr', off: -13, label: 'vLEI of the Singapore FI', labelSide: 'below' },
  ];

  var LZ = {
    id: 'lz', label: 'FX corridor, EURX to SGDX',
    after: 'after the film « Cross-chain programmable compliance demonstration »',
    beats: ['env', 'idm', 'att', 'san'], beatAt: { envelope: 'env', identity: 'idm', attest: 'att', rules: 'san' }, beatWords: BEAT_WORDS,
    beatDone: 'The ledger checks the proofs: the Policy Wrapper enforces them',
    book: 'corridor', mock: 'opsLz',
    chains: 'the EUR and SGD jurisdictional ledgers, public testnets',
    pre: {
      band: BAND, steps: BEATS, actors: actors(),
      arrows: common.concat([{ id: 'bb', from: 'payee', to: 'sg', grey: true, style: 'dashed' }]),
      // V9c 02 and 04 (G1 of 2026-11-14)
      notes: [
        { x: 1060, y: 230, anchor: 'middle', text: 'Each institution checks its own side: the data stays with it, only the proof is shared.' },
        { x: 1060, y: 266, anchor: 'middle', text: 'The institution screens, and the ledger checks the proof.' },
      ],
      legendWords: LEGEND, star: STAR, legendAt: [560, Y + 190], legendW: 1320,
    },
    settle: {
      panel: {
        x: 380, y: 70, w: 1360, h: 562, title: 'Policy Wrapper', sub: 'opened: the contracts on chain, live',
        lanes: [
          { label: EUR, y: 140, chips: [
            { id: 'wsrc', x: 400, y: 160, w: 620, h: 196, name: 'wEURX', call: 'verify proof, wrapped transfer', note: 'the payer’s proofs against its own rules', tag: 'A' },
            { id: 'send', x: 1040, y: 160, w: 680, h: 196, name: 'LayerZero adapter', call: 'gated send', note: 'EURX locked' },
          ] },
          { label: SGD, y: 400, chips: [
            { id: 'arr', x: 400, y: 420, w: 620, h: 196, name: 'Arrival composer', call: 'lzCompose', note: 'changed at the liquidity providers’ pools' },
            { id: 'wdst', x: 1040, y: 420, w: 680, h: 196, name: 'wSGDX', call: 'verify proof, delivery', note: 'the passport’s proofs against its own rules', tag: 'A' },
          ] },
        ],
      },
      actors: actors(),
      arrows: common.concat([
        { id: 'instr', path: 'M130 642 V230 H394', from: [0, 0], to: [0, 0], style: 'dotted', label: 'Wrapped transfer + attestation', labelAt: [98, 436, -90], blueLabel: true },
        // render 9, paragraph 11 (owner's gate of 13/11): the token's proofs move with it; measured in the runner
        // (examples/corridor-fx/live-pass.mjs 616 to 625): the arrival attestation in the LayerZero message carries the
        // beneficiary's sanctions proof and the vLEI proof
        { id: 'lz', path: 'M1390 356 V374 H830 V414', from: [0, 0], to: [0, 0], style: 'dotted', label: 'LayerZero: compliance passport, sanctions proof and vLEI', labelAt: [1232, 396, 0], blueLabel: true },
        { id: 'deliver', path: 'M1720 518 H1770 V642', from: [0, 0], to: [0, 0], style: 'dotted', label: 'SGDX delivered', labelAt: [1600, 654, 0], blueLabel: true },
      ]),
      legendWords: LEGEND, star: STAR, legendAt: [560, Y + 190], legendW: 1320,
    },
    // what a run lights (run-view.js viewLight): the arrows of each phase, the chips a transaction lands on, what stays grey
    flow: { evaluate: ['env', 'vfr', 'vsg', 'att'], enforce: ['instr', 'lz', 'deliver'] },
    chipsOf: { src: ['wsrc', 'send'], gate: ['wsrc'], dst: ['arr', 'wdst'] },
    wrapperOf: { wEURX: 'wsrc', wSGDX: 'wdst' },
    // past a refusal nothing moves: the rest of the path stays grey (owner, G1 of 2026-11-13)
    past: { gate: { chips: ['send', 'arr', 'wdst'], arrows: ['lz', 'deliver'] } },
    // where each transaction's link lands (stage pixels), under its chip
    slots: { src: [416, 300], gate: [416, 300], dst: [1056, 556] },
    chipOf: function (t) {
      if (/^refusal$/.test(t.label)) return 'gate';
      if (/^(wrap|gated send and lock)$/.test(t.label)) return 'src';
      return 'dst';
    },
    zones: [
      { id: 'pass', op: 'lz:compliant', step: 'evaluate', title: 'The French FI pays',
        what: 'Each FI checks the other’s test vLEI and returns its attestation; the source Policy Wrapper locks the EURX, LayerZero carries the compliance passport, and the arrival Policy Wrapper checks it against its own rules and delivers SGDX.',
        box: [60, 608, 770, 230], num: [76, 620], tx: [220, 772] },
      { id: 'listed', op: 'lz:refusal-sanctions', step: 'enforce', twin: true, title: 'A listed party, then a borrowed proof',
        what: 'A party on the demo sanctions list gets no proof. A proof made for another party is then presented: the source Policy Wrapper refuses it. Nothing is locked.',
        box: [400, 160, 620, 196], num: [990, 180], tx: [416, 300] },
      { id: 'revoked', op: 'lz:refusal-vlei', step: 'evaluate', twin: true, title: 'A revoked credential',
        what: 'A former officer of the French FI presents its revoked test credential: the Singapore FI signs no attestation, and nothing is sent.',
        offchain: 'refused before any transaction: no attestation signed, nothing sent', box: [1250, 620, 230, 250], num: [1262, 632], tx: [1262, 470] },
    ],
    // the agent's own pass (lz:agent, G-PC-8): started by the platform's payment agent after a human Approve, never from a
    // pin; a card of the agentic layout only (run.js keeps agentOnly cards out of every other layout)
    cards: [{ op: 'lz:agent', agentOnly: true, title: 'The agent pays', what: 'The French FI’s payment agent pays 1,000 EURX under its vLEI mandate, after a human Approve.' }],
    // render 9 names five refusals (paragraph 12; FACTS R11, F31); three run from the MacBook only, their records kept in the
    // repository (examples/corridor-fx/live-result-*.json): one card, no live run (owner, Q4 of 2026-11-13)
    alsoRefused: {
      title: 'Also refused, in recorded passes',
      what: 'The other refusals the film names, played from the the authority’s test host; not run from this page.',
      rows: [
        { what: 'A party without a credential: refused at the source, no funds moved', when: '20 October 2026', tx: { hash: '0x5a96c56f93ff8c299c98689a2b03ca9441fb6f96ddb2ab6a8bd6d69ec69805a5', chainId: 11155111 }, file: 'live-result-refusal.json' },
        { what: 'Someone else’s attestation: refused before any send, nothing sent', when: '22 October 2026', file: 'live-result-theft.json' },
        { what: 'A replay of a used payment: refused at the source, no funds moved', when: '18 October 2026', tx: { hash: '0x901c47fe62005ff5305b33df849f4c263fe7e02081898857952bbb1094d2e0e6', chainId: 11155111 }, file: 'live-result-replay.json' },
      ],
    },
    balances: [EUR, SGD],
    // the LayerZero delivery at arrival, found on chain by the page (run.js findDelivery, prompt 21): the reserve's EURX released
    // into the reception wrapper (test-layerzero/deployments-leg/fx-corridor.json: RECV_ADAPTER_EUR,
    // wEURX_reception_PolicyWrapper; EURX of the SGD ledger), within 1,200 blocks before the change and delivery (78 measured)
    lzDelivery: { chainId: 421614, token: TOK.eurxArrival, from: ADDR.reserve, to: ADDR.deliveryTo, window: 1200 },
    // the rows a replay names when the service's holder book does not answer (GET /api/demo/book?map=corridor): the tracer
    // test-layerzero/deployments-leg/fx-corridor.json, read on 2026-11-12 (parties.adresses, source.contracts,
    // destination.contracts), decimals read on chain the same day (18 for the six tokens)
    recordedBook: { rows: [
      { ledger: EUR, chainId: 11155111, holder: 'fr', role: 'French FI, payer', address: ADDR.fr, symbol: 'EURX', token: TOK.eurx, decimals: 18, raw: null, amount: null },
      { ledger: EUR, chainId: 11155111, holder: 'fr', role: 'French FI, payer', address: ADDR.fr, symbol: 'wEURX', token: TOK.weurx, decimals: 18, raw: null, amount: null },
      { ledger: EUR, chainId: 11155111, holder: 'lock', role: 'LayerZero adapter, the lock', address: ADDR.lock, symbol: 'EURX', token: TOK.eurx, decimals: 18, raw: null, amount: null },
      { ledger: SGD, chainId: 421614, holder: 'reserve', role: 'Arrival adapter, the reserve', address: ADDR.reserve, symbol: 'EURX', token: TOK.eurxArrival, decimals: 18, raw: null, amount: null },
      { ledger: SGD, chainId: 421614, holder: 'pool', role: 'EURX/SGDX pool', address: ADDR.poolEurxSgdx, symbol: 'EURX', token: TOK.eurxArrival, decimals: 18, raw: null, amount: null },
      { ledger: SGD, chainId: 421614, holder: 'pool', role: 'EURX/SGDX pool', address: ADDR.poolEurxSgdx, symbol: 'SGDX', token: TOK.sgdx, decimals: 18, raw: null, amount: null },
      { ledger: SGD, chainId: 421614, holder: 'eurusd', role: 'EURX/USDX pool', address: ADDR.poolEurxUsdx, symbol: 'EURX', token: TOK.eurxArrival, decimals: 18, raw: null, amount: null },
      { ledger: SGD, chainId: 421614, holder: 'eurusd', role: 'EURX/USDX pool', address: ADDR.poolEurxUsdx, symbol: 'USDX', token: TOK.usdx, decimals: 18, raw: null, amount: null },
      { ledger: SGD, chainId: 421614, holder: 'usdsgd', role: 'USDX/SGDX pool', address: ADDR.poolUsdxSgdx, symbol: 'USDX', token: TOK.usdx, decimals: 18, raw: null, amount: null },
      { ledger: SGD, chainId: 421614, holder: 'usdsgd', role: 'USDX/SGDX pool', address: ADDR.poolUsdxSgdx, symbol: 'SGDX', token: TOK.sgdx, decimals: 18, raw: null, amount: null },
      { ledger: SGD, chainId: 421614, holder: 'sg', role: 'Singapore FI, payee', address: ADDR.sg, symbol: 'wSGDX', token: TOK.wsgdx, decimals: 18, raw: null, amount: null },
      { ledger: SGD, chainId: 421614, holder: 'sg', role: 'Singapore FI, payee', address: ADDR.sg, symbol: 'SGDX', token: TOK.sgdx, decimals: 18, raw: null, amount: null },
    ] },
  };

  // the ledger view of the corridor (aiko-academy docs/agentic-demo, step 2 of NEXT-pc-other-cases.md, 2026-11-23): drawn by
  // LDV.ledger when the platform frames the map beside the payment agent's column (?layout=agent); every other layout keeps
  // the ledger view's two views above. Two lanes, the EUR and SGD jurisdictional ledgers: the source Policy Wrapper and the LayerZero
  // adapter that locks, the arrival composer that changes at the pools and the arrival Policy Wrapper that delivers. The
  // payer carries the agent; three launch points replay the recorded passes (the pass, the borrowed proof, the revoked
  // credential); the agent's own pass (lz:agent) lights the same chips when the platform follows it.
  var PROOFS = ['vLEI attestation', 'Sanctions proof', 'Envelope binding'];
  LZ.ledgerTitle = 'Cross-chain payment, LayerZero corridor';
  LZ.ledger = {
    viewBox: [1000, 660], actorY: 476, useCase: 'pc.corridor',
    // each ledger names the leg it carries beside its name (the maps refresh, 2026-11-27, the approved prototype)
    lanes: [{ x: 16, y: 16, w: 476, h: 352, title: EUR, leg: 'source' }, { x: 508, y: 16, w: 476, h: 352, title: SGD, leg: 'arrival' }],
    evalLane: { x: 16, y: 16, w: 968, h: 352 },
    chips: {
      weurx: { kind: 'wrapper', lane: 0, x: 36, y: 70, w: 436, h: 136, name: 'wEURX', sub: 'Policy Wrapper, source', seals: PROOFS },
      adapter: { kind: 'contract', lane: 0, x: 36, y: 218, w: 436, h: 136, name: 'LayerZero adapter', sub: 'gated send, EURX locked' },
      composer: { kind: 'contract', lane: 1, x: 528, y: 70, w: 436, h: 136, name: 'Arrival composer', sub: 'changed at the pools' },
      wsgdx: { kind: 'wrapper', lane: 1, x: 528, y: 218, w: 436, h: 136, name: 'wSGDX', sub: 'Policy Wrapper, arrival', seals: PROOFS },
    },
    // the LayerZero message, from the lock to the composer: the cross-ledger beam, one curve between the two ledgers
    links: [{ d: 'M472 286 C502 286 498 138 528 138', when: 'composer', beam: true }],
    legs: [{ actor: 'payer', to: 364 }, { actor: 'payee', to: 364 }],
    actors: [
      { id: 'payer', x: 130, kind: 'fi', badge: 'Agent', name: 'French FI', role: 'payer' },
      { id: 'vfr', x: 340, kind: 'node', name: 'PC compliance', role: 'EUR jurisdiction' },
      { id: 'vsg', x: 660, kind: 'node', name: 'PC compliance', role: 'SGD jurisdiction' },
      { id: 'payee', x: 880, kind: 'fi', name: 'Singapore FI', role: 'payee' },
    ],
    pins: [
      // apart enough that their labels, never under 16 px, stay clear of each other in a narrow frame (530 px)
      { n: 1, op: 'pass', name: 'Pay', at: [360, 108] },
      { n: 2, op: 'listed', name: 'A borrowed proof', at: [180, 394] },
      { n: 3, op: 'revoked', name: 'A revoked credential', at: [600, 394] },
    ],
    beats: ['Envelope', 'vLEI', 'Attestation', 'Sanctions proof'],
    // the revoked credential fails at the vLEI check: the verifier signs no attestation
    evalWords: { ok: 'Attestation', bad: 'vLEI check', unit: 'attestations', ko: 1 },
    // each FI checks the other's vLEI; a revoked credential is crossed on the way back (no attestation signed)
    evalLinks: [{ d: 'M170 466 H290', dash: 'none' }, { d: 'M290 486 H170' }, { d: 'M390 466 H610', dash: 'none' }, { d: 'M610 486 H390' }],
    evalCross: [500, 486],
    runAll: ['pass'],
    state: {
      ops: ['pass', 'listed', 'revoked', 'card-lz-agent'], chips: { weurx: 1, adapter: 1, composer: 1, wsgdx: 1 }, wrapperOf: { wEURX: 'weurx', wSGDX: 'wsgdx' },
      // the service's leg names (gated send and lock, change and delivery...) and the runner's (transfer-source, swap...)
      route: function (t) {
        var l = String(t.label || '').toLowerCase();
        if (/unwrap/.test(l)) return 'wsgdx';
        if (/^wrap$|refusal/.test(l)) return 'weurx';
        if (/send|lock|transfer-source/.test(l)) return 'adapter';
        return 'composer';
      },
      refusalOp: 'revoked', attestationsFrom: ['pass', 'card-lz-agent'],
      // the service says « both Policy Wrappers accept the attestations, one per party » (server/src/lz-pass.ts): two
      attestationsOn: { re: /accept the attestations, one per party/, n: 2 },
    },
  };

  S.corridor = {
    // the platform's heading (owner, G2 of 2026-11-14) in its neighbours' pattern, « PC » as the series, a short title
    // and a subtitle (owner, 14/11 08:10 Paris: « harmoniser avec les autres pages projets »); the film's own title in the
    // « after » line
    title: 'Cross-chain programmable compliance', subtitle: 'with LayerZero, GLEIF and the demo, France to Singapore, cross-currency',
    // render 9 (FACTS R07, R08; owner's gate of 13/11 06:50 UTC)
    credit: ['Reference implementation by the the authority', 'Test networks, demo sanctions list, test credentials'],
    view: [60, 955], recorded: '6 November 2026', variants: [LZ],
    // ledgers by role on the whole page (owner, 2026-11-11), the networks included
    foot: 'Test networks, demo tokens, a demo sanctions list and test vLEI credentials; each transaction opens on its explorer. LayerZero, the test networks and the supervisors whose marks appear neither run nor endorse this demo.',
  };
})();
