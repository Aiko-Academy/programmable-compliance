# Corridor FX : circuit de sanctions par preuve à divulgation nulle, spécification

Interne (atelier). État au 2026-10-18. Le circuit, sa cérémonie de démonstration, le vérificateur et la politique sont écrits et testés. Le vérificateur et le registre de racines sont déployés sur Sepolia et Arbitrum Sepolia. La politique n'est pas déployée : le corridor attend son redéploiement complet. Aucune remise du corridor n'a encore passé par une preuve de sanctions en ligne. La formule « zk vivant » reste interdite.

## 1. Énoncé prouvé

L'identifiant (type, id) n'appartient pas à la liste dont la racine est R.

| Élément | Valeur |
|---|---|
| Système | Groth16 sur BN254, outil gnark 0.16.3 |
| Preuve | 256 octets, sans engagement de Pedersen |
| Circuit | `zk/sanctions/circuit.go`, 19 041 contraintes, profondeur 16 |
| Fonction de hachage du circuit | MiMC de gnark (même construction côté Go, `gnark-crypto`), choisie parce que gnark la fournit des deux côtés. Poseidon aurait demandé une seconde implémentation à auditer. |

## 2. Décisions du propriétaire, telles qu'appliquées

| # | Décision | Application |
|---|---|---|
| D1 | gnark, patron de settlement-zkp | gnark oui. Le patron de settlement est du PLONK avec une SRS de développement ; le contrat existant attend du Groth16. Le pack est donc réécrit en Groth16 avec la cérémonie multi-contributeurs de gnark. Aucune ligne de settlement n'est copiée (voir section 8). |
| D2 | LEI pour le film, adresse pour les listes de portefeuilles | Deux types : 1 adresse (entier de 160 bits), 2 LEI (par son CCID, voir ci-dessous). La politique est configurée par sujet sur l'un des deux. |
| D3 | Les deux parties, troisième entrée publique | Une preuve par partie, payeur puis bénéficiaire. Les entrées publiques sont quatre, pas trois (section 4). |
| D4 | Liste de démonstration étiquetée, entrée de test à nous | Cinq adresses de `compliance-ref.ts` de settlement-onchain, deux entrées de test de l'atelier (une adresse, un LEI fictif). |
| D5 | Plusieurs contributeurs de l'atelier, étiquetée démonstration | Trois machines par phase. Voir `corridor-fx-ceremonie-sanctions.md`. |
| D6 | Le nœud de l'institution produit la preuve avant l'envoi | Outil `prouver-sanctions` en ligne de commande. |
| D7 | Niveau 1 seul | Non-appartenance d'identifiants exacts. Le niveau 2 (noms, enclave SAN01 et SAN02) n'est pas branché. |

Le CCID est ce que l'IdentityRegistry du pack conserve d'un LEI : `keccak256(abi.encodePacked(bytes20 lei))`. Le registre ne garde pas le LEI en clair. L'identifiant filtré pour le type 2 est donc `ccid mod p`, que la politique relit en chaîne.

## 3. L'arbre

La liste est un arbre de Merkle d'intervalles, pas d'identifiants.

- Chaque entrée devient un point `x = MiMC(type, id)`. Les points sont triés et dédoublonnés.
- Les bornes sont 0 et p moins 1 (p est l'ordre du corps BN254). Les n points définissent n plus un intervalles ouverts consécutifs.
- La feuille de l'intervalle (bas, haut) vaut `MiMC(bas, haut)`. L'arbre a 2^16 feuilles, complétées par zéro.
- Capacité : 65 535 identifiants. Une liste plus grande demande un autre circuit, donc une autre cérémonie.
- Un point sous le plus petit identifiant, au-dessus du plus grand, une liste vide ou d'un seul élément tombent dans un intervalle d'extrémité : aucun cas particulier dans le circuit.

Le circuit vérifie que x est strictement entre bas et haut (comparaison sur le corps entier) et que `MiMC(bas, haut)` est une feuille sous la racine. Un identifiant présent dans la liste n'est strictement à l'intérieur d'aucun intervalle : il n'a pas de témoin.

## 4. Entrées de la preuve

| Entrée | Nature | Contenu |
|---|---|---|
| Root | publique | racine courante, lue au registre par la politique, jamais fournie par l'appelant |
| Binding | publique | `keccak256(wrapper, uetr, payeur, bénéficiaire, montant, chainid)` modulo le corps. Une preuve faite pour un autre transfert, une autre chaîne ou un autre wrapper est refusée. |
| IdType | publique | 1 adresse, 2 LEI |
| Id | publique | l'identifiant de la partie filtrée, calculé par la politique depuis la partie du transfert |
| Low, High, Index, Path | privées | l'intervalle, sa position, les seize frères |

Écart avec le format du prompt : le prompt fixait deux entrées publiques, racine et liaison, avec l'identifiant privé. Avec un identifiant privé, rien ne lie la preuve à la partie : un payeur listé pourrait prouver la non-appartenance d'un autre identifiant propre, et la preuve passerait. L'identifiant doit donc être public. Cela ne coûte aucune confidentialité, le payeur étant public dans le transfert. C'est aussi ce qui tient lieu de « partie filtrée » de D3.

## 5. Forme dans le contexte et lien avec la politique

`AtelierZkSanctionsPolicy` lit les deux premiers items `kind = 2` du contexte, le premier pour le payeur, le second pour le bénéficiaire. Les huit mots de la preuve occupent `orgId, canonicalDataHash, policyRef, timestamp, r, s, qx, qy` (tous de 256 bits, sans perte). `uetr` du premier item porte l'identifiant du transfert ; il est consommé au `postRun`, un rejeu est refusé.

La politique refuse, avec la raison lue : aucune preuve, une seule preuve, preuve invalide pour ce transfert, racine absente, racine périmée (`maxRootAge`, 24 h en démonstration), preuve déjà utilisée, partie sans identité (mode LEI).

Le vérificateur généré par gnark expose `verifyProof(bytes, uint256[4])` et revert sur une mauvaise preuve au lieu de renvoyer un booléen. `Groth16ZkAdapter` (forme snarkjs) ne s'y applique pas. `GnarkSanctionsAdapter` le ramène à `verify(bytes, uint256[]) returns (bool)` et plafonne l'appel à 400 000 gaz : un mot de preuve hors de la courbe fait échouer le précompilé, qui brûle tout le gaz transmis (mesuré : 1,0 milliard de gaz en test sans plafond, 545 592 avec).

## 6. Ce que la preuve ne fait pas

- Elle ne cache pas le payeur ni le bénéficiaire : ils sont publics dans le transfert. Sa valeur est la vérification succincte en chaîne et l'absence de liste publiée.
- Elle ne couvre que des identifiants exacts. Une personne ou une entité listée sous un autre identifiant (un autre portefeuille, un LEI non listé) n'est pas vue.
- Elle ne dit rien d'un nom. Le criblage flou de noms reste le niveau 2 (SAN01, SAN02 de settlement, attestation d'enclave), non branché ici.
- Elle vaut ce que vaut la liste. La liste de démonstration n'est ni complète, ni à jour, ni officielle.

## 7. Que se passe-t-il quand la liste change

| Événement | Effet |
|---|---|
| Nouvelle liste compilée hors chaîne | `prouver-sanctions racine` recalcule la racine, reproductible : même snapshot, même racine |
| Publication d'une nouvelle racine | `racines-sanctions.mjs publier`, au plus une fois par heure, version strictement croissante. Les deux chaînes reçoivent la même racine, la garde relit et échoue si racine, version ou horodatage divergent. |
| Preuve en vol | Perdue : la racine est une entrée publique relue à la vérification. L'émetteur reprouve (47 ms de preuve mesurés, plus la construction de l'arbre). |
| Personne ne publie | Au-delà de `maxRootAge`, la politique refuse. Une racine périmée ne prouve plus rien. |
| Liste de plus de 65 535 identifiants | Autre profondeur, donc autre circuit et autre cérémonie |

## 8. Licence de settlement

Le fichier `LICENSE` de `settlement-monorepo` fait 158 octets : il nomme la licence BISIHL-1.0 sans en porter le texte. Ce qu'elle autorise pour PC-pc (privé) et pour programmable-compliance (public) n'a donc pas pu être lu ici. Conséquence appliquée : aucune ligne de `settlement-zkp` n'est copiée. Le circuit, l'arbre, la cérémonie et l'outil de preuve sont écrits à partir de la bibliothèque gnark publique (Apache-2.0). De settlement, on a lu le principe (bundle de circuit, deux niveaux de criblage), pas le code. Avant de publier ce répertoire dans programmable-compliance, obtenir le texte de BISIHL-1.0 et confirmer qu'il n'y a rien à lever.

## 9. Ce que ce travail ne prétend pas

Ni production, ni audit, ni conformité réglementaire. Le setup est une démonstration, la liste est une démonstration. Le niveau 2 n'existe pas.
