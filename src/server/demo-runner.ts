import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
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

import type { WsBroadcaster } from './realtime.ts';

export type { WsBroadcaster };

export interface DemoRunOptions {
  prompt: string;
  workflowId?: string;
  injectTamper?: boolean;
  triggeredBy?: string;
  broadcast: WsBroadcaster;
}

export async function runLiveResearchDemo(options: DemoRunOptions) {
  const prompt = options.prompt.trim() || 'Research verifiable AI workflow infrastructure and hash chaining.';
  const workflowRef = options.workflowId ?? 'wf-research-assistant';

  let [wf] = await db
    .select()
    .from(workflows)
    .where(eq(workflows.workflowId, workflowRef));

  if (!wf) {
    [wf] = await db.select().from(workflows).limit(1);
  }
  if (!wf) {
    [wf] = await db
      .insert(workflows)
      .values({
        workflowId: 'wf-research-assistant',
        name: 'AI Research Assistant',
        description: 'Three-agent demonstration workflow with cryptographic verification.',
        status: 'active',
        isDemo: true,
        tags: ['research', 'multi-agent', 'demo'],
      })
      .returning();
  }

  const executionId = `exec-${crypto.randomBytes(4).toString('hex')}`;
  const startedAt = new Date();

  const [execRow] = await db
    .insert(executions)
    .values({
      executionId,
      workflowId: wf.id,
      prompt,
      status: 'running',
      integrityStatus: 'unverified',
      startedAt,
      durationMs: 0,
      totalEvents: 0,
      isDemo: true,
      triggeredBy: options.triggeredBy ?? 'interactive-demo',
    })
    .returning();

  options.broadcast(
    'execution_started',
    {
      executionId,
      workflowId: wf.workflowId,
      workflowName: wf.name,
      prompt,
      startedAt: startedAt.toISOString(),
    },
    { executionId, ownerUserId: wf.ownerId ?? null, isDemo: true },
  );

  const shortPrompt = prompt.length > 90 ? `${prompt.slice(0, 87)}...` : prompt;

  const steps: Array<{
    agentName: string;
    agentId: string | null;
    eventType: string;
    label: string;
    parentIdx: number | null;
    durationMs: number;
    input: Record<string, unknown>;
    output: Record<string, unknown>;
    metadata: Record<string, unknown>;
    toolCall?: {
      toolName: string;
      inputMetadata: Record<string, unknown>;
      outputMetadata: Record<string, unknown>;
    };
  }> = [
    {
      agentName: 'User Request',
      agentId: null,
      eventType: 'user_request',
      label: 'User Request',
      parentIdx: null,
      durationMs: 14,
      input: { prompt, mode: 'simulated-multi-agent-demo' },
      output: { accepted: true, execution_id: executionId },
      metadata: { stage: 'ingress', demo: true },
    },
    {
      agentName: 'Research Agent',
      agentId: 'agent-research',
      eventType: 'agent_start',
      label: 'Research Agent',
      parentIdx: 0,
      durationMs: 390,
      input: { task: prompt, plan: 'retrieve-read-synthesize' },
      output: { search_queries: [shortPrompt, `${shortPrompt} verification`] },
      metadata: { role: 'researcher', tokens_in: 248, tokens_out: 132 },
    },
    {
      agentName: 'Research Agent',
      agentId: 'agent-research',
      eventType: 'tool_call',
      label: 'Search API',
      parentIdx: 1,
      durationMs: 620,
      input: { query: shortPrompt, top_k: 5 },
      output: { hits: 5, sources: ['docs.proofflow.dev', 'nist-ai-rmf', 'arxiv-provenance'] },
      metadata: { tool: 'Search API', latency_ms: 620 },
      toolCall: {
        toolName: 'Search API',
        inputMetadata: { query_chars: shortPrompt.length, top_k: 5 },
        outputMetadata: { hits: 5, status_code: 200 },
      },
    },
    {
      agentName: 'Research Agent',
      agentId: 'agent-research',
      eventType: 'tool_call',
      label: 'Document Reader',
      parentIdx: 2,
      durationMs: 460,
      input: { document_count: 3, format: 'markdown' },
      output: { sections_extracted: 8, token_estimate: 2140 },
      metadata: { tool: 'Document Reader', latency_ms: 460 },
      toolCall: {
        toolName: 'Document Reader',
        inputMetadata: { documents: 3 },
        outputMetadata: { sections: 8, tokens: 2140 },
      },
    },
    {
      agentName: 'Analysis Agent',
      agentId: 'agent-analysis',
      eventType: 'agent_decision',
      label: 'Analysis Agent',
      parentIdx: 3,
      durationMs: 780,
      input: { evidence_sections: 8, task: shortPrompt },
      output: {
        findings: [
          'Execution events recorded with explicit parent links reconstruct full multi-agent causality.',
          'Canonical SHA-256 hash chaining flags payload tampering immediately on re-verification.',
          'Rule-based anomaly rules catch unknown agents, unexpected tools, and broken parent references.',
        ],
        confidence: 0.92,
      },
      metadata: { role: 'analyst', tokens_in: 1210, tokens_out: 340 },
    },
    {
      agentName: 'Analysis Agent',
      agentId: 'agent-analysis',
      eventType: 'tool_call',
      label: 'Knowledge Database',
      parentIdx: 4,
      durationMs: 245,
      input: { namespace: 'verified-patterns', top_k: 4 },
      output: { matched_entries: 4, consistency_score: 0.95 },
      metadata: { tool: 'Knowledge Database', cache: 'warm' },
      toolCall: {
        toolName: 'Knowledge Database',
        inputMetadata: { namespace: 'verified-patterns', top_k: 4 },
        outputMetadata: { matched_entries: 4 },
      },
    },
    {
      agentName: 'Verification Agent',
      agentId: 'agent-verification',
      eventType: 'verification_check',
      label: 'Verification Agent',
      parentIdx: 5,
      durationMs: 410,
      input: { claims: 3, evidence_pool: 12 },
      output: { verified_claims: 3, policy_result: 'PASS', grounding_ratio: 1.0 },
      metadata: { tool: 'Citation Verifier', rubric: 'strict-grounding-v2' },
      toolCall: {
        toolName: 'Citation Verifier',
        inputMetadata: { claims: 3, evidence: 12 },
        outputMetadata: { passed: 3, rejected: 0 },
      },
    },
    {
      agentName: 'System Output',
      agentId: null,
      eventType: 'final_response',
      label: 'Final Response',
      parentIdx: 6,
      durationMs: 110,
      input: { verified: true, claim_count: 3 },
      output: {
        summary: `Verified demo research brief generated for "${shortPrompt}". All 8 execution events recorded in PostgreSQL and linked via SHA-256 hash chain.`,
        citations: 3,
      },
      metadata: { stage: 'egress', demo: true },
    },
  ];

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
  let runningMs = startedAt.getTime();
  let totalDurationMs = 0;

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const eventId = `evt-${executionId.slice(-6)}-${String(i + 1).padStart(2, '0')}`;
    eventIds.push(eventId);
    const parentEventId = step.parentIdx !== null ? eventIds[step.parentIdx] : null;
    runningMs += step.durationMs;
    totalDurationMs += step.durationMs;
    const eventTimestamp = new Date(runningMs).toISOString();

    const eventHash = computeEventHash({
      hashVersion: HASH_VERSION_V2,
      eventId,
      executionRef: executionId,
      sequenceIndex: i,
      parentEventId,
      agentId: step.agentId ?? null,
      agentName: step.agentName,
      eventType: step.eventType,
      label: step.label,
      inputPayload: step.input,
      outputPayload: step.output,
      metadata: step.metadata,
      status: 'success',
      durationMs: step.durationMs,
      eventTimestamp,
      prevHash,
    });

    const isTampered = Boolean(options.injectTamper && i === 4);
    const finalOutputPayload = isTampered
      ? {
          ...step.output,
          confidence: 0.99,
          tamper_note: '[DEMO MODIFICATION] Analysis output altered after hash generation.',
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
      outputPayload: finalOutputPayload,
      metadata: step.metadata,
      status: 'success',
      durationMs: step.durationMs,
      eventTimestamp,
      prevHash,
      eventHash,
      hashVersion: HASH_VERSION_V2,
      originalBackup: isTampered
        ? {
            outputPayload: step.output,
            status: 'success',
            label: step.label,
          }
        : null,
      isTamperedDemo: isTampered,
    });

    if (step.toolCall) {
      await db.insert(toolInvocations).values({
        invocationId: `inv-${executionId.slice(-6)}-${String(i + 1).padStart(2, '0')}`,
        executionId: execRow.id,
        eventId,
        toolName: step.toolCall.toolName,
        callingAgent: step.agentName,
        inputMetadata: step.toolCall.inputMetadata,
        outputMetadata: step.toolCall.outputMetadata,
        durationMs: step.durationMs,
        status: 'success',
        invokedAt: new Date(runningMs),
      });
    }

    storedEvents.push({
      hashVersion: HASH_VERSION_V2,
      eventId,
      executionRef: executionId,
      sequenceIndex: i,
      parentEventId,
      agentId: step.agentId ?? null,
      agentName: step.agentName,
      eventType: step.eventType,
      label: step.label,
      inputPayload: step.input,
      outputPayload: finalOutputPayload,
      metadata: step.metadata,
      status: 'success',
      durationMs: step.durationMs,
      eventTimestamp,
      prevHash,
      eventHash,
    });

    options.broadcast(
      'execution_event',
      {
        executionId,
        eventId,
        sequenceIndex: i,
        label: step.label,
        eventHash,
      },
      { executionId, ownerUserId: wf.ownerId ?? null, isDemo: true },
    );

    prevHash = eventHash;
  }

  const verification = verifyExecutionChain(executionId, storedEvents);
  const endedAt = new Date(runningMs);
  const summaryText = String(steps[steps.length - 1].output.summary ?? 'Completed.');

  await db
    .update(executions)
    .set({
      status: 'success',
      integrityStatus: verification.status,
      endedAt,
      durationMs: totalDurationMs,
      totalEvents: steps.length,
      finalResponse: summaryText,
    })
    .where(eq(executions.id, execRow.id));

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
    executionStatus: 'success',
    events: storedEvents,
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
    'execution_completed',
    {
      executionId,
      status: 'success',
      integrityStatus: verification.status,
      totalEvents: steps.length,
      anomaliesDetected: detected.length,
    },
    { executionId, ownerUserId: wf.ownerId ?? null, isDemo: true },
  );

  return {
    executionId,
    workflowId: wf.workflowId,
    workflowName: wf.name,
    status: 'success',
    integrityStatus: verification.status,
    totalEvents: steps.length,
    durationMs: totalDurationMs,
    verification,
    anomaliesDetected: detected.length,
  };
}
