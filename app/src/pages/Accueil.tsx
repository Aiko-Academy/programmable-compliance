import { Link } from 'react-router-dom';
import Barre from '../components/Barre';
import CarteSante from '../components/Sante';
import { ENTREES } from '../App';
import { CAS, conceptDe, libelle } from '../cas';

export default function Accueil() {
  return (
    <div className="mat">
      <Barre titre="Programmable Compliance" contexte={[{ k: 'screen', v: 'index' }]} />
      <div className="page">
        <div className="cards">
          <CarteSante />
          <div className="card">
            <p className="ct">Entries</p>
            <ul className="liste">
              <li>Each case has its live page: the schema of the case, a button that runs it, the transaction hashes of each step on the block explorer, the positions before and after, the screens to consult; open it on a second screen.</li>
              {CAS.map((c, i) => (
                <li key={c.code}>
                  {(i === 0 || CAS[i - 1].usecase !== c.usecase) && <><b>{c.usecase}</b>, {['one', 'two', 'three', 'four'][CAS.filter((x) => x.usecase === c.usecase).length - 1]} cases<br /></>}
                  <a href={conceptDe(c)} target="_blank" rel="noopener"><b>{libelle(c)}, live</b></a> : {c.detail}
                </li>
              ))}
              <li><a href="concept/repo?live" target="_blank" rel="noopener">Repo, both cases in one page</a></li>
              {ENTREES.map((e) => (
                <li key={e.chemin}><Link to={e.chemin}>{e.titre}</Link></li>
              ))}
              <li><a href="concept/">Concept, all steps (keyboard)</a></li>
              <li><a href="screens/">Screens</a></li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
