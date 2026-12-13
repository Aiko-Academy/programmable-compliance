/* The replay of the Les gardiennes map (?mock): no call to the service. The lines follow the service's own texts
   (server/src/scenarios.ts, operation()); the transactions are the records of recorded repos of pc.shared-ledger.eu,
   read on 2026-11-06 and cut into the zones' phases: 2D, GMRA-SGBK-FRBK-0003/0004 (1 November, the FUND film's live run,
   liquidated) and GMRA-SGBK-FRBK-0003/0006 (6 November, closed: the close); 2C, GMRA-SGBK-FRBK-0002/0010 (6 November,
   opened then closed live through this map at 21:15 to 21:17 UTC: the open and the close) and GMRA-SGBK-FRBK-0002/0008
   (1 November, liquidated: the price, anyone and the liquidation). Global: window.MOCK. */
window.MOCK = { recorded: '2026-11-01', ops: {
 "repo:open-d": {
  "lines": [
   [
    300,
    null,
    "repo:open-d · started",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    1200,
    true,
    "M5 · GMRA-SGBK-FRBK-0003/0004 · 867.30284905 wEURX against 10.0 wFUND",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    1500,
    true,
    "M6 · attestations PASS",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    300,
    null,
    "M7 · Enforcement, leg by leg",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    4000,
    true,
    "M7 · OPEN · LTV 93.50 %",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0xee385db5d8bb386a552f708bc72153386cda01d37d4fcd8df338176652ee688d",
    "chainId": 560048,
    "label": "lend leg"
   },
   {
    "hash": "0xb9974dab069fd4fac72e402782b84e37ffc886755bd7cd20b4445dbae238886e",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0x0754d2c258bcf9eec51d37e18b05a417958e52ec1593c4cc4da9fc6a89729399",
    "chainId": 560048,
    "label": "collateral leg"
   },
   {
    "hash": "0xc885218d82d3251f1e733736d780d7780b3533c5f9712d5faa613471cbe55e29",
    "chainId": 560048,
    "label": "signed price"
   },
   {
    "hash": "0x6f939de0313a4d9c8fcd11c2ed0ee0ce9307fabd7a5c2bdb4a0d99a2db9d29d8",
    "chainId": 560048,
    "label": "cash leg"
   }
  ]
 },
 "repo:price-down": {
  "lines": [
   [
    300,
    null,
    "repo:price-down · started",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    2500,
    true,
    "M9 · price signed 89.0493 EUR · LTV 97.39 % unhealthy",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0x5294b32dd84ce30506e36dbb87a1172ffe5b7adb88b8da0a69c96a6d4d86c796",
    "chainId": 560048,
    "label": "signed price"
   }
  ]
 },
 "repo:liquidate-unidentified": {
  "lines": [
   [
    300,
    null,
    "M9 · unidentified liquidator · attestation, then the cash leg at discount",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    3000,
    true,
    "M9 · unidentified liquidator: refused at evaluation, nothing submitted (Customer due diligence FAIL)",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ]
  ],
  "txs": []
 },
 "repo:liquidate": {
  "lines": [
   [
    300,
    null,
    "M9 · identified liquidator (Authorised FI) · attestation, then the cash leg at discount",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    5000,
    true,
    "M9 · LIQUIDATED · 9 legs",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0003/0004"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0x604781861dfd5cc38ca09692f61bafc2b15b272278b81eb9269b854b9f484a2f",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0x960c84c37b320c85efa639449ec8f08e536150a1db686cd48385cd18964ceabc",
    "chainId": 560048,
    "label": "approval"
   },
   {
    "hash": "0x3667a44bde439515d664315479420db6b6271b89b1c70797c610945b73aff947",
    "chainId": 560048,
    "label": "liquidation-cash leg"
   },
   {
    "hash": "0xac56c0df039a2d9c8c6996c1b48505cdde629d6bcec0e4f8042f874cd453691f",
    "chainId": 560048,
    "label": "repayment leg"
   },
   {
    "hash": "0x2c06c54dda09dd67c40d0a2aa599e2547e4c599ca68ac237ab4d925e8ce99c77",
    "chainId": 560048,
    "label": "collateral-return leg"
   }
  ]
 },
 "repo:close": {
  "lines": [
   [
    300,
    null,
    "M8 · re-evaluation at maturity, then close",
    {
     "id": "GMRA-SGBK-FRBK-0003/0006"
    }
   ],
   [
    4000,
    true,
    "M8 · CLOSED · 7 legs",
    {
     "id": "GMRA-SGBK-FRBK-0003/0006"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0003/0006"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0x57f256ba813cdba80d4cb3f7654cc2615560b126e07187c86176586825dac8e2",
    "chainId": 560048,
    "label": "signed price"
   },
   {
    "hash": "0x1e26d39724e37350e2d0ec9bffa0136851e98aee82f2610ea19377fa95bab20c",
    "chainId": 560048,
    "label": "approval"
   },
   {
    "hash": "0x4cdd8f3a3265035264dac84635f862aa4a21c86eea9dadefb348f07adf4981f6",
    "chainId": 560048,
    "label": "close-cash leg"
   },
   {
    "hash": "0x6fafc5839ce5ba6b6c89a5e9023d9bd898a85a156a11e94f2e09e9dab89af1db",
    "chainId": 560048,
    "label": "close-collateral leg"
   },
   {
    "hash": "0x12b1fae81f72f5c1198fa490459390ef5d0491cc6e459493d639ed2ec9b8020c",
    "chainId": 560048,
    "label": "market-authorization"
   },
   {
    "hash": "0x071f4462a6b095d1195d68fe51d4aadefdc74df4d562ebb536f5270b6f381ec6",
    "chainId": 560048,
    "label": "close-withdrawal leg"
   }
  ]
 }
}, ops2c: {
 "repo:open-c": {
  "lines": [
   [
    300,
    null,
    "repo:open-c · started",
    {
     "id": "GMRA-SGBK-FRBK-0002/0010"
    }
   ],
   [
    1200,
    true,
    "M5 · GMRA-SGBK-FRBK-0002/0010 · 8673.0284905 wtEUR-CB against 100.0 wFUND · 3 Party Packets · price 92.7597 EUR",
    {
     "id": "GMRA-SGBK-FRBK-0002/0010"
    }
   ],
   [
    1500,
    true,
    "M6 · 2 attestations PASS (collateral: CA-20261106-0554ad-collateral · cash: CA-20261106-0554ad-cash)",
    {
     "id": "GMRA-SGBK-FRBK-0002/0010"
    }
   ],
   [
    300,
    null,
    "M7 · Enforcement, leg by leg · wrap what is missing, then each leg under policy",
    {
     "id": "GMRA-SGBK-FRBK-0002/0010"
    }
   ],
   [
    4000,
    true,
    "M7 · OPEN · LTV 93.50 % · 3 legs",
    {
     "id": "GMRA-SGBK-FRBK-0002/0010"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0002/0010"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0x74faf98dc465055e075d767d07f974391c5ffcfbc999ece7b6b3f8aa1111eece",
    "chainId": 560048,
    "label": "collateral leg"
   },
   {
    "hash": "0x1363eaf38c780f20b02004458c36db43ea99ae45efa3ee329edceabbd6452ac8",
    "chainId": 6565,
    "label": "cash leg"
   },
   {
    "hash": "0xe07e3ef622cc15312dfad92439de4534cd7f639010d6ec25c336e7a9d040f00b",
    "chainId": 560048,
    "label": "wrap"
   }
  ]
 },
 "repo:price-down": {
  "lines": [
   [
    300,
    null,
    "repo:price-down · started",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008"
    }
   ],
   [
    2500,
    true,
    "M9 · price signed 89.0493 EUR · LTV 97.39 % unhealthy",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008"
    }
   ]
  ],
  "txs": []
 },
 "repo:liquidate-unidentified": {
  "lines": [
   [
    300,
    null,
    "M9 · unidentified liquidator · attestation, then the cash leg at discount",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008"
    }
   ],
   [
    3000,
    true,
    "M9 · unidentified liquidator: refused at evaluation, nothing submitted (Customer due diligence FAIL)",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008"
    }
   ]
  ],
  "txs": []
 },
 "repo:liquidate": {
  "lines": [
   [
    300,
    null,
    "M9 · identified liquidator (Authorised FI) · attestation, then the cash leg at discount",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008"
    }
   ],
   [
    5000,
    true,
    "M9 · LIQUIDATED · 6 legs",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0x07fd1f6ce586e4cfeade5b32bae27b90404b35e7607f277f38461318755f05af",
    "chainId": 6565,
    "label": "wrap"
   },
   {
    "hash": "0x44e73d20d6ab1c63b6fb114a4ea01adae313969ea7fa4fec6e24333c65be8e8e",
    "chainId": 6565,
    "label": "liquidation-cash leg"
   },
   {
    "hash": "0xe68608ba4493b5144bb70aa1cbce6a120c2ded85f14c086bfa2db07f34007394",
    "chainId": 560048,
    "label": "liquidation-collateral leg"
   }
  ]
 },
 "repo:close": {
  "lines": [
   [
    300,
    null,
    "M8 · re-evaluation at maturity, then close · cash and interest to the lender, collateral back",
    {
     "id": "GMRA-SGBK-FRBK-0002/0010"
    }
   ],
   [
    4000,
    true,
    "M8 · CLOSED · 8673.0284905 wtEUR-CB returned · 5 legs",
    {
     "id": "GMRA-SGBK-FRBK-0002/0010"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0002/0010"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0xad05e56188cb8f940517458bb9d833b8549e4cc2edf40c1f083062879e335b8b",
    "chainId": 6565,
    "label": "close-cash leg"
   },
   {
    "hash": "0xcf3645c40610defad22f20c5e0d878fc25fc5f7cd7e421747c7aea2cdef2c26e",
    "chainId": 560048,
    "label": "close-collateral leg"
   }
  ]
 }
} };

/* Programmable Compliance, cross-chain programmable compliance with LayerZero and GLEIF (scene-corridor.js). The four zones replay the live passes
   played from the MacBook with pc-live-pass on 2026-11-06 (archived in ~/.local/share/pc-live-pass): the pass, the
   borrowed proof and the revoked officer at 21:43 to 21:49 UTC, the return at 22:23 to 22:30 UTC (its Arbitrum steps signed
   by the arrival seal's owner, PC_ARRIVAL_OPERATOR_KEY). Receipts read by onchain-results at 21:52 and 22:30 UTC: the pass
   4 success, the borrowed proof's transfer failed as intended, the return 6 success; the revoked officer sends nothing.
   Lines written from the records; the sanctions refusal's « listed party » and « no funds moved » lines from its record
   (listed_party: prover exit 3, no proof; no_funds_moved: true), in the service's words (server/src/lz-pass.ts). */
window.MOCK.lzRecorded = '6 November 2026';
window.MOCK.opsLz = {
 "lz:compliant": {
  "lines": [
   [
    300,
    null,
    "compliant · started",
    {}
   ],
   [
    1200,
    true,
    "vLEI · the Singapore FI checks the French FI: test role credential of its Head of Payments, LEI as expected, not revoked",
    {}
   ],
   [
    1000,
    true,
    "vLEI · the French FI checks the Singapore FI: test role credential of its Head of Treasury, LEI as expected, not revoked",
    {}
   ],
   [
    1000,
    true,
    "route 1, through the USD pivot · 1469.43 SGD quoted against 1469.27 on the direct pool",
    {}
   ],
   [
    1500,
    true,
    "Sepolia · 1000 EURX wrapped, sent under the source wrapper and locked",
    {}
   ],
   [
    3000,
    true,
    "LayerZero · the message reaches Arbitrum Sepolia",
    {}
   ],
   [
    2000,
    true,
    "Arbitrum Sepolia · changed and delivered under the arrival wrapper: 1469.43 wSGDX to the Singapore FI, 1.4694 SGD per EUR, 3.5 bps under the demo reference rate",
    {}
   ],
   [
    1000,
    true,
    "Arbitrum Sepolia · the Singapore FI unwraps its wSGDX into SGDX",
    {}
   ],
   [
    300,
    true,
    "done",
    {}
   ]
  ],
  "txs": [
   {
    "hash": "0x12ab8254fe2ed8c35004a5f76571dee1b5dd5f7289f24c7a569be7613460c15b",
    "chainId": 11155111,
    "label": "wrap"
   },
   {
    "hash": "0x461757e243bdd9b5dba57d443dbea23942c328f5e486c2595e2e8d537b1cb18d",
    "chainId": 11155111,
    "label": "gated send and lock"
   },
   {
    "hash": "0xaee4287152b27853554e381e3bba890527689cd0c67ca23a49c82cef8205a5e4",
    "chainId": 421614,
    "label": "change and delivery"
   },
   {
    "hash": "0x736ffb01dec40dad8a817e52ab07ac2217cf1fd21901e09aac0defbd3af3bb8c",
    "chainId": 421614,
    "label": "unwrap"
   }
  ]
 },
 "lz:refusal-sanctions": {
  "lines": [
   [
    300,
    null,
    "refusal-sanctions · started",
    {}
   ],
   [
    900,
    true,
    "sanctions · a listed party obtains no proof: no proof of non-membership exists for it",
    {}
   ],
   [
    1200,
    null,
    "Sepolia · the payer presents a sanctions non-membership proof made for another party",
    {}
   ],
   [
    2500,
    true,
    "refused on chain, as intended · the source wrapper reverts the gated transfer, before any lock",
    {}
   ],
   [
    700,
    true,
    "no funds moved: the balances read before and after are equal",
    {}
   ],
   [
    300,
    true,
    "done",
    {}
   ]
  ],
  "txs": [
   {
    "hash": "0xa79d9f71910707e3014292732028ba0dc5f01db13793f1864a560a7c6e65bd2d",
    "chainId": 11155111,
    "label": "refusal"
   }
  ]
 },
 "lz:refusal-vlei": {
  "lines": [
   [
    300,
    null,
    "refusal-vlei · started",
    {}
   ],
   [
    1200,
    null,
    "vLEI · a former Head of Operations of the French FI presents its test role credential, revoked",
    {}
   ],
   [
    1500,
    true,
    "refused at evaluation · the verifier signs no attestation and the source wrapper finds none: nothing sent",
    {}
   ],
   [
    300,
    true,
    "done",
    {}
   ]
  ],
  "txs": []
 },
 "lz:return": {
  "lines": [
   [
    300,
    null,
    "return · started",
    {}
   ],
   [
    1200,
    true,
    "Arbitrum Sepolia · the demo withdraws the arrival node key after it signed, before delivery",
    {}
   ],
   [
    1500,
    true,
    "Sepolia · 1000 EURX sent under the source wrapper and locked",
    {}
   ],
   [
    3000,
    true,
    "refused on chain, as intended · the arrival wrapper refuses the delivery: its node key is withdrawn",
    {}
   ],
   [
    1500,
    true,
    "Arbitrum Sepolia · the key is restored and the value starts back through LayerZero",
    {}
   ],
   [
    3000,
    true,
    "Sepolia · the French FI is credited back",
    {}
   ],
   [
    300,
    true,
    "done",
    {}
   ]
  ],
  "txs": [
   {
    "hash": "0xab520d3c9174b4bd315d1d10c44315095b5bc5d52958253970d657dcc6b870c4",
    "chainId": 421614,
    "label": "arrival key withdrawn"
   },
   {
    "hash": "0x34f0700d7a32aafd077ed74b3eca744febfc251773cc7d563cbbfa7bcc69a0d7",
    "chainId": 11155111,
    "label": "gated send and lock"
   },
   {
    "hash": "0xfcb809f4b80bffaa4fab929d3bea8591d06fd03c5b6957e33093eaf9580dfe1d",
    "chainId": 421614,
    "label": "refusal at arrival, recorded"
   },
   {
    "hash": "0x246a0e76a1b748d08a4e294ec43d7fb8f80c74a3d05d2e9ad7cb5463f514dd44",
    "chainId": 421614,
    "label": "key restored"
   },
   {
    "hash": "0x8937ef65d6aef5842a1ecd954f74ac51a500d2bd6fe7a97730ca53cc9745f609",
    "chainId": 421614,
    "label": "return"
   },
   {
    "hash": "0x86223fc3e42eb0c8a14fcb7d8f5679c046546cd6af58aca7d7098a4a8c7d5b61",
    "chainId": 11155111,
    "label": "credited back"
   }
  ]
 }
};

// the three live passes of 16 November 2026, played from the platform (prompt 21, journal « prompt 21 executed »): their lines
// as the service sent them (the two prechecks as the service translates them since prompt 21), their transactions when they
// landed, the LayerZero delivery found on chain, the book the runner read before each pass; four times faster than live
window.MOCK.lzRecorded = '16 November 2026, 19:58 to 20:15 UTC, four times faster';
Object.assign(window.MOCK.opsLz, {
 "lz:compliant": {
  "lines": [
   [
    0,
    null,
    "compliant · started on the demo host; with its start position and the LayerZero delivery, about four minutes",
    {}
   ],
   [
    211,
    true,
    "vLEI · the test witnesses and the schema server are up on this host",
    {}
   ],
   [
    99,
    true,
    "sanctions · list root SAN01 version 10, valid until 2026-11-23 19:55 UTC",
    {}
   ],
   [
    1,
    true,
    "start position · the corridor is reset to its initial balances",
    {}
   ],
   [
    1413,
    true,
    "start position · the payer holds the EURX the pass wraps",
    {}
   ],
   [
    5250,
    true,
    "dry read · the pass is simulated before anything is sent",
    {}
   ],
   [
    179,
    true,
    "route through the USD pivot · 1,432.65 SGDX expected, 1.4327 SGD per EUR",
    {}
   ],
   [
    5966,
    true,
    "vLEI · the Singapore FI checks the French FI: test role credential of its Head of Payments, LEI as expected, not revoked",
    {}
   ],
   [
    0,
    true,
    "vLEI · the French FI checks the Singapore FI: test role credential of its Head of Treasury, LEI as expected, not revoked",
    {}
   ],
   [
    0,
    true,
    "vLEI · both Policy Wrappers accept the attestations, one per party",
    {}
   ],
   [
    1206,
    true,
    "broadcast · the pass is sent on Sepolia",
    {}
   ],
   [
    14610,
    true,
    "sanctions · both Policy Wrappers accept the sanctions proofs, one per party",
    {}
   ],
   [
    44,
    true,
    "LayerZero · fee quoted 0.000215 test ETH",
    {}
   ],
   [
    7909,
    true,
    "Sepolia · EURX wrapped, sent under the source wrapper and locked; LayerZero carries the message (guid 0x52f5e8f2…)",
    {}
   ],
   [
    31992,
    true,
    "Arbitrum Sepolia · changed into SGDX and delivered under the arrival wrapper to the Singapore FI",
    {}
   ],
   [
    598,
    true,
    "pass complete · each transaction opens on its explorer; its receipt is read on its chain",
    {}
   ],
   [
    0,
    true,
    "done",
    {}
   ]
  ],
  "txs": [
   {
    "hash": "0xe52f92dd1428f926d0c78d3ebd0a6d296d029cd1e52141fe7cf6b538b5f12e25",
    "chainId": 11155111,
    "label": "wrap"
   },
   {
    "hash": "0x74c1d7350744d34fa8d1e56dc2082fe6ac47c20ba7c3db77fa11d04f9252ea76",
    "chainId": 11155111,
    "label": "gated send and lock"
   },
   {
    "hash": "0xed06a15d9149ab01abeeada79bf783eb65bae5ac64ae7dcadd8c59fd5358d727",
    "chainId": 421614,
    "label": "LayerZero delivery"
   },
   {
    "hash": "0xf66a4a703fc0a3b572428f013abac6529f927c9d2b14a56d291ea1b1fe97e67a",
    "chainId": 421614,
    "label": "change and delivery"
   },
   {
    "hash": "0x17a3e928b090c0ae2a41f9c1e83d46a40b24610108b54260f5e525fa2c4e4855",
    "chainId": 421614,
    "label": "unwrap"
   }
  ],
  "txAt": [
   27157,
   36848,
   58690,
   67681,
   68525
  ],
  "book": {
   "map": "corridor",
   "at": "2026-11-16T19:59:36.462Z",
   "rows": [
    {
     "ledger": "EUR jurisdictional ledger",
     "chainId": 11155111,
     "holder": "payer",
     "role": "French FI, payer",
     "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
     "symbol": "EURX",
     "token": "0x9731d7b334612e71cf79d3bd37b5e94499cba818",
     "decimals": 18,
     "raw": "1000000000000000000000",
     "amount": 1000.0
    },
    {
     "ledger": "EUR jurisdictional ledger",
     "chainId": 11155111,
     "holder": "payer",
     "role": "French FI, payer",
     "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
     "symbol": "wEURX",
     "token": "0x738DE4A03a18891e07Ff001323cA4d150d4B2C84",
     "decimals": 18,
     "raw": "1000000000000000000000",
     "amount": 1000.0
    },
    {
     "ledger": "EUR jurisdictional ledger",
     "chainId": 11155111,
     "holder": "lock",
     "role": "LayerZero adapter, lock",
     "address": "0x6ad8F75cfef4BA21499106acE487c3273902eD91",
     "symbol": "EURX",
     "token": "0x9731d7b334612e71cf79d3bd37b5e94499cba818",
     "decimals": 18,
     "raw": "23500000000000000000000",
     "amount": 23500.0
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "reserve",
     "role": "Arrival adapter, reserve",
     "address": "0xbC2060BE78E637E16cD09a856dF2eE2534A59a80",
     "symbol": "EURX",
     "token": "0x939731bADd5c55070f563CD0a5293e835586C91F",
     "decimals": 18,
     "raw": "2000000000000000000000",
     "amount": 2000.0
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool",
     "role": "EURX/SGDX pool",
     "address": "0x224a6c394d6B5307964E18E6A43Bb3b7984fe9AD",
     "symbol": "EURX",
     "token": "0x939731bADd5c55070f563CD0a5293e835586C91F",
     "decimals": 18,
     "raw": "68177127043461480139225",
     "amount": 68177.12704346149
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool",
     "role": "EURX/SGDX pool",
     "address": "0x224a6c394d6B5307964E18E6A43Bb3b7984fe9AD",
     "symbol": "SGDX",
     "token": "0x48660bd73791264d1ced1b3451e313a85d58c15b",
     "decimals": 18,
     "raw": "89824770324623348012888",
     "amount": 89824.77032462334
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-eu",
     "role": "EURX/USDX pool",
     "address": "0x179F7c1d4B351303f487A86340B0911ACd41A0c3",
     "symbol": "EURX",
     "token": "0x939731bADd5c55070f563CD0a5293e835586C91F",
     "decimals": 18,
     "raw": "88183843380092847480403",
     "amount": 88183.84338009285
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-eu",
     "role": "EURX/USDX pool",
     "address": "0x179F7c1d4B351303f487A86340B0911ACd41A0c3",
     "symbol": "USDX",
     "token": "0xb8d6E96387e099f91CD972d9fDEb16F804A45ac0",
     "decimals": 18,
     "raw": "96328034268521947525768",
     "amount": 96328.03426852195
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-us",
     "role": "USDX/SGDX pool",
     "address": "0x3D7C07FA75E7FdD5d9b019Ad45102e0f11B5D9d9",
     "symbol": "USDX",
     "token": "0xb8d6E96387e099f91CD972d9fDEb16F804A45ac0",
     "decimals": 18,
     "raw": "77760790466346847229045",
     "amount": 77760.79046634685
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-us",
     "role": "USDX/SGDX pool",
     "address": "0x3D7C07FA75E7FdD5d9b019Ad45102e0f11B5D9d9",
     "symbol": "SGDX",
     "token": "0x48660bd73791264d1ced1b3451e313a85d58c15b",
     "decimals": 18,
     "raw": "95629318724851716953184",
     "amount": 95629.31872485172
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "payee",
     "role": "Singapore FI, payee",
     "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
     "symbol": "wSGDX",
     "token": "0xd8b0f8795141a0B2736BeF452726A39d55638f40",
     "decimals": 18,
     "raw": "0",
     "amount": 0.0
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "payee",
     "role": "Singapore FI, payee",
     "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
     "symbol": "SGDX",
     "token": "0x48660bd73791264d1ced1b3451e313a85d58c15b",
     "decimals": 18,
     "raw": "36432293375602297443563",
     "amount": 36432.2933756023
    }
   ]
  }
 },
 "lz:refusal-sanctions": {
  "lines": [
   [
    0,
    null,
    "refusal-sanctions · started on the demo host; with its start position and two sanctions proofs, about two minutes",
    {}
   ],
   [
    207,
    true,
    "vLEI · the test witnesses and the schema server are up on this host",
    {}
   ],
   [
    143,
    true,
    "sanctions · list root SAN01 version 10, valid until 2026-11-23 19:55 UTC",
    {}
   ],
   [
    1,
    true,
    "start position · the corridor is reset to its initial balances",
    {}
   ],
   [
    1434,
    true,
    "start position · the payer holds the EURX the pass wraps",
    {}
   ],
   [
    4723,
    true,
    "dry read · the pass is simulated before anything is sent",
    {}
   ],
   [
    273,
    true,
    "sanctions · a listed party obtains no proof: no proof of non-membership exists for it",
    {}
   ],
   [
    7570,
    true,
    "Sepolia · the payer presents a sanctions proof made for another party; the source wrapper's precheck answers: SAN01 sanctions proof is not valid for this transfer",
    {}
   ],
   [
    617,
    true,
    "broadcast · the pass is sent on Sepolia",
    {}
   ],
   [
    20571,
    true,
    "no funds moved: the balances read before and after are equal",
    {}
   ],
   [
    598,
    true,
    "refused on chain, as intended · the source wrapper reverts the gated transfer, before any lock",
    {}
   ],
   [
    0,
    true,
    "done",
    {}
   ]
  ],
  "txs": [
   {
    "hash": "0xeb2d51671795831096122fb591baead2b69ed1a959d12ae4669d666fcbc207b2",
    "chainId": 11155111,
    "label": "refusal"
   }
  ],
  "txAt": [
   32095
  ],
  "book": {
   "map": "corridor",
   "at": "2026-11-16T20:10:48.318Z",
   "rows": [
    {
     "ledger": "EUR jurisdictional ledger",
     "chainId": 11155111,
     "holder": "payer",
     "role": "French FI, payer",
     "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
     "symbol": "EURX",
     "token": "0x9731d7b334612e71cf79d3bd37b5e94499cba818",
     "decimals": 18,
     "raw": "1000000000000000000000",
     "amount": 1000.0
    },
    {
     "ledger": "EUR jurisdictional ledger",
     "chainId": 11155111,
     "holder": "payer",
     "role": "French FI, payer",
     "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
     "symbol": "wEURX",
     "token": "0x738DE4A03a18891e07Ff001323cA4d150d4B2C84",
     "decimals": 18,
     "raw": "1000000000000000000000",
     "amount": 1000.0
    },
    {
     "ledger": "EUR jurisdictional ledger",
     "chainId": 11155111,
     "holder": "lock",
     "role": "LayerZero adapter, lock",
     "address": "0x6ad8F75cfef4BA21499106acE487c3273902eD91",
     "symbol": "EURX",
     "token": "0x9731d7b334612e71cf79d3bd37b5e94499cba818",
     "decimals": 18,
     "raw": "24500000000000000000000",
     "amount": 24500.0
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "reserve",
     "role": "Arrival adapter, reserve",
     "address": "0xbC2060BE78E637E16cD09a856dF2eE2534A59a80",
     "symbol": "EURX",
     "token": "0x939731bADd5c55070f563CD0a5293e835586C91F",
     "decimals": 18,
     "raw": "2000000000000000000000",
     "amount": 2000.0
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool",
     "role": "EURX/SGDX pool",
     "address": "0x224a6c394d6B5307964E18E6A43Bb3b7984fe9AD",
     "symbol": "EURX",
     "token": "0x939731bADd5c55070f563CD0a5293e835586C91F",
     "decimals": 18,
     "raw": "68177127043461480139225",
     "amount": 68177.12704346149
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool",
     "role": "EURX/SGDX pool",
     "address": "0x224a6c394d6B5307964E18E6A43Bb3b7984fe9AD",
     "symbol": "SGDX",
     "token": "0x48660bd73791264d1ced1b3451e313a85d58c15b",
     "decimals": 18,
     "raw": "89824770324623348012888",
     "amount": 89824.77032462334
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-eu",
     "role": "EURX/USDX pool",
     "address": "0x179F7c1d4B351303f487A86340B0911ACd41A0c3",
     "symbol": "EURX",
     "token": "0x939731bADd5c55070f563CD0a5293e835586C91F",
     "decimals": 18,
     "raw": "89183843380092847480403",
     "amount": 89183.84338009285
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-eu",
     "role": "EURX/USDX pool",
     "address": "0x179F7c1d4B351303f487A86340B0911ACd41A0c3",
     "symbol": "USDX",
     "token": "0xb8d6E96387e099f91CD972d9fDEb16F804A45ac0",
     "decimals": 18,
     "raw": "95206939104376390597075",
     "amount": 95206.93910437639
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-us",
     "role": "USDX/SGDX pool",
     "address": "0x3D7C07FA75E7FdD5d9b019Ad45102e0f11B5D9d9",
     "symbol": "USDX",
     "token": "0xb8d6E96387e099f91CD972d9fDEb16F804A45ac0",
     "decimals": 18,
     "raw": "78881885630492404157738",
     "amount": 78881.8856304924
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-us",
     "role": "USDX/SGDX pool",
     "address": "0x3D7C07FA75E7FdD5d9b019Ad45102e0f11B5D9d9",
     "symbol": "SGDX",
     "token": "0x48660bd73791264d1ced1b3451e313a85d58c15b",
     "decimals": 18,
     "raw": "94196666733119988825478",
     "amount": 94196.66673311999
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "payee",
     "role": "Singapore FI, payee",
     "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
     "symbol": "wSGDX",
     "token": "0xd8b0f8795141a0B2736BeF452726A39d55638f40",
     "decimals": 18,
     "raw": "0",
     "amount": 0.0
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "payee",
     "role": "Singapore FI, payee",
     "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
     "symbol": "SGDX",
     "token": "0x48660bd73791264d1ced1b3451e313a85d58c15b",
     "decimals": 18,
     "raw": "37864945367334025571269",
     "amount": 37864.945367334025
    }
   ]
  }
 },
 "lz:refusal-vlei": {
  "lines": [
   [
    0,
    null,
    "refusal-vlei · started on the demo host; nothing is sent, about a minute and a half",
    {}
   ],
   [
    230,
    true,
    "vLEI · the test witnesses and the schema server are up on this host",
    {}
   ],
   [
    135,
    true,
    "sanctions · list root SAN01 version 10, valid until 2026-11-23 19:55 UTC",
    {}
   ],
   [
    1,
    true,
    "dry read · the pass is simulated before anything is sent",
    {}
   ],
   [
    3170,
    true,
    "vLEI · a former Head of Operations of the French FI presents its test credential: the verifier reads it revoked and signs no attestation",
    {}
   ],
   [
    87,
    true,
    "Sepolia · the source wrapper, asked without an attestation, answers: no vLEI attestation supplied",
    {}
   ],
   [
    3836,
    true,
    "record · the refusal is recorded; nothing is sent on chain",
    {}
   ],
   [
    7151,
    true,
    "refused at evaluation · the verifier signs no attestation and the source wrapper finds none: nothing sent",
    {}
   ],
   [
    0,
    true,
    "done",
    {}
   ]
  ],
  "txs": [],
  "txAt": [],
  "book": {
   "map": "corridor",
   "at": "2026-11-16T20:10:48.318Z",
   "rows": [
    {
     "ledger": "EUR jurisdictional ledger",
     "chainId": 11155111,
     "holder": "payer",
     "role": "French FI, payer",
     "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
     "symbol": "EURX",
     "token": "0x9731d7b334612e71cf79d3bd37b5e94499cba818",
     "decimals": 18,
     "raw": "1000000000000000000000",
     "amount": 1000.0
    },
    {
     "ledger": "EUR jurisdictional ledger",
     "chainId": 11155111,
     "holder": "payer",
     "role": "French FI, payer",
     "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
     "symbol": "wEURX",
     "token": "0x738DE4A03a18891e07Ff001323cA4d150d4B2C84",
     "decimals": 18,
     "raw": "1000000000000000000000",
     "amount": 1000.0
    },
    {
     "ledger": "EUR jurisdictional ledger",
     "chainId": 11155111,
     "holder": "lock",
     "role": "LayerZero adapter, lock",
     "address": "0x6ad8F75cfef4BA21499106acE487c3273902eD91",
     "symbol": "EURX",
     "token": "0x9731d7b334612e71cf79d3bd37b5e94499cba818",
     "decimals": 18,
     "raw": "24500000000000000000000",
     "amount": 24500.0
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "reserve",
     "role": "Arrival adapter, reserve",
     "address": "0xbC2060BE78E637E16cD09a856dF2eE2534A59a80",
     "symbol": "EURX",
     "token": "0x939731bADd5c55070f563CD0a5293e835586C91F",
     "decimals": 18,
     "raw": "2000000000000000000000",
     "amount": 2000.0
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool",
     "role": "EURX/SGDX pool",
     "address": "0x224a6c394d6B5307964E18E6A43Bb3b7984fe9AD",
     "symbol": "EURX",
     "token": "0x939731bADd5c55070f563CD0a5293e835586C91F",
     "decimals": 18,
     "raw": "68177127043461480139225",
     "amount": 68177.12704346149
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool",
     "role": "EURX/SGDX pool",
     "address": "0x224a6c394d6B5307964E18E6A43Bb3b7984fe9AD",
     "symbol": "SGDX",
     "token": "0x48660bd73791264d1ced1b3451e313a85d58c15b",
     "decimals": 18,
     "raw": "89824770324623348012888",
     "amount": 89824.77032462334
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-eu",
     "role": "EURX/USDX pool",
     "address": "0x179F7c1d4B351303f487A86340B0911ACd41A0c3",
     "symbol": "EURX",
     "token": "0x939731bADd5c55070f563CD0a5293e835586C91F",
     "decimals": 18,
     "raw": "89183843380092847480403",
     "amount": 89183.84338009285
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-eu",
     "role": "EURX/USDX pool",
     "address": "0x179F7c1d4B351303f487A86340B0911ACd41A0c3",
     "symbol": "USDX",
     "token": "0xb8d6E96387e099f91CD972d9fDEb16F804A45ac0",
     "decimals": 18,
     "raw": "95206939104376390597075",
     "amount": 95206.93910437639
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-us",
     "role": "USDX/SGDX pool",
     "address": "0x3D7C07FA75E7FdD5d9b019Ad45102e0f11B5D9d9",
     "symbol": "USDX",
     "token": "0xb8d6E96387e099f91CD972d9fDEb16F804A45ac0",
     "decimals": 18,
     "raw": "78881885630492404157738",
     "amount": 78881.8856304924
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "pool-us",
     "role": "USDX/SGDX pool",
     "address": "0x3D7C07FA75E7FdD5d9b019Ad45102e0f11B5D9d9",
     "symbol": "SGDX",
     "token": "0x48660bd73791264d1ced1b3451e313a85d58c15b",
     "decimals": 18,
     "raw": "94196666733119988825478",
     "amount": 94196.66673311999
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "payee",
     "role": "Singapore FI, payee",
     "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
     "symbol": "wSGDX",
     "token": "0xd8b0f8795141a0B2736BeF452726A39d55638f40",
     "decimals": 18,
     "raw": "0",
     "amount": 0.0
    },
    {
     "ledger": "SGD jurisdictional ledger",
     "chainId": 421614,
     "holder": "payee",
     "role": "Singapore FI, payee",
     "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
     "symbol": "SGDX",
     "token": "0x48660bd73791264d1ced1b3451e313a85d58c15b",
     "decimals": 18,
     "raw": "37864945367334025571269",
     "amount": 37864.945367334025
    }
   ]
  }
 }
});
