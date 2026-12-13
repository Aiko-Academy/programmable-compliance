# Corridor FX : reprise d'un message LayerZero en echec

Interne (atelier). Ecrit le 2026-10-18 (lot 7 du prompt de durcissement). Cible : les demos Sepolia et Arbitrum Sepolia.

## Ce que la supervision voit

`node examples/corridor-fx/garde-lz.mjs --textfile <chemin>` lit les deux canaux du corridor (traceur
`fx-corridor.json`) et ecrit deux compteurs au format texte Prometheus.

| compteur | sens | seuil |
|---|---|---|
| `pc_lz_pending_messages` | messages recus par l'endpoint mais non executes (`inboundNonce` moins `lazyInboundNonce`) | tout ce qui est au-dessus de 0 bloque le canal |
| `pc_lz_receive_alerts` | evenements `LzReceiveAlert` vers l'OApp sur la fenetre de blocs | un evenement ancien et repris reste visible : lire la cause, pas seulement le compteur |

Code de sortie 1 si l'un des deux est non nul. Les RPC se lisent par nom dans `.env.local` (`PC_ENV_DIR` depuis un worktree).

## Qui rejoue, avec quoi

Rejouer est permissionless : n'importe quelle adresse appelle l'endpoint, il n'y a pas de role a obtenir.

| etape en echec | appel | gaz et valeur |
|---|---|---|
| `lzReceive` (adaptateur de reception ou source) | `endpoint.lzReceive(origin, receiver, guid, message, extraData)` | au moins 1 380 000 (mesure du 2026-10-17 : 919 673 necessaires, 1,5 de marge) |
| `lzCompose` (composeur, recepteur de retour) | `endpoint.lzCompose(from, to, guid, index, message, extraData)` | au moins 7 000 000 (rejoue a 7 M, OutOfGas a 3,5 M) |

L'`origin`, le `guid` et le `message` se lisent dans l'evenement `LzReceiveAlert` (ou `ComposeSent` pour un compose).
Rejouer avec le gaz de l'envoi d'origine reproduit l'echec : le gaz de reprise se choisit, il ne se herite pas.

## Prevenir

- Un retour dont les options portent moins que le plancher est refuse par `returnToSource` (`GasBelowMinimum`, avec les
  chiffres). Le plancher est une valeur immuable du composeur (`minReturnReceiveGas`, `minReturnComposeGas`).
- Un envoi aller prend ses options des options imposees de l'adaptateur (`WireLZ`) : relire `WireLZ.check()` apres
  toute modification du gaz de la politique (la preuve de sanctions du lot 6 ajoutera du gaz au compose).
- Un compose venu d'ailleurs que de l'endpoint, ou d'un OApp autre que l'adaptateur, est refuse avant tout changement
  d'etat (`OnlyEndpoint`, `OnlyAdapter`), temoins `ComposerGuards.t.sol`.

## Limite

La garde constate, elle ne rejoue pas. Un message stocke bloque le canal tant qu'une adresse ne l'a pas rejoue ou
ignore (`skip`, reserve au delegue de l'OApp). Ce runbook n'a ete joue que sur le cas du cycle 1 du retour.
