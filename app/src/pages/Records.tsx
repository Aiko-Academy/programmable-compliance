import { useEffect, useState } from 'react';
import Barre from '../components/Barre';
import { CAS } from '../cas';
import { BASE, api, court, type Record6 } from '../api';

// X1 : les evidencing records, six champs par action, tels que le service les a ecrits au moment de l'action.
export default function RecordsPage() {
  const [records, setRecords] = useState<Record6[]>([]);
  const [erreur, setErreur] = useState('');
  // ?id=<uetr ou cadre> : les records d'une seule operation, quand la page de concept du cas renvoie ici ;
  // le service filtre lui-meme, et ne lit le journal de la chaine que pour la liste entiere
  const voulu = new URLSearchParams(window.location.search).get('id');
  useEffect(() => { api<Record6[]>(`/api/records${voulu ? `?id=${encodeURIComponent(voulu)}` : ''}`).then(setRecords).catch((e: Error) => setErreur(e.message)); }, [voulu]);
  return (
    <div className="mat">
      <Barre titre="Evidencing records" contexte={[{ k: 'records', v: String(records.length) }]} />
      <div className="page">
        <p className="eyebrow">X1 · cases {CAS.map((c) => c.code).join(', ')} · Reporting · six fields per material action</p>
        {erreur && <div className="note-mat">The request failed. {erreur}</div>}
        <div className="tbl-wrap"><table>
          <thead><tr><th>#</th><th>Action type</th><th>Time (UTC)</th><th>Transaction / event ID</th><th>Affected object</th><th>Actor or authorised source</th><th>Outcome or state change</th><th>Tx</th></tr></thead>
          <tbody>{records.map((r) => (
            <tr key={r.id}><td className="mono">{r.id}</td><td>{r.actionType}</td><td className="mono">{r.time.slice(0, 19).replace('T', ' ')}</td><td className="mono">{court(r.transactionOrEventId)}</td><td>{r.affectedObject}</td><td className="mono">{r.actor}</td><td>{r.outcome}</td>
              <td>{r.tx ? <a className="txl mono" href={r.chainId === 560048 ? `https://hoodi.etherscan.io/tx/${r.tx}` : r.chainId === 6565 ? `https://explorer.shared-ledger.eu/tx/${r.tx}` : '#'} target="_blank" rel="noopener">{court(r.tx)}</a> : ''}</td></tr>
          ))}
          {records.length === 0 && <tr><td colSpan={8}>No record yet.</td></tr>}</tbody>
        </table></div>
        <div className="actions"><a className="btn flat" href={`${BASE}/api/records?format=csv`}>Export CSV</a></div>
      </div>
    </div>
  );
}
