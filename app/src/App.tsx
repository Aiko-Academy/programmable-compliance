import { Route, Routes } from 'react-router-dom';
import Ecran from './pages/Ecran';
import Accueil from './pages/Accueil';
import TransfertPage from './pages/Transfert';
import RecordsPage from './pages/Records';
import PolicyManagerPage from './pages/PolicyManager';
import ToolkitPage from './pages/Toolkit';
import RepoPage from './pages/Repo';
import StablecoinPage from './pages/Stablecoin';
import { casDe, libelle } from './cas';

// Les deux entrees de la section Projets de la plateforme (« PC, Cross-border fund transfer » et
// « PC, Cross-border repo ») ouvrent ce bundle sous /transfer et /repo ; le Policy Manager et les
// evidencing records sont des ecrans de l'application, joints depuis ces deux entrees. Deux cas d'usage,
// deux cas chacun (cas.ts) : 1A et 1B pour le transfert (/transfer, /stablecoin), 2A et 2B pour le repo (/repo).
export const ENTREES = [
  { chemin: '/transfer', titre: `${libelle(casDe('1A'))} · ${casDe('1A').usecase}`, ecrans: ['M2 Initiate Transaction', 'M3 Compliance Evaluation', 'M4 Enforcement', 'X1 Evidencing record'] },
  { chemin: '/stablecoin', titre: `${libelle(casDe('1B'))} · ${casDe('1B').usecase}`, ecrans: ['M2 Initiate Transaction', 'M3 Compliance Evaluation, per leg', 'M4 Enforcement, per leg', 'X1 Evidencing record'] },
  { chemin: '/repo', titre: `${libelle(casDe('2A'))} · ${libelle(casDe('2B'))} · ${libelle(casDe('2C'))} · ${libelle(casDe('2D'))} · ${casDe('2A').usecase}`, ecrans: ['M5 Initiate Transaction', 'M6 Compliance Evaluation', 'M7 Repo Offers', 'M8 Re-evaluation, close', 'M9 Price and liquidation'] },
  { chemin: '/policy-manager', titre: 'Policy Manager', ecrans: ['Policies', 'Trust dependencies', 'Identity', 'Administrative Control', 'Governance'] },
  { chemin: '/records', titre: 'Evidencing records', ecrans: ['action type, time, ID, affected object, actor, outcome'] },
  { chemin: '/toolkit', titre: 'Toolkit', ecrans: ['pack version', 'contents', 'download', 'reference deployments'] },
] as const;

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Accueil />} />
      <Route path="/transfer" element={<TransfertPage />} />
      <Route path="/stablecoin" element={<StablecoinPage />} />
      <Route path="/repo" element={<RepoPage />} />
      <Route path="/records" element={<RecordsPage />} />
      <Route path="/policy-manager" element={<PolicyManagerPage />} />
      <Route path="/toolkit" element={<ToolkitPage />} />
      {ENTREES.filter((e) => !['/transfer', '/stablecoin', '/repo', '/records', '/policy-manager', '/toolkit'].includes(e.chemin)).map((e) => (
        <Route key={e.chemin} path={e.chemin} element={<Ecran entree={e} />} />
      ))}
    </Routes>
  );
}
