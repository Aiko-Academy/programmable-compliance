# vLEI test ecosystem and off-chain verifier

Off-chain part of the vLEI integration for the Programmable Compliance demonstration.
It covers KERI, ACDC, CESR and revocation by TEL. The Solidity part and the EIP-712 attester
are outside this folder.

Everything lives under `vlei/`. Network listeners are on 127.0.0.1 only. No `sudo`.

## Warning

- The root is a TEST root, created locally. It stands in for GLEIF External.
  This is not GLEIF, and nothing here claims otherwise.
- The LEIs are fictional. They start with `DEMO`, have valid ISO 17442 check digits,
  and their absence from the GLEIF register is proven (HTTP 404, see below).
- People carry generic names ("Head of Payments, FI FR").
- The "Transfer Mandate" schema is a demonstration schema, outside vLEI governance.

## What is real, what is test

| Element | Status |
|---|---|
| KERI AID, signed KEL, pre-rotation commitments, witness receipts at threshold | Real (keripy 1.2.14, Ed25519 and Blake3) |
| Delegation of the QVI by the root (as GLEIF External delegates a QVI) | Real (`dip` anchored by the root) |
| ACDC: SAIDs, official vLEI schemas, I2I edges | Real (WebOfTrust/vLEI 1.0.5 schemas, SAIDs recomputed) |
| IPEX exchanges (grant, admit) through the witness mailboxes | Real |
| TEL: registries without backers, issuance and revocation anchored in the issuer's KEL | Real |
| Presentations in CESR format | Real (`kli export` and `kli vc export --full`) |
| Root, QVI, entities, people | Test |
| LEI | Fictional, `DEMO` prefix, absent from GLEIF |
| Governance (identity verification, QVI contract, GLEIF multisig) | Absent: everything is single signature |

## Versions

| Component | Version | Pinning |
|---|---|---|
| Python | 3.12.14 (managed by uv) | `ecosystem.sh` |
| keri (keripy) | 1.2.14 | `requirements.lock`, with sha256 fingerprints |
| hio, lmdb, pysodium, falcon | 0.6.19, 1.7.5, 0.7.18, 4.2.0 | `requirements.lock` |
| libsodium | 1.0.20, compiled in `.deps/libsodium` | sha256 and minisign signature verified (`sources.lock`) |
| WebOfTrust/vLEI (schemas and vLEI-server) | tag 1.0.5, `6e1a33ddbf1537d1c7e12dc0dae409c2a58ffafa` | `sources.lock` |
| WebOfTrust/keripy (reference sources) | tag 1.2.14, `bab95c16e949b61398129a3e41a8f68bad84c94f` | `sources.lock` |
| GLEIF-IT/vlei-verifier (evaluated, not used) | tag 1.0.0, `e9d175b988aef0c7ab7cc96f18247589c0959e01` | `sources.lock` |

keri's dependencies are resolved at the publication date of keri 1.2.12 (`--exclude-newer
2026-03-05`), then keri is brought up to 1.2.14. Reason for this choice in "Upstream defects encountered".

## Topology

Three KERI witnesses (HTTP, 127.0.0.1:5642 to 5644) and a schema server (127.0.0.1:7723).
Each AID is witnessed by the three witnesses, threshold 2. The root moves to threshold 3 at the rotation
that `kli delegate confirm` performs to anchor the delegation of the QVI.

```
TEST root --QVI--> QVI (AID delegated by the root)
QVI --LE--> FI FR (DEMO00FIFRPAYER00119)        QVI --LE--> FI SG1 (DEMO00FISG1BENEF0172)
FI FR --OOR Auth--> QVI --OOR (auth edge, I2I)--> Head of Payments, FI FR
FI SG1 --OOR Auth--> QVI --OOR (auth edge, I2I)--> Head of Treasury, FI SG1
FI SG1 --ECR Auth--> QVI --ECR (auth edge, I2I)--> Head of Treasury, FI SG1
FI FR --OOR Auth--> QVI --OOR--> Former Head of Operations, FI FR   (revoked for the demonstration)
Head of Payments, FI FR --Transfer Mandate (oor edge, I2I)--> agent of FI FR
```

| Credential | Issuer | Holder | Schema |
|---|---|---|---|
| QVI | test root | QVI | `EBfdlu8R27Fbx-ehrqwImnK-8Cm79sqbAQ4MmvEAYqao` |
| LE (x2) | QVI | FI FR, FI SG1 | `ENPXp1vQzRF6JwIuS-mp2U8Uf1MoADoP_GqQ62VsDZWY` |
| OOR Auth (x3) | LE | QVI | `EKA57bKBKxr_kN7iN5i7lMUxpMG-s19dRcmov1iDxz-E` |
| OOR (x3) | QVI | person | `EBNaNu-M9P5cgrnfl2Fvymy4E_jvxxyjb70PRtiANlJy` |
| ECR Auth | FI SG1 | QVI | `EH6ekLjSr8V32WyFbGe1zXjTzFs9PkTYmupJ9H65O14g` |
| ECR (ACDC with nonces, `--private`) | QVI | person of FI SG1 | `EEy9PkikFcANV1l7EHukCeXqrzT1hNZjGlUk7wuMO5jw` |
| Transfer Mandate (x2, one expired) | person of FI FR | agent | `EGRu3n2o-pRa03-WoWSs3L51vbIi77FAJMjaVhm37kfK` |
| Trap OOR (negative test) | QVI | person of FI SG1 | OOR, LEI of FI FR on an authorization of FI SG1 |

The current AIDs and SAIDs are in `.etat/registre.json` (`./ecosystem.sh status`) and in the
`sorties/parties/*.json` records. They change at each `issue --reset`.

## Getting started

```
./ecosystem.sh install                 # venv, libsodium, pinned sources (idempotent)
./ecosystem.sh issue --reset   # reset, witnesses, AIDs, credentials, exports
./ecosystem.sh revoke                  # revokes the demonstration OOR by the QVI's registry
./ecosystem.sh renew-mandate           # reissues the agent's Transfer Mandate alone (30 days)
.venv/bin/python -m pytest                # tests (ecosystem running)
./ecosystem.sh status                    # processes, listeners, AIDs and SAIDs
./ecosystem.sh down                      # stop
```

`up` and `issue` are idempotent: a step already done is skipped (a second `issue` takes 2 s).
Each `kli` command is logged in `.etat/journal/kli.log`.

Salts and passphrases: generated at first use in `.etat/secrets/` (permissions 0600). They are
never printed nor passed as an argument: `tools/local_kli.py` injects them into the `kli` process.

## Verifier contract (for the EVM attester)

Call, from the repository root (paths are read from the caller's current folder):

```
vlei/vlei-verifier presentation --cesr <file|-> [--said <SAID>] --config vlei/sorties/config-verificateur.json
vlei/vlei-verifier mandate       --cesr <file|-> [--said <SAID>] --config ...
vlei/vlei-verifier intent    --cesr <file|-> [--said <SAID>] --config ... --amount 1000.00 --asset EURX [--a 2026-10-22T10:00:00Z]
vlei/vlei-verifier binding verify --binding <binding.json> --cesr <OOR> --config ... [--chain-id N] [--address 0x...]
```

| Point | Contract |
|---|---|
| Input | CESR text stream: holder's KEL, then `kli vc export --full` (issuers' KEL, registry and credential TEL, chained credentials). `-` reads standard input. |
| Configuration | `rootAid` (PINNED root, never deduced from the presentation), `allowedSchemas` (SAID), `witnesses` (AID to URL), `freshness`. |
| Output | A single JSON object on standard output, nothing else. |
| Return code | 0 verdict true, 1 verdict false, 2 usage or internal error (JSON with `error`). |
| Freshness | `required` (default): the KEL of each AID in the chain is re-read from its witnesses; an unreachable witness makes the verdict false. `optional`: re-read attempted, without rejection. `none`: presentation alone. |
| Measured latency | 0.62 to 0.67 s with witness re-read, 0.24 s without, 0.74 s for a mandate. |

Output fields:

| Field | Content |
|---|---|
| `verdict` | `true` only if `reasons` is empty |
| `reasons` | List of refusal reasons, in plain language |
| `lei`, `role`, `roleTitle` | Entity's LEI, `OOR`, `ECR` or `MANDAT`, role title (`officialRole` or `engagementContextRole`) |
| `credentialSaid`, `holderAid`, `issuerAid`, `schemaSaid`, `issuedAt` | Verified credential |
| `telStatus` | `issued` or `revoked`, at the moment of the check |
| `issuerChain[]` | From the presented credential up to the root: type, SAID, issuer, issued, LEI, TEL status, KEL anchoring, issuer key state |
| `checkedAt` | UTC instant of the check |
| `freshness` | For each AID: sn before and after re-read, number of witnesses reached |
| `mandate` | For a mandate: `agentAid`, `maxAmount`, `asset`, `validUntil`, `purpose`, `issuerAid`, `oorSaid` |
| `journalKeri` | Last diagnostic lines from keripy (escrows), for analyzing a refusal |

Real extract (OOR of FI FR, 2026-10-22T00:26:02Z):

```json
{
  "verdict": true,
  "lei": "DEMO00FIFRPAYER00119",
  "role": "OOR",
  "roleTitle": "Head of Payments",
  "credentialSaid": "EJGIztqZ-A0VL8yDqTVEp0VmUloZbA3AbiTlHq4p294g",
  "holderAid": "EK_1LNMeKYloyNJMM3Xa6ogCOg-hgkwSZWRUp9lV8CjT",
  "telStatus": "issued",
  "issuerChain": [{"type": "OOR", "issuer": "ELpUArO1UGFcT2oCQfPiQyxOamGlTRUXKNAVLdCFElyC", "telStatus": "issued"}, "..."],
  "checkedAt": "2026-10-22T00:26:02Z",
  "reasons": []
}
```

What the verifier checks, and by what means:

| Check | Mechanism |
|---|---|
| Signatures and key state | keripy's `Kevery`: signatures against current keys, pre-rotation, witness receipts at threshold, delegation anchoring |
| SAID integrity | keripy's ACDC parse, then explicit recomputation of the credential's SAID and of the attribute block |
| Issuance | `Tevery`: TEL `iss` event anchored by a seal in the issuer's KEL; keripy's `Verifier`: JSON schema and edges |
| Registry | The registry must be controlled by the credential's issuer (check added, keripy does not do it) |
| Chain | Expected shape by type: OOR to OOR Auth to LE to QVI; ECR likewise; mandate to OOR; I2I operator at each edge |
| Root | The QVI credential is issued by the pinned root, and the QVI's AID is delegated by it |
| Schemas | Allowed list of SAIDs; the schemas are loaded from the pinned files, SAIDs recomputed |
| LEI | Same LEI on LE, OOR Auth and OOR (or ECR); name and role identical between authorization and OOR |
| Revocation | TEL present, and revocation seal (rank 1) searched in the issuer's KEL re-read from the witnesses |

## Wallet binding

Declaration signed by the AID holding the OOR with its current KERI key:

```json
{"type":"vlei-wallet-binding","chainId":11155111,"address":"0x...","holderAid":"E...","credentialSaid":"E...","nonce":"...","validUntil":1792714363}
```

- Signed bytes: canonical JSON, sorted keys, no whitespace, UTF-8 (JCS form, RFC 8785, for this flat object).
- Signature: CESR indexed signature (Ed25519), produced by keripy's `Hab.sign`.
- Verification: OOR valid up to the root, `credentialSaid` equal to the presented OOR, `holderAid` equal to its
  issuer, signature valid against the CURRENT key state (KEL re-read from the witnesses) and threshold reached,
  `validUntil` not passed, `chainId` and `address` equal to the expected values (address case-insensitive).

```
vlei/vlei-verifier binding produce --holder pers-fifr --credential <SAID OOR> --chain-id 11155111 --address 0x... --duration 86400 --output f.json
vlei/vlei-verifier binding verify --binding f.json --cesr vlei/sorties/presentations/oor-pers-fifr.cesr --config ... --chain-id 11155111 --address 0x...
```

The bindings the live passes present are in `sorties/liaisons/` (`fi-<party>-<chainId>.json`), renewed by
`examples/corridor-fx/renew-bindings.sh`.
A key rotation invalidates any binding signed before it: this is measured (test `test_rotation.py`).
The EVM signature of the same declaration remains to be added on the wallet side.

## Transfer mandate

Schema `schemas/source/transfer-mandate.json`, published in `schemas/publies/transfer-mandate.json`,
SAID `EGRu3n2o-pRa03-WoWSs3L51vbIi77FAJMjaVhm37kfK`. Attributes: `agentAid`, `maxAmount` (decimal
string), `asset`, `validUntil` (ISO 8601), `purpose`, plus `i` (the agent) and `dt`. `oor` edge to
the issuer's OOR, I2I operator: the issuer of the mandate must be the holder of the OOR.

SAIDification by `kli saidify --label '$id'`, block by block then the whole schema
(`tools/saidifier_schema.py`). The procedure reproduces identically the SAIDs of the seven official
vLEI schemas (`--official-checks`), and the result equals that of `populateSAIDS` in the vLEI repository.

`check_intent(mandate, amount, asset, at_time)` (module `verifier/mandate.py`) refuses: mandate not
verified, amount above `maxAmount` (inclusive bound accepted), other asset, instant after
`validUntil`, amount not decimal or floating point.

The agent's mandate lasts `validiteJours` (30 days, `config/entities.json`) and `issue` never replaces
it. `./ecosystem.sh renew-mandate` reissues it alone: a new SAID, the same OOR edge and agent AID, then
the exports. Every AID, registry and other credential stays as it is, the pinned root included; the
previous mandate is neither revoked nor deleted, and `.etat/registre.json` keeps it under
`mandatsAnterieurs`. Its wallet binding names the credential, so renew it after:
`examples/corridor-fx/renew-bindings.sh --force`. The issuer's KEL gains one interaction event;
a verifier whose witnesses lack it still accepts the presentation, which carries that event and its
receipts (measured 2026-11-26).

## Revocation and freshness

`./ecosystem.sh revoke` revokes the OOR of "Former Head of Operations, FI FR" by the QVI's registry.
The `rev` event is anchored in the QVI's KEL and sent to the holder (`kli vc revoke --send`).

| Presentation (measurement of 2026-10-22, after revocation) | Freshness | Verdict |
|---|---|---|
| Exported after revocation (TEL with `rev`) | required | false, `revoked` |
| Exported before revocation (TEL without `rev`) | required | false: revocation seal found in the QVI's KEL read from the witnesses |
| Exported before revocation | none | true: without the witnesses, a stale presentation cannot be refused |
| Valid OOR, witnesses stopped | required | false, `freshness cannot be checked`, code 1 |

## Measured results

Measurements of 2026-10-22, on an Apple Silicon machine, UTC hours.

| Measurement | Result |
|---|---|
| Installation and issuance from scratch (`issue --reset`, venv, libsodium and sources removed beforehand) | 4 min 43 s, from 00:17:46 to 00:22:29 |
| Issuance alone (8 AIDs and the QVI delegation proxy, 5 registries, 14 credentials, IPEX grant and admit) | 251 s |
| `pytest` tests (default suite, 00:28:44Z) | `31 passed, 1 skipped in 13.32s` |
| Rotation test (active, `VLEI_TEST_ROTATION=1`) | `1 passed in 4.54s` |
| Listeners | 127.0.0.1:5642, 5643, 5644 and 7723, read by `lsof` at each `up` |
| Secrets | 22 values searched in 223 files outside `.etat/secrets` (logs, LMDB databases, outputs), 00:29Z: 0 occurrence |
| GLEIF proof (`sorties/preuve-lei-absents-gleif.json`) | 404 for the three `DEMO` LEIs, 200 for the positive control `506700GE1G29325QX363`, at 00:25:11Z (renewed at each `issue`) |

Tests covered: valid OORs (FI FR, FI SG1), valid ECR, altered credential, credential altered then
re-SAIDified, altered KEL signature (offline), wrong pinned root, schema outside the list, LEI
inconsistent on a credential keripy accepts, revoked OOR, stale presentation, command line contract
(JSON alone, codes 0, 1, 2), valid binding, other expected address, address modified after
signature, signed by another key, non-holder, expired binding, binding on a revoked OOR, mandate
within limits, above the ceiling, other asset, after expiry, floating point amount, expired mandate,
mandate schema outside the list, LEI check digits, GLEIF proof.

## Choice: keripy rather than GLEIF-IT/vlei-verifier

The verifier is built on keripy's classes (`Kevery`, `Tevery`, `Verifier`, `Schemer`),
without modifying them. vlei-verifier 1.0.0 is not reused:

- it pins `keri==1.2.12`; with keri 1.2.14, uv refuses the resolution ("your requirements are
  unsatisfiable");
- keri 1.2.12 does not allow building the ecosystem with hio 0.6.19 (see below);
- it is a stateful HTTP service with its own EBA policy ("EBA Data Submitter" role,
  report signing), which loads a GLEIF production root from a file relative to the current
  folder, and whose chain rules are hardcoded (no mandate schema);
- its attribute filters rely on `assert`, which raises an exception instead of returning a refusal.

## Upstream defects encountered

| Defect | Measured effect | Treatment |
|---|---|---|
| keri 1.2.12 and hio 0.6.19: `kli vc registry incept` passes `temp` to `Registry.make` | `ERR: Registry.make() got an unexpected keyword argument 'temp'` | keri 1.2.14, which fixes it |
| keri 1.2.12: `kli witness start --config-file` | `TypeError: Configer.get() got an unexpected keyword argument 'default'` | Own launcher `tools/witness.py`; the keri 1.2.14 code reads configuration differently (read, not exercised) |
| `kli witness start` listens in HTTP on 0.0.0.0 and in TCP on all interfaces | Non-local listener | `tools/witness.py`: same witness code, HTTP on 127.0.0.1, no TCP |
| vLEI-server listens on all interfaces | Non-local listener | `tools/schema_server.py`: same entry point `ACDCMaterialEnd`, on 127.0.0.1 |
| keripy's `Verifier` stores a revoked leaf credential (it only logs it) | A check on "credential stored" does not see the revocation | Explicit check of the TEL and the KEL |
| keripy's `Verifier` does not compare the registry controller to the credential's issuer (read in `processCredential`, not exercised by an attack) | Risk of issuing in another's name | Explicit check `registre.pre == emetteur` |
| The ECR schema requires the `u` field | `'u' is a required property` | ECR issued with `--private` |

## Limits and open questions

- The witnesses are on this machine, on 127.0.0.1. Elsewhere, `required` freshness fails. One must
  relaunch the ecosystem locally (new AIDs, new root to pin) or expose the witnesses,
  which has not been done (no port opened).
- The pinned root changes at each `issue --reset`: the EVM side must re-read it in
  `sorties/config-verificateur.json` or in the records.
- The three witnesses share one machine: no real fault tolerance, no duplication detection
  beyond what `Kevery` does. No TEL observer: the revocation is detected by the seal in the issuer's KEL,
  without re-reading the body of the `rev` event.
- Single signature everywhere. GLEIF's real root and the QVIs use multisignature AIDs.
- No cross-validation by GLEIF's verifier (incompatible keri version).
- The canonical form of the binding is not EIP-712: the attester will have to sign its own structure.
- `validUntil` (mandate, binding) is compared to the verifier's clock.
- The presentations in `sorties/presentations/` are tied to the current state of `.etat/`. `export`
  regenerates them.
- Python 3.12.14 is taken from uv. On a machine that does not have it, uv installs it in
  `.cache/uv-python`, under this folder.

## Files

| Path | Role |
|---|---|
| `ecosystem.sh` | install, up, issue, revoke, export, prove-lei, status, down |
| `vlei-verifier` | Verifier entry point (contract above) |
| `verifier/core.py` | Verification of a presentation (chain, root, schemas, LEI, TEL, freshness) |
| `verifier/binding.py` | Wallet binding: construction, KERI signature, verification |
| `verifier/mandate.py` | Mandate: verification and `check_intent` |
| `verifier/cli.py`, `verifier/__main__.py` | Command line |
| `verifier/environment.py` | local libsodium, confinement of keripy's files under `.etat/` |
| `tools/orchestrator.py` | Issuance by `kli`: AIDs, delegation, OOBI, registries, IPEX, revocation, exports |
| `tools/local_kli.py` | `kli` wrapper (secrets injected into the process) |
| `tools/witness.py`, `tools/schema_server.py` | Witness and schema server on 127.0.0.1 |
| `tools/saidifier_schema.py` | SAIDification of schemas by `kli saidify` |
| `tools/lei.py` | ISO 17442 check digits and GLEIF absence proof |
| `tools/local_secrets.py`, `tools/verifier_minisign.py` | Local secrets; libsodium minisign signature |
| `config/entities.json` | Entities, fictional LEIs, roles, ports |
| `schemas/` | Transfer Mandate schema, source and published |
| `sorties/config-verificateur.json` | Pinned root, allowed schemas, witnesses |
| `sorties/parties/*.json` | Records for the EVM side (LEI, role, SAID, AID, root, schema, exact call) |
| `sorties/presentations/*.cesr` | CESR presentations (including the one from before revocation and the trap OOR) |
| `sorties/liaisons/fi-*-<chainId>.json` | Wallet bindings presented by the live passes |
| `sorties/preuve-lei-absents-gleif.json` | Proof of the LEIs' absence in GLEIF |
| `tests/` | pytest tests |
| `requirements.in`, `requirements.lock`, `sources.lock` | Pinning |
