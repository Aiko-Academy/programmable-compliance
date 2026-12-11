// ceremonie : mise en place de confiance Groth16 a plusieurs contributeurs (phases 1 et 2 de gnark, balise publique).
// SETUP DE DEMONSTRATION : voir zk/sanctions/ceremony.sh et ceremony-output/. Rien ici n'est de production.
//
//	ceremonie init1   --dir D
//	ceremonie contrib1 --dir D --who NOM            (lit le dernier p1-NNN.bin, ecrit le suivant)
//	ceremonie commons --dir D --beacon TEXTE        (verifie la phase 1, ecrit commons.bin)
//	ceremonie init2   --dir D
//	ceremonie contrib2 --dir D --who NOM
//	ceremonie sceller --dir D --beacon TEXTE --pk-dir P --output S
//
// Le dossier D et le dossier P restent HORS du depot : ils portent des cles de preuve. Le dossier S recoit ce qui se
// publie : vk.bin, verifier.sol, circuit.json.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/consensys/gnark-crypto/ecc"
	mpc "github.com/consensys/gnark/backend/groth16/bn254/mpcsetup"
	cs "github.com/consensys/gnark/constraint/bn254"
	"github.com/consensys/gnark/frontend"
	"github.com/consensys/gnark/frontend/cs/r1cs"

	"github.com/Aiko-Academy/programmable-compliance/zk/sanctions"
)

func die(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "ERREUR:", err)
		os.Exit(1)
	}
}

func compile() (*cs.R1CS, string) {
	ccs, err := frontend.Compile(ecc.BN254.ScalarField(), r1cs.NewBuilder, &sanctions.Circuit{})
	die(err)
	h := sha256.New()
	_, err = ccs.WriteTo(h)
	die(err)
	return ccs.(*cs.R1CS), hex.EncodeToString(h.Sum(nil))
}

func fileSum(p string) string {
	f, err := os.Open(p)
	die(err)
	defer f.Close()
	h := sha256.New()
	_, err = io.Copy(h, f)
	die(err)
	return hex.EncodeToString(h.Sum(nil))
}

func journal(dir string, m map[string]any) {
	m["heure"] = time.Now().UTC().Format(time.RFC3339)
	b, _ := json.Marshal(m)
	f, err := os.OpenFile(filepath.Join(dir, "journal.jsonl"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	die(err)
	defer f.Close()
	f.Write(append(b, '\n'))
}

func ecrire(p string, w io.WriterTo) {
	f, err := os.OpenFile(p, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	die(err)
	_, err = w.WriteTo(f)
	die(err)
	die(f.Close())
}

func lire(p string, r io.ReaderFrom) {
	f, err := os.Open(p)
	die(err)
	defer f.Close()
	_, err = r.ReadFrom(f)
	die(err)
}

func fichiers(dir, prefixe string) []string {
	m, _ := filepath.Glob(filepath.Join(dir, prefixe+"-*.bin"))
	sort.Strings(m)
	return m
}

func suivant(dir, prefixe string) string {
	return filepath.Join(dir, fmt.Sprintf("%s-%03d.bin", prefixe, len(fichiers(dir, prefixe))))
}

func main() {
	if len(os.Args) < 2 {
		die(fmt.Errorf("commande attendue : init1 contrib1 commons init2 contrib2 sceller"))
	}
	cmd := os.Args[1]
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	dir := fs.String("dir", "", "dossier de cérémonie (hors depot)")
	qui := fs.String("who", "", "contributeur (nom et machine)")
	balise := fs.String("beacon", "", "balise publique, posterieure a la derniere contribution")
	pkDir := fs.String("pk-dir", "", "dossier de la cle de preuve (hors depot)")
	sortie := fs.String("output", "", "dossier publie")
	fs.Parse(os.Args[2:])
	if *dir == "" {
		die(fmt.Errorf("--dir requis"))
	}
	die(os.MkdirAll(*dir, 0o700))
	ccs, ccsSum := compile()
	domaine := ecc.NextPowerOfTwo(uint64(ccs.GetNbConstraints()))

	switch cmd {
	case "init1":
		if len(fichiers(*dir, "p1")) > 0 {
			die(fmt.Errorf("phase 1 deja initialisee"))
		}
		var p mpc.Phase1
		p.Initialize(domaine)
		ecrire(suivant(*dir, "p1"), &p)
		journal(*dir, map[string]any{"phase": 1, "action": "init", "ccs": ccsSum, "domaine": domaine})
	case "contrib1":
		fl := fichiers(*dir, "p1")
		if len(fl) == 0 {
			die(fmt.Errorf("init1 d'abord"))
		}
		var p mpc.Phase1
		lire(fl[len(fl)-1], &p)
		p.Contribute()
		out := suivant(*dir, "p1")
		ecrire(out, &p)
		journal(*dir, map[string]any{"phase": 1, "action": "contribution", "qui": *qui, "fichier": filepath.Base(out), "sha256": fileSum(out)})
	case "commons":
		var l []*mpc.Phase1
		for _, f := range fichiers(*dir, "p1") {
			p := new(mpc.Phase1)
			lire(f, p)
			l = append(l, p)
		}
		// le premier fichier est l'initialisation : VerifyPhase1 part de NewPhase1 et verifie chaque suite
		c, err := mpc.VerifyPhase1(domaine, []byte(*balise), l[1:]...)
		die(err)
		ecrire(filepath.Join(*dir, "commons.bin"), &c)
		journal(*dir, map[string]any{"phase": 1, "action": "scelle", "balise": *balise, "contributions": len(l) - 1, "sha256": fileSum(filepath.Join(*dir, "commons.bin"))})
	case "init2", "contrib2":
		var c mpc.SrsCommons
		lire(filepath.Join(*dir, "commons.bin"), &c)
		var p mpc.Phase2
		fl := fichiers(*dir, "p2")
		if cmd == "init2" {
			if len(fl) > 0 {
				die(fmt.Errorf("phase 2 deja initialisee"))
			}
			p.Initialize(ccs, &c)
			ecrire(suivant(*dir, "p2"), &p)
			journal(*dir, map[string]any{"phase": 2, "action": "init", "ccs": ccsSum})
			return
		}
		if len(fl) == 0 {
			die(fmt.Errorf("init2 d'abord"))
		}
		lire(fl[len(fl)-1], &p)
		p.Contribute()
		out := suivant(*dir, "p2")
		ecrire(out, &p)
		journal(*dir, map[string]any{"phase": 2, "action": "contribution", "qui": *qui, "fichier": filepath.Base(out), "sha256": fileSum(out)})
	case "sceller":
		if *pkDir == "" || *sortie == "" {
			die(fmt.Errorf("--pk-dir et --output requis"))
		}
		die(os.MkdirAll(*pkDir, 0o700))
		die(os.MkdirAll(*sortie, 0o755))
		var c mpc.SrsCommons
		lire(filepath.Join(*dir, "commons.bin"), &c)
		var l []*mpc.Phase2
		for _, f := range fichiers(*dir, "p2")[1:] {
			p := new(mpc.Phase2)
			lire(f, p)
			l = append(l, p)
		}
		pk, vk, err := mpc.VerifyPhase2(ccs, &c, []byte(*balise), l...)
		die(err)
		pkf, err := os.OpenFile(filepath.Join(*pkDir, "pk.bin"), os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
		die(err)
		_, err = pk.WriteTo(pkf)
		die(err)
		die(pkf.Close())
		vkf, err := os.Create(filepath.Join(*sortie, "vk.bin"))
		die(err)
		_, err = vk.WriteTo(vkf)
		die(err)
		die(vkf.Close())
		sol, err := os.Create(filepath.Join(*sortie, "verifier.sol"))
		die(err)
		die(vk.ExportSolidity(sol))
		die(sol.Close())
		manifeste(*dir, *sortie, ccs, ccsSum, *balise)
		journal(*dir, map[string]any{"phase": 2, "action": "scelle", "balise": *balise, "contributions": len(l)})
	default:
		die(fmt.Errorf("commande inconnue %q", cmd))
	}
}

func manifeste(dir, sortie string, ccs *cs.R1CS, ccsSum, balise string) {
	var contrib []map[string]any
	b, _ := os.ReadFile(filepath.Join(dir, "journal.jsonl"))
	for _, ligne := range strings.Split(strings.TrimSpace(string(b)), "\n") {
		var m map[string]any
		if json.Unmarshal([]byte(ligne), &m) == nil && m["action"] == "contribution" {
			contrib = append(contrib, m)
		}
	}
	m := map[string]any{
		"circuit":          "sanctions-non-membership-v1",
		"courbe":           "bn254",
		"systeme":          "groth16",
		"profondeur":       sanctions.Depth,
		"contraintes":      ccs.GetNbConstraints(),
		"ccsSha256":        ccsSum,
		"entreesPubliques": []string{"root", "binding", "idType", "id"},
		"vkSha256":         fileSum(filepath.Join(sortie, "vk.bin")),
		"verifierSha256":   fileSum(filepath.Join(sortie, "verifier.sol")),
		"statut":           "SETUP DE DEMONSTRATION, PAS DE PRODUCTION",
		"balise":           balise,
		"contributions":    contrib,
	}
	out, _ := json.MarshalIndent(m, "", "  ")
	die(os.WriteFile(filepath.Join(sortie, "circuit.json"), append(out, '\n'), 0o644))
}
