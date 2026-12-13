import { useEffect, useState } from 'react';
import Barre from '../components/Barre';
import { api, court, type Wrapper } from '../api';
import { useSante } from '../components/Sante';

// La page du pack : la version servie, le contenu, le telechargement (release GitHub du tag), les
// deploiements de reference lus sur la chaine servie. Ce que le participant emporte.
const RELEASES = 'https://github.com/dev/PC-pc/releases';
const CONTENU = [
  ['contracts/', 'PolicyWrapper, PolicyManager, ERC-20 extractor, RequiredChecksPolicy, EnvelopeBindingPolicy, IdentityGatedPolicy, AttestationValidatorPolicy, IdentityRegistry, CredentialRegistry, VLEICredentialDataValidator, InstitutionSignatureVerifier, ComplianceKeyRegistry, TeeTrustRegistry, TeeAttestationVerifier, ZkCheckRegistry, Groth16ZkAdapter', 'MIT'],
  ['contracts/verifiers-zk/', 'SanctionsGroth16Verifier, HolderKycGroth16Verifier', 'GPL-3.0'],
  ['abi/', 'the ABI of every contract, exported from the build', ''],
  ['sdk/', 'programmable-compliance-toolkit (TypeScript): envelope, enrichment, CheckProvider, signed attestation, submission, records', 'MIT'],
  ['scripts/', 'Deploy, DeployWrapper, Admit, Control, export-abi, verifier-bytecode', ''],
  ['examples/transfer/', 'the first use case against anvil, with Foundry and Node only', ''],
  ['docs/', 'the guide, the vocabulary, governance, test vectors, limits', ''],
  ['deployments/', 'reference deployments on Hoodi with block numbers', ''],
];
export default function ToolkitPage() {
  const { sante } = useSante();
  const [v, setV] = useState<{ policies: Wrapper[]; socle: Record<string, string | number> } | null>(null);
  useEffect(() => { api<{ policies: Wrapper[]; socle: Record<string, string | number> }>('/api/policy-manager').then(setV).catch(() => setV(null)); }, []);
  return (
    <div className="mat">
      <Barre titre="Programmable Compliance Toolkit" contexte={[{ k: 'pack', v: sante?.pack ?? '' }]} />
      <div className="page">
        <p className="eyebrow">the pack a participant downloads · this demonstration is its reference integration</p>
        <div className="cards">
          <div className="card"><p className="ct">Download</p>
            <dl className="kv"><dt>Pack version served</dt><dd className="mono">{sante?.pack}</dd><dt>Release</dt><dd><a className="txl" href={`${RELEASES}/latest`} target="_blank" rel="noopener">{RELEASES}/latest</a> (zip and sha256, tag toolkit-v{sante?.pack})</dd><dt>Foundry</dt><dd className="mono">forge install dev/PC-pc · remapping contracts</dd><dt>npm</dt><dd className="mono">pc-toolkit</dd></dl></div>
          <div className="card"><p className="ct">Reference deployments on chain {String(v?.socle?.chainId ?? '')}</p>
            <dl className="kv">
              <dt>Policy Manager</dt><dd className="mono">{String(v?.socle?.PolicyManager ?? '')}</dd>
              <dt>Identity Registry</dt><dd className="mono">{String(v?.socle?.IdentityRegistry ?? '')}</dd>
              <dt>Credential Registry</dt><dd className="mono">{String(v?.socle?.CredentialRegistry ?? '')}</dd>
              {v?.policies.map((w) => <><dt key={w.address + 'k'}>Policy Wrapper {w.symbol}</dt><dd key={w.address + 'v'} className="mono"><a className="txl" href={w.explorer} target="_blank" rel="noopener">{w.address}</a> · {w.decimals} decimals · v{w.policyVersion} {w.policyVersionLabel}</dd></>)}
            </dl></div>
        </div>
        <h4>Contents</h4>
        <div className="tbl-wrap"><table>
          <thead><tr><th>Folder</th><th>What it holds</th><th>Licence</th></tr></thead>
          <tbody>{CONTENU.map(([f, w, l]) => <tr key={f}><td className="mono">{f}</td><td>{w}</td><td>{l}</td></tr>)}</tbody>
        </table></div>
        <h4>Integrate in five steps</h4>
        <ol className="liste">
          <li>Deploy the core: <span className="mono">forge script scripts/Deploy.s.sol --rpc-url $RPC --broadcast</span></li>
          <li>Wrap your token: <span className="mono">UNDERLYING=0x… REQUIRED_CHECKS=a,b,c forge script scripts/DeployWrapper.s.sol …</span></li>
          <li>Admit your parties and your rules engine key: <span className="mono">scripts/Admit.s.sol</span> (admitParty, registerSigner)</li>
          <li>Plug your Compliance Rules Engine behind <span className="mono">CheckProvider</span>, sign its results, present the attestation with <span className="mono">transferUnderPolicy</span></li>
          <li>Read the evidencing records from the chain and from your service ({court(String(v?.socle?.PolicyManager ?? ''))} emits one event per material action)</li>
        </ol>
      </div>
    </div>
  );
}
