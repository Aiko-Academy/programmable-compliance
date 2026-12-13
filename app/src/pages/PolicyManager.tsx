import { useEffect, useState } from 'react';
import Barre from '../components/Barre';
import { api, court, type Partie, type Wrapper, type Hex } from '../api';

// A1 : les cinq onglets du Policy Manager, lus sur les contrats a chaque affichage.
interface Vue {
  policies: Wrapper[]; identity: Partie[];
  trustDependencies?: { institutionVerifier: Hex; teeVerifier: Hex; kybValidator: Hex; zkVerifiers?: { check: string; adapter: Hex; verifier: Hex; selector: string }[] };
  governance?: { function: string; object: string; holder: string; how: string }[];
  administrativeControl: { wrapper: string; address: Hex; paused: boolean; accounts: { account: Hex; restricted: boolean; frozen: string }[] }[];
  socle: Record<string, string | number>;
}
const ONGLETS = ['Policies', 'Trust dependencies', 'Identity', 'Administrative Control', 'Governance'] as const;

export default function PolicyManagerPage() {
  const [v, setV] = useState<Vue | null>(null);
  const [onglet, setOnglet] = useState<(typeof ONGLETS)[number]>('Policies');
  const [erreur, setErreur] = useState('');
  useEffect(() => { api<Vue>('/api/policy-manager').then(setV).catch((e: Error) => setErreur(e.message)); }, []);
  const adr = (a?: string) => <span className="mono">{a}</span>;
  return (
    <div className="mat">
      <Barre titre="Policy Manager" contexte={[{ k: 'contract', v: court(String(v?.socle?.PolicyManager ?? '')) }, { k: 'chain', v: String(v?.socle?.chainId ?? '') }]} />
      <div className="page">
        <p className="eyebrow">A1 · Policy Manager · read on chain at each display</p>
        {erreur && <div className="note-mat">The request failed. {erreur}</div>}
        <div className="tabs">{ONGLETS.map((o) => <button key={o} className={onglet === o ? 'on' : ''} onClick={() => setOnglet(o)}>{o}</button>)}</div>
        {v && onglet === 'Policies' && (
          <div className="tbl-wrap"><table>
            <thead><tr><th>Policy Wrapper</th><th>Underlying</th><th>Decimals</th><th>Version</th><th>Status</th><th>Ordered policies (transfer, transferFrom)</th><th>Required checks</th><th>Binding</th><th>Identity gate</th></tr></thead>
            <tbody>{v.policies.map((w) => (
              <tr key={w.address}><td><b>{w.symbol}</b><br /><a className="txl mono" href={w.explorer} target="_blank" rel="noopener">{court(w.address)}</a></td><td className="mono">{w.underlyingSymbol} {court(w.underlying)}</td><td className="num">{w.decimals}</td><td className="mono">{w.policyVersionLabel} (v{w.policyVersion})<br />{court(w.policyDescriptor)}</td>
                <td><span className={`chip ${w.active && w.attached ? 'ok' : 'ko'}`}>{w.attached ? (w.active ? 'ACTIVE' : 'SUSPENDED') : 'NOT ATTACHED'}</span></td>
                <td>{w.policies.map((p) => `${p.position}. ${p.name}`).join(' → ')}</td><td>{w.requiredChecks.join(', ')}</td>
                <td>{w.binding.enabled ? `TTL ${w.binding.ttl} s · skew ${w.binding.skew} s · ${w.binding.singleUse ? 'single use' : 'reusable'}` : 'off'}</td><td>{w.gate.enabled ? `credential ${court(w.gate.credentialType)}` : 'off'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
        {v && onglet === 'Trust dependencies' && (
          <div className="cards">
            <div className="card"><p className="ct">Verifiers read by the AttestationValidatorPolicy</p>
              <dl className="kv"><dt>Institution signature (P-256, EIP-712)</dt><dd>{adr(v.trustDependencies?.institutionVerifier)}</dd><dt>TEE attestation</dt><dd>{adr(v.trustDependencies?.teeVerifier)}</dd><dt>LEI format validator (KYB registry, not a vLEI verification)</dt><dd>{adr(v.trustDependencies?.kybValidator)}</dd></dl></div>
            <div className="card"><p className="ct">Zero-knowledge verifiers (ZkCheckRegistry, one per check)</p>
              <dl className="kv">{(v.trustDependencies?.zkVerifiers ?? []).map((z) => <><dt key={z.check + 'k'}>{z.check}</dt><dd key={z.check + 'v'}>{adr(z.verifier)} <span className="mono">via adapter {court(z.adapter)}</span></dd></>)}
              {(v.trustDependencies?.zkVerifiers ?? []).length === 0 && <><dt>none</dt><dd>no verifier registered on this chain</dd></>}</dl></div>
            <div className="card"><p className="ct">Registries of the pack</p>
              <dl className="kv">{['ComplianceKeyRegistry', 'TeeTrustRegistry', 'ZkCheckRegistry', 'IdentityRegistry', 'CredentialRegistry'].map((k) => <><dt key={k + 'k'}>{k}</dt><dd key={k + 'v'}>{adr(String(v.socle[k]))}</dd></>)}</dl></div>
          </div>
        )}
        {v && onglet === 'Identity' && (
          <div className="tbl-wrap"><table>
            <thead><tr><th>Party</th><th>Role</th><th>BIC</th><th>Wallet</th><th>Identity (CCID)</th><th>LEI (registry entry)</th><th>Schema SAID</th><th>Credential SAID</th><th>KYB</th></tr></thead>
            <tbody>{v.identity.map((p) => (
              <tr key={p.code}><td>{p.nom}</td><td>{p.role}</td><td className="mono">{p.bic}</td><td><a className="txl mono" href={p.explorer} target="_blank" rel="noopener">{court(p.wallet)}</a></td><td className="mono">{p.hasIdentity ? court(p.ccid) : 'none'}</td><td className="mono">{p.lei ?? ''}</td><td className="mono">{court(p.schemaSaid)}</td><td className="mono">{court(p.credentialSaid)}</td><td><span className={`chip ${p.kybValid ? 'ok' : 'ko'}`}>{p.kybValid ? 'VALID' : 'MISSING'}</span></td></tr>
            ))}</tbody>
          </table></div>
        )}
        {v && onglet === 'Administrative Control' && (
          <div className="cards">{v.administrativeControl.map((c) => (
            <div className="card" key={c.address}><p className="ct">{c.wrapper} <span className={`chip ${c.paused ? 'ko' : 'ok'}`}>{c.paused ? 'PAUSED' : 'RUNNING'}</span></p>
              <table><thead><tr><th>Account</th><th>Restricted</th><th>Frozen</th></tr></thead>
                <tbody>{c.accounts.map((a) => <tr key={a.account}><td className="mono">{court(a.account)}</td><td><span className={`chip ${a.restricted ? 'ko' : 'ok'}`}>{a.restricted ? 'RESTRICTED' : 'FREE'}</span></td><td className="num">{a.frozen}</td></tr>)}</tbody></table>
              <p className="hint" style={{ fontSize: 11, color: '#616161', marginTop: 8 }}>restrict, freeze, forced transfer and pause are gestures of COMPLIANCE_ROLE, run by the owner and written as evidencing records (lot 7).</p>
            </div>
          ))}</div>
        )}
        {v && onglet === 'Governance' && (
          <div className="tbl-wrap"><table>
            <thead><tr><th>Function</th><th>Governed object</th><th>Holder</th><th>Read by</th></tr></thead>
            <tbody>{(v.governance ?? []).map((g) => <tr key={g.function}><td>{g.function}</td><td>{g.object}</td><td className="mono">{g.holder}</td><td className="mono">{g.how}</td></tr>)}</tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}
