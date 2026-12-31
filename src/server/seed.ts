import { eq, sql } from 'drizzle-orm';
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
import { computeEventHash, GENESIS_PREV_HASH, HASH_VERSION_V2, verifyExecutionChain } from './crypto.ts';
import { evaluateExecutionAnomalies } from './anomaly-detector.ts';

interface SeedStep {
  agentName: string;
  agentId: string | null;
  eventType: string;
  label: string;
  parentIdx: number | null;
  durationMs: number;
  status: 'success' | 'failed' | 'warning';
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  metadata: Record<string, unknown>;
  toolCall?: {
    toolName: string;
    inputMetadata: Record<string, unknown>;
    outputMetadata: Record<string, unknown>;
    status: 'success' | 'failed' | 'timeout';
  };
}

function buildResearchAssistantSteps(
  prompt: string,
  options?: { failToolTwice?: boolean; unexpectedTool?: boolean; unknownAgent?: boolean },
): SeedStep[] {
  const steps: SeedStep[] = [
    {
      agentName: 'User Request',
      agentId: null,
      eventType: 'user_request',
      label: 'User Request',
      parentIdx: null,
      durationMs: 12,
      status: 'success',
      input: { prompt, channel: 'web-console', demo_trace: true },
      output: { accepted: true, request_classification: 'multi-agent-research' },
      metadata: { stage: 'ingress', source: 'demo-runner' },
    },
    {
      agentName: 'Research Agent',
      agentId: 'agent-research',
      eventType: 'agent_start',
      label: 'Research Agent',
      parentIdx: 0,
      durationMs: 420,
      status: 'success',
      input: { task: prompt, strategy: 'decompose-and-retrieve' },
      output: { subqueries: ['verifiable ai execution provenance', 'cryptographic hash chains audit logs', 'multi-agent failure attribution'] },
      metadata: { model_hint: 'research-planner', temperature: 0.2, tokens_in: 310, tokens_out: 185 },
    },
    {
      agentName: 'Research Agent',
      agentId: 'agent-research',
      eventType: 'tool_call',
      label: options?.unexpectedTool ? 'Unlisted Webhook Scraper' : 'Search API',
      parentIdx: 1,
      durationMs: options?.failToolTwice ? 1820 : 640,
      status: options?.failToolTwice ? 'failed' : 'success',
      input: { query: prompt, top_k: 6, recency_days: 180 },
      output: options?.failToolTwice
        ? { error: 'Upstream HTTP 503 rate limit exceeded', attempt: 1 }
        : { documents_found: 6, top_score: 0.94, citations: ['arxiv:2502.11402', 'ieee-sp-2025-88', 'nist-ai-600-1'] },
      metadata: {
        tool: options?.unexpectedTool ? 'Unlisted Webhook Scraper' : 'Search API',
        attempt: 1,
        latency_ms: options?.failToolTwice ? 1820 : 640,
      },
      toolCall: {
        toolName: options?.unexpectedTool ? 'Unlisted Webhook Scraper' : 'Search API',
        inputMetadata: { query_chars: prompt.length, top_k: 6 },
        outputMetadata: options?.failToolTwice ? { status_code: 503 } : { hits: 6, status_code: 200 },
        status: options?.failToolTwice ? 'failed' : 'success',
      },
    },
  ];

  if (options?.failToolTwice) {
    steps.push({
      agentName: 'Research Agent',
      agentId: 'agent-research',
      eventType: 'tool_call',
      label: 'Search API (Retry)',
      parentIdx: 2,
      durationMs: 2140,
      status: 'failed',
      input: { query: prompt, retry_attempt: 2 },
      output: { error: 'Upstream HTTP 503 persisted after retry backoff', attempt: 2 },
      metadata: { tool: 'Search API', attempt: 2, latency_ms: 2140 },
      toolCall: {
        toolName: 'Search API',
        inputMetadata: { query_chars: prompt.length, attempt: 2 },
        outputMetadata: { status_code: 503, exhausted: true },
        status: 'failed',
      },
    });
    return steps;
  }

  steps.push(
    {
      agentName: 'Research Agent',
      agentId: 'agent-research',
      eventType: 'tool_call',
      label: 'Document Reader',
      parentIdx: 2,
      durationMs: 510,
      status: 'success',
      input: { document_ids: ['doc-a14', 'doc-b09', 'doc-c21'] },
      output: { extracted_sections: 11, total_chars: 18420, hash_digest: 'sha256:88ac1e...4f21' },
      metadata: { tool: 'Document Reader', pages_parsed: 14 },
      toolCall: {
        toolName: 'Document Reader',
        inputMetadata: { documents: 3, parse_mode: 'structured' },
        outputMetadata: { sections: 11, chars: 18420 },
        status: 'success',
      },
    },
    {
      agentName: options?.unknownAgent ? 'Shadow Relay Agent' : 'Analysis Agent',
      agentId: options?.unknownAgent ? 'agent-shadow-99' : 'agent-analysis',
      eventType: 'agent_decision',
      label: options?.unknownAgent ? 'Shadow Relay Agent' : 'Analysis Agent',
      parentIdx: 3,
      durationMs: 890,
      status: 'success',
      input: { retrieved_sections: 11, synthesis_goal: 'Compare architectures and verification guarantees' },
      output: {
        key_findings: [
          'Deterministic canonicalization prevents false-positive drift across JSON stores.',
          'SHA-256 hash chaining detects in-place record modification and broken links.',
          'External anchoring or digital signatures are additionally required to prove origin authenticity and detect full-tail deletion.',
        ],
        confidence: 0.91,
      },
      metadata: { model_hint: 'analysis-synthesizer', tokens_in: 1420, tokens_out: 412 },
    },
    {
      agentName: 'Analysis Agent',
      agentId: 'agent-analysis',
      eventType: 'tool_call',
      label: 'Knowledge Database',
      parentIdx: 4,
      durationMs: 280,
      status: 'success',
      input: { namespace: 'ai-infra-benchmarks', lookup_terms: ['hash-chain', 'provenance-dag', 'audit-trail'] },
      output: { matched_records: 4, corroboration_score: 0.93 },
      metadata: { tool: 'Knowledge Database', index: 'pg-kb-v1' },
      toolCall: {
        toolName: 'Knowledge Database',
        inputMetadata: { namespace: 'ai-infra-benchmarks', terms: 3 },
        outputMetadata: { records_matched: 4, cache_hit: true },
        status: 'success',
      },
    },
    {
      agentName: 'Verification Agent',
      agentId: 'agent-verification',
      eventType: 'verification_check',
      label: 'Verification Agent',
      parentIdx: 5,
      durationMs: 470,
      status: 'success',
      input: { claims_to_check: 3, evidence_count: 15 },
      output: { verified_claims: 3, unsupported_claims: 0, policy_result: 'PASS', citation_coverage: 1.0 },
      metadata: { tool: 'Citation Verifier', rubric: 'strict-grounding-v2' },
      toolCall: {
        toolName: 'Citation Verifier',
        inputMetadata: { claims: 3, evidence_items: 15 },
        outputMetadata: { passed: 3, flagged: 0 },
        status: 'success',
      },
    },
    {
      agentName: 'System Output',
      agentId: null,
      eventType: 'final_response',
      label: 'Final Response',
      parentIdx: 6,
      durationMs: 140,
      status: 'success',
      input: { verified_synthesis: true, findings_count: 3 },
      output: {
        summary:
          'Completed verified multi-agent research brief with 3 corroborated findings, full tool provenance, and SHA-256 chain confirmation.',
        citations_attached: 3,
      },
      metadata: { stage: 'egress', chain_ready: true },
    },
  );

  return steps;
}

async function insertChainedExecution(params: {
  workflowDbId: number;
  executionId: string;
  prompt: string;
  startedAt: Date;
  steps: SeedStep[];
  finalStatus: 'success' | 'failed';
  tamperStepIndex?: number;
  triggeredBy?: string;
}) {
  const totalDuration = params.steps.reduce((acc, s) => acc + s.durationMs, 0);
  const endedAt = new Date(params.startedAt.getTime() + totalDuration);
  const finalStepOutput = params.steps[params.steps.length - 1]?.output;
  const finalResponse =
    params.finalStatus === 'success'
      ? typeof finalStepOutput?.summary === 'string'
        ? finalStepOutput.summary
        : 'Execution completed.'
      : null;

  const [execRow] = await db
    .insert(executions)
    .values({
      executionId: params.executionId,
      workflowId: params.workflowDbId,
      prompt: params.prompt,
      finalResponse,
      status: params.finalStatus,
      integrityStatus: 'unverified',
      startedAt: params.startedAt,
      endedAt,
      durationMs: totalDuration,
      totalEvents: params.steps.length,
      isDemo: true,
      triggeredBy: params.triggeredBy ?? 'demo-seed',
    })
    .returning();

  const eventIds: string[] = [];
  const storedEvents: Array<{
    hashVersion?: string;
    eventId: string;
    executionRef: string;
    sequenceIndex: number;
    parentEventId: string | null;
    agentId?: string | null;
    agentName: string;
    eventType: string;
    label: string;
    inputPayload: Record<string, unknown>;
    outputPayload: Record<string, unknown>;
    metadata: Record<string, unknown>;
    status: string;
    durationMs?: number;
    eventTimestamp: string;
    prevHash: string;
    eventHash: string;
  }> = [];

  let prevHash = GENESIS_PREV_HASH;
  let runningTime = params.startedAt.getTime();

  for (let i = 0; i < params.steps.length; i += 1) {
    const step = params.steps[i];
    const eventId = `evt-${params.executionId.slice(-6)}-${String(i + 1).padStart(2, '0')}`;
    eventIds.push(eventId);
    const parentEventId = step.parentIdx !== null ? eventIds[step.parentIdx] : null;
    runningTime += step.durationMs;
    const eventTimestamp = new Date(runningTime).toISOString();

    const eventHash = computeEventHash({
      hashVersion: HASH_VERSION_V2,
      eventId,
      executionRef: params.executionId,
      sequenceIndex: i,
      parentEventId,
      agentId: step.agentId ?? null,
      agentName: step.agentName,
      eventType: step.eventType,
      label: step.label,
      inputPayload: step.input,
      outputPayload: step.output,
      metadata: step.metadata,
      status: step.status,
      durationMs: step.durationMs,
      eventTimestamp,
      prevHash,
    });

    const isTampered = params.tamperStepIndex === i;
    const tamperedOutput = isTampered
      ? {
          ...step.output,
          confidence: 0.99,
          tamper_note: '[DEMO MODIFICATION] Output confidence altered post-execution without rehashing.',
        }
      : step.output;

    await db.insert(executionEvents).values({
      eventId,
      executionId: execRow.id,
      sequenceIndex: i,
      parentEventId,
      agentId: step.agentId,
      agentName: step.agentName,
      eventType: step.eventType,
      label: step.label,
      inputPayload: step.input,
      outputPayload: tamperedOutput,
      metadata: step.metadata,
      status: step.status,
      durationMs: step.durationMs,
      eventTimestamp,
      prevHash,
      eventHash,
      hashVersion: HASH_VERSION_V2,
      originalBackup: isTampered
        ? {
            outputPayload: step.output,
            status: step.status,
            label: step.label,
          }
        : null,
      isTamperedDemo: isTampered,
    });

    if (step.toolCall) {
      await db.insert(toolInvocations).values({
        invocationId: `inv-${params.executionId.slice(-6)}-${String(i + 1).padStart(2, '0')}`,
        executionId: execRow.id,
        eventId,
        toolName: step.toolCall.toolName,
        callingAgent: step.agentName,
        inputMetadata: step.toolCall.inputMetadata,
        outputMetadata: step.toolCall.outputMetadata,
        durationMs: step.durationMs,
        status: step.toolCall.status,
        invokedAt: new Date(runningTime),
      });
    }

    storedEvents.push({
      hashVersion: HASH_VERSION_V2,
      eventId,
      executionRef: params.executionId,
      sequenceIndex: i,
      parentEventId,
      agentId: step.agentId ?? null,
      agentName: step.agentName,
      eventType: step.eventType,
      label: step.label,
      inputPayload: step.input,
      outputPayload: tamperedOutput,
      metadata: step.metadata,
      status: step.status,
      durationMs: step.durationMs,
      eventTimestamp,
      prevHash,
      eventHash,
    });

    prevHash = eventHash;
  }

  // Run real cryptographic verification & persist integrity check
  const verification = verifyExecutionChain(params.executionId, storedEvents);
  await db
    .update(executions)
    .set({ integrityStatus: verification.status })
    .where(eq(executions.id, execRow.id));

  await db.insert(integrityChecks).values({
    checkId: `chk-${params.executionId.slice(-6)}-01`,
    executionId: execRow.id,
    status: verification.status,
    totalEventsChecked: verification.totalEventsChecked,
    validEventsCount: verification.validEventsCount,
    firstBrokenEventId: verification.firstBrokenEventId,
    affectedEventIds: verification.affectedEventIds,
    details: verification.details,
    summary: verification.summary,
    checkedBy: 'proofflow-verifier',
  });

  // Run real rule-based anomaly detector
  const detected = evaluateExecutionAnomalies({
    executionDbId: execRow.id,
    executionRef: params.executionId,
    executionStatus: params.finalStatus,
    events: storedEvents,
    registeredAgentNames: new Set(['research agent', 'analysis agent', 'verification agent', 'synthesis agent', 'compliance agent']),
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
}

export async function ensureDemoDataSeeded(): Promise<void> {
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(workflows);
  if (count > 0) {
    return;
  }

  console.log('Seeding ProofFlow demonstration dataset into PostgreSQL...');

  await db.insert(agents).values([
    {
      agentId: 'agent-research',
      name: 'Research Agent',
      agentType: 'researcher',
      description: 'Decomposes incoming prompts and queries external search and document sources.',
      modelHint: 'multi-agent-planner',
      isRegistered: true,
      isDemo: true,
    },
    {
      agentId: 'agent-analysis',
      name: 'Analysis Agent',
      agentType: 'analyst',
      description: 'Correlates retrieved evidence against the internal knowledge database and synthesizes findings.',
      modelHint: 'evidence-synthesizer',
      isRegistered: true,
      isDemo: true,
    },
    {
      agentId: 'agent-verification',
      name: 'Verification Agent',
      agentType: 'verifier',
      description: 'Cross-checks claims against source citations and enforces grounding policies before output.',
      modelHint: 'policy-verifier',
      isRegistered: true,
      isDemo: true,
    },
    {
      agentId: 'agent-synthesis',
      name: 'Synthesis Agent',
      agentType: 'synthesizer',
      description: 'Formats verified multi-agent artifacts into structured executive summaries.',
      modelHint: 'response-composer',
      isRegistered: true,
      isDemo: true,
    },
    {
      agentId: 'agent-compliance',
      name: 'Compliance Agent',
      agentType: 'orchestrator',
      description: 'Screens workflow payloads for PII policy violations and regulatory audit requirements.',
      modelHint: 'guardrail-orchestrator',
      isRegistered: true,
      isDemo: true,
    },
  ]);

  const insertedWorkflows = await db
    .insert(workflows)
    .values([
      {
        workflowId: 'wf-research-assistant',
        name: 'AI Research Assistant',
        description:
          'Three-agent demonstration pipeline combining Research Agent, Analysis Agent, and Verification Agent with full tool provenance and SHA-256 hash chaining.',
        status: 'active',
        isDemo: true,
        tags: ['research', 'multi-agent', 'flagship-demo'],
      },
      {
        workflowId: 'wf-incident-triage',
        name: 'Security Incident Triage',
        description:
          'Autonomous investigation workflow coordinating log correlation, knowledge lookup, and citation verification.',
        status: 'active',
        isDemo: true,
        tags: ['security', 'triage'],
      },
      {
        workflowId: 'wf-policy-audit',
        name: 'Model Policy Audit',
        description:
          'Periodic governance workflow that validates agent output grounding and logs verifiable audit evidence.',
        status: 'active',
        isDemo: true,
        tags: ['governance', 'compliance'],
      },
      {
        workflowId: 'wf-legacy-digest',
        name: 'Weekly Brief Generator',
        description:
          'Paused legacy briefing pipeline retained for historical provenance inspection.',
        status: 'paused',
        isDemo: true,
        tags: ['reporting', 'legacy'],
      },
    ])
    .returning();

  const wfResearch = insertedWorkflows[0];
  const wfTriage = insertedWorkflows[1];
  const wfAudit = insertedWorkflows[2];
  const wfLegacy = insertedWorkflows[3];

  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000);

  await insertChainedExecution({
    workflowDbId: wfResearch.id,
    executionId: 'exec-9f4a21c8',
    prompt: 'Analyze cryptographic provenance techniques for autonomous multi-agent AI workflows.',
    startedAt: hoursAgo(1.2),
    steps: buildResearchAssistantSteps(
      'Analyze cryptographic provenance techniques for autonomous multi-agent AI workflows.',
    ),
    finalStatus: 'success',
  });

  await insertChainedExecution({
    workflowDbId: wfResearch.id,
    executionId: 'exec-7b2d44e1',
    prompt: 'Evaluate hash-chain limitations vs. external digital signatures in audit logs.',
    startedAt: hoursAgo(4.5),
    steps: buildResearchAssistantSteps(
      'Evaluate hash-chain limitations vs. external digital signatures in audit logs.',
    ),
    finalStatus: 'success',
    tamperStepIndex: 4, // Deliberately tampered demo record for immediate live detection!
  });

  await insertChainedExecution({
    workflowDbId: wfTriage.id,
    executionId: 'exec-3c8e91a4',
    prompt: 'Investigate repeated Search API rate-limit failures on retrieval cluster eu-west.',
    startedAt: hoursAgo(9),
    steps: buildResearchAssistantSteps(
      'Investigate repeated Search API rate-limit failures on retrieval cluster eu-west.',
      { failToolTwice: true },
    ),
    finalStatus: 'failed',
  });

  await insertChainedExecution({
    workflowDbId: wfAudit.id,
    executionId: 'exec-5d1f09b2',
    prompt: 'Audit tool allowlist compliance across production research agents.',
    startedAt: hoursAgo(16),
    steps: buildResearchAssistantSteps(
      'Audit tool allowlist compliance across production research agents.',
      { unexpectedTool: true },
    ),
    finalStatus: 'success',
  });

  await insertChainedExecution({
    workflowDbId: wfResearch.id,
    executionId: 'exec-2a6c77d5',
    prompt: 'Summarize recent benchmarks for deterministic canonical JSON serialization.',
    startedAt: hoursAgo(26),
    steps: buildResearchAssistantSteps(
      'Summarize recent benchmarks for deterministic canonical JSON serialization.',
    ),
    finalStatus: 'success',
  });

  await insertChainedExecution({
    workflowDbId: wfTriage.id,
    executionId: 'exec-8e4b12f9',
    prompt: 'Verify agent identity registry for overnight synthesis job.',
    startedAt: hoursAgo(38),
    steps: buildResearchAssistantSteps(
      'Verify agent identity registry for overnight synthesis job.',
      { unknownAgent: true },
    ),
    finalStatus: 'success',
  });

  await insertChainedExecution({
    workflowDbId: wfAudit.id,
    executionId: 'exec-4f9d60c3',
    prompt: 'Compare citation verification recall across multi-hop retrieval tasks.',
    startedAt: hoursAgo(52),
    steps: buildResearchAssistantSteps(
      'Compare citation verification recall across multi-hop retrieval tasks.',
    ),
    finalStatus: 'success',
  });

  await insertChainedExecution({
    workflowDbId: wfLegacy.id,
    executionId: 'exec-1c3a55e7',
    prompt: 'Compile weekly AI infrastructure reliability digest.',
    startedAt: hoursAgo(78),
    steps: buildResearchAssistantSteps('Compile weekly AI infrastructure reliability digest.'),
    finalStatus: 'success',
  });

  await insertChainedExecution({
    workflowDbId: wfResearch.id,
    executionId: 'exec-6h7k82m1',
    prompt: 'Document anomaly detection thresholds for multi-agent tool invocation chains.',
    startedAt: hoursAgo(102),
    steps: buildResearchAssistantSteps(
      'Document anomaly detection thresholds for multi-agent tool invocation chains.',
    ),
    finalStatus: 'success',
  });

  await insertChainedExecution({
    workflowDbId: wfAudit.id,
    executionId: 'exec-0p4r29t6',
    prompt: 'Review PostgreSQL indexing strategies for high-throughput event logs.',
    startedAt: hoursAgo(130),
    steps: buildResearchAssistantSteps(
      'Review PostgreSQL indexing strategies for high-throughput event logs.',
    ),
    finalStatus: 'success',
  });

  console.log('ProofFlow demonstration dataset seeded successfully.');
}
