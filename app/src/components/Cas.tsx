import { useNavigate } from 'react-router-dom';
import { CAS, casDe, cheminDe, type Code } from '../cas';

// L'EN-TETE D'UN ECRAN DE SAISIE : le cas d'usage, le cas, et de quoi passer a un autre cas. Le meme bloc
// ouvre les trois ecrans d'initiation (transfert, stablecoin, repo), en tete du formulaire, avant le type de
// transaction : on lit CE QU'ON VA SAISIR avant de le saisir. Choisir un cas navigue toujours vers son
// chemin (cas.ts) : l'URL dit le cas affiche, un lien copie ne ment pas, et la page du repo lit sa variante
// dans ?case= a chaque rendu.
export default function CasEnTete({ code, type }: { code: Code; type: string }) {
  const nav = useNavigate();
  const c = casDe(code);
  return (
    <div className="cas-entete">
      <div className="field"><div className="lb">Use case</div><div className="vl">{c.usecase}</div></div>
      <div className="field"><div className="lb">Case</div>
        <select value={c.code} onChange={(e) => nav(cheminDe(casDe(e.target.value as Code)))}>
          {CAS.map((x) => <option key={x.code} value={x.code}>{x.code} · {x.titre}</option>)}
        </select>
        <div className="hint">{c.detail}</div></div>
      <div className="field"><div className="lb">Transaction Type</div><div className="vl">{type}</div></div>
    </div>
  );
}
