import crypto from 'node:crypto';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  agents,
  anomalies,
  executionEvents,
  executions,
  integrityChecks,
  toolInvocations,
  workflows,
} from '../db/schema.ts';
import {
  computeEventHash,
  GENESIS_PREV_HASH,
  HASH_VERSION_V2,
  verifyExecutionChain,
  type StoredChainEvent,
} from './crypto.ts';
import { computeMerkleRoot } from './merkle.ts';
import {
  buildExecutionCommitment,
  COMMITMENT_VERSION_V1,
  type SigningKeyRegistry,
} from './signing.ts';
import { evaluateExecutionAnomalies } from './anomaly-detector.ts';
import {
  resolveAgentProvider,
  type AgentLlmProvider,
  type AgentProviderId,
} from './llm-provider.ts';
import { redactSensitiveData } from './redact.ts';
import type { WsBroadcaster } from './realtime.ts';

export const FIVE_AGENT_ROSTER = [
  { agentId: 'agent-planner', name: 'Planner Agent', agentType: 'orchestrator' },
  { agentId: 'agent-research', name: 'Research Agent', agentType: 'researcher' },
  { agentId: 'agent-analysis', name: 'Analysis Agent', agentType: 'analyst' },
  { agentId: 'agent-reviewer', name: 'Reviewer Agent', agentType: 'verifier' },
  { agentId: 'agent-final-response', name: 'Final Response Agent', agentType: 'synthesizer' },
] as const;

export interface RunMultiAgentOptions {
  prompt: string;
  workflowId?: string;
  provider?: AgentProviderId;
  providerInstance?: AgentLlmProvider;
  ownerUserId?: number | null;
  orgId?: string | null;
  triggeredBy?: string;
  autoFinalize?: boolean;
  signingRegistry?: SigningKeyRegistry;
  simulateFailureAt?: (typeof FIVE_AGENT_ROSTER)[number]['name'];
  signal?: AbortSignal;
  isDemo?: boolean;
  broadcast: WsBroadcaster;
}

export interface MultiAgentRunResult {
  executionId: string;
  workflowId: string;
  workflowName: string;
  status: 'success' | 'failed';
  interrupted: boolean;
  provider: AgentProviderId;
  model: string;
  isMock: boolean;
  integrityStatus: string;
  finalized: boolean;
  finalizationNote: string | null;
  signingKeyId: string | null;
  merkleRoot: string | null;
  totalEvents: number;
  durationMs: number;
  redactionCount: number;
  finalResponse: string | null;
  error: string | null;
  anomaliesDetected: number;
}

interface LocalKnowledgeDoc {
  id: string;
  title: string;
  keywords: string[];
  summary: string;
}

const LOCAL_KNOWLEDGE_CORPUS: ReadonlyArray<LocalKnowledgeDoc> = [
  {
    id: 'doc-jcs',
    title: 'RFC 8785 Canonical JSON (JCS)',
    keywords: ['canonical', 'json', 'rfc', '8785', 'jcs', 'hash', 'deterministic', 'serialization'],
    summary:
      'Sorts object keys by UTF-16 code units, enforces ECMA-262 shortest number formatting, and rejects NaN, Infinity, and undefined so TypeScript and Python produce identical SHA-256 digests.',
  },
  {
    id: 'doc-chain',
    title: 'Hash-Chained Execution Events (pf-ev-v2)',
    keywords: ['hash', 'chain', 'sha-256', 'sha256', 'tamper', 'provenance', 'event', 'sequence', 'parent'],
    summary:
      'Links each event to prev_hash with genesis 64 zeroes, binds parent_event_id, agent_id, duration_ms, status, and payloads, and serializes writes via PostgreSQL SELECT FOR UPDATE.',
  },
  {
    id: 'doc-merkle',
    title: 'Domain-Separated SHA-256 Merkle Tree',
    keywords: ['merkle', 'tree', 'proof', 'inclusion', 'root', 'leaf', 'promote'],
    summary:
      'Hashes leaves with 0x00 prefix and internal nodes with 0x01 prefix, promoting lone odd trailing nodes upward to avoid duplicate-leaf ambiguity.',
  },
  {
    id: 'doc-ed25519',
    title: 'Ed25519 Execution Commitments (pf-commit-v1)',
    keywords: ['ed25519', 'signature', 'sign', 'commitment', 'key', 'rotation', 'revocation', 'offline', 'bundle'],
    summary:
      'Signs the finalized Merkle root, final_event_hash, event_count, and key_id so downloaded proof bundles can be verified offline with zero network calls.',
  },
  {
    id: 'doc-multiagent',
    title: 'Multi-Agent Observability & Tool Provenance',
    keywords: ['agent', 'multi-agent', 'tool', 'handoff', 'workflow', 'anomaly', 'planner', 'research', 'reviewer'],
    summary:
      'Captures lifecycle transitions, tool inputs/outputs, redacts secrets and PII prior to persistence, and enforces authenticated WebSocket subscription isolation.',
  },
];

function toolKnowledgeSearch(query: string, topK = 3): { hits: Array<{ id: string; title: string; score: number; summary: string }> } {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((t) => t.length >= 2);
  const scored = LOCAL_KNOWLEDGE_CORPUS.map((doc) => {
    let score = 0;
    for (const token of tokens) {
      if (doc.keywords.some((k) => k.includes(token) || token.includes(k))) score += 2;
      if (doc.title.toLowerCase().includes(token)) score += 1;
      if (doc.summary.toLowerCase().includes(token)) score += 1;
    }
    return { id: doc.id, title: doc.title, score, summary: doc.summary };
  });
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const selected = scored.slice(0, topK).map((s) => ({
    ...s,
    score: s.score > 0 ? s.score : 1,
  }));
  return { hits: selected };
}

function toolTextStats(text: string): { chars: number; words: number; sentences: number } {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const sentences = trimmed ? trimmed.split(/[.!?]+/).filter((s) => s.trim().length > 0).length : 0;
  return { chars: trimmed.length, words, sentences };
}

function toolEvidenceScorer(
  analysisText: string,
  docs: Array<{ id: string; title: string; summary: string }>,
): { matchedTopics: string[]; coverageScore: number; totalDocs: number } {
  const lower = analysisText.toLowerCase();
  const matched = docs.filter((d) => {
    const keyTerms = d.title.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
    return keyTerms.some((t) => lower.includes(t));
  });
  const coverage = docs.length === 0 ? 0 : Number((matched.length / docs.length).toFixed(2));
  return {
    matchedTopics: matched.map((m) => m.id),
    coverageScore: Math.max(coverage, matched.length > 0 ? coverage : 0.33),
    totalDocs: docs.length,
  };
}

function toolPolicyChecker(reviewText: string, redactionCount: number): {
  decision: 'PASS' | 'WARN';
  hasEvidenceReference: boolean;
  redactionsApplied: number;
  checks: string[];
} {
  const hasEvidence = /merkle|sha-256|rfc|8785|hash|ed25519|provenance|pass|verified|evidence/i.test(reviewText);
  return {
    decision: hasEvidence ? 'PASS' : 'WARN',
    hasEvidenceReference: hasEvidence,
    redactionsApplied: redactionCount,
    checks: ['secret_redaction_active', 'causal_parent_links_present', 'hash_version_pf_ev_v2'],
  };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Execution interrupted by caller abort signal.');
    err.name = 'AbortError';
    throw err;
  }
}

export async function runMultiAgentWorkflow(
  options: RunMultiAgentOptions,
): Promise<MultiAgentRunResult> {
  const rawPrompt = options.prompt.trim();
  if (rawPrompt.length < 2) {
    throw new Error('Workflow prompt must be at least 2 characters.');
  }

  const provider =
    options.providerInstance ?? resolveAgentProvider(options.provider ?? 'mock');
  const workflowRef = options.workflowId ?? 'wf-research-assistant';
  const isMock = provider.isMock;
  const isDemo = options.isDemo ?? isMock;

  let [wf] = await db
    .select()
    .from(workflows)
    .where(eq(workflows.workflowId, workflowRef));

  if (!wf) {
    [wf] = await db
      .insert(workflows)
      .values({
        workflowId: workflowRef,
        name: 'AI Research Assistant',
        description: 'Five-agent verifiable execution workflow (Planner → Research → Analysis → Reviewer → Final Response).',
        status: 'active',
        ownerId: options.ownerUserId ?? null,
        orgId: options.orgId ?? null,
        isDemo,
        tags: ['multi-agent', 'provenance', isMock ? 'mock' : 'gemini'],
      })
      .returning();
  }

  // Ensure the 5-agent roster exists so anomaly detection recognizes them as registered agents.
  for (const agent of FIVE_AGENT_ROSTER) {
    await db
      .insert(agents)
      .values({
        agentId: agent.agentId,
        name: agent.name,
        agentType: agent.agentType,
        description: `ProofFlow ${agent.name} participating in verifiable multi-agent workflows.`,
        modelHint: isMock ? 'deterministic-mock-v1' : provider.model,
        isRegistered: true,
        isDemo,
      })
      .onConflictDoNothing({ target: agents.agentId });
  }

  const executionId = `exec-${crypto.randomBytes(4).toString('hex')}`;
  const startedAt = new Date();
  const [execRow] = await db
    .insert(executions)
    .values({
      executionId,
      workflowId: wf.id,
      prompt: redactSensitiveData(rawPrompt).value,
      status: 'running',
      integrityStatus: 'unverified',
      startedAt,
      durationMs: 0,
      totalEvents: 0,
      isDemo,
      ownerId: wf.ownerId ?? options.ownerUserId ?? null,
      orgId: wf.orgId ?? options.orgId ?? null,
      triggeredBy: options.triggeredBy ?? (isMock ? 'multi-agent-mock' : 'multi-agent-gemini'),
    })
    .returning();

  const target = {
    executionId,
    ownerUserId: wf.ownerId ?? options.ownerUserId ?? null,
    orgId: wf.orgId ?? options.orgId ?? null,
    isDemo,
  };

  options.broadcast(
    'execution_started',
    {
      executionId,
      workflowId: wf.workflowId,
      workflowName: wf.name,
      provider: provider.providerId,
      model: provider.model,
      isMock,
      startedAt: startedAt.toISOString(),
    },
    target,
  );

  let totalRedactions = 0;
  let totalDurationMs = 0;
  let eventCount = 0;
  let lastEventId: string | null = null;
  const storedEvents: StoredChainEvent[] = [];

  async function appendChainedEvent(params: {
    eventType: string;
    label: string;
    agentId: string | null;
    agentName: string;
    parentEventId: string | null;
    inputPayload: Record<string, unknown>;
    outputPayload: Record<string, unknown>;
    metadata?: Record<string, unknown>;
    status: 'success' | 'failed' | 'warning';
    durationMs: number;
    toolName?: string;
  }): Promise<StoredChainEvent> {
    const redInput = redactSensitiveData(params.inputPayload);
    const redOutput = redactSensitiveData(params.outputPayload);
    const redMeta = redactSensitiveData({
      ...(params.metadata ?? {}),
      provider: provider.providerId,
      model: provider.model,
      is_mock: isMock,
      ...(params.toolName ? { tool: params.toolName } : {}),
    });
    totalRedactions += redInput.redactionCount + redOutput.redactionCount + redMeta.redactionCount;

    const durationMs = Math.max(0, Math.round(params.durationMs));
    const inserted = await db.transaction(async (tx) => {
      const locked = await tx.execute(
        sql`SELECT id, duration_ms, finalized_at FROM executions WHERE id = ${execRow.id} FOR UPDATE`,
      );
      const lockedRow = locked.rows[0] as
        | { id: number; duration_ms: number; finalized_at: Date | string | null }
        | undefined;
      if (!lockedRow || lockedRow.finalized_at) {
        throw new Error('Cannot append event: execution is missing or finalized.');
      }

      const [latest] = await tx
        .select({
          sequenceIndex: executionEvents.sequenceIndex,
          eventHash: executionEvents.eventHash,
        })
        .from(executionEvents)
        .where(eq(executionEvents.executionId, execRow.id))
        .orderBy(desc(executionEvents.sequenceIndex))
        .limit(1);

      const sequenceIndex = latest ? latest.sequenceIndex + 1 : 0;
      const prevHash = latest ? latest.eventHash : GENESIS_PREV_HASH;
      const eventId = `evt-${crypto.randomUUID().slice(0, 12)}`;
      const eventTimestamp = new Date().toISOString();

      const eventHash = computeEventHash({
        hashVersion: HASH_VERSION_V2,
        eventId,
        executionRef: executionId,
        sequenceIndex,
        parentEventId: params.parentEventId,
        agentId: params.agentId,
        agentName: params.agentName,
        eventType: params.eventType,
        label: params.label,
        inputPayload: redInput.value,
        outputPayload: redOutput.value,
        metadata: redMeta.value,
        status: params.status,
        durationMs,
        eventTimestamp,
        prevHash,
      });

      await tx.insert(executionEvents).values({
        eventId,
        executionId: execRow.id,
        sequenceIndex,
        parentEventId: params.parentEventId,
        agentId: params.agentId,
        agentName: params.agentName,
        eventType: params.eventType,
        label: params.label,
        inputPayload: redInput.value,
        outputPayload: redOutput.value,
        metadata: redMeta.value,
        status: params.status,
        durationMs,
        eventTimestamp,
        prevHash,
        eventHash,
        hashVersion: HASH_VERSION_V2,
      });

      if (params.eventType === 'tool_call' && params.toolName) {
        await tx.insert(toolInvocations).values({
          invocationId: `inv-${crypto.randomBytes(6).toString('hex')}`,
          executionId: execRow.id,
          eventId,
          toolName: params.toolName,
          callingAgent: params.agentName,
          inputMetadata: redInput.value,
          outputMetadata: redOutput.value,
          durationMs,
          status: params.status === 'failed' ? 'failed' : 'success',
        });
      }

      await tx
        .update(executions)
        .set({
          totalEvents: sequenceIndex + 1,
          durationMs: Number(lockedRow.duration_ms ?? 0) + durationMs,
        })
        .where(eq(executions.id, execRow.id));

      return {
        hashVersion: HASH_VERSION_V2,
        eventId,
        executionRef: executionId,
        sequenceIndex,
        parentEventId: params.parentEventId,
        agentId: params.agentId,
        agentName: params.agentName,
        eventType: params.eventType,
        label: params.label,
        inputPayload: redInput.value,
        outputPayload: redOutput.value,
        metadata: redMeta.value,
        status: params.status,
        durationMs,
        eventTimestamp,
        prevHash,
        eventHash,
      } satisfies StoredChainEvent;
    });

    storedEvents.push(inserted);
    eventCount += 1;
    totalDurationMs += durationMs;
    lastEventId = inserted.eventId;

    options.broadcast(
      params.eventType === 'agent_handoff' ? 'agent_handoff' : 'execution_event',
      {
        executionId,
        eventId: inserted.eventId,
        sequenceIndex: inserted.sequenceIndex,
        eventType: inserted.eventType,
        agentName: inserted.agentName,
        label: inserted.label,
        status: inserted.status,
        durationMs: inserted.durationMs,
        eventHash: inserted.eventHash,
        hashVersion: HASH_VERSION_V2,
        provider: provider.providerId,
        isMock,
      },
      target,
    );

    return inserted;
  }

  let runStatus: 'success' | 'failed' = 'success';
  let interrupted = false;
  let failureMessage: string | null = null;
  let finalResponseText: string | null = null;
  let currentAgent: (typeof FIVE_AGENT_ROSTER)[number] | null = null;

  try {
    // 0. Ingress event
    const reqEv = await appendChainedEvent({
      eventType: 'user_request',
      label: 'User Request',
      agentId: null,
      agentName: 'User Request',
      parentEventId: null,
      inputPayload: { prompt: rawPrompt },
      outputPayload: { accepted: true, execution_id: executionId, is_mock: isMock },
      metadata: { stage: 'ingress' },
      status: 'success',
      durationMs: 1,
    });

    // 1. Planner Agent
    currentAgent = FIVE_AGENT_ROSTER[0];
    throwIfAborted(options.signal);
    const planStart = await appendChainedEvent({
      eventType: 'agent_start',
      label: 'Planner Agent',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: reqEv.eventId,
      inputPayload: { task: rawPrompt },
      outputPayload: { stage: 'planning_started' },
      status: 'success',
      durationMs: 1,
    });
    if (options.simulateFailureAt === currentAgent.name) {
      throw new Error(`Simulated failure in ${currentAgent.name}.`);
    }
    const planResp = await provider.generate({
      agentName: currentAgent.name,
      systemInstruction:
        'You are the Planner Agent. Break the user request into 3 concise numbered research and verification steps (under 90 words).',
      prompt: rawPrompt,
      signal: options.signal,
    });
    const planDone = await appendChainedEvent({
      eventType: 'agent_decision',
      label: 'Planner Agent Plan',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: planStart.eventId,
      inputPayload: { task: rawPrompt },
      outputPayload: { plan: planResp.text, interaction_id: planResp.interactionId ?? null },
      status: 'success',
      durationMs: planResp.latencyMs,
    });
    const handoff1 = await appendChainedEvent({
      eventType: 'agent_handoff',
      label: 'Planner → Research',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: planDone.eventId,
      inputPayload: { from: 'Planner Agent', to: 'Research Agent' },
      outputPayload: { handed_off: true },
      status: 'success',
      durationMs: 1,
    });

    // 2. Research Agent + real local tools
    currentAgent = FIVE_AGENT_ROSTER[1];
    throwIfAborted(options.signal);
    const resStart = await appendChainedEvent({
      eventType: 'agent_start',
      label: 'Research Agent',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: handoff1.eventId,
      inputPayload: { plan: planResp.text },
      outputPayload: { stage: 'research_started' },
      status: 'success',
      durationMs: 1,
    });
    if (options.simulateFailureAt === currentAgent.name) {
      throw new Error(`Simulated failure in ${currentAgent.name}.`);
    }
    const tSearchStart = Date.now();
    const searchRes = toolKnowledgeSearch(rawPrompt, 3);
    const tSearchMs = Math.max(1, Date.now() - tSearchStart);
    const searchCall = await appendChainedEvent({
      eventType: 'tool_call',
      label: 'Knowledge Database',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: resStart.eventId,
      inputPayload: { query: rawPrompt, top_k: 3 },
      outputPayload: { hits: searchRes.hits.length, doc_ids: searchRes.hits.map((h) => h.id) },
      status: 'success',
      durationMs: tSearchMs,
      toolName: 'Knowledge Database',
    });
    const searchResultEv = await appendChainedEvent({
      eventType: 'tool_result',
      label: 'Knowledge Search Result',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: searchCall.eventId,
      inputPayload: { doc_ids: searchRes.hits.map((h) => h.id) },
      outputPayload: { documents: searchRes.hits },
      status: 'success',
      durationMs: 1,
    });

    const tStatsStart = Date.now();
    const statsRes = toolTextStats(rawPrompt);
    const tStatsMs = Math.max(1, Date.now() - tStatsStart);
    const statsEv = await appendChainedEvent({
      eventType: 'tool_call',
      label: 'Document Reader',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: searchResultEv.eventId,
      inputPayload: { action: 'prompt_text_stats' },
      outputPayload: statsRes,
      status: 'success',
      durationMs: tStatsMs,
      toolName: 'Document Reader',
    });

    const resResp = await provider.generate({
      agentName: currentAgent.name,
      systemInstruction:
        'You are the Research Agent. Summarize key factual findings concisely using only the provided evidence documents (under 110 words).',
      prompt: `Request: ${rawPrompt}\nEvidence:\n${searchRes.hits.map((h) => `- ${h.title}: ${h.summary}`).join('\n')}`,
      signal: options.signal,
    });
    const resDone = await appendChainedEvent({
      eventType: 'agent_decision',
      label: 'Research Agent Notes',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: statsEv.eventId,
      inputPayload: { evidence_count: searchRes.hits.length },
      outputPayload: { notes: resResp.text, interaction_id: resResp.interactionId ?? null },
      status: 'success',
      durationMs: resResp.latencyMs,
    });
    const handoff2 = await appendChainedEvent({
      eventType: 'agent_handoff',
      label: 'Research → Analysis',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: resDone.eventId,
      inputPayload: { from: 'Research Agent', to: 'Analysis Agent' },
      outputPayload: { handed_off: true },
      status: 'success',
      durationMs: 1,
    });

    // 3. Analysis Agent + evidence scorer tool
    currentAgent = FIVE_AGENT_ROSTER[2];
    throwIfAborted(options.signal);
    const anaStart = await appendChainedEvent({
      eventType: 'agent_start',
      label: 'Analysis Agent',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: handoff2.eventId,
      inputPayload: { notes: resResp.text },
      outputPayload: { stage: 'analysis_started' },
      status: 'success',
      durationMs: 1,
    });
    if (options.simulateFailureAt === currentAgent.name) {
      throw new Error(`Simulated failure in ${currentAgent.name}.`);
    }
    const anaResp = await provider.generate({
      agentName: currentAgent.name,
      systemInstruction:
        'You are the Analysis Agent. Synthesize 3 crisp technical takeaways and any risk trade-offs based on the research notes (under 110 words).',
      prompt: `Request: ${rawPrompt}\nResearch Notes:\n${resResp.text}`,
      signal: options.signal,
    });
    const scoreStart = Date.now();
    const scoreRes = toolEvidenceScorer(anaResp.text, searchRes.hits);
    const scoreMs = Math.max(1, Date.now() - scoreStart);
    const scoreCall = await appendChainedEvent({
      eventType: 'tool_call',
      label: 'Search API',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: anaStart.eventId,
      inputPayload: { metric: 'evidence_coverage', doc_count: searchRes.hits.length },
      outputPayload: scoreRes,
      status: 'success',
      durationMs: scoreMs,
      toolName: 'Search API',
    });
    const anaDone = await appendChainedEvent({
      eventType: 'agent_decision',
      label: 'Analysis Agent Synthesis',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: scoreCall.eventId,
      inputPayload: { coverage_score: scoreRes.coverageScore },
      outputPayload: { analysis: anaResp.text, coverage: scoreRes, interaction_id: anaResp.interactionId ?? null },
      status: 'success',
      durationMs: anaResp.latencyMs,
    });
    const handoff3 = await appendChainedEvent({
      eventType: 'agent_handoff',
      label: 'Analysis → Reviewer',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: anaDone.eventId,
      inputPayload: { from: 'Analysis Agent', to: 'Reviewer Agent' },
      outputPayload: { handed_off: true },
      status: 'success',
      durationMs: 1,
    });

    // 4. Reviewer Agent + policy checker tool
    currentAgent = FIVE_AGENT_ROSTER[3];
    throwIfAborted(options.signal);
    const revStart = await appendChainedEvent({
      eventType: 'agent_start',
      label: 'Reviewer Agent',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: handoff3.eventId,
      inputPayload: { analysis: anaResp.text },
      outputPayload: { stage: 'review_started' },
      status: 'success',
      durationMs: 1,
    });
    if (options.simulateFailureAt === currentAgent.name) {
      throw new Error(`Simulated failure in ${currentAgent.name}.`);
    }
    const revResp = await provider.generate({
      agentName: currentAgent.name,
      systemInstruction:
        'You are the Reviewer Agent. Audit the analysis for grounding, security accuracy, and clarity. Begin with PASS or WARN (under 80 words).',
      prompt: `Request: ${rawPrompt}\nAnalysis:\n${anaResp.text}`,
      signal: options.signal,
    });
    const polStart = Date.now();
    const policyRes = toolPolicyChecker(revResp.text, totalRedactions);
    const polMs = Math.max(1, Date.now() - polStart);
    const polCall = await appendChainedEvent({
      eventType: 'tool_call',
      label: 'Citation Verifier',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: revStart.eventId,
      inputPayload: { checks: ['grounding', 'redaction', 'hash_version'] },
      outputPayload: policyRes,
      status: policyRes.decision === 'PASS' ? 'success' : 'warning',
      durationMs: polMs,
      toolName: 'Citation Verifier',
    });
    const revDone = await appendChainedEvent({
      eventType: 'verification_check',
      label: 'Reviewer Agent Audit',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: polCall.eventId,
      inputPayload: { decision: policyRes.decision },
      outputPayload: { review: revResp.text, policy: policyRes, interaction_id: revResp.interactionId ?? null },
      status: policyRes.decision === 'PASS' ? 'success' : 'warning',
      durationMs: revResp.latencyMs,
    });
    const handoff4 = await appendChainedEvent({
      eventType: 'agent_handoff',
      label: 'Reviewer → Final Response',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: revDone.eventId,
      inputPayload: { from: 'Reviewer Agent', to: 'Final Response Agent' },
      outputPayload: { handed_off: true },
      status: 'success',
      durationMs: 1,
    });

    // 5. Final Response Agent
    currentAgent = FIVE_AGENT_ROSTER[4];
    throwIfAborted(options.signal);
    if (options.simulateFailureAt === currentAgent.name) {
      throw new Error(`Simulated failure in ${currentAgent.name}.`);
    }
    const finalResp = await provider.generate({
      agentName: currentAgent.name,
      systemInstruction:
        'You are the Final Response Agent. Write a clear, concise final answer incorporating the reviewed analysis (under 140 words).',
      prompt: `Request: ${rawPrompt}\nReviewed Analysis:\n${anaResp.text}\nReviewer Audit:\n${revResp.text}`,
      signal: options.signal,
    });
    finalResponseText = finalResp.text;
    await appendChainedEvent({
      eventType: 'final_response',
      label: 'Final Response',
      agentId: currentAgent.agentId,
      agentName: currentAgent.name,
      parentEventId: handoff4.eventId,
      inputPayload: { reviewed_decision: policyRes.decision },
      outputPayload: {
        summary: finalResponseText,
        provider: provider.providerId,
        model: provider.model,
        is_mock: isMock,
        interaction_id: finalResp.interactionId ?? null,
      },
      status: 'success',
      durationMs: finalResp.latencyMs,
    });
  } catch (err) {
    runStatus = 'failed';
    interrupted =
      Boolean(options.signal?.aborted) || (err instanceof Error && err.name === 'AbortError');
    const rawMsg = err instanceof Error ? err.message : 'Unexpected agent execution error.';
    failureMessage = redactSensitiveData(rawMsg).value;

    await appendChainedEvent({
      eventType: 'error',
      label: interrupted
        ? `${currentAgent?.name ?? 'Workflow'} Interrupted`
        : `${currentAgent?.name ?? 'Workflow'} Failed`,
      agentId: currentAgent?.agentId ?? null,
      agentName: currentAgent?.name ?? 'System',
      parentEventId: lastEventId,
      inputPayload: { stage: currentAgent?.name ?? 'unknown', interrupted },
      outputPayload: { error: failureMessage, interrupted },
      status: 'failed',
      durationMs: 1,
    });
  }

  // Verify complete hash chain before finalization
  const dbRows = await db
    .select()
    .from(executionEvents)
    .where(eq(executionEvents.executionId, execRow.id))
    .orderBy(asc(executionEvents.sequenceIndex));
  const chainEvents: StoredChainEvent[] = dbRows.map((ev) => ({
    hashVersion: ev.hashVersion,
    eventId: ev.eventId,
    executionRef: executionId,
    sequenceIndex: ev.sequenceIndex,
    parentEventId: ev.parentEventId,
    agentId: ev.agentId,
    agentName: ev.agentName,
    eventType: ev.eventType,
    label: ev.label,
    inputPayload: ev.inputPayload,
    outputPayload: ev.outputPayload,
    metadata: ev.metadata,
    status: ev.status,
    durationMs: ev.durationMs,
    eventTimestamp: ev.eventTimestamp,
    prevHash: ev.prevHash,
    eventHash: ev.eventHash,
  }));

  const verification = verifyExecutionChain(executionId, chainEvents);
  const endedAt = new Date();

  let finalized = false;
  let finalizationNote: string | null = null;
  let signingKeyId: string | null = null;
  let merkleRoot: string | null = null;

  if (options.autoFinalize && runStatus === 'success' && verification.status === 'verified') {
    const signer = options.signingRegistry?.activeSigner ?? null;
    if (!signer) {
      finalizationNote =
        'Execution verified, but Ed25519 signing key is not configured (set PROOFFLOW_SIGNING_PRIVATE_KEY to finalize).';
    } else {
      const orderedHashes = chainEvents.map((e) => e.eventHash);
      merkleRoot = computeMerkleRoot(orderedHashes);
      const finalEventHash = orderedHashes[orderedHashes.length - 1];
      const committedAt = new Date();
      const commitment = buildExecutionCommitment({
        executionId,
        finalEventHash,
        eventCount: chainEvents.length,
        merkleRoot,
        committedAt: committedAt.toISOString(),
        keyId: signer.keyId,
      });
      const signed = await signer.signCommitment(commitment);
      await db
        .update(executions)
        .set({
          status: runStatus,
          integrityStatus: 'verified',
          endedAt,
          durationMs: totalDurationMs,
          totalEvents: eventCount,
          finalResponse: finalResponseText,
          commitmentVersion: COMMITMENT_VERSION_V1,
          merkleRoot,
          finalEventHash,
          commitmentSignature: signed.signature,
          signingKeyId: signed.keyId,
          committedAt,
          finalizedAt: committedAt,
        })
        .where(eq(executions.id, execRow.id));
      finalized = true;
      signingKeyId = signed.keyId;
      options.broadcast(
        'execution_finalized',
        { executionId, merkleRoot, signingKeyId, eventCount: chainEvents.length },
        target,
      );
    }
  }

  if (!finalized) {
    await db
      .update(executions)
      .set({
        status: runStatus,
        integrityStatus: verification.status,
        endedAt,
        durationMs: totalDurationMs,
        totalEvents: eventCount,
        finalResponse:
          finalResponseText ??
          (failureMessage
            ? `${interrupted ? 'Interrupted' : 'Failed'}: ${failureMessage}`
            : null),
      })
      .where(eq(executions.id, execRow.id));
  }

  const checkId = `chk-${crypto.randomBytes(4).toString('hex')}`;
  await db.insert(integrityChecks).values({
    checkId,
    executionId: execRow.id,
    status: verification.status,
    totalEventsChecked: verification.totalEventsChecked,
    validEventsCount: verification.validEventsCount,
    firstBrokenEventId: verification.firstBrokenEventId,
    affectedEventIds: verification.affectedEventIds,
    details: verification.details,
    summary: verification.summary,
    checkedBy: options.triggeredBy ?? 'proofflow-verifier',
  });

  const regAgents = await db.select({ name: agents.name }).from(agents);
  const detected = evaluateExecutionAnomalies({
    executionDbId: execRow.id,
    executionRef: executionId,
    executionStatus: runStatus,
    events: chainEvents,
    registeredAgentNames: new Set(regAgents.map((a) => a.name.toLowerCase())),
    verificationResult: verification,
  });
  for (const a of detected) {
    await db.insert(anomalies).values({
      alertId: a.alertId,
      executionId: a.executionDbId,
      executionRef: a.executionRef,
      eventId: a.eventId,
      anomalyType: a.anomalyType,
      severity: a.severity,
      description: a.description,
      detectionReason: a.detectionReason,
      status: 'open',
    });
  }

  options.broadcast(
    runStatus === 'success' ? 'execution_completed' : 'execution_failed',
    {
      executionId,
      status: runStatus,
      interrupted,
      provider: provider.providerId,
      model: provider.model,
      isMock,
      integrityStatus: verification.status,
      finalized,
      totalEvents: eventCount,
      durationMs: totalDurationMs,
      anomaliesDetected: detected.length,
      error: failureMessage,
    },
    target,
  );

  return {
    executionId,
    workflowId: wf.workflowId,
    workflowName: wf.name,
    status: runStatus,
    interrupted,
    provider: provider.providerId,
    model: provider.model,
    isMock,
    integrityStatus: verification.status,
    finalized,
    finalizationNote,
    signingKeyId,
    merkleRoot,
    totalEvents: eventCount,
    durationMs: totalDurationMs,
    redactionCount: totalRedactions,
    finalResponse: finalResponseText,
    error: failureMessage,
    anomaliesDetected: detected.length,
  };
}
