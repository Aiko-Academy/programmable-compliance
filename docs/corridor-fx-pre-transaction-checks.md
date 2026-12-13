# Corridor FX : tous les controles avant la transaction

Interne (atelier). Lot 9 du prompt de durcissement, 2026-10-18, revu le meme jour apres l'etude de `settlement-monorepo`.
Principe du proprietaire : le Policy Wrapper est la pour eviter de renvoyer les fonds. Toutes les preuves sont produites et
verifiees avant le premier mouvement, et rien ne bouge si l'une echoue.

## Ce que fait settlement (lu dans settlement-monorepo, export du 2026-10-15, lecture seule)

Les controles de conformite sont faits HORS CHAINE, avant toute transaction. Chaque institution financiere (FI) a son noeud ; en pre-validation les
noeuds se partagent les donnees, chacun execute les controles qui le concernent (confirmation du beneficiaire PC01, sanctions
publiques et privees SAN01 et SAN02, Travel Rule, limite de flux de capitaux, AML) et signe son resultat avec sa cle
d'institution. L'initiateur collecte les resultats, les re-signe pour chaque jambe de reglement (la signature engage uetr,
from, to, montant, wrapper et code du controle), et verifie chaque signature par un appel en lecture au verificateur on-chain
avant d'envoyer. Le Policy Wrapper ne fait ensuite que verifier ces preuves (signature, cle active, liaison, fraicheur) : il
n'interroge aucun registre d'identite.

Consequence pour plusieurs chaines : une preuve se verifie seule, avec le verificateur, les cles actives et l'horloge de la
chaine qui la recoit. Elle circule d'une chaine a l'autre sans lecture croisee. Une preuve est liee a une jambe et a une chaine
(la signature engage l'identifiant de chaine et le contrat verificateur), donc il faut un paquet de preuves, une par jambe.

## Etat avant ce lot, mesure

`live-result-refus.json` (premiere ecriture) : jambes `lock` (Sepolia) puis `refuse` (Arbitrum). Le payeur etait controle a la
source ; le beneficiaire ne l'etait qu'a l'arrivee, apres le verrou, et un refus exigeait le chemin de retour.

## Decision du proprietaire, revue le 2026-10-18

Une premiere version avait un « miroir d'identite » : une copie du registre d'identite d'arrivee sur la chaine source, avec une
fraicheur d'une heure. Apres l'etude de settlement elle est RETIREE : elle dupliquait ce que la preuve signee du noeud du
beneficiaire porte deja. La voie retenue est donc : le controle du beneficiaire est fait hors chaine par le noeud de sa FI,
qui signe l'attestation d'arrivee ; la garde de l'adaptateur source verifie cette preuve avant le debit.

| question | reponse |
|---|---|
| ou est controle le beneficiaire | hors chaine, par le noeud de sa FI, avant toute transaction |
| que fait un beneficiaire sans credentiel | son noeud refuse de signer : il n'existe aucune attestation, donc aucune transaction |
| que fait un faux | la garde source le refuse (signature, liaison a la partie), avant tout verrou |
| que reste-t-il on-chain a la source | la verification de la preuve, en lecture, avant le debit ; les cles actives de l'arrivee copiees par un relayeur de cles |
| fenetre de risque | la duree de vie de la preuve plus le delai de propagation d'une revocation de cle |

## Ce que la garde verifie, avant le debit

L'adaptateur source appelle la garde pendant la construction du message, donc aussi dans `quoteSend` : un envoi qui ne passera
pas est refuse avant tout verrou, et le revert defait le debit s'il avait eu lieu.

| controle | refus |
|---|---|
| attestation d'arrivee authentique (cle active, signature sous le domaine de la chaine d'arrivee, non malleable) | `ProofNotAuthentic` |
| tous les controles requis presents, seuil de signatures distinctes atteint | `ProofMissingCheck`, `ProofBelowThreshold` |
| preuve liee au composeur et au beneficiaire, verdict positif | `ProofNotBound` |
| preuve encore valable a l'arrivee (marge de transit) | `ProofStale` |
| fourchette signee coherente avec le plancher et le plafond de la charge | `ProofRangeIncoherent` |
| les deux parties absentes de la liste de sanctions, par preuve ZK en lecture | `PolicyRejected(ZkSanctionsPolicy: ...)` |

Le payeur est controle a la source comme avant, par les politiques du wrapper source, et depuis le 2026-10-22 aussi par la
politique vLEI (section suivante).

## Ce qui reste verifie a l'arrivee, et le filet

L'arrivee reverifie l'attestation et la liaison. Si une preuve valide a la signature cesse de l'etre avant la livraison (cle de
noeud revoquee entre-temps), le refus d'arrivee declenche le chemin de retour, qui rend le payeur entier. Le retour est une
exception.

Historique. Quand ce lot a ete ecrit (18/10), l'arrivee reverifiait aussi une politique d'identite qui lisait un registre de la
chaine d'arrivee (heritage du paquet PC, que settlement n'a pas). Elle a ete retiree des wrappers le 18/10 (traceur
`deployments-leg/fx-corridor.json`, generation de 06:45 UTC). Ce registre etait appele « vLEI » ; ce n'en etait pas un : un
administrateur y inscrivait un LEI controle en forme seulement.

## Identite de la contrepartie : le vLEI, depuis le 2026-10-22

L'identite de la contrepartie (KYC_CP) est controlee par `VleiAttestationPolicy`, posee en fin de liste sur le wEURX source
(partie controlee : le payeur) et sur le wSGDX de remise (partie controlee : le beneficiaire). Elle ne lit aucun registre. Elle
verifie une attestation EIP-712 signee par un verificateur hors chaine, apres verification KERI/ACDC jusqu'a une racine
epinglee (racine de TEST, pas GLEIF ; LEI fictifs). L'attestation est liee au transfert (uetr, wallet, actif, chaine), fraiche
de moins de 3600 s, a usage unique.

| ou | ce qui est controle | quand |
|---|---|---|
| source, wEURX | le payeur (OOR, ou agent sous mandat borne) | au debit : un refus revert l'envoi, aucun verrou |
| arrivee, wSGDX | le beneficiaire (OOR ou ECR) | avant l'envoi par `runFor` en lecture ; a la remise, refus atomique (pool immobile) puis chemin de retour |

La garde du beneficiaire, a la source, ne verifie pas la preuve vLEI d'arrivee : la chaine source ne lit pas l'etat de la
chaine d'arrivee. Conception, mesures et limites : `docs/design/2026-10-22-vlei-in-the-corridor.md`.

## Duplication et comment elle est tenue

La logique d'arrivee (liaison en fourchette, validation) est recopiee dans la garde. Le temoin
`test_temoin_un_accord_du_pre_controle_implique_un_accord_de_l_arrivee` rejoue neuf variantes d'attestation contre l'arrivee
seule, sans pre-controle, et exige que tout accord du pre-controle soit un accord de l'arrivee. Des mutations de la garde
(authenticite, liaison, attestation absente) le font echouer.

## Critere

Une passe refusee pour un beneficiaire sans credentiel ne deplace aucun fonds, de deux facons lues : (1) le noeud du beneficiaire
refuse de signer, aucune transaction n'est emise ; (2) un tiers qui presente l'attestation d'un autre beneficiaire est refuse par
la garde, transaction revertee, soldes identiques avant et apres (`live-result-refus.json`).
