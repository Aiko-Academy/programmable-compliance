#!/usr/bin/env bash
# Cérémonie de démonstration du circuit de sanctions : trois contributeurs (trois machines) par phase,
# balise publique drand après la dernière contribution de chaque phase.
# Les fichiers de cérémonie et la clé de preuve vivent HORS du dépôt : $HOME/.aiko-ceremonies/sanctions-v1.
# Usage : CONTRIB2_HOST=<hote ssh> CONTRIB3_HOST=<hote ssh> ./ceremony.sh   (depuis zk/sanctions, sur la machine 1 :
#         darwin arm64 ; la machine 2 darwin arm64, la machine 3 linux arm64)
set -euo pipefail
cd "$(dirname "$0")"
RACINE="$HOME/.aiko-ceremonies/sanctions-v1"
D="$RACINE/d"; PK="$RACINE/pk"; SORTIE="$(pwd)/ceremony-output"
BIN="$RACINE/bin"; mkdir -p "$BIN" "$RACINE"
[ ! -e "$D" ] || { echo "cérémonie déjà commencée dans $D" >&2; exit 1; }

GOOS=darwin GOARCH=arm64 CGO_ENABLED=0 go build -trimpath -o "$BIN/ceremony-darwin-arm64" ./cmd/ceremony
GOOS=linux  GOARCH=arm64 CGO_ENABLED=0 go build -trimpath -o "$BIN/ceremony-linux-arm64"  ./cmd/ceremony
( cd "$BIN" && shasum -a 256 ceremony-* | tee "$RACINE/binaires.sha256" )

C2="${CONTRIB2_HOST:?CONTRIB2_HOST expected}"; C3="${CONTRIB3_HOST:?CONTRIB3_HOST expected}"; RD='.aiko-ceremonie-sanctions'
pose() { # machine binaire
  ssh -n "$1" "mkdir -p $RD && rm -rf $RD/d" </dev/null
  scp -q "$BIN/$2" "$1:$RD/ceremonie" </dev/null
  ssh -n "$1" "chmod 700 $RD/ceremonie" </dev/null
}
pose "$C2" ceremony-darwin-arm64
pose "$C3" ceremony-linux-arm64

passe() { # machine, commande, qui ; envoie le dossier, contribue, le rapporte
  local m="$1" cmd="$2" qui="$3"
  ssh -n "$m" "rm -rf $RD/d" </dev/null
  scp -qr "$D" "$m:$RD/d" </dev/null
  ssh -n "$m" "$RD/ceremonie $cmd --dir $RD/d --who '$qui'" </dev/null 2>/dev/null
  rm -rf "$D.retour"; scp -qr "$m:$RD/d" "$D.retour" </dev/null
  rm -rf "$D" && mv "$D.retour" "$D"
  ssh -n "$m" "rm -rf $RD/d" </dev/null
}
balise() { curl -sS -m 20 https://api.drand.sh/public/latest | python3 -c 'import sys,json; j=json.load(sys.stdin); print("drand-default round %d randomness %s" % (j["round"], j["randomness"]))'; }

"$BIN/ceremony-darwin-arm64" init1 --dir "$D" 2>/dev/null
"$BIN/ceremony-darwin-arm64" contrib1 --dir "$D" --who "contributor machine 1" 2>/dev/null
passe "$C2"  contrib1 "contributor machine 2"
passe "$C3" contrib1 "contributor machine 3"
sleep 8; B1="$(balise)"; echo "balise phase 1 : $B1"
"$BIN/ceremony-darwin-arm64" commons --dir "$D" --beacon "$B1" 2>/dev/null
"$BIN/ceremony-darwin-arm64" init2 --dir "$D" 2>/dev/null
"$BIN/ceremony-darwin-arm64" contrib2 --dir "$D" --who "contributor machine 1" 2>/dev/null
passe "$C2"  contrib2 "contributor machine 2"
passe "$C3" contrib2 "contributor machine 3"
sleep 8; B2="$(balise)"; echo "balise phase 2 : $B2"
"$BIN/ceremony-darwin-arm64" sceller --dir "$D" --beacon "$B2" --pk-dir "$PK" --output "$SORTIE" 2>/dev/null
for m in "$C2" "$C3"; do ssh -n "$m" "rm -rf $RD" </dev/null; done
echo "fait : $SORTIE (publiable), $PK (clé de preuve, hors dépôt)"
