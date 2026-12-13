# Corridor FX : sanctions par preuve a divulgation nulle, etat au 2026-10-18

Interne (atelier). Lot 6 du prompt de durcissement. Resume : la politique et la racine sont ecrites et testees, le
prouveur n'existe pas, aucune preuve n'a ete verifiee en chaine. Le corridor reste en attestations signees. Ni la
surface ni le film ne disent « zk vivant ».

## Ce qui a ete cherche, et ce qui manque

| cherche | trouve | conclusion |
|---|---|---|
| source du circuit des sanctions (circom) | aucune, ni dans PC-pc, programmable-compliance, settlement-node, settlement-onchain, onchain-fx-markets | le verificateur deploye (`SanctionsGroth16Verifier`, deux entrees publiques, genere par snarkJS, venu de `OFACGroth16Verifier` d'onchain-fx-markets) n'a pas son circuit dans le parc |
| cle de preuve (`.zkey`, `pk.bin`) et fichiers de cerise (`.ptau`) | aucun | sans la cle de preuve de CE verificateur, aucune preuve valide ne peut etre produite |
| outil | `circom` (cargo) et Go presents, `snarkjs` absent | l'outillage de compilation existe, pas la chaine de preuve |
| prouveur gnark de settlement (`settlement-zkp`) | circuits AML (somme sous un seuil) et liste de pays, pas de non-appartenance a une liste de sanctions | un autre enonce : il ne se substitue pas |

Decision du prompt appliquee : arret a la politique et a la racine, aucune passe factice.

## Ce qui est ecrit (test-layerzero, profil lz)

| piece | role |
|---|---|
| `SanctionsRootRegistry` | une racine par liste, un publicateur unique, intervalle minimal entre publications, version de liste croissante |
| `AtelierZkSanctionsPolicy` | refuse sans preuve, avec preuve invalide, avec racine perimee ou absente, avec preuve faite pour un autre transfert, une autre chaine ou une autre racine, et en rejeu |
| `racines-sanctions.mjs` | publie la meme racine sur les deux chaines puis relit ; la garde echoue si les racines, les versions ou les horodatages divergent |

Tests : `ZkSanctionsPolicy.t.sol` (14 temoins, cinq mutations vues rouges) et `racines-sanctions.test.mjs`. Le
verificateur des tests est un double nomme `MockZkVerifierNeProuveRien` : il ne prouve rien du circuit, il modelise la
seule propriete d'un vrai verificateur, une preuve faite pour des entrees publiques ne verifie pas pour d'autres.

## Entrees publiques que le circuit doit exposer

Deux signaux, comme le verificateur deploye :

1. la racine courante de la liste, lue au registre par la politique, jamais fournie par l'appelant ;
2. l'empreinte de liaison `keccak256(wrapper, uetr, payeur, beneficiaire, montant, chainid)` modulo le corps BN254.

Un circuit de non-appartenance par adjacence dans un arbre de Merkle trie (motif du brouillon ERC-8262, qui n'est pas un
standard) prouve que l'identifiant du payeur tombe entre deux feuilles voisines de l'arbre dont la racine est publiee.
Le circuit n'est pas ecrit. La preuve voyage dans un item `kind = 2` du contexte (huit mots Groth16 dans les champs
`orgId, canonicalDataHash, policyRef, timestamp, r, s, qx, qy`), `uetr` portant l'identifiant du transfert. Les
politiques de liaison et de validation sautent cet item.

## La racine : qui, quand, derive

| question | reponse retenue |
|---|---|
| qui publie | le publicateur du registre, une adresse unique posee a la construction (role de conformite de la demo) ; jamais l'emetteur d'une preuve |
| rythme | au plus une fois par heure (`minInterval`), au moins une fois par jour : la politique refuse une racine plus ancienne que `maxRootAge` (24 h en demo) |
| racine remplacee | une preuve faite pour l'ancienne racine est refusee ; l'emetteur re-prouve. Contrepartie assumee : la vivacite d'une preuve en vol se perd a chaque publication |
| derive entre chaines | un registre par chaine ; la garde `racines-sanctions.mjs garde` echoue sur racine, version ou horodatage divergents (tolerance 10 min) et sort en code 2 tant que les registres ne sont pas deployes |
| source de la liste | a decider avec le proprietaire : compilation hors chaine des listes officielles (US, UE, ONU), non fournie par ce depot |

## Hypotheses de securite a dire

- Groth16 exige une ceremonie de confiance propre au circuit. Qui detient le secret d'initialisation (`toxic waste`) est
  une hypothese de securite : aujourd'hui personne, puisque aucune ceremonie n'a eu lieu pour un circuit de sanctions.
  Pour le verificateur deploye, le parc ne sait pas qui a conduit la sienne.
- La preuve ne vaut que ce que vaut la liste : une racine compilee depuis une liste en retard prouve la
  non-appartenance a une liste en retard. La fraicheur de la racine borne ce risque, elle ne le supprime pas.
- Gaz : non mesure (pas de preuve a verifier). Un verificateur Groth16 BN254 consomme de l'ordre de 250 000 a 300 000
  gaz en moyenne ; ce chiffre est une estimation de la litterature, pas une mesure du parc, et doit etre relu avant de
  regler le gaz de compose (voir `corridor-fx-runbook-lz.md`).

## Pour reprendre

1. Ecrire le circuit (deux entrees publiques ci-dessus), conduire une ceremonie, deployer son verificateur et son
   adaptateur `Groth16ZkAdapter`.
2. Deployer `SanctionsRootRegistry` et `AtelierZkSanctionsPolicy` sur les deux chaines, brancher la politique sur le
   wrapper source (selecteurs `transfer` et `transferFrom`), publier la racine par `racines-sanctions.mjs`.
3. Rejouer une remise conforme avec preuve verifiee en chaine, un refus avec preuve invalide, un refus avec racine
   perimee, en lisant la raison. Alors seulement, ecrire « zk vivant ».
