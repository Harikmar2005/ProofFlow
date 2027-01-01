import {
  convertIrysBlackboardToProofFlowChain,
  type IrysBlackboardEntry,
} from '../src/server/irys-swarm-adapter.ts';
import { computeMerkleRoot } from '../src/server/merkle.ts';
import { buildExecutionCommitment, createEnvEd25519Signer, generateEd25519KeyPair } from '../src/server/signing.ts';
import { buildProofBundle, verifyProofBundleOffline } from '../src/server/proof-bundle.ts';

async function main() {
  const swarmRunId = 'swarm-credit-audit-01';
  const executionId = 'exec-irys-demo-01';

  const entries: IrysBlackboardEntry[] = [
    {
      entryId: 'bb-001',
      swarmRunId,
      workerAgentId: 'agent-orchestrator',
      workerAgentName: 'Swarm Coordinator',
      kind: 'input',
      iteration: 0,
      parentEntryIds: [],
      summary: 'Ingest credit agreement and covenant schedule for audit',
      payload: { document: 'sample-credit-agreement.pdf', sections: 14 },
      durationMs: 18,
      timestamp: '2026-12-31T10:00:00.000Z',
    },
    {
      entryId: 'bb-002',
      swarmRunId,
      workerAgentId: 'agent-extractor',
      workerAgentName: 'Clause Extraction Worker',
      kind: 'observation',
      iteration: 1,
      parentEntryIds: ['bb-001'],
      summary: 'Extracted leverage ratio covenant threshold',
      payload: { clause: 'Section 7.11', max_leverage_ratio: 3.5 },
      confidence: 0.94,
      durationMs: 320,
      timestamp: '2026-12-31T10:00:01.000Z',
    },
    {
      entryId: 'bb-003',
      swarmRunId,
      workerAgentId: 'agent-extractor',
      workerAgentName: 'Clause Extraction Worker',
      kind: 'handoff',
      iteration: 1,
      parentEntryIds: ['bb-002'],
      targetAgentName: 'Covenant Analysis Worker',
      summary: 'Hand off extracted covenant thresholds for cross-reference check',
      payload: { entries_shared: 1 },
      durationMs: 12,
      timestamp: '2026-12-31T10:00:01.200Z',
    },
    {
      entryId: 'bb-004',
      swarmRunId,
      workerAgentId: 'agent-analyst',
      workerAgentName: 'Covenant Analysis Worker',
      kind: 'analysis',
      iteration: 2,
      parentEntryIds: ['bb-003'],
      summary: 'Flagged EBITDA add-back interaction affecting effective ratio',
      payload: { gap_found: true, note: 'Pro forma synergies cap requires review' },
      confidence: 0.89,
      durationMs: 410,
      timestamp: '2026-12-31T10:00:02.000Z',
    },
    {
      entryId: 'bb-005',
      swarmRunId,
      workerAgentId: 'agent-synthesizer',
      workerAgentName: 'Synthesis Worker',
      kind: 'synthesis',
      iteration: 3,
      parentEntryIds: ['bb-004'],
      summary: 'Compiled provenance-backed audit summary from blackboard state',
      payload: { findings: 1, cited_entries: ['bb-002', 'bb-004'] },
      confidence: 0.92,
      durationMs: 195,
      timestamp: '2026-12-31T10:00:03.000Z',
    },
  ];

  const trace = convertIrysBlackboardToProofFlowChain(executionId, entries);
  const kp = generateEd25519KeyPair('pf-irys-adapter-demo');
  const signer = createEnvEd25519Signer({ privateKeyRaw: kp.privateKeyPem, keyId: kp.keyId });
  const merkleRoot = computeMerkleRoot(trace.events.map((e) => e.eventHash));
  const finalEventHash = trace.events[trace.events.length - 1].eventHash;
  const commitment = buildExecutionCommitment({
    executionId,
    finalEventHash,
    eventCount: trace.events.length,
    merkleRoot,
    committedAt: '2026-12-31T10:00:04.000Z',
    keyId: kp.keyId,
  });
  const signed = await signer.signCommitment(commitment);
  const bundle = buildProofBundle({
    executionId,
    workflowId: 'wf-irys-blackboard-adapter',
    events: trace.events,
    merkleRoot,
    finalEventHash,
    commitment,
    signature: signed.signature,
    publicKeyRecord: signer.publicKeyRecord,
  });
  const result = verifyProofBundleOffline(bundle, {
    trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
  });

  console.log(`Adapter   : ${trace.adapterVersion}`);
  console.log(`Reference : ${trace.referenceRepo}`);
  console.log(`Events    : ${trace.events.length} (chain=${trace.verification.status})`);
  console.log(`Merkle    : ${merkleRoot}`);
  console.log(`Verified  : ${result.verified} (keyTrustLevel=${result.keyTrustLevel})`);
  if (!result.verified) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
