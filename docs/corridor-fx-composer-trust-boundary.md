# Corridor FX : frontiere de confiance du composeur

Interne (atelier). Lot 1 du prompt de durcissement, 2026-10-18. Objet : dire ce qui n'est pas controle entre
l'arrivee du wEURX et la remise du wSGDX, pourquoi c'est tenable, et ce qu'il faudrait pour le fermer.

## Le trou, tel qu'il est

Pendant un `lzCompose`, le composeur `ArrivalComposerFX` execute quatre gestes dans l'ordre : il deballe le wEURX en
EURX (`withdrawTo`, porte PBM sans controle), il echange l'EURX contre du SGDX sur le pool Uniswap V3, il emballe le
SGDX (`depositFor`, sans controle), puis il remet le wSGDX au beneficiaire. Seul le dernier geste passe par le
pipeline de conformite. Entre le premier et le dernier, l'actif est un jeton sous-jacent libre chez le composeur, et
le pool n'applique aucun controle : n'importe quelle adresse pourrait y trader. C'est le choix du proprietaire
(2026-10-18) : le pool reste en sous-jacents EURX et SGDX.

## Pourquoi c'est tenable : l'invariant et sa preuve

Invariant : a la fin de chaque `lzCompose`, ou bien le beneficiaire detient du wSGDX et le pool a recu l'EURX (le
composeur ne garde que le surplus au dela de `maxOut`, inscrit par identifiant de message), ou bien rien n'a bouge
(pool immobile, valeur entiere en wEURX chez le composeur, refus inscrit et rendable).

| garantie | mecanisme | temoin |
|---|---|---|
| tout ou rien | les quatre gestes sont dans un seul appel `swapAndDeliver`, reserve au composeur lui-meme et sous `try/catch` : un refus de politique defait le swap | fuzz `testFuzz_remise_atomique_tout_ou_rien` (256 executions, deux routes, taux de 80 a 120 %, beneficiaire valide ou inconnu), les deux branches atteintes |
| aucun sous-jacent ne reste | le composeur finit a zero en EURX, USDX et wSGDX ; seul le SGDX de surplus reste, balayable vers un puits fixe | meme fuzz |
| aucune approbation ouverte | l'approbation du routeur est exactement le montant echange, consommee en entier | meme fuzz (mutation `+1` vue rouge) |
| le routeur est fixe | adresse immuable posee a la construction, deux routes seulement, aucun chemin libre fourni par l'appelant | `test_route_inconnue_refusee_et_rien_ne_bouge` |
| origine du compose | `lzCompose` n'accepte que l'endpoint, et seulement pour l'adaptateur de reception | `test_compose_venu_d_ailleurs_que_l_endpoint_ou_de_l_adaptateur_est_refuse` |
| reentrance | garde sur `lzCompose`, `returnToSource`, `sweepSurplus`, `executeRescue` ; `swapAndDeliver` est reserve a soi-meme | revue du code, pas de temoin d'attaque ecrit |
| fonds d'un refus | rendus au payeur par le pont, ou sortis par le role de conformite apres delai, jamais deux fois | `test_secours_*`, `test_double_retour_est_refuse` |

Mutations vues rouges : retrait du `try/catch` (le fuzz echoue sur le refus remonte), approbation laissee ouverte (le
fuzz echoue sur l'allowance), avalement du refus de remise (le fuzz echoue sur le wSGDX reste chez le composeur).

## Ce que l'invariant ne couvre pas

- Le prix. Le pool est au comptant et manipulable ; le garde-fou du lot 5 (cotation signee, plancher derive de la
  reference) borne la remise du beneficiaire, il n'empeche pas un tiers de trader dans le pool.
- La liquidite : un tiers sans controle peut fournir ou retirer de la liquidite du pool, ce qui deplace le taux.
- Un pool sans controle d'acces reste un lieu ou du SGDX et de l'EURX circulent hors perimetre de conformite. Les
  jetons sous-jacents sont des TokenRep de demonstration, pas de la monnaie de banque centrale.
- Un compose qui manque de gaz meurt avant d'ecrire quoi que ce soit : le message reste stocke (lot 7, garde et runbook).

## Pour fermer le trou

Un pool permissionne, a la maniere des pools de Uniswap v4 annonces le 2026-07-23 : le pool verifie une liste
d'autorisation tenue par l'emetteur avant chaque echange et avant chaque position de liquidite. Cela suppose de
changer de pool (hook v4) et de deplacer la liquidite ; ce n'est pas fait ici. A l'inverse de la conformite dans le
jeton (ERC-3643), le wrapper se justifie parce que le jeton sous-jacent est immuable.
