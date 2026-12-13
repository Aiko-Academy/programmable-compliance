# Corridor FX : cérémonie du circuit de sanctions

Interne (atelier). Cérémonie du 2026-10-18, entre 04:19 et 04:22 (heure de Paris). C'est un SETUP DE DÉMONSTRATION. Rien ici n'est de production.

## 1. Nature

Groth16 exige une mise en place de confiance propre à chaque circuit. Ici, c'est l'outil multi-contributeurs de gnark (phase 1 puis phase 2), avec une balise publique après chaque phase. Si un seul contributeur de chaque phase a détruit son aléa, personne ne peut forger une preuve pour un énoncé faux.

Limite à lire avant tout : les trois contributeurs sont trois machines du même propriétaire, pilotées par une seule session depuis le MacBook. La cérémonie démontre le mécanisme et fait tomber l'hypothèse d'une machine unique, elle n'apporte pas l'indépendance de trois personnes. Quiconque contrôlerait les trois machines et la session pourrait en principe forger des preuves. Pour une confiance réelle, il faudrait des contributeurs indépendants.

## 2. Contributeurs

| Phase | Ordre | Contributeur | Heure UTC | Empreinte SHA-256 du fichier |
|---|---|---|---|---|
| 1 | 1 | MacBook-Pro-Uy | 02:19:48 | e13982cbb668777f615e91faf9512b4d7cb498e7c0629944f66e677c6f4fa10e |
| 1 | 2 | mac-mini-aiko (the machine) | 02:20:00 | a897adde19b862898c91291e6aa74bf0ac608fd1625710bfb40070ed77b17920 |
| 1 | 3 | DGX Spark (spark-cd1b) | 02:20:22 | 5e532125af93f8360818c5c66d08188ddb59430414d20fa5efe8608e97a3c9a8 |
| 2 | 1 | MacBook-Pro-Uy | 02:21:16 | 786ce6a88f5409dd2f04dda98e8bbcb47db9f1a5ae504f5b123a9fbeb9742373 |
| 2 | 2 | mac-mini-aiko (the machine) | 02:21:22 | 3c8a34e18f5b6a4de72987d59ca73efb498f06174761069018253cb3127092ee |
| 2 | 3 | DGX Spark (spark-cd1b) | 02:21:32 | 63b9e3e5d19657e46d8a39fd98d5a3df137b47e45d92c21407b2e39996fbf3c0 |

## 3. Balises publiques

| Phase | Balise |
|---|---|
| 1 | drand, chaîne par défaut, tour 6561967, aléa cefb007b8599062640ea12855c53fa0bdd86236a734002dbcc3b6744eb5e0722 |
| 2 | drand, chaîne par défaut, tour 6561969, aléa bb24daf1bcb475f5f35c93f0e691f7fa82eee72167688dc01102c51112f527cb |

Chaque balise a été lue après la dernière contribution de sa phase. Elle se relit sur `https://api.drand.sh/public/<tour>`.

## 4. Qui détient quoi

| Objet | Détenteur | Où |
|---|---|---|
| Aléa de chaque contribution (toxic waste) | personne : il n'a existé que dans la mémoire du processus de la machine, sans fichier, et a disparu à sa sortie | aucun |
| Clé de preuve `pk.bin` (3 610 953 octets, SHA-256 bb196b32d1d9d06e965840d37ffdb8ddf9cbe7d4a42142e78083a79c2a9530d2) | le MacBook, mode 0600 | `~/.aiko-ceremonies/sanctions-v1/pk/`, HORS dépôt |
| Fichiers de contribution des phases 1 et 2 (6,3 Mo et 1,6 Mo), journal | le MacBook | `~/.aiko-ceremonies/sanctions-v1/d/`, hors dépôt. Ils ne contiennent aucun secret et peuvent être publiés pour que d'autres rejouent la vérification. |
| Dossiers de travail du mini et du Spark | effacés en fin de passe | relu : `~/.aiko-ceremonie-sanctions` absent des deux machines |
| Clé de vérification, `verifier.sol`, manifeste | le dépôt | `zk/sanctions/ceremonie-sortie/` |

Jamais de clé de preuve ni d'aléa dans git.

## 5. Empreintes publiées

| Objet | SHA-256 |
|---|---|
| Système de contraintes compilé (`ccsSha256`) | 0f7a1a10bc0e0fd18d0f02c410753626bbe4bf01f4f8ab782545fe3ba8513e66 |
| Clé de vérification `vk.bin` | 602f39683b11a623de16e7062666ba5bc7bca5d5a1e026d6b55859be66e52599 |
| `verifier.sol` généré | bd615771b6d43b558a68d6a6f8e22ad74cb1e8692594e01952d74065efeaf7ba |
| Binaire de cérémonie darwin arm64 (MacBook, mini) | ab5a0f8eba1f0f47fb29e7d5263ad342a191f8269275250b5ebba3008b00cec1 |
| Binaire de cérémonie linux arm64 (Spark) | ca0431fb2f04ef83e5aeaad052b2f61d4fd021588398bed0c08c39691ccd9e0a |
| Code du vérificateur déployé (codehash), identique sur Sepolia et Arbitrum Sepolia | 0xbda38b3cc03ba8266402c883b0b873de32c0cfe1fc41bcb8885cc348ab56bb20 |

Les binaires sont compilés par `ceremonie.sh` depuis `zk/sanctions/cmd/ceremonie`. L'outil `prouver-sanctions` refuse de prouver si le circuit qu'il compile n'a pas l'empreinte `ccsSha256` du manifeste.

## 6. Vérification

Chaque contribution de phase 1 et de phase 2 porte sa preuve de connaissance, vérifiée par `VerifyPhase1` et `VerifyPhase2` de gnark au moment du scellement ; un fichier altéré fait échouer le scellement. Mesuré sur une cérémonie d'essai (un bit changé) : phase 1, `pairing mismatch` ; phase 2, `point decompression failed`. Pour rejouer : reprendre les fichiers de contribution et le journal, relancer `ceremonie commons` puis `ceremonie sceller` avec les mêmes balises, comparer `vk.bin` à l'empreinte ci-dessus.

Non fait : le rejeu par une seconde machine indépendante n'a pas été exécuté.

## 7. Ce que cette cérémonie ne prétend pas

Ni production, ni indépendance des contributeurs, ni audit. Toute remise en service avec de vrais enjeux impose une nouvelle cérémonie avec des contributeurs indépendants, et un nouveau vérificateur.
