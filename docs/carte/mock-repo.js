/* The replay of the cross-border repo map in the storyboard's views (?mock, scene-repo.js): no call to the service.
   The lines follow the service's own texts (server/src/scenarios.ts, repo() and operation()); the values, the transactions
   and the evidencing records are the recorded repos of pc.shared-ledger.eu, read through GET /api/repo/<id> on 2026-11-12T20:23:59Z:
   2A, GMRA-FRBK-SGBK-0001/0054 (26 October, opened, priced up, closed: window.MOCK.opsRepo2a);
   2B, GMRA-SGBK-FRBK-0001/0044 (26 October, opened, price down, an unidentified liquidator refused, liquidated:
   window.MOCK.opsRepo2b; its whole-flow cards cut from that one run, the happy path without the refused attempt);
   2C, window.MOCK.ops2c of mock.js plus GMRA-SGBK-FRBK-0002/0008 (1 November, the deposit-token case, the run that ops2c's
   price, anyone and liquidation already come from: its opening and its whole flow);
   2D, window.MOCK.ops of mock.js (GMRA-SGBK-FRBK-0003/0004 and 0003/0006) plus three whole-flow cards composed from its
   parts of 0003/0004 only. Cards whose parts come from two recorded repos have no replay (scene, replay: false).
   The 2B liquidator of 26 October was the FXD wallet (the Authorised FI role before LQFI was set, 2 November): its book row
   carries that address. The books name the rows a replay shows (the service's holder book when it answers, these rows
   otherwise): addresses read in the recorded repos' records and evidence (wallet sets common for 2A and 2B, repo for 2C and
   2D), tokens and decimals from GET /api/wrappers (each wrapper and its underlying 1:1), the Morpho Blue contract from
   toolkit/deployments/560048-morpho-market.json. Globals: window.MOCK.opsRepo2a, opsRepo2b, opsRepo2c, opsRepo2d, books. */
window.MOCK = window.MOCK || {};
window.MOCK.opsRepo2a = {
 "repo:open-a": {
  "lines": [
   [
    300,
    null,
    "repo:open-a · started",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    1200,
    true,
    "M5 · GMRA-FRBK-SGBK-0001/0054 · 62.6286375 wSGDX against 45.0 wtEUTBL · 2 Party Packets · price 1.4885 SGD",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    1500,
    true,
    "M6 · 2 attestations PASS (collateral: CA-20261026-aa1f14-collateral · cash: CA-20261026-aa1f14-cash)",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    300,
    null,
    "M7 · Enforcement, leg by leg · wrap what is missing, then each leg under policy",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    4000,
    true,
    "M7 · OPEN · LTV 93.50 % · 2 legs",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0xe583cd6e9f8bee6f9eab2c2a3e63957a047dd7081c227ef652dc9559a1f25084",
    "chainId": 560048,
    "label": "collateral leg"
   },
   {
    "hash": "0x1bba3275fa4633a83068ec5ce9d1fd3873277625ff672fb5cb932843cd27e7f6",
    "chainId": 560048,
    "label": "cash leg"
   }
  ],
  "records": [
   {
    "id": "ER-20261026-002102",
    "actionType": "envelope-construction",
    "time": "2026-10-26T20:03:48.051Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Repo GMRA-FRBK-SGBK-0001/0054",
    "actor": "French Bank (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "envelope created, 2 Party Packets, 62.6286375 wSGDX against 45.0 wtEUTBL, Travel Rule data off-ledger (hashes on chain)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002103",
    "actionType": "settlement-basis",
    "time": "2026-10-26T20:03:48.052Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Repo GMRA-FRBK-SGBK-0001/0054",
    "actor": "Programmable Compliance",
    "outcome": "deployed base: cross-border repo on Morpho Midnight (settlement node, UC3), the real repo rail; shown here: compliance enforced leg by leg on the Policy Wrappers (one attestation per leg); target: the composed wrapper on the Midnight pool",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002104",
    "actionType": "price-signed",
    "time": "2026-10-26T20:03:48.052Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "wtEUTBL reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "1.4885 SGD per wtEUTBL, scale 1e48, hash 0x165af2e9, block 3893164",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002105",
    "actionType": "eligibility-decision",
    "time": "2026-10-26T20:03:48.052Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Identity Manager",
    "actor": "Identity Manager",
    "outcome": "2 KYB credentials valid",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002106",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:03:48.257Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "collateral leg, Policy Wrapper wtEUTBL",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-aa1f14-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002107",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:03:48.443Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "cash leg, Policy Wrapper wSGDX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Customer due diligence PASS, Sanctions screening PASS, Transaction threshold PASS, attestation CA-20261026-aa1f14-cash, policy 2026.09-01 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002108",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:04:26.105Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Policy Wrapper wtEUTBL 0x28f2E379d1F9BAeC06D5D62CEf71A7f9f0C19BAd",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-aa1f14-collateral consumed, 45.0 wtEUTBL to SGBK (collateral leg)",
    "tx": "0xe583cd6e9f8bee6f9eab2c2a3e63957a047dd7081c227ef652dc9559a1f25084",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002109",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:05:03.656Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Policy Wrapper wSGDX 0x415b12CE7A7d8C128E7758D564672053eB1a49aB",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "PASS, attestation CA-20261026-aa1f14-cash consumed, 62.6286375 wSGDX to FRBK (cash leg)",
    "tx": "0x1bba3275fa4633a83068ec5ce9d1fd3873277625ff672fb5cb932843cd27e7f6",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002110",
    "actionType": "repo-opened",
    "time": "2026-10-26T20:05:03.656Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Repo GMRA-FRBK-SGBK-0001/0054",
    "actor": "service",
    "outcome": "OPEN, 62.6286375 wSGDX to the borrower, 45.0 wtEUTBL to the lender, rate 3.25 % p.a., maturity 2026-11-02, LTV 93.50 %",
    "tx": null,
    "chainId": 560048
   }
  ]
 },
 "repo:price-up": {
  "lines": [
   [
    300,
    null,
    "repo:price-up · started",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    2500,
    true,
    "M8 · price signed 1.4900 SGD · LTV 93.40 % healthy",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ]
  ],
  "txs": [],
  "records": [
   {
    "id": "ER-20261026-002111",
    "actionType": "price-signed",
    "time": "2026-10-26T20:05:03.777Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "wtEUTBL reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "1.4900 SGD (previous 1.4885), LTV 93.40 % against 96.50 %, isHealthy true, hash 0x54a39789",
    "tx": null,
    "chainId": 560048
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
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    4000,
    true,
    "M8 · CLOSED · 62.72475506171875 wSGDX returned · 4 legs",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0x865c8db718e8a69362d617db3398fed6e61fb67100f0253e5ae359b07fc6315b",
    "chainId": 560048,
    "label": "close-cash leg"
   },
   {
    "hash": "0x0981795252f8cfbabd78fd13077a6ed50121f1fb3bd4ae2168701b9c8a9f57d7",
    "chainId": 560048,
    "label": "close-collateral leg"
   }
  ],
  "records": [
   {
    "id": "ER-20261026-002112",
    "actionType": "re-evaluation",
    "time": "2026-10-26T20:05:03.973Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "close-cash leg, Policy Wrapper wSGDX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Customer due diligence PASS, Sanctions screening PASS, Transaction threshold PASS, attestation CA-20261026-aa1f14-close-cash, policy 2026.09-01 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002113",
    "actionType": "re-evaluation",
    "time": "2026-10-26T20:05:04.147Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "close-collateral leg, Policy Wrapper wtEUTBL",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-aa1f14-close-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002114",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:05:49.795Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Policy Wrapper wSGDX 0x415b12CE7A7d8C128E7758D564672053eB1a49aB",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-aa1f14-close-cash consumed, 62.6286375 wSGDX to SGBK (close-cash leg)",
    "tx": "0x865c8db718e8a69362d617db3398fed6e61fb67100f0253e5ae359b07fc6315b",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002115",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:06:15.342Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Policy Wrapper wtEUTBL 0x28f2E379d1F9BAeC06D5D62CEf71A7f9f0C19BAd",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "PASS, attestation CA-20261026-aa1f14-close-collateral consumed, 45.0 wtEUTBL to FRBK (close-collateral leg)",
    "tx": "0x0981795252f8cfbabd78fd13077a6ed50121f1fb3bd4ae2168701b9c8a9f57d7",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002116",
    "actionType": "repo-closed",
    "time": "2026-10-26T20:06:15.342Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Repo GMRA-FRBK-SGBK-0001/0054",
    "actor": "service",
    "outcome": "CLOSED, 62.6286375 wSGDX returned to the lender (principal and interest), 45.0 wtEUTBL returned to the borrower, enforced with CA-20261026-aa1f14-close-cash, CA-20261026-aa1f14-close-collateral",
    "tx": null,
    "chainId": 560048
   }
  ]
 },
 "repo-a": {
  "lines": [
   [
    300,
    null,
    "repo-a · started",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    1200,
    true,
    "M5 · GMRA-FRBK-SGBK-0001/0054 · 62.6286375 wSGDX against 45.0 wtEUTBL · 2 Party Packets · price 1.4885 SGD",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    1500,
    true,
    "M6 · 2 attestations PASS (collateral: CA-20261026-aa1f14-collateral · cash: CA-20261026-aa1f14-cash)",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    300,
    null,
    "M7 · Enforcement, leg by leg · wrap what is missing, then each leg under policy",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    4000,
    true,
    "M7 · OPEN · LTV 93.50 % · 2 legs",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    2500,
    true,
    "M8 · price signed 1.4900 SGD · LTV 93.40 % · healthy",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    300,
    null,
    "M8 · re-evaluation at maturity, then close · cash and interest to the lender, collateral back",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    4000,
    true,
    "M8 · CLOSED · 62.72475506171875 wSGDX returned · 4 legs",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-FRBK-SGBK-0001/0054",
     "uetr": "0xc0d91a903ba5ba318d54244640aa1f14"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0xe583cd6e9f8bee6f9eab2c2a3e63957a047dd7081c227ef652dc9559a1f25084",
    "chainId": 560048,
    "label": "collateral leg"
   },
   {
    "hash": "0x1bba3275fa4633a83068ec5ce9d1fd3873277625ff672fb5cb932843cd27e7f6",
    "chainId": 560048,
    "label": "cash leg"
   },
   {
    "hash": "0x865c8db718e8a69362d617db3398fed6e61fb67100f0253e5ae359b07fc6315b",
    "chainId": 560048,
    "label": "close-cash leg"
   },
   {
    "hash": "0x0981795252f8cfbabd78fd13077a6ed50121f1fb3bd4ae2168701b9c8a9f57d7",
    "chainId": 560048,
    "label": "close-collateral leg"
   }
  ],
  "records": [
   {
    "id": "ER-20261026-002102",
    "actionType": "envelope-construction",
    "time": "2026-10-26T20:03:48.051Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Repo GMRA-FRBK-SGBK-0001/0054",
    "actor": "French Bank (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "envelope created, 2 Party Packets, 62.6286375 wSGDX against 45.0 wtEUTBL, Travel Rule data off-ledger (hashes on chain)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002103",
    "actionType": "settlement-basis",
    "time": "2026-10-26T20:03:48.052Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Repo GMRA-FRBK-SGBK-0001/0054",
    "actor": "Programmable Compliance",
    "outcome": "deployed base: cross-border repo on Morpho Midnight (settlement node, UC3), the real repo rail; shown here: compliance enforced leg by leg on the Policy Wrappers (one attestation per leg); target: the composed wrapper on the Midnight pool",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002104",
    "actionType": "price-signed",
    "time": "2026-10-26T20:03:48.052Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "wtEUTBL reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "1.4885 SGD per wtEUTBL, scale 1e48, hash 0x165af2e9, block 3893164",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002105",
    "actionType": "eligibility-decision",
    "time": "2026-10-26T20:03:48.052Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Identity Manager",
    "actor": "Identity Manager",
    "outcome": "2 KYB credentials valid",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002106",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:03:48.257Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "collateral leg, Policy Wrapper wtEUTBL",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-aa1f14-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002107",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:03:48.443Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "cash leg, Policy Wrapper wSGDX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Customer due diligence PASS, Sanctions screening PASS, Transaction threshold PASS, attestation CA-20261026-aa1f14-cash, policy 2026.09-01 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002108",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:04:26.105Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Policy Wrapper wtEUTBL 0x28f2E379d1F9BAeC06D5D62CEf71A7f9f0C19BAd",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-aa1f14-collateral consumed, 45.0 wtEUTBL to SGBK (collateral leg)",
    "tx": "0xe583cd6e9f8bee6f9eab2c2a3e63957a047dd7081c227ef652dc9559a1f25084",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002109",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:05:03.656Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Policy Wrapper wSGDX 0x415b12CE7A7d8C128E7758D564672053eB1a49aB",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "PASS, attestation CA-20261026-aa1f14-cash consumed, 62.6286375 wSGDX to FRBK (cash leg)",
    "tx": "0x1bba3275fa4633a83068ec5ce9d1fd3873277625ff672fb5cb932843cd27e7f6",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002110",
    "actionType": "repo-opened",
    "time": "2026-10-26T20:05:03.656Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Repo GMRA-FRBK-SGBK-0001/0054",
    "actor": "service",
    "outcome": "OPEN, 62.6286375 wSGDX to the borrower, 45.0 wtEUTBL to the lender, rate 3.25 % p.a., maturity 2026-11-02, LTV 93.50 %",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002111",
    "actionType": "price-signed",
    "time": "2026-10-26T20:05:03.777Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "wtEUTBL reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "1.4900 SGD (previous 1.4885), LTV 93.40 % against 96.50 %, isHealthy true, hash 0x54a39789",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002112",
    "actionType": "re-evaluation",
    "time": "2026-10-26T20:05:03.973Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "close-cash leg, Policy Wrapper wSGDX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Customer due diligence PASS, Sanctions screening PASS, Transaction threshold PASS, attestation CA-20261026-aa1f14-close-cash, policy 2026.09-01 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002113",
    "actionType": "re-evaluation",
    "time": "2026-10-26T20:05:04.147Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "close-collateral leg, Policy Wrapper wtEUTBL",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-aa1f14-close-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002114",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:05:49.795Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Policy Wrapper wSGDX 0x415b12CE7A7d8C128E7758D564672053eB1a49aB",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-aa1f14-close-cash consumed, 62.6286375 wSGDX to SGBK (close-cash leg)",
    "tx": "0x865c8db718e8a69362d617db3398fed6e61fb67100f0253e5ae359b07fc6315b",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002115",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:06:15.342Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Policy Wrapper wtEUTBL 0x28f2E379d1F9BAeC06D5D62CEf71A7f9f0C19BAd",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "PASS, attestation CA-20261026-aa1f14-close-collateral consumed, 45.0 wtEUTBL to FRBK (close-collateral leg)",
    "tx": "0x0981795252f8cfbabd78fd13077a6ed50121f1fb3bd4ae2168701b9c8a9f57d7",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002116",
    "actionType": "repo-closed",
    "time": "2026-10-26T20:06:15.342Z",
    "transactionOrEventId": "GMRA-FRBK-SGBK-0001/0054",
    "affectedObject": "Repo GMRA-FRBK-SGBK-0001/0054",
    "actor": "service",
    "outcome": "CLOSED, 62.6286375 wSGDX returned to the lender (principal and interest), 45.0 wtEUTBL returned to the borrower, enforced with CA-20261026-aa1f14-close-cash, CA-20261026-aa1f14-close-collateral",
    "tx": null,
    "chainId": 560048
   }
  ]
 }
};
window.MOCK.opsRepo2b = {
 "repo:open-b": {
  "lines": [
   [
    300,
    null,
    "repo:open-b · started",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    1200,
    true,
    "M5 · GMRA-SGBK-FRBK-0001/0044 · 9204.14 wEURX against 100.0 wFUND · 3 Party Packets · price 98.4400 EUR",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    1500,
    true,
    "M6 · 2 attestations PASS (collateral: CA-20261026-277c7c-collateral · cash: CA-20261026-277c7c-cash)",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    null,
    "M7 · Enforcement, leg by leg · wrap what is missing, then each leg under policy",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    4000,
    true,
    "M7 · OPEN · LTV 93.50 % · 3 legs",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0xfa519d96a1f559258174ae0a013a8368503b3df1eb36e4b85a6acae1116dadfc",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0x6531ee983f20ae158fb16afef80cb1d037287344f50dbba4c3d1c609da676361",
    "chainId": 560048,
    "label": "collateral leg"
   },
   {
    "hash": "0xc284703801bd994cf8668fc81b24289cf904d861ca431187aeb2f17dae73115c",
    "chainId": 560048,
    "label": "cash leg"
   }
  ],
  "records": [
   {
    "id": "ER-20261026-002117",
    "actionType": "envelope-construction",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "Singapore Bank (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "envelope created, 3 Party Packets, 9204.14 wEURX against 100.0 wFUND, Travel Rule data off-ledger (hashes on chain)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002118",
    "actionType": "settlement-basis",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "Programmable Compliance",
    "outcome": "deployed base: cross-border repo on Morpho Midnight (settlement node, UC3), the real repo rail; shown here: compliance enforced leg by leg on the Policy Wrappers (one attestation per leg); target: the composed wrapper on the Midnight pool",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002119",
    "actionType": "price-signed",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "98.4400 EUR per wFUND, scale 1e36, hash 0x105e8b2c, block 3893175",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002120",
    "actionType": "eligibility-decision",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Identity Manager",
    "actor": "Identity Manager",
    "outcome": "3 KYB credentials valid",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002121",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:06:17.992Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002122",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:06:18.143Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "cash leg, Policy Wrapper wEURX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-cash, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002123",
    "actionType": "wrap",
    "time": "2026-10-26T20:06:51.838Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "100.0 FUND locked, 100.0 wFUND issued",
    "tx": "0xfa519d96a1f559258174ae0a013a8368503b3df1eb36e4b85a6acae1116dadfc",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002124",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:07:37.303Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "PASS, attestation CA-20261026-277c7c-collateral consumed, 100.0 wFUND to FRBK (collateral leg)",
    "tx": "0x6531ee983f20ae158fb16afef80cb1d037287344f50dbba4c3d1c609da676361",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002125",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:08:03.163Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wEURX 0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-277c7c-cash consumed, 9204.14 wEURX to SGBK (cash leg)",
    "tx": "0xc284703801bd994cf8668fc81b24289cf904d861ca431187aeb2f17dae73115c",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002126",
    "actionType": "repo-opened",
    "time": "2026-10-26T20:08:03.163Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "service",
    "outcome": "OPEN, 9204.14 wEURX to the borrower, 100.0 wFUND to the lender, rate 2.90 % p.a., maturity 2026-11-02, LTV 93.50 %",
    "tx": null,
    "chainId": 560048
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
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    2500,
    true,
    "M9 · price signed 94.5024 EUR · LTV 97.39 % above 96.50 % · trigger ER-20261026-002128",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ]
  ],
  "txs": [],
  "records": [
   {
    "id": "ER-20261026-002127",
    "actionType": "price-signed",
    "time": "2026-10-26T20:08:03.301Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "94.5024 EUR (previous 98.4400), LTV 97.39 % against 96.50 %, isHealthy false, hash 0x9ad92312",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002128",
    "actionType": "liquidation-trigger",
    "time": "2026-10-26T20:08:03.301Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "service (health from the signed price)",
    "outcome": "LTV 97.39 % above the threshold 96.50 %: position to liquidate",
    "tx": null,
    "chainId": 560048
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
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    3000,
    true,
    "M9 · unidentified liquidator: refused at evaluation, nothing submitted (ER-20261026-002131)",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ]
  ],
  "txs": [],
  "records": [
   {
    "id": "ER-20261026-002129",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:03.935Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-cash leg, Policy Wrapper wEURX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "REJECT, Counterparty due diligence FAIL, Holder KYC attestation FAIL, attestation CA-20261026-277c7c-liquidation-cash, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002130",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:04.114Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "REJECT, Investor eligibility FAIL, Counterparty due diligence FAIL, Holder KYC attestation FAIL, attestation CA-20261026-277c7c-liquidation-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002131",
    "actionType": "liquidation-not-submitted",
    "time": "2026-10-26T20:08:04.114Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "UNKNOWN (0x1545D7A970c6B59b48Aaaa03e44c82E93e7B69B6)",
    "outcome": "liquidation-cash leg not submitted, position still to liquidate: Counterparty due diligence FAIL: no valid KYB credential for liquidator 0x1545…69B6; Holder KYC attestation FAIL: no attestation by a trusted KYC issuer for liquidator 0x1545…69B6",
    "tx": null,
    "chainId": 560048
   }
  ]
 },
 "repo:liquidate": {
  "lines": [
   [
    300,
    null,
    "M9 · identified liquidator (Authorised FI) · attestation, then the cash leg at discount",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    5000,
    true,
    "M9 · LIQUIDATED · 6 legs",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0x936c1d6b8dd05a6c93fa11dd4e52ab170d7456c13fc780ef7e9f6c542b0db303",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0xc87c68809e382351fb83ad77c3b73e9353c569708fefb4170bc02b13554559e7",
    "chainId": 560048,
    "label": "liquidation-cash leg"
   },
   {
    "hash": "0x4416fb4e488017b9bed09d2dfe2a7bf5950c16ef310ca06ef58bb8e90ab02789",
    "chainId": 560048,
    "label": "liquidation-collateral leg"
   }
  ],
  "records": [
   {
    "id": "ER-20261026-002132",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:04.670Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-cash leg, Policy Wrapper wEURX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-liquidation-cash, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002133",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:04.829Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-liquidation-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002134",
    "actionType": "wrap",
    "time": "2026-10-26T20:08:26.207Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wEURX 0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "actor": "FXD (0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c)",
    "outcome": "9204.14 wEUR locked, 9204.14 wEURX issued",
    "tx": "0x936c1d6b8dd05a6c93fa11dd4e52ab170d7456c13fc780ef7e9f6c542b0db303",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002135",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:08:51.478Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wEURX 0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "actor": "FXD (0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c)",
    "outcome": "PASS, attestation CA-20261026-277c7c-liquidation-cash consumed, 9204.14 wEURX to FRBK (liquidation-cash leg)",
    "tx": "0xc87c68809e382351fb83ad77c3b73e9353c569708fefb4170bc02b13554559e7",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002136",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:09:12.925Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-277c7c-liquidation-collateral consumed, 100.0 wFUND to FXD (liquidation-collateral leg)",
    "tx": "0x4416fb4e488017b9bed09d2dfe2a7bf5950c16ef310ca06ef58bb8e90ab02789",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002137",
    "actionType": "liquidation",
    "time": "2026-10-26T20:09:12.925Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "FXD (0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c)",
    "outcome": "LIQUIDATED, 9204.14 wEURX supplied by the liquidator to the lender (debt repaid), 100.0 wFUND to the liquidator, enforced with CA-20261026-277c7c-liquidation-cash, CA-20261026-277c7c-liquidation-collateral",
    "tx": null,
    "chainId": 560048
   }
  ]
 },
 "repo-b": {
  "lines": [
   [
    300,
    null,
    "repo-b · started",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    1200,
    true,
    "M5 · GMRA-SGBK-FRBK-0001/0044 · 9204.14 wEURX against 100.0 wFUND · 3 Party Packets · price 98.4400 EUR",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    1500,
    true,
    "M6 · 2 attestations PASS (collateral: CA-20261026-277c7c-collateral · cash: CA-20261026-277c7c-cash)",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    null,
    "M7 · Enforcement, leg by leg · wrap what is missing, then each leg under policy",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    4000,
    true,
    "M7 · OPEN · LTV 93.50 % · 3 legs",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    2500,
    true,
    "M9 · price fell to 94.5024 EUR · LTV 97.39 % above 96.50 % · trigger ER-20261026-002128",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    3000,
    true,
    "M9 · REFUSED · unidentified liquidator: refused at evaluation, nothing submitted on chain (ER-20261026-002131)",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    null,
    "M9 · identified liquidator (Authorised FI) · attestation, cash leg at discount, collateral to the liquidator",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    5000,
    true,
    "M9 · LIQUIDATED · 6 legs",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0xfa519d96a1f559258174ae0a013a8368503b3df1eb36e4b85a6acae1116dadfc",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0x6531ee983f20ae158fb16afef80cb1d037287344f50dbba4c3d1c609da676361",
    "chainId": 560048,
    "label": "collateral leg"
   },
   {
    "hash": "0xc284703801bd994cf8668fc81b24289cf904d861ca431187aeb2f17dae73115c",
    "chainId": 560048,
    "label": "cash leg"
   },
   {
    "hash": "0x936c1d6b8dd05a6c93fa11dd4e52ab170d7456c13fc780ef7e9f6c542b0db303",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0xc87c68809e382351fb83ad77c3b73e9353c569708fefb4170bc02b13554559e7",
    "chainId": 560048,
    "label": "liquidation-cash leg"
   },
   {
    "hash": "0x4416fb4e488017b9bed09d2dfe2a7bf5950c16ef310ca06ef58bb8e90ab02789",
    "chainId": 560048,
    "label": "liquidation-collateral leg"
   }
  ],
  "records": [
   {
    "id": "ER-20261026-002117",
    "actionType": "envelope-construction",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "Singapore Bank (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "envelope created, 3 Party Packets, 9204.14 wEURX against 100.0 wFUND, Travel Rule data off-ledger (hashes on chain)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002118",
    "actionType": "settlement-basis",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "Programmable Compliance",
    "outcome": "deployed base: cross-border repo on Morpho Midnight (settlement node, UC3), the real repo rail; shown here: compliance enforced leg by leg on the Policy Wrappers (one attestation per leg); target: the composed wrapper on the Midnight pool",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002119",
    "actionType": "price-signed",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "98.4400 EUR per wFUND, scale 1e36, hash 0x105e8b2c, block 3893175",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002120",
    "actionType": "eligibility-decision",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Identity Manager",
    "actor": "Identity Manager",
    "outcome": "3 KYB credentials valid",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002121",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:06:17.992Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002122",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:06:18.143Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "cash leg, Policy Wrapper wEURX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-cash, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002123",
    "actionType": "wrap",
    "time": "2026-10-26T20:06:51.838Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "100.0 FUND locked, 100.0 wFUND issued",
    "tx": "0xfa519d96a1f559258174ae0a013a8368503b3df1eb36e4b85a6acae1116dadfc",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002124",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:07:37.303Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "PASS, attestation CA-20261026-277c7c-collateral consumed, 100.0 wFUND to FRBK (collateral leg)",
    "tx": "0x6531ee983f20ae158fb16afef80cb1d037287344f50dbba4c3d1c609da676361",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002125",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:08:03.163Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wEURX 0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-277c7c-cash consumed, 9204.14 wEURX to SGBK (cash leg)",
    "tx": "0xc284703801bd994cf8668fc81b24289cf904d861ca431187aeb2f17dae73115c",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002126",
    "actionType": "repo-opened",
    "time": "2026-10-26T20:08:03.163Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "service",
    "outcome": "OPEN, 9204.14 wEURX to the borrower, 100.0 wFUND to the lender, rate 2.90 % p.a., maturity 2026-11-02, LTV 93.50 %",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002127",
    "actionType": "price-signed",
    "time": "2026-10-26T20:08:03.301Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "94.5024 EUR (previous 98.4400), LTV 97.39 % against 96.50 %, isHealthy false, hash 0x9ad92312",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002128",
    "actionType": "liquidation-trigger",
    "time": "2026-10-26T20:08:03.301Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "service (health from the signed price)",
    "outcome": "LTV 97.39 % above the threshold 96.50 %: position to liquidate",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002129",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:03.935Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-cash leg, Policy Wrapper wEURX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "REJECT, Counterparty due diligence FAIL, Holder KYC attestation FAIL, attestation CA-20261026-277c7c-liquidation-cash, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002130",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:04.114Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "REJECT, Investor eligibility FAIL, Counterparty due diligence FAIL, Holder KYC attestation FAIL, attestation CA-20261026-277c7c-liquidation-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002131",
    "actionType": "liquidation-not-submitted",
    "time": "2026-10-26T20:08:04.114Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "UNKNOWN (0x1545D7A970c6B59b48Aaaa03e44c82E93e7B69B6)",
    "outcome": "liquidation-cash leg not submitted, position still to liquidate: Counterparty due diligence FAIL: no valid KYB credential for liquidator 0x1545…69B6; Holder KYC attestation FAIL: no attestation by a trusted KYC issuer for liquidator 0x1545…69B6",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002132",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:04.670Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-cash leg, Policy Wrapper wEURX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-liquidation-cash, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002133",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:04.829Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-liquidation-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002134",
    "actionType": "wrap",
    "time": "2026-10-26T20:08:26.207Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wEURX 0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "actor": "FXD (0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c)",
    "outcome": "9204.14 wEUR locked, 9204.14 wEURX issued",
    "tx": "0x936c1d6b8dd05a6c93fa11dd4e52ab170d7456c13fc780ef7e9f6c542b0db303",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002135",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:08:51.478Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wEURX 0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "actor": "FXD (0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c)",
    "outcome": "PASS, attestation CA-20261026-277c7c-liquidation-cash consumed, 9204.14 wEURX to FRBK (liquidation-cash leg)",
    "tx": "0xc87c68809e382351fb83ad77c3b73e9353c569708fefb4170bc02b13554559e7",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002136",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:09:12.925Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-277c7c-liquidation-collateral consumed, 100.0 wFUND to FXD (liquidation-collateral leg)",
    "tx": "0x4416fb4e488017b9bed09d2dfe2a7bf5950c16ef310ca06ef58bb8e90ab02789",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002137",
    "actionType": "liquidation",
    "time": "2026-10-26T20:09:12.925Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "FXD (0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c)",
    "outcome": "LIQUIDATED, 9204.14 wEURX supplied by the liquidator to the lender (debt repaid), 100.0 wFUND to the liquidator, enforced with CA-20261026-277c7c-liquidation-cash, CA-20261026-277c7c-liquidation-collateral",
    "tx": null,
    "chainId": 560048
   }
  ]
 },
 "repo-b-happy": {
  "lines": [
   [
    300,
    null,
    "repo-b-happy · started",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    1200,
    true,
    "M5 · GMRA-SGBK-FRBK-0001/0044 · 9204.14 wEURX against 100.0 wFUND · 3 Party Packets · price 98.4400 EUR",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    1500,
    true,
    "M6 · 2 attestations PASS (collateral: CA-20261026-277c7c-collateral · cash: CA-20261026-277c7c-cash)",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    null,
    "M7 · Enforcement, leg by leg · wrap what is missing, then each leg under policy",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    4000,
    true,
    "M7 · OPEN · LTV 93.50 % · 3 legs",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    2500,
    true,
    "M9 · price fell to 94.5024 EUR · LTV 97.39 % above 96.50 % · trigger ER-20261026-002128",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    null,
    "M9 · identified liquidator (Authorised FI) · attestation, cash leg at discount, collateral to the liquidator",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    5000,
    true,
    "M9 · LIQUIDATED · 6 legs",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0xfa519d96a1f559258174ae0a013a8368503b3df1eb36e4b85a6acae1116dadfc",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0x6531ee983f20ae158fb16afef80cb1d037287344f50dbba4c3d1c609da676361",
    "chainId": 560048,
    "label": "collateral leg"
   },
   {
    "hash": "0xc284703801bd994cf8668fc81b24289cf904d861ca431187aeb2f17dae73115c",
    "chainId": 560048,
    "label": "cash leg"
   },
   {
    "hash": "0x936c1d6b8dd05a6c93fa11dd4e52ab170d7456c13fc780ef7e9f6c542b0db303",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0xc87c68809e382351fb83ad77c3b73e9353c569708fefb4170bc02b13554559e7",
    "chainId": 560048,
    "label": "liquidation-cash leg"
   },
   {
    "hash": "0x4416fb4e488017b9bed09d2dfe2a7bf5950c16ef310ca06ef58bb8e90ab02789",
    "chainId": 560048,
    "label": "liquidation-collateral leg"
   }
  ],
  "records": [
   {
    "id": "ER-20261026-002117",
    "actionType": "envelope-construction",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "Singapore Bank (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "envelope created, 3 Party Packets, 9204.14 wEURX against 100.0 wFUND, Travel Rule data off-ledger (hashes on chain)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002118",
    "actionType": "settlement-basis",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "Programmable Compliance",
    "outcome": "deployed base: cross-border repo on Morpho Midnight (settlement node, UC3), the real repo rail; shown here: compliance enforced leg by leg on the Policy Wrappers (one attestation per leg); target: the composed wrapper on the Midnight pool",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002119",
    "actionType": "price-signed",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "98.4400 EUR per wFUND, scale 1e36, hash 0x105e8b2c, block 3893175",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002120",
    "actionType": "eligibility-decision",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Identity Manager",
    "actor": "Identity Manager",
    "outcome": "3 KYB credentials valid",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002121",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:06:17.992Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002122",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:06:18.143Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "cash leg, Policy Wrapper wEURX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-cash, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002123",
    "actionType": "wrap",
    "time": "2026-10-26T20:06:51.838Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "100.0 FUND locked, 100.0 wFUND issued",
    "tx": "0xfa519d96a1f559258174ae0a013a8368503b3df1eb36e4b85a6acae1116dadfc",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002124",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:07:37.303Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "PASS, attestation CA-20261026-277c7c-collateral consumed, 100.0 wFUND to FRBK (collateral leg)",
    "tx": "0x6531ee983f20ae158fb16afef80cb1d037287344f50dbba4c3d1c609da676361",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002125",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:08:03.163Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wEURX 0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-277c7c-cash consumed, 9204.14 wEURX to SGBK (cash leg)",
    "tx": "0xc284703801bd994cf8668fc81b24289cf904d861ca431187aeb2f17dae73115c",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002126",
    "actionType": "repo-opened",
    "time": "2026-10-26T20:08:03.163Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "service",
    "outcome": "OPEN, 9204.14 wEURX to the borrower, 100.0 wFUND to the lender, rate 2.90 % p.a., maturity 2026-11-02, LTV 93.50 %",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002127",
    "actionType": "price-signed",
    "time": "2026-10-26T20:08:03.301Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "94.5024 EUR (previous 98.4400), LTV 97.39 % against 96.50 %, isHealthy false, hash 0x9ad92312",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002128",
    "actionType": "liquidation-trigger",
    "time": "2026-10-26T20:08:03.301Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "service (health from the signed price)",
    "outcome": "LTV 97.39 % above the threshold 96.50 %: position to liquidate",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002132",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:04.670Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-cash leg, Policy Wrapper wEURX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-liquidation-cash, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002133",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:04.829Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-liquidation-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002134",
    "actionType": "wrap",
    "time": "2026-10-26T20:08:26.207Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wEURX 0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "actor": "FXD (0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c)",
    "outcome": "9204.14 wEUR locked, 9204.14 wEURX issued",
    "tx": "0x936c1d6b8dd05a6c93fa11dd4e52ab170d7456c13fc780ef7e9f6c542b0db303",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002135",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:08:51.478Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wEURX 0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "actor": "FXD (0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c)",
    "outcome": "PASS, attestation CA-20261026-277c7c-liquidation-cash consumed, 9204.14 wEURX to FRBK (liquidation-cash leg)",
    "tx": "0xc87c68809e382351fb83ad77c3b73e9353c569708fefb4170bc02b13554559e7",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002136",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:09:12.925Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-277c7c-liquidation-collateral consumed, 100.0 wFUND to FXD (liquidation-collateral leg)",
    "tx": "0x4416fb4e488017b9bed09d2dfe2a7bf5950c16ef310ca06ef58bb8e90ab02789",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002137",
    "actionType": "liquidation",
    "time": "2026-10-26T20:09:12.925Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "FXD (0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c)",
    "outcome": "LIQUIDATED, 9204.14 wEURX supplied by the liquidator to the lender (debt repaid), 100.0 wFUND to the liquidator, enforced with CA-20261026-277c7c-liquidation-cash, CA-20261026-277c7c-liquidation-collateral",
    "tx": null,
    "chainId": 560048
   }
  ]
 },
 "repo-b-refused": {
  "lines": [
   [
    300,
    null,
    "repo-b-refused · started",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    1200,
    true,
    "M5 · GMRA-SGBK-FRBK-0001/0044 · 9204.14 wEURX against 100.0 wFUND · 3 Party Packets · price 98.4400 EUR",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    1500,
    true,
    "M6 · 2 attestations PASS (collateral: CA-20261026-277c7c-collateral · cash: CA-20261026-277c7c-cash)",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    null,
    "M7 · Enforcement, leg by leg · wrap what is missing, then each leg under policy",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    4000,
    true,
    "M7 · OPEN · LTV 93.50 % · 3 legs",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    2500,
    true,
    "M9 · price fell to 94.5024 EUR · LTV 97.39 % above 96.50 % · trigger ER-20261026-002128",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    3000,
    true,
    "M9 · REFUSED · unidentified liquidator: refused at evaluation, nothing submitted on chain (ER-20261026-002131)",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    true,
    "M9 · the position stays OPEN: nothing was submitted, the collateral is still to liquidate",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0001/0044",
     "uetr": "0x2fa4b4da974d9b48ecdd4c2004277c7c"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0xfa519d96a1f559258174ae0a013a8368503b3df1eb36e4b85a6acae1116dadfc",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0x6531ee983f20ae158fb16afef80cb1d037287344f50dbba4c3d1c609da676361",
    "chainId": 560048,
    "label": "collateral leg"
   },
   {
    "hash": "0xc284703801bd994cf8668fc81b24289cf904d861ca431187aeb2f17dae73115c",
    "chainId": 560048,
    "label": "cash leg"
   }
  ],
  "records": [
   {
    "id": "ER-20261026-002117",
    "actionType": "envelope-construction",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "Singapore Bank (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "envelope created, 3 Party Packets, 9204.14 wEURX against 100.0 wFUND, Travel Rule data off-ledger (hashes on chain)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002118",
    "actionType": "settlement-basis",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "Programmable Compliance",
    "outcome": "deployed base: cross-border repo on Morpho Midnight (settlement node, UC3), the real repo rail; shown here: compliance enforced leg by leg on the Policy Wrappers (one attestation per leg); target: the composed wrapper on the Midnight pool",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002119",
    "actionType": "price-signed",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "98.4400 EUR per wFUND, scale 1e36, hash 0x105e8b2c, block 3893175",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002120",
    "actionType": "eligibility-decision",
    "time": "2026-10-26T20:06:17.774Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Identity Manager",
    "actor": "Identity Manager",
    "outcome": "3 KYB credentials valid",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002121",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:06:17.992Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002122",
    "actionType": "compliance-evaluation",
    "time": "2026-10-26T20:06:18.143Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "cash leg, Policy Wrapper wEURX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261026-277c7c-cash, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002123",
    "actionType": "wrap",
    "time": "2026-10-26T20:06:51.838Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "100.0 FUND locked, 100.0 wFUND issued",
    "tx": "0xfa519d96a1f559258174ae0a013a8368503b3df1eb36e4b85a6acae1116dadfc",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002124",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:07:37.303Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde)",
    "outcome": "PASS, attestation CA-20261026-277c7c-collateral consumed, 100.0 wFUND to FRBK (collateral leg)",
    "tx": "0x6531ee983f20ae158fb16afef80cb1d037287344f50dbba4c3d1c609da676361",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002125",
    "actionType": "transfer-under-policy",
    "time": "2026-10-26T20:08:03.163Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Policy Wrapper wEURX 0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "actor": "FRBK (0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38)",
    "outcome": "PASS, attestation CA-20261026-277c7c-cash consumed, 9204.14 wEURX to SGBK (cash leg)",
    "tx": "0xc284703801bd994cf8668fc81b24289cf904d861ca431187aeb2f17dae73115c",
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002126",
    "actionType": "repo-opened",
    "time": "2026-10-26T20:08:03.163Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "service",
    "outcome": "OPEN, 9204.14 wEURX to the borrower, 100.0 wFUND to the lender, rate 2.90 % p.a., maturity 2026-11-02, LTV 93.50 %",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002127",
    "actionType": "price-signed",
    "time": "2026-10-26T20:08:03.301Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "94.5024 EUR (previous 98.4400), LTV 97.39 % against 96.50 %, isHealthy false, hash 0x9ad92312",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002128",
    "actionType": "liquidation-trigger",
    "time": "2026-10-26T20:08:03.301Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "service (health from the signed price)",
    "outcome": "LTV 97.39 % above the threshold 96.50 %: position to liquidate",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002129",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:03.935Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-cash leg, Policy Wrapper wEURX",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "REJECT, Counterparty due diligence FAIL, Holder KYC attestation FAIL, attestation CA-20261026-277c7c-liquidation-cash, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002130",
    "actionType": "liquidation-evaluation",
    "time": "2026-10-26T20:08:04.114Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "liquidation-collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "REJECT, Investor eligibility FAIL, Counterparty due diligence FAIL, Holder KYC attestation FAIL, attestation CA-20261026-277c7c-liquidation-collateral, policy 2026.09-02 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261026-002131",
    "actionType": "liquidation-not-submitted",
    "time": "2026-10-26T20:08:04.114Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0001/0044",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0001/0044",
    "actor": "UNKNOWN (0x1545D7A970c6B59b48Aaaa03e44c82E93e7B69B6)",
    "outcome": "liquidation-cash leg not submitted, position still to liquidate: Counterparty due diligence FAIL: no valid KYB credential for liquidator 0x1545…69B6; Holder KYC attestation FAIL: no attestation by a trusted KYC issuer for liquidator 0x1545…69B6",
    "tx": null,
    "chainId": 560048
   }
  ]
 }
};
(function () {
  var M = window.MOCK;
  // a whole-flow card from the parts of ONE recorded run: their lines in order, the parts' own start and end lines left out
  function compose(name, set, parts, tail) {
    var recs = parts.map(function (p) { return set[p]; });
    if (recs.some(function (x) { return !x; })) return null;
    var ref = recs[0].lines[0][3];
    var lines = [[300, null, name + ' \u00b7 started', ref]];
    recs.forEach(function (x) { x.lines.forEach(function (l) { if (l[2] !== 'done' && !/ \u00b7 started$/.test(l[2])) lines.push(l); }); });
    (tail || []).forEach(function (t) { lines.push([300, true, t, ref]); });
    lines.push([300, true, 'done', ref]);
    return { lines: lines, txs: recs.reduce(function (a, x) { return a.concat(x.txs || []); }, []), records: recs.reduce(function (a, x) { return a.concat(x.records || []); }, []) };
  }
  var STAY = 'M9 \u00b7 the position stays OPEN: nothing was submitted, the collateral is still to liquidate';
  M.opsRepo2c = Object.assign({}, M.ops2c || {}, {
 "repo:open-c-td": {
  "lines": [
   [
    300,
    null,
    "repo:open-c-td · started",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    1200,
    true,
    "M5 · GMRA-SGBK-FRBK-0002/0008 · 8673.0284905 wtEUR-TD against 100.0 wFUND · 3 Party Packets · price 92.7597 EUR",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    1500,
    true,
    "M6 · 2 attestations PASS (collateral: CA-20261101-a7a4ea-collateral · cash: CA-20261101-a7a4ea-cash)",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    300,
    null,
    "M7 · Enforcement, leg by leg · wrap what is missing, then each leg under policy",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    4000,
    true,
    "M7 · OPEN · LTV 93.50 % · 3 legs",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0x8d813d8c869c9c748758525dfdcd42f1fae423a8ff0a83d1e7d4561c1d2c6294",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0xe26cad2624d20a97a91c99322b844843d07c07d7e7a2eebc8df7b87a363ed32d",
    "chainId": 560048,
    "label": "collateral leg"
   },
   {
    "hash": "0x82bb53e06fefce8685793499ac9394b7073b675092f1aa59d311e1bace2e2247",
    "chainId": 6565,
    "label": "cash leg"
   }
  ],
  "records": [
   {
    "id": "ER-20261101-002432",
    "actionType": "envelope-construction",
    "time": "2026-11-01T22:44:01.844Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "Singapore Bank (0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966)",
    "outcome": "envelope created, 3 Party Packets, 8673.0284905 wtEUR-TD against 100.0 wFUND, Travel Rule data off-ledger (hashes on chain)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002433",
    "actionType": "settlement-basis",
    "time": "2026-11-01T22:44:01.844Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "Programmable Compliance",
    "outcome": "two ledgers: the collateral wFUND on Hoodi (Ethereum), the cash wtEUR-TD on Shared Ledger (private ledger); the two ledgers share no transaction, so each leg settles under its own Policy Wrapper and attestation, one after the other, and the gap between them is recorded",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002434",
    "actionType": "price-signed",
    "time": "2026-11-01T22:44:01.844Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "92.7597 EUR = NAV 107.0000 USD x 0.866912746 EUR/USD (FX provider 0xa16174b5, Hoodi block 3932415) per wFUND, scale 1e36, hash 0xa4f50ac7, block 3932415",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002435",
    "actionType": "eligibility-decision",
    "time": "2026-11-01T22:44:01.844Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Identity Manager",
    "actor": "Identity Manager",
    "outcome": "3 KYB credentials valid",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002436",
    "actionType": "compliance-evaluation",
    "time": "2026-11-01T22:44:03.956Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261101-a7a4ea-collateral, policy 2026.10-01 (v12)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002437",
    "actionType": "compliance-evaluation",
    "time": "2026-11-01T22:44:04.160Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "cash leg, Policy Wrapper wtEUR-TD on Shared Ledger",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261101-a7a4ea-cash, policy 2026.10-01 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002438",
    "actionType": "wrap",
    "time": "2026-11-01T22:44:25.769Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966)",
    "outcome": "100.0 FUND locked, 100.0 wFUND issued",
    "tx": "0x8d813d8c869c9c748758525dfdcd42f1fae423a8ff0a83d1e7d4561c1d2c6294",
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002439",
    "actionType": "transfer-under-policy",
    "time": "2026-11-01T22:45:03.019Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966)",
    "outcome": "PASS, attestation CA-20261101-a7a4ea-collateral consumed, 100.0 wFUND to FRBK (collateral leg)",
    "tx": "0xe26cad2624d20a97a91c99322b844843d07c07d7e7a2eebc8df7b87a363ed32d",
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002440",
    "actionType": "transfer-under-policy",
    "time": "2026-11-01T22:45:15.538Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Policy Wrapper wtEUR-TD 0x10B5967C189A36d5D0dB5Ac9bbb45fF176Da123B",
    "actor": "FRBK (0x653943f51e220D9910C324dD728749D346E4C5D1)",
    "outcome": "PASS, attestation CA-20261101-a7a4ea-cash consumed, 8673.0284905 wtEUR-TD to SGBK (cash leg)",
    "tx": "0x82bb53e06fefce8685793499ac9394b7073b675092f1aa59d311e1bace2e2247",
    "chainId": 6565
   },
   {
    "id": "ER-20261101-002441",
    "actionType": "cross-ledger-gap",
    "time": "2026-11-01T22:45:15.572Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "service (block timestamps of the two ledgers)",
    "outcome": "collateral leg on Hoodi block 3932421, then cash leg on Shared Ledger block 2070574, 13 s apart: the two ledgers share no transaction; in between, the borrower had delivered the collateral and did not yet hold the cash",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002442",
    "actionType": "repo-opened",
    "time": "2026-11-01T22:45:15.572Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "service",
    "outcome": "OPEN, 8673.0284905 wtEUR-TD to the borrower, 100.0 wFUND to the lender, rate 2.90 % p.a., maturity 2026-11-08, LTV 93.50 %",
    "tx": null,
    "chainId": 560048
   }
  ]
 },
 "repo-c-td": {
  "lines": [
   [
    300,
    null,
    "repo-c-td · started",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    1200,
    true,
    "M5 · GMRA-SGBK-FRBK-0002/0008 · 8673.0284905 wtEUR-TD against 100.0 wFUND · 3 Party Packets · price 92.7597 EUR",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    1500,
    true,
    "M6 · 2 attestations PASS (collateral: CA-20261101-a7a4ea-collateral · cash: CA-20261101-a7a4ea-cash)",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    300,
    null,
    "M7 · Enforcement, leg by leg · wrap what is missing, then each leg under policy",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    4000,
    true,
    "M7 · OPEN · LTV 93.50 % · 3 legs",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    2500,
    true,
    "M9 · price fell to 89.0493 EUR (NAV 102.7200 USD) · LTV 97.39 % above 96.50 % · trigger ER-20261101-002444",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    3000,
    true,
    "M9 · REFUSED · unidentified liquidator: refused at evaluation, nothing submitted on chain (ER-20261101-002447)",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    300,
    null,
    "M9 · identified liquidator (Authorised FI) · attestation, cash leg at discount, collateral to the liquidator",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    5000,
    true,
    "M9 · LIQUIDATED · 6 legs",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ],
   [
    300,
    true,
    "done",
    {
     "id": "GMRA-SGBK-FRBK-0002/0008",
     "uetr": "0xf7bcc4b83b20097b0efd90ef6ea7a4ea"
    }
   ]
  ],
  "txs": [
   {
    "hash": "0x8d813d8c869c9c748758525dfdcd42f1fae423a8ff0a83d1e7d4561c1d2c6294",
    "chainId": 560048,
    "label": "wrap"
   },
   {
    "hash": "0xe26cad2624d20a97a91c99322b844843d07c07d7e7a2eebc8df7b87a363ed32d",
    "chainId": 560048,
    "label": "collateral leg"
   },
   {
    "hash": "0x82bb53e06fefce8685793499ac9394b7073b675092f1aa59d311e1bace2e2247",
    "chainId": 6565,
    "label": "cash leg"
   },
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
  ],
  "records": [
   {
    "id": "ER-20261101-002432",
    "actionType": "envelope-construction",
    "time": "2026-11-01T22:44:01.844Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "Singapore Bank (0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966)",
    "outcome": "envelope created, 3 Party Packets, 8673.0284905 wtEUR-TD against 100.0 wFUND, Travel Rule data off-ledger (hashes on chain)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002433",
    "actionType": "settlement-basis",
    "time": "2026-11-01T22:44:01.844Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "Programmable Compliance",
    "outcome": "two ledgers: the collateral wFUND on Hoodi (Ethereum), the cash wtEUR-TD on Shared Ledger (private ledger); the two ledgers share no transaction, so each leg settles under its own Policy Wrapper and attestation, one after the other, and the gap between them is recorded",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002434",
    "actionType": "price-signed",
    "time": "2026-11-01T22:44:01.844Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "92.7597 EUR = NAV 107.0000 USD x 0.866912746 EUR/USD (FX provider 0xa16174b5, Hoodi block 3932415) per wFUND, scale 1e36, hash 0xa4f50ac7, block 3932415",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002435",
    "actionType": "eligibility-decision",
    "time": "2026-11-01T22:44:01.844Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Identity Manager",
    "actor": "Identity Manager",
    "outcome": "3 KYB credentials valid",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002436",
    "actionType": "compliance-evaluation",
    "time": "2026-11-01T22:44:03.956Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261101-a7a4ea-collateral, policy 2026.10-01 (v12)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002437",
    "actionType": "compliance-evaluation",
    "time": "2026-11-01T22:44:04.160Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "cash leg, Policy Wrapper wtEUR-TD on Shared Ledger",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261101-a7a4ea-cash, policy 2026.10-01 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002438",
    "actionType": "wrap",
    "time": "2026-11-01T22:44:25.769Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966)",
    "outcome": "100.0 FUND locked, 100.0 wFUND issued",
    "tx": "0x8d813d8c869c9c748758525dfdcd42f1fae423a8ff0a83d1e7d4561c1d2c6294",
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002439",
    "actionType": "transfer-under-policy",
    "time": "2026-11-01T22:45:03.019Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "SGBK (0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966)",
    "outcome": "PASS, attestation CA-20261101-a7a4ea-collateral consumed, 100.0 wFUND to FRBK (collateral leg)",
    "tx": "0xe26cad2624d20a97a91c99322b844843d07c07d7e7a2eebc8df7b87a363ed32d",
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002440",
    "actionType": "transfer-under-policy",
    "time": "2026-11-01T22:45:15.538Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Policy Wrapper wtEUR-TD 0x10B5967C189A36d5D0dB5Ac9bbb45fF176Da123B",
    "actor": "FRBK (0x653943f51e220D9910C324dD728749D346E4C5D1)",
    "outcome": "PASS, attestation CA-20261101-a7a4ea-cash consumed, 8673.0284905 wtEUR-TD to SGBK (cash leg)",
    "tx": "0x82bb53e06fefce8685793499ac9394b7073b675092f1aa59d311e1bace2e2247",
    "chainId": 6565
   },
   {
    "id": "ER-20261101-002441",
    "actionType": "cross-ledger-gap",
    "time": "2026-11-01T22:45:15.572Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "service (block timestamps of the two ledgers)",
    "outcome": "collateral leg on Hoodi block 3932421, then cash leg on Shared Ledger block 2070574, 13 s apart: the two ledgers share no transaction; in between, the borrower had delivered the collateral and did not yet hold the cash",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002442",
    "actionType": "repo-opened",
    "time": "2026-11-01T22:45:15.572Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "service",
    "outcome": "OPEN, 8673.0284905 wtEUR-TD to the borrower, 100.0 wFUND to the lender, rate 2.90 % p.a., maturity 2026-11-08, LTV 93.50 %",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002443",
    "actionType": "price-signed",
    "time": "2026-11-01T22:45:18.678Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "wFUND reference price",
    "actor": "service oracle 0xB7e6B9eA626ef4348271a518ae17f9298191b1f8",
    "outcome": "89.0493 EUR = NAV 102.7200 USD x 0.866912746 EUR/USD (FX provider 0xa16174b5, Hoodi block 3932422) (previous 92.7597), LTV 97.39 % against 96.50 %, isHealthy false, hash 0x1b3b48b1",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002444",
    "actionType": "liquidation-trigger",
    "time": "2026-11-01T22:45:18.678Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "service (health from the signed price)",
    "outcome": "LTV 97.39 % above the threshold 96.50 %: position to liquidate",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002445",
    "actionType": "liquidation-evaluation",
    "time": "2026-11-01T22:45:34.714Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "liquidation-cash leg, Policy Wrapper wtEUR-TD on Shared Ledger",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "REJECT, Counterparty due diligence FAIL, Holder KYC attestation FAIL, attestation CA-20261101-a7a4ea-liquidation-cash, policy 2026.10-01 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002446",
    "actionType": "liquidation-evaluation",
    "time": "2026-11-01T22:45:41.193Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "liquidation-collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "REJECT, Investor eligibility FAIL, Counterparty due diligence FAIL, Holder KYC attestation FAIL, attestation CA-20261101-a7a4ea-liquidation-collateral, policy 2026.10-01 (v12)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002447",
    "actionType": "liquidation-not-submitted",
    "time": "2026-11-01T22:45:41.193Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "UNKNOWN (0x8132A38D34Cd6E313B09942B60888F05Ff2eb689)",
    "outcome": "liquidation-cash leg not submitted, position still to liquidate: Counterparty due diligence FAIL: no valid KYB credential for liquidator 0x8132…b689; Holder KYC attestation FAIL: no attestation by a trusted KYC issuer for liquidator 0x8132…b689",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002448",
    "actionType": "liquidation-evaluation",
    "time": "2026-11-01T22:46:06.566Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "liquidation-cash leg, Policy Wrapper wtEUR-TD on Shared Ledger",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261101-a7a4ea-liquidation-cash, policy 2026.10-01 (v9)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002449",
    "actionType": "liquidation-evaluation",
    "time": "2026-11-01T22:46:07.793Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "liquidation-collateral leg, Policy Wrapper wFUND",
    "actor": "Compliance Rules Engine (service)",
    "outcome": "PASS, Investor eligibility PASS, Counterparty due diligence PASS, Holder KYC attestation PASS, attestation CA-20261101-a7a4ea-liquidation-collateral, policy 2026.10-01 (v12)",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002450",
    "actionType": "wrap",
    "time": "2026-11-01T22:46:20.164Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Policy Wrapper wtEUR-TD 0x10B5967C189A36d5D0dB5Ac9bbb45fF176Da123B",
    "actor": "LQFI (0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7)",
    "outcome": "8673.0284905 tEUR-TD locked, 8673.0284905 wtEUR-TD issued",
    "tx": "0x07fd1f6ce586e4cfeade5b32bae27b90404b35e7607f277f38461318755f05af",
    "chainId": 6565
   },
   {
    "id": "ER-20261101-002451",
    "actionType": "transfer-under-policy",
    "time": "2026-11-01T22:46:28.451Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Policy Wrapper wtEUR-TD 0x10B5967C189A36d5D0dB5Ac9bbb45fF176Da123B",
    "actor": "LQFI (0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7)",
    "outcome": "PASS, attestation CA-20261101-a7a4ea-liquidation-cash consumed, 8673.0284905 wtEUR-TD to FRBK (liquidation-cash leg)",
    "tx": "0x44e73d20d6ab1c63b6fb114a4ea01adae313969ea7fa4fec6e24333c65be8e8e",
    "chainId": 6565
   },
   {
    "id": "ER-20261101-002452",
    "actionType": "transfer-under-policy",
    "time": "2026-11-01T22:47:01.950Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Policy Wrapper wFUND 0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "actor": "FRBK (0x653943f51e220D9910C324dD728749D346E4C5D1)",
    "outcome": "PASS, attestation CA-20261101-a7a4ea-liquidation-collateral consumed, 100.0 wFUND to LQFI (liquidation-collateral leg)",
    "tx": "0xe68608ba4493b5144bb70aa1cbce6a120c2ded85f14c086bfa2db07f34007394",
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002453",
    "actionType": "cross-ledger-gap",
    "time": "2026-11-01T22:47:01.986Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "service (block timestamps of the two ledgers)",
    "outcome": "liquidation-cash leg on Shared Ledger block 2070578, then liquidation-collateral leg on Hoodi block 3932429, 33 s apart: the two ledgers share no transaction; in between, the liquidator had paid the lender and did not yet hold the collateral",
    "tx": null,
    "chainId": 560048
   },
   {
    "id": "ER-20261101-002454",
    "actionType": "liquidation",
    "time": "2026-11-01T22:47:01.986Z",
    "transactionOrEventId": "GMRA-SGBK-FRBK-0002/0008",
    "affectedObject": "Repo GMRA-SGBK-FRBK-0002/0008",
    "actor": "LQFI (0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7)",
    "outcome": "LIQUIDATED, 8673.0284905 wtEUR-TD supplied by the liquidator to the lender (debt repaid), 100.0 wFUND to the liquidator, enforced with CA-20261101-a7a4ea-liquidation-cash, CA-20261101-a7a4ea-liquidation-collateral",
    "tx": null,
    "chainId": 560048
   }
  ]
 }
});
  M.opsRepo2d = Object.assign({}, M.ops || {});
  var d = M.opsRepo2d;
  var x = compose('repo-d', d, ['repo:open-d', 'repo:price-down', 'repo:liquidate-unidentified', 'repo:liquidate']); if (x) d['repo-d'] = x;
  x = compose('repo-d-happy', d, ['repo:open-d', 'repo:price-down', 'repo:liquidate']); if (x) d['repo-d-happy'] = x;
  x = compose('repo-d-refused', d, ['repo:open-d', 'repo:price-down', 'repo:liquidate-unidentified'], [STAY]); if (x) d['repo-d-refused'] = x;
})();
window.MOCK.books = Object.assign(window.MOCK.books || {}, {
 "repo-2a": {
  "rows": [
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "fr",
    "role": "French FI",
    "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
    "symbol": "t-EUTBL",
    "token": "0x090DD543ab700fFB0C32045Cd3c85dfDFb3B9265",
    "decimals": 6,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "fr",
    "role": "French FI",
    "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
    "symbol": "wtEUTBL",
    "token": "0x28f2E379d1F9BAeC06D5D62CEf71A7f9f0C19BAd",
    "decimals": 6,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "fr",
    "role": "French FI",
    "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
    "symbol": "wSGDX",
    "token": "0x415b12CE7A7d8C128E7758D564672053eB1a49aB",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
    "symbol": "wSGD",
    "token": "0x601409140a7c9d07010615871B3662d5a2C9b3E6",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
    "symbol": "wSGDX",
    "token": "0x415b12CE7A7d8C128E7758D564672053eB1a49aB",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
    "symbol": "wtEUTBL",
    "token": "0x28f2E379d1F9BAeC06D5D62CEf71A7f9f0C19BAd",
    "decimals": 6,
    "raw": null,
    "amount": null
   }
  ]
 },
 "repo-2b": {
  "rows": [
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
    "symbol": "FUND",
    "token": "0x2b3054820c039474aD3E6C0489B19762E3C982df",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
    "symbol": "wFUND",
    "token": "0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xadEe31407e2AdcA6B0f25Bd039DCe047B80AfAde",
    "symbol": "wEURX",
    "token": "0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "fr",
    "role": "French FI",
    "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
    "symbol": "wEURX",
    "token": "0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "fr",
    "role": "French FI",
    "address": "0x7C0984484391D6cD7bFc68d12D1fD3c48f1BbB38",
    "symbol": "wFUND",
    "token": "0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c",
    "symbol": "wEUR",
    "token": "0x0d0d295800b639907955150ea8E0d4d293c3057A",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c",
    "symbol": "wEURX",
    "token": "0xE2025750d6677220cd90c5aB6f938F5034D2BcB2",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0xD495Eb3de2a06b87591643Feeb5d95BA3Cb1B62c",
    "symbol": "wFUND",
    "token": "0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "decimals": 18,
    "raw": null,
    "amount": null
   }
  ]
 },
 "repo-2c": {
  "rows": [
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966",
    "symbol": "FUND",
    "token": "0x2b3054820c039474aD3E6C0489B19762E3C982df",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966",
    "symbol": "wFUND",
    "token": "0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "fr",
    "role": "French FI",
    "address": "0x653943f51e220D9910C324dD728749D346E4C5D1",
    "symbol": "wFUND",
    "token": "0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7",
    "symbol": "wFUND",
    "token": "0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "Shared ledger testnet",
    "chainId": 6565,
    "holder": "fr",
    "role": "French FI",
    "address": "0x653943f51e220D9910C324dD728749D346E4C5D1",
    "symbol": "wtEUR-CB",
    "token": "0x85bFc427bfe49530f2b3f18A00b04A7497d01d15",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "Shared ledger testnet",
    "chainId": 6565,
    "holder": "fr",
    "role": "French FI",
    "address": "0x653943f51e220D9910C324dD728749D346E4C5D1",
    "symbol": "wtEUR-TD",
    "token": "0x10B5967C189A36d5D0dB5Ac9bbb45fF176Da123B",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "Shared ledger testnet",
    "chainId": 6565,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966",
    "symbol": "wtEUR-CB",
    "token": "0x85bFc427bfe49530f2b3f18A00b04A7497d01d15",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "Shared ledger testnet",
    "chainId": 6565,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966",
    "symbol": "wtEUR-TD",
    "token": "0x10B5967C189A36d5D0dB5Ac9bbb45fF176Da123B",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "Shared ledger testnet",
    "chainId": 6565,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7",
    "symbol": "tEUR-CB",
    "token": "0x98eb2b8809725Fab754c9d61031aA2F5fbB5eADA",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "Shared ledger testnet",
    "chainId": 6565,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7",
    "symbol": "wtEUR-CB",
    "token": "0x85bFc427bfe49530f2b3f18A00b04A7497d01d15",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "Shared ledger testnet",
    "chainId": 6565,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7",
    "symbol": "tEUR-TD",
    "token": "0xcF39FB9605F782fDFa9c00b7E3B58EF153944e9C",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "Shared ledger testnet",
    "chainId": 6565,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7",
    "symbol": "wtEUR-TD",
    "token": "0x10B5967C189A36d5D0dB5Ac9bbb45fF176Da123B",
    "decimals": 18,
    "raw": null,
    "amount": null
   }
  ]
 },
 "repo-2d": {
  "rows": [
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966",
    "symbol": "FUND",
    "token": "0x2b3054820c039474aD3E6C0489B19762E3C982df",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966",
    "symbol": "wFUND",
    "token": "0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "sg",
    "role": "Singapore FI",
    "address": "0xaa58f9fec1c7c9aE347627914FA34eFC41Db5966",
    "symbol": "wEURX",
    "token": "0x4F98d6aab2774Df734815731da13b4A5DC900A5C",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "fr",
    "role": "French FI",
    "address": "0x653943f51e220D9910C324dD728749D346E4C5D1",
    "symbol": "wEURX",
    "token": "0x4F98d6aab2774Df734815731da13b4A5DC900A5C",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7",
    "symbol": "EURX",
    "token": "0x2e23b5a2A790AFF1d7431f7426C9FEEd9463519f",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7",
    "symbol": "wEURX",
    "token": "0x4F98d6aab2774Df734815731da13b4A5DC900A5C",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "lq",
    "role": "Authorised FI",
    "address": "0x5fAf26EDA0b31403074854A612d3a4Ae60EFEBB7",
    "symbol": "wFUND",
    "token": "0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "mkt",
    "role": "Morpho Blue market",
    "address": "0x22c4D7ddF3a53F1D066C4AEa9e802571c0e2F4E5",
    "symbol": "wEURX",
    "token": "0x4F98d6aab2774Df734815731da13b4A5DC900A5C",
    "decimals": 18,
    "raw": null,
    "amount": null
   },
   {
    "ledger": "International ledger",
    "chainId": 560048,
    "holder": "mkt",
    "role": "Morpho Blue market",
    "address": "0x22c4D7ddF3a53F1D066C4AEa9e802571c0e2F4E5",
    "symbol": "wFUND",
    "token": "0x24fa6428a7617780FB6F9D68FEe9052cA1D46882",
    "decimals": 18,
    "raw": null,
    "amount": null
   }
  ]
 }
});
