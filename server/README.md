# Le service de la démonstration

Express sur le SDK `programmable-compliance-toolkit`. Il sert l'application (`app/dist`), les deux pages de documentation
(`/concept/`, `/screens/`), la sonde `/health`, et l'API du cas d'usage 1 :

| route | ce qu'elle fait | records écrits |
|---|---|---|
| `POST /api/transfer` | construit le Transaction Envelope (deux Party Packets, données hors registre condensées), l'enrichit par l'Identity Manager (CCID, credential KYB lus sur la chaîne) | `envelope-construction`, `eligibility-decision` |
| `POST /api/transfer/:uetr/evaluate` | demande l'évaluation au Compliance Rules Engine (`CheckProvider`), consolide la Compliance Attestation (résultat par contrôle, version de politique lue sur le Policy Manager, éléments signés P-256 si PASS) | `compliance-evaluation` |
| `POST /api/transfer/:uetr/settle` | présente l'attestation au Policy Wrapper (`setContext` puis `transfer`) ; le refus du wrapper est nommé par la politique qui l'a rendu | `wrap`, `transfer-under-policy` ou `transfer-refused` |
| `GET /api/transfer`, `/api/transfer/:uetr` | la transaction, son attestation, ses jambes avec leurs liens d'explorateur, ses records | |
| `GET /api/parties`, `/api/wrappers`, `/api/balances/:wrapper/:account` | ce que la chaîne dit des parties et des wrappers | |
| `GET /api/policy-manager` | les cinq onglets de A1 : politiques ordonnées, version, activation, contrôles requis, liaison, garde d'identité ; dépendances de confiance ; identités ; Administrative Control ; gouvernance | |
| `GET /api/records`, `?format=csv` | les evidencing records à six champs | |

Deux modes, dits par `/health` (`mode`) :

- **production** : la chaîne est Hoodi (`PC_CHAIN_ID=560048`), le socle du pack et les wrappers viennent de
  `deployments/560048*.json`, le Compliance Rules Engine du transfert est le nœud settlement et c'est lui
  qui signe et règle (lot 4, corridor SG) ; pour le repo (lot 6), le service évalue et signe lui-même
  chaque jambe (clé P-256 née dans `PC_DATA_DIR/signer.key`, enregistrée dans le registre du pack par
  `scripts/preparer-le-repo.sh`) et règle avec la clé de chaque partie (`PC_KEY_<code>`) ;
- **développement** : `PC_DEV_KEYS=1` contre `anvil`, sur la chaine locale de l installation après `bash examples/transfer/run.sh`,
  moteur d'exemple du pack (trois contrôles, plafond `PC_EXAMPLE_CAP`), clé P-256 de développement née
  dans `server/data/dev-signer.key` (à enregistrer par `Admit.registerSigner`), clés des parties
  `PC_DEV_KEY_FRBK` et `PC_DEV_KEY_SGBK` (les comptes d'anvil).

Variables : `PORT`, `HOST`, `PC_CHAIN_ID`, `PC_KEY_FRBK`, `PC_KEY_SGBK`, `PC_KEY_FXD` (repo 2B, before 1 November), `PC_REPO_KEY_<code>` and `PC_REPO_<code>_ADDRESS` (repo wallets; `LQFI`, the liquidator FI, served in both sets), `PC_RPC` (ou `HOODI_RPC`), `PC_DEPLOYMENTS_DIR`, `PC_DATA_DIR`
(magasin JSON lignes, hors dépôt), `PC_NODE_URL`, `PC_FRENCH_BANK_ADDRESS`, `PC_SINGAPORE_BANK_ADDRESS`,
`PC_FX_DEALER_ADDRESS` et leurs BIC.

Témoin joué le 14 septembre contre anvil : accordé (attestation à trois éléments signés, transfert sous
politique), refusé au plafond (REJECT, rien présenté), refusé par le wrapper quand la clé du signataire n'est
pas dans le registre (`AttestationValidatorPolicy`), douze records, les cinq onglets lus sur la chaîne.
