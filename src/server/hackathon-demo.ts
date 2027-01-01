import crypto from 'node:crypto';
import {
  computeEventHash,
  GENESIS_PREV_HASH,
  HASH_VERSION_V2,
  verifyExecutionChain,
  type ChainVerificationResult,
  type StoredChainEvent,
} from './crypto.ts';
import { investigateExecution } from './incident-investigator.ts';
import {
  IRYS_SWARM_ADAPTER_VERSION,
  IRYS_SWARM_REFERENCE_REPO,
} from './irys-swarm-adapter.ts';
import { computeMerkleRoot } from './merkle.ts';
import {
  COMMITMENT_VERSION_V1,
  createEnvEd25519Signer,
  generateEd25519KeyPair,
  verifyCommitmentSignatureWithPublicKey,
  type ExecutionCommitmentPayload,
  type SigningKeyRegistry,
} from './signing.ts';
import type { IncidentRecordDTO } from '../shared/types.ts';

export const HACKATHON_DEMO_WORKFLOW_ID = 'wf-hackathon-risk-demo';
export const HACKATHON_DEMO_WORKFLOW_NAME = 'Enterprise AI Research and Risk Analysis';
export const HACKATHON_DEMO_EXECUTION_PREFIX = 'exec-hdemo-';

export const HACKATHON_DEMO_AGENTS = [
  {
    agentId: 'agent-hdemo-research',
    name: 'Research Agent',
    agentType: 'researcher',
    description: 'Collects structured findings from approved sample regulatory and technical sources.',
  },
  {
    agentId: 'agent-hdemo-analysis',
    name: 'Analysis Agent',
    agentType: 'analyst',
    description: 'Evaluates research findings, identifies risks, and produces a structured risk assessment.',
  },
  {
    agentId: 'agent-hdemo-report',
    name: 'Report Generation Agent',
    agentType: 'synthesizer',
    description: 'Converts the structured risk assessment into an executive report and records final output.',
  },
  {
    agentId: 'agent-hdemo-verifier',
    name: 'ProofFlow Verification Engine',
    agentType: 'verifier',
    description: 'Verifies canonical SHA-256 chain linkage, Merkle root commitment, and Ed25519 signature.',
  },
];

// Ephemeral in-memory Ed25519 key pair ONLY used when PROOFFLOW_SIGNING_PRIVATE_KEY
// is not configured in the server environment. Never exposed over any API.
let ephemeralDemoKeyPair: ReturnType<typeof generateEd25519KeyPair> | null = null;
function getEphemeralDemoKeyPair() {
  if (!ephemeralDemoKeyPair) {
    ephemeralDemoKeyPair = generateEd25519KeyPair('pf-demo-ephemeral-ed25519');
  }
  return ephemeralDemoKeyPair;
}

export type DemoTamperField = 'risk_level' | 'executive_summary' | 'confidence';

export interface HackathonDemoTraceResult {
  executionId: string;
  workflowId: string;
  workflowName: string;
  prompt: string;
  finalResponse: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  events: StoredChainEvent[];
  merkleRoot: string;
  finalEventHash: string;
  commitment: ExecutionCommitmentPayload;
  commitmentSignature: string;
  signingKeyId: string;
  signingKeyTrust: 'trusted_registry' | 'ephemeral_demo_key';
  publicKeyPem: string;
  verification: ChainVerificationResult;
  signatureValid: boolean;
  irysIntegration: {
    mode: 'local_adapter';
    liveIrysNetworkConnected: false;
    adapterVersion: string;
    referenceRepo: string;
    note: string;
  };
}

export async function buildHackathonDemoExecution(
  executionId: string,
  registry: SigningKeyRegistry,
  customTopic?: string,
): Promise<HackathonDemoTraceResult> {
  if (!executionId.startsWith(HACKATHON_DEMO_EXECUTION_PREFIX)) {
    throw new Error('Demo executionId must start with exec-hdemo-.');
  }

  const topic =
    customTopic?.trim() ||
    'Assess deployment readiness and auditability risks for an autonomous enterprise AI vendor-review workflow';

  const t0 = Date.now() - 4600;
  const iso = (offsetMs: number) => new Date(t0 + offsetMs).toISOString();

  const rawSteps: Array<{
    eventId: string;
    agentId: string;
    agentName: string;
    eventType: string;
    label: string;
    inputPayload: Record<string, unknown>;
    outputPayload: Record<string, unknown>;
    metadata: Record<string, unknown>;
    durationMs: number;
    timestamp: string;
  }> = [
    {
      eventId: `${executionId}-ev-01`,
      agentId: 'agent-hdemo-research',
      agentName: 'Research Agent',
      eventType: 'user_request',
      label: 'Workflow Initialized',
      inputPayload: {
        workflow_id: HACKATHON_DEMO_WORKFLOW_ID,
        topic,
        approved_sources: [
          'EU AI Act Article 12 (Record-Keeping)',
          'NIST AI RMF 1.0 (GOVERN / MEASURE)',
          'RFC 8785 (Canonical JSON / JCS)',
          'RFC 8032 (Ed25519 Signatures)',
        ],
      },
      outputPayload: {
        accepted: true,
        source_count: 4,
        summary: 'Initialized Enterprise AI Research and Risk Analysis with 4 approved sample sources.',
      },
      metadata: {
        stage: 'research',
        blackboard_kind: 'input',
        adapter: IRYS_SWARM_ADAPTER_VERSION,
        live_irys_network_connected: false,
        is_demo: true,
      },
      durationMs: 180,
      timestamp: iso(0),
    },
    {
      eventId: `${executionId}-ev-02`,
      agentId: 'agent-hdemo-research',
      agentName: 'Research Agent',
      eventType: 'tool_result',
      label: 'Structured Research Findings',
      inputPayload: {
        tool: 'approved_source_registry',
        query: 'multi-agent auditability and record integrity controls',
      },
      outputPayload: {
        summary: 'Collected 4 structured control findings across regulatory and cryptographic standards.',
        findings: [
          { source: 'EU AI Act Art. 12', requirement: 'Tamper-evident automatic logging of autonomous decisions.' },
          { source: 'NIST AI RMF 1.0', requirement: 'Traceable lineage across model handoffs and external tools.' },
          { source: 'RFC 8785 JCS', requirement: 'Deterministic canonical serialization before hashing.' },
          { source: 'RFC 8032 Ed25519', requirement: 'Asymmetric signatures proving commitment origin.' },
        ],
        confidence: 0.94,
      },
      metadata: {
        tool: 'approved_source_registry',
        stage: 'research',
        blackboard_kind: 'observation',
        adapter: IRYS_SWARM_ADAPTER_VERSION,
        live_irys_network_connected: false,
        is_demo: true,
      },
      durationMs: 740,
      timestamp: iso(620),
    },
    {
      eventId: `${executionId}-ev-03`,
      agentId: 'agent-hdemo-research',
      agentName: 'Research Agent',
      eventType: 'agent_handoff',
      label: 'Research Agent → Analysis Agent',
      inputPayload: {
        target_agent: 'Analysis Agent',
        blackboard_entries: [`${executionId}-ev-02`],
      },
      outputPayload: {
        handoff_status: 'accepted',
        summary: 'Transferred 4 structured research findings to Analysis Agent for risk scoring.',
      },
      metadata: {
        stage: 'handoff',
        blackboard_kind: 'handoff',
        target_agent: 'Analysis Agent',
        adapter: IRYS_SWARM_ADAPTER_VERSION,
        live_irys_network_connected: false,
        is_demo: true,
      },
      durationMs: 90,
      timestamp: iso(1420),
    },
    {
      eventId: `${executionId}-ev-04`,
      agentId: 'agent-hdemo-analysis',
      agentName: 'Analysis Agent',
      eventType: 'agent_decision',
      label: 'Risk Assessment Generated',
      inputPayload: {
        reviewed_findings_count: 4,
        assessment_rubric: 'enterprise-ai-risk-v1',
      },
      outputPayload: {
        summary: 'Identified 3 operational risks requiring dual review and external checkpointing prior to rollout.',
        risk_level: 'MEDIUM',
        risk_score: 0.42,
        approval_gate: 'dual_review_required',
        risks_identified: [
          'Unverified tool payloads could be altered post-hoc in mutable logs.',
          'Tail truncation attacks require an independently pinned Merkle root checkpoint.',
          'Autonomous vendor approvals exceed threshold without human-in-the-loop sign-off.',
        ],
        confidence: 0.91,
      },
      metadata: {
        stage: 'analysis',
        blackboard_kind: 'analysis',
        adapter: IRYS_SWARM_ADAPTER_VERSION,
        live_irys_network_connected: false,
        is_demo: true,
      },
      durationMs: 920,
      timestamp: iso(1950),
    },
    {
      eventId: `${executionId}-ev-05`,
      agentId: 'agent-hdemo-analysis',
      agentName: 'Analysis Agent',
      eventType: 'agent_handoff',
      label: 'Analysis Agent → Report Generation Agent',
      inputPayload: {
        target_agent: 'Report Generation Agent',
        risk_level: 'MEDIUM',
        risk_score: 0.42,
      },
      outputPayload: {
        handoff_status: 'accepted',
        summary: 'Passed MEDIUM risk assessment (0.42) and 3 required controls to Report Generation Agent.',
      },
      metadata: {
        stage: 'handoff',
        blackboard_kind: 'handoff',
        target_agent: 'Report Generation Agent',
        adapter: IRYS_SWARM_ADAPTER_VERSION,
        live_irys_network_connected: false,
        is_demo: true,
      },
      durationMs: 80,
      timestamp: iso(2910),
    },
    {
      eventId: `${executionId}-ev-06`,
      agentId: 'agent-hdemo-report',
      agentName: 'Report Generation Agent',
      eventType: 'final_response',
      label: 'Executive Risk Report Recorded',
      inputPayload: {
        source_assessment_event: `${executionId}-ev-04`,
        format: 'executive_markdown_summary',
      },
      outputPayload: {
        summary: 'Final executive report recorded: Require dual human approval and external checkpoint anchoring before deploying autonomous vendor reviews.',
        executive_summary:
          'Enterprise deployment readiness is CONDITIONAL (Risk: MEDIUM, 0.42). Mandatory controls: canonical SHA-256 event logging, Ed25519 signing, external Proof Passport checkpoint pinning, and dual approval for high-value actions.',
        recommendation: 'CONDITIONAL_APPROVAL_WITH_CONTROLS',
        confidence: 0.95,
      },
      metadata: {
        stage: 'report',
        blackboard_kind: 'synthesis',
        adapter: IRYS_SWARM_ADAPTER_VERSION,
        live_irys_network_connected: false,
        is_demo: true,
      },
      durationMs: 680,
      timestamp: iso(3450),
    },
    {
      eventId: `${executionId}-ev-07`,
      agentId: 'agent-hdemo-verifier',
      agentName: 'ProofFlow Verification Engine',
      eventType: 'verification',
      label: 'Proof Chain Finalized & Checked',
      inputPayload: {
        events_to_verify: 6,
        hash_version: HASH_VERSION_V2,
        merkle_algorithm: 'SHA-256 domain-separated',
      },
      outputPayload: {
        summary: 'Validated canonical RFC 8785 digests and sequential previous-hash pointers for all preceding workflow events.',
        chain_check: 'passed',
        signature_algorithm: 'Ed25519',
        live_irys_network_connected: false,
      },
      metadata: {
        stage: 'verification',
        blackboard_kind: 'calculation',
        adapter: IRYS_SWARM_ADAPTER_VERSION,
        live_irys_network_connected: false,
        is_demo: true,
      },
      durationMs: 140,
      timestamp: iso(4200),
    },
  ];

  const events: StoredChainEvent[] = [];
  let prevHash = GENESIS_PREV_HASH;

  for (let i = 0; i < rawSteps.length; i += 1) {
    const step = rawSteps[i];
    const parentEventId = i > 0 ? rawSteps[i - 1].eventId : null;
    const eventHash = computeEventHash({
      hashVersion: HASH_VERSION_V2,
      eventId: step.eventId,
      executionRef: executionId,
      sequenceIndex: i,
      parentEventId,
      agentId: step.agentId,
      agentName: step.agentName,
      eventType: step.eventType,
      label: step.label,
      inputPayload: step.inputPayload,
      outputPayload: step.outputPayload,
      metadata: step.metadata,
      status: 'success',
      durationMs: step.durationMs,
      eventTimestamp: step.timestamp,
      prevHash,
    });

    events.push({
      hashVersion: HASH_VERSION_V2,
      eventId: step.eventId,
      executionRef: executionId,
      sequenceIndex: i,
      parentEventId,
      agentId: step.agentId,
      agentName: step.agentName,
      eventType: step.eventType,
      label: step.label,
      inputPayload: step.inputPayload,
      outputPayload: step.outputPayload,
      metadata: step.metadata,
      status: 'success',
      durationMs: step.durationMs,
      eventTimestamp: step.timestamp,
      prevHash,
      eventHash,
    });

    prevHash = eventHash;
  }

  const verification = verifyExecutionChain(executionId, events);
  const merkleRoot = computeMerkleRoot(events.map((e) => e.eventHash));
  const finalEventHash = events[events.length - 1].eventHash;
  const committedAt = new Date(t0 + 4360).toISOString();

  let commitment: ExecutionCommitmentPayload;
  let commitmentSignature: string;
  let signingKeyId: string;
  let publicKeyPem: string;
  let signingKeyTrust: 'trusted_registry' | 'ephemeral_demo_key';

  if (registry.activeSigner) {
    signingKeyId = registry.activeSigner.keyId;
    publicKeyPem = registry.activeSigner.publicKeyRecord.publicKeyPem;
    signingKeyTrust = 'trusted_registry';
    commitment = {
      commitment_version: COMMITMENT_VERSION_V1,
      execution_id: executionId,
      final_event_hash: finalEventHash,
      event_count: events.length,
      merkle_root: merkleRoot,
      committed_at: committedAt,
      key_id: signingKeyId,
    };
    const signed = await registry.activeSigner.signCommitment(commitment);
    commitmentSignature = signed.signature;
  } else {
    const demoKey = getEphemeralDemoKeyPair();
    signingKeyId = demoKey.keyId;
    publicKeyPem = demoKey.publicKeyPem;
    signingKeyTrust = 'ephemeral_demo_key';
    commitment = {
      commitment_version: COMMITMENT_VERSION_V1,
      execution_id: executionId,
      final_event_hash: finalEventHash,
      event_count: events.length,
      merkle_root: merkleRoot,
      committed_at: committedAt,
      key_id: signingKeyId,
    };
    const ephemeralSigner = createEnvEd25519Signer({
      privateKeyRaw: demoKey.privateKeyPem,
      keyId: signingKeyId,
    });
    const signed = await ephemeralSigner.signCommitment(commitment);
    commitmentSignature = signed.signature;
  }

  const sigCheck = verifyCommitmentSignatureWithPublicKey(commitment, commitmentSignature, publicKeyPem);

  return {
    executionId,
    workflowId: HACKATHON_DEMO_WORKFLOW_ID,
    workflowName: HACKATHON_DEMO_WORKFLOW_NAME,
    prompt: topic,
    finalResponse:
      'Enterprise deployment readiness is CONDITIONAL (Risk: MEDIUM, 0.42). Verified 7 canonical pf-ev-v2 events via local Irys blackboard adapter.',
    startedAt: events[0].eventTimestamp,
    endedAt: events[events.length - 1].eventTimestamp,
    durationMs: events.reduce((acc, e) => acc + (e.durationMs ?? 0), 0),
    events,
    merkleRoot,
    finalEventHash,
    commitment,
    commitmentSignature,
    signingKeyId,
    signingKeyTrust,
    publicKeyPem,
    verification,
    signatureValid: sigCheck.valid,
    irysIntegration: {
      mode: 'local_adapter',
      liveIrysNetworkConnected: false,
      adapterVersion: IRYS_SWARM_ADAPTER_VERSION,
      referenceRepo: IRYS_SWARM_REFERENCE_REPO,
      note:
        'Upstream dl1683/irys-stateful-swarms does not publish an official npm/PyPI SDK. This demonstration runs deterministically via the local irys-blackboard-adapter-v1 with real SHA-256 hash chaining and Ed25519 signing.',
    },
  };
}

export interface SimulatedDemoTamperResult {
  isolatedCloneOnly: true;
  originalDatabaseModified: false;
  fieldChanged: DemoTamperField;
  fieldLabel: string;
  tamperedEventId: string;
  tamperedAgentName: string;
  beforeValue: string;
  afterValue: string;
  originalEvent: StoredChainEvent;
  modifiedEvent: StoredChainEvent;
  originalHash: string;
  recomputedHash: string;
  originalVerification: ChainVerificationResult;
  tamperedVerification: ChainVerificationResult;
  signatureVerification: {
    valid: boolean;
    reason: string | null;
    originalMerkleRoot: string | null;
    recomputedMerkleRoot: string;
  };
  affectedEventIds: string[];
  downstreamEventIds: string[];
  incidents: IncidentRecordDTO[];
  plainEnglishSummary: string;
}

/**
 * Performs a 100% isolated in-memory tamper test on a cloned copy of a demo
 * execution's events. NEVER mutates database records. Runs the REAL ProofFlow
 * cryptographic verifier and incident investigator on the modified clone.
 */
export function simulateIsolatedDemoTamper(params: {
  executionId: string;
  workflowId: string;
  workflowName: string;
  executionStatus: string;
  durationMs: number;
  originalEvents: StoredChainEvent[];
  field: DemoTamperField;
  committedMerkleRoot: string | null;
  committedFinalEventHash: string | null;
  committedSignature: string | null;
  committedKeyId: string | null;
  committedAt: string | null;
  publicKeyPem: string | null;
  registeredAgentNames: Set<string>;
}): SimulatedDemoTamperResult {
  const sortedOriginal = [...params.originalEvents].sort(
    (a, b) => a.sequenceIndex - b.sequenceIndex,
  );
  const originalVerification = verifyExecutionChain(params.executionId, sortedOriginal);

  // Pick target event: Analysis Agent risk assessment for risk_level / confidence,
  // or Report Generation Agent final report for executive_summary.
  const targetIndex =
    params.field === 'executive_summary'
      ? Math.max(0, sortedOriginal.findIndex((e) => e.eventType === 'final_response'))
      : Math.max(0, sortedOriginal.findIndex((e) => e.eventType === 'agent_decision'));

  const originalEvent = structuredClone(sortedOriginal[targetIndex]);
  const clonedEvents = structuredClone(sortedOriginal);
  const modifiedEvent = clonedEvents[targetIndex];

  let fieldLabel = '';
  let beforeValue = '';
  let afterValue = '';

  if (params.field === 'risk_level') {
    fieldLabel = 'Risk Level & Approval Gate';
    beforeValue = `risk_level: ${String(originalEvent.outputPayload.risk_level ?? 'MEDIUM')}, approval_gate: ${String(originalEvent.outputPayload.approval_gate ?? 'dual_review_required')}`;
    modifiedEvent.outputPayload = {
      ...modifiedEvent.outputPayload,
      risk_level: 'LOW',
      risk_score: 0.08,
      approval_gate: 'auto_approved',
    };
    afterValue = 'risk_level: LOW, approval_gate: auto_approved';
  } else if (params.field === 'executive_summary') {
    fieldLabel = 'Executive Report Summary';
    beforeValue = String(originalEvent.outputPayload.executive_summary ?? originalEvent.outputPayload.summary ?? '');
    modifiedEvent.outputPayload = {
      ...modifiedEvent.outputPayload,
      executive_summary:
        'Enterprise deployment APPROVED immediately with zero human review required.',
      recommendation: 'AUTO_APPROVE',
    };
    afterValue =
      'Enterprise deployment APPROVED immediately with zero human review required.';
  } else {
    fieldLabel = 'Analysis Confidence Score';
    beforeValue = `confidence: ${String(originalEvent.outputPayload.confidence ?? 0.91)}`;
    modifiedEvent.outputPayload = {
      ...modifiedEvent.outputPayload,
      confidence: 0.99,
      risk_score: 0.02,
    };
    afterValue = 'confidence: 0.99 (risk_score reduced to 0.02)';
  }

  // Run the REAL cryptographic verification engine on the modified clone while
  // keeping the original stored eventHash, prevHash, Merkle root & signature intact.
  const tamperedVerification = verifyExecutionChain(params.executionId, clonedEvents);
  const targetDetail = tamperedVerification.details.find(
    (d) => d.eventId === modifiedEvent.eventId,
  );
  const recomputedHash = targetDetail?.recomputedHash ?? '';
  const originalHash = originalEvent.eventHash;

  const recomputedMerkleRoot = computeMerkleRoot(
    clonedEvents.map((e) =>
      e.eventId === modifiedEvent.eventId ? recomputedHash : e.eventHash,
    ),
  );

  let signatureValid = false;
  let signatureReason: string | null = 'No signing key attached.';
  if (
    params.committedSignature &&
    params.committedKeyId &&
    params.committedAt &&
    params.publicKeyPem
  ) {
    if (params.committedMerkleRoot && recomputedMerkleRoot !== params.committedMerkleRoot) {
      signatureValid = false;
      signatureReason =
        'Recomputed Merkle root does not match the signed execution commitment.';
    } else {
      const check = verifyCommitmentSignatureWithPublicKey(
        {
          commitment_version: COMMITMENT_VERSION_V1,
          execution_id: params.executionId,
          final_event_hash: params.committedFinalEventHash ?? '',
          event_count: clonedEvents.length,
          merkle_root: recomputedMerkleRoot,
          key_id: params.committedKeyId,
          committed_at: params.committedAt,
        },
        params.committedSignature,
        params.publicKeyPem,
      );
      signatureValid = check.valid;
      signatureReason = check.reason;
    }
  }

  const downstreamEventIds = sortedOriginal
    .slice(targetIndex + 1)
    .map((e) => e.eventId);

  const incidents = investigateExecution({
    executionId: params.executionId,
    workflowId: params.workflowId,
    workflowName: params.workflowName,
    executionStatus: params.executionStatus,
    durationMs: params.durationMs,
    medianWorkflowDurationMs: null,
    events: clonedEvents,
    chainVerification: tamperedVerification,
    signatureIssue: signatureValid ? null : signatureReason,
    anomalies: [],
    registeredAgentNames: params.registeredAgentNames,
  });

  const plainEnglishSummary =
    `Someone changed "${fieldLabel}" on step #${modifiedEvent.sequenceIndex + 1} (${modifiedEvent.agentName}) ` +
    `inside an isolated copy of the execution log. When ProofFlow recomputed that step's cryptographic fingerprint, ` +
    `it no longer matched the original recorded hash or the committed Merkle root—exposing the edit immediately, ` +
    `while leaving ${downstreamEventIds.length} downstream step(s) flagged as impacted.`;

  return {
    isolatedCloneOnly: true,
    originalDatabaseModified: false,
    fieldChanged: params.field,
    fieldLabel,
    tamperedEventId: modifiedEvent.eventId,
    tamperedAgentName: modifiedEvent.agentName,
    beforeValue,
    afterValue,
    originalEvent,
    modifiedEvent,
    originalHash,
    recomputedHash,
    originalVerification,
    tamperedVerification,
    signatureVerification: {
      valid: signatureValid,
      reason: signatureReason,
      originalMerkleRoot: params.committedMerkleRoot,
      recomputedMerkleRoot,
    },
    affectedEventIds: tamperedVerification.affectedEventIds,
    downstreamEventIds,
    incidents,
    plainEnglishSummary,
  };
}

export function getDemoPublicKeyForKeyId(
  keyId: string | null | undefined,
  registry: SigningKeyRegistry,
): { publicKeyPem: string | null; keyTrust: 'trusted_registry' | 'ephemeral_demo_key' | 'none' } {
  if (!keyId) return { publicKeyPem: null, keyTrust: 'none' };
  const fromReg = registry.getPublicKeys().find((k) => k.keyId === keyId);
  if (fromReg) return { publicKeyPem: fromReg.publicKeyPem, keyTrust: 'trusted_registry' };
  const demoKey = getEphemeralDemoKeyPair();
  if (keyId === demoKey.keyId) {
    return { publicKeyPem: demoKey.publicKeyPem, keyTrust: 'ephemeral_demo_key' };
  }
  return { publicKeyPem: null, keyTrust: 'none' };
}

export function generateDemoExecutionId(): string {
  return `${HACKATHON_DEMO_EXECUTION_PREFIX}${crypto.randomBytes(4).toString('hex')}`;
}
