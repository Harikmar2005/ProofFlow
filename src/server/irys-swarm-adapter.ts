import {
  computeEventHash,
  GENESIS_PREV_HASH,
  HASH_VERSION_V2,
  verifyExecutionChain,
  type ChainVerificationResult,
  type StoredChainEvent,
} from './crypto.ts';

/**
 * Adapter for the stateful blackboard architecture described in:
 * https://github.com/dl1683/irys-stateful-swarms
 *
 * IMPORTANT: `dl1683/irys-stateful-swarms` is a public research repository for
 * `ant-irys` (typed, provenance-tracked shared blackboard coordination and
 * Harvey LAB benchmark evaluations). It does not publish an official npm/PyPI
 * client SDK. This adapter does NOT make fake network calls to an Irys service;
 * it converts blackboard state transitions and agent handoffs into real
 * ProofFlow `pf-ev-v2` cryptographically hash-chained event records.
 */

export const IRYS_SWARM_ADAPTER_VERSION = 'irys-blackboard-adapter-v1';
export const IRYS_SWARM_REFERENCE_REPO = 'https://github.com/dl1683/irys-stateful-swarms';

export type BlackboardEntryKind =
  | 'input'
  | 'observation'
  | 'calculation'
  | 'analysis'
  | 'gap'
  | 'strategy'
  | 'handoff'
  | 'synthesis';

export interface IrysBlackboardEntry {
  entryId: string;
  swarmRunId: string;
  workerAgentId: string;
  workerAgentName: string;
  kind: BlackboardEntryKind;
  iteration: number;
  parentEntryIds: string[];
  targetAgentName?: string;
  summary: string;
  payload: Record<string, unknown>;
  confidence?: number;
  durationMs?: number;
  timestamp: string;
  status?: 'success' | 'failed' | 'warning';
}

export interface ConvertedSwarmTrace {
  adapterVersion: typeof IRYS_SWARM_ADAPTER_VERSION;
  referenceRepo: typeof IRYS_SWARM_REFERENCE_REPO;
  executionId: string;
  mode: 'local_adapter';
  events: StoredChainEvent[];
  verification: ChainVerificationResult;
}

function mapEntryKindToEventType(kind: BlackboardEntryKind): string {
  switch (kind) {
    case 'input':
      return 'user_request';
    case 'handoff':
      return 'agent_handoff';
    case 'calculation':
    case 'observation':
      return 'tool_result';
    case 'synthesis':
      return 'final_response';
    case 'gap':
    case 'strategy':
    case 'analysis':
    default:
      return 'agent_decision';
  }
}

/**
 * Converts a sequence of typed, provenance-tracked blackboard entries from a
 * stateful swarm run into a real ProofFlow `pf-ev-v2` SHA-256 hash-chained
 * execution trace and immediately verifies the resulting chain.
 */
export function convertIrysBlackboardToProofFlowChain(
  executionId: string,
  entries: IrysBlackboardEntry[],
): ConvertedSwarmTrace {
  if (!executionId || typeof executionId !== 'string') {
    throw new Error('executionId is required.');
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('At least one blackboard entry is required.');
  }

  const events: StoredChainEvent[] = [];
  const entryToEventId = new Map<string, string>();
  let prevHash = GENESIS_PREV_HASH;

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry.entryId || !entry.workerAgentName || !entry.timestamp) {
      throw new Error(`Invalid blackboard entry at index ${i}: missing required fields.`);
    }
    const eventId = `evt-irys-${entry.entryId}`;
    const primaryParent =
      entry.parentEntryIds.length > 0
        ? (entryToEventId.get(entry.parentEntryIds[0]) ?? null)
        : i > 0
          ? events[i - 1].eventId
          : null;

    const eventType = mapEntryKindToEventType(entry.kind);
    const label =
      entry.kind === 'handoff' && entry.targetAgentName
        ? `${entry.workerAgentName} → ${entry.targetAgentName}`
        : `[${entry.kind}] ${entry.summary}`.slice(0, 140);

    const inputPayload: Record<string, unknown> = {
      blackboard_entry_id: entry.entryId,
      swarm_run_id: entry.swarmRunId,
      entry_kind: entry.kind,
      iteration: entry.iteration,
      parent_entry_ids: entry.parentEntryIds,
    };

    const outputPayload: Record<string, unknown> = {
      summary: entry.summary,
      ...(entry.targetAgentName ? { target_agent: entry.targetAgentName } : {}),
      ...(typeof entry.confidence === 'number' ? { confidence: entry.confidence } : {}),
      data: entry.payload,
    };

    const metadata: Record<string, unknown> = {
      adapter: IRYS_SWARM_ADAPTER_VERSION,
      reference_repo: IRYS_SWARM_REFERENCE_REPO,
      live_irys_network_connected: false,
      blackboard_entry_kind: entry.kind,
      iteration: entry.iteration,
    };

    const status = entry.status ?? 'success';
    const durationMs = Math.max(0, Math.round(entry.durationMs ?? 0));

    const eventHash = computeEventHash({
      hashVersion: HASH_VERSION_V2,
      eventId,
      executionRef: executionId,
      sequenceIndex: i,
      parentEventId: primaryParent,
      agentId: entry.workerAgentId || null,
      agentName: entry.workerAgentName,
      eventType,
      label,
      inputPayload,
      outputPayload,
      metadata,
      status,
      durationMs,
      eventTimestamp: entry.timestamp,
      prevHash,
    });

    events.push({
      hashVersion: HASH_VERSION_V2,
      eventId,
      executionRef: executionId,
      sequenceIndex: i,
      parentEventId: primaryParent,
      agentId: entry.workerAgentId || null,
      agentName: entry.workerAgentName,
      eventType,
      label,
      inputPayload,
      outputPayload,
      metadata,
      status,
      durationMs,
      eventTimestamp: entry.timestamp,
      prevHash,
      eventHash,
    });

    entryToEventId.set(entry.entryId, eventId);
    prevHash = eventHash;
  }

  const verification = verifyExecutionChain(executionId, events);

  return {
    adapterVersion: IRYS_SWARM_ADAPTER_VERSION,
    referenceRepo: IRYS_SWARM_REFERENCE_REPO,
    executionId,
    mode: 'local_adapter',
    events,
    verification,
  };
}

export const IRYS_SHOWCASE_WORKFLOW_ID = 'wf-irys-stateful-swarm';

export const IRYS_SHOWCASE_COMPONENTS = [
  {
    role: 'Research Agent',
    agentName: 'Research Agent',
    responsibility: 'Posts typed observations and retrieved source evidence to the shared blackboard.',
  },
  {
    role: 'Analysis Agent',
    agentName: 'Analysis Agent',
    responsibility: 'Reads prior blackboard entries, evaluates risk gaps, and records structured calculations.',
  },
  {
    role: 'Report Generation Agent',
    agentName: 'Report Generation Agent',
    responsibility: 'Synthesizes findings across agent handoffs into a final structured report.',
  },
  {
    role: 'Verification Component',
    agentName: 'Verification Component',
    responsibility: 'Verifies canonical pf-ev-v2 SHA-256 chain links, sequence invariants, and provenance completeness.',
  },
];

/**
 * Generates a realistic 4-component stateful swarm execution trace using the
 * local `irys-blackboard-adapter-v1` (Research -> Analysis -> Report Generation
 * -> Verification). Clearly labeled as a local adapter fallback; does NOT claim
 * live hosted Irys network execution.
 */
export function buildIrysShowcaseTrace(
  executionId: string,
  topic = 'Evaluate cryptographic auditability requirements for regulated multi-agent AI workflows',
): ConvertedSwarmTrace {
  const swarmRunId = `swarm-${executionId}`;
  const t0 = Date.now() - 4200;
  const iso = (offsetMs: number) => new Date(t0 + offsetMs).toISOString();

  const entries: IrysBlackboardEntry[] = [
    {
      entryId: `${executionId}-01`,
      swarmRunId,
      workerAgentId: 'agent-irys-research',
      workerAgentName: 'Research Agent',
      kind: 'input',
      iteration: 0,
      parentEntryIds: [],
      summary: `Accepted blackboard task: ${topic.slice(0, 72)}`,
      payload: { topic, mode: 'local_adapter', live_irys_network_connected: false },
      durationMs: 140,
      timestamp: iso(0),
    },
    {
      entryId: `${executionId}-02`,
      swarmRunId,
      workerAgentId: 'agent-irys-research',
      workerAgentName: 'Research Agent',
      kind: 'observation',
      iteration: 1,
      parentEntryIds: [`${executionId}-01`],
      summary: 'Posted provenance-tracked evidence observations to blackboard',
      payload: {
        sources: ['EU AI Act Art. 12 Record-Keeping', 'RFC 8785 JCS', 'RFC 8032 Ed25519'],
        observations_count: 3,
      },
      confidence: 0.92,
      durationMs: 520,
      timestamp: iso(600),
    },
    {
      entryId: `${executionId}-03`,
      swarmRunId,
      workerAgentId: 'agent-irys-research',
      workerAgentName: 'Research Agent',
      kind: 'handoff',
      iteration: 1,
      parentEntryIds: [`${executionId}-02`],
      targetAgentName: 'Analysis Agent',
      summary: 'Handed off evidence observations for gap analysis',
      payload: { handed_off_entries: [`${executionId}-02`], blackboard_revision: 2 },
      durationMs: 45,
      timestamp: iso(1150),
    },
    {
      entryId: `${executionId}-04`,
      swarmRunId,
      workerAgentId: 'agent-irys-analysis',
      workerAgentName: 'Analysis Agent',
      kind: 'analysis',
      iteration: 2,
      parentEntryIds: [`${executionId}-03`],
      summary: 'Analyzed provenance coverage and identified tail-truncation checkpoint requirement',
      payload: {
        controls_satisfied: ['canonical_hashing', 'parent_dag_linkage', 'secret_redaction'],
        gaps_identified: ['external_checkpoint_required_for_tail_truncation'],
        risk_score: 0.18,
      },
      confidence: 0.94,
      durationMs: 680,
      timestamp: iso(1850),
    },
    {
      entryId: `${executionId}-05`,
      swarmRunId,
      workerAgentId: 'agent-irys-analysis',
      workerAgentName: 'Analysis Agent',
      kind: 'handoff',
      iteration: 2,
      parentEntryIds: [`${executionId}-04`],
      targetAgentName: 'Report Generation Agent',
      summary: 'Handed off analysis findings for executive report synthesis',
      payload: { handed_off_entries: [`${executionId}-04`], blackboard_revision: 4 },
      durationMs: 38,
      timestamp: iso(2540),
    },
    {
      entryId: `${executionId}-06`,
      swarmRunId,
      workerAgentId: 'agent-irys-report',
      workerAgentName: 'Report Generation Agent',
      kind: 'synthesis',
      iteration: 3,
      parentEntryIds: [`${executionId}-05`],
      summary: 'Synthesized multi-agent audit readiness report',
      payload: {
        executive_summary:
          'Multi-agent state transitions and handoffs were captured as canonical pf-ev-v2 records via the local Irys blackboard adapter. Live hosted Irys network anchoring is not connected.',
        recommended_action: 'Export a signed Proof Passport and pin its Merkle root externally.',
      },
      confidence: 0.95,
      durationMs: 490,
      timestamp: iso(3100),
    },
    {
      entryId: `${executionId}-07`,
      swarmRunId,
      workerAgentId: 'agent-irys-verifier',
      workerAgentName: 'Verification Component',
      kind: 'calculation',
      iteration: 4,
      parentEntryIds: [`${executionId}-06`],
      summary: 'Validated blackboard event chain linkage and provenance invariants',
      payload: {
        checked_entries: 6,
        chain_algorithm: 'SHA-256 (pf-ev-v2, RFC 8785)',
        live_irys_network_connected: false,
      },
      durationMs: 95,
      timestamp: iso(3700),
    },
  ];

  return convertIrysBlackboardToProofFlowChain(executionId, entries);
}

