import type {
  IncidentRecordDTO,
  IncidentTimelineEntryDTO,
} from '../shared/types.ts';
import type { ChainVerificationResult, StoredChainEvent } from './crypto.ts';

export interface InvestigateExecutionInput {
  executionId: string;
  workflowId: string;
  workflowName: string;
  executionStatus: string;
  durationMs: number;
  medianWorkflowDurationMs: number | null;
  events: StoredChainEvent[];
  chainVerification: ChainVerificationResult;
  signatureIssue: string | null;
  anomalies: Array<{
    alertId: string;
    anomalyType: string;
    severity: string;
    description: string;
    detectionReason: string;
    eventId: string | null;
    detectedAt: string;
  }>;
  registeredAgentNames: Set<string>;
}

/**
 * Generates real, evidence-backed incident records from execution events,
 * cryptographic verification reports, signature checks, and rule anomalies.
 * Strictly separates cryptographically confirmed violations from heuristic anomalies.
 */
export function investigateExecution(input: InvestigateExecutionInput): IncidentRecordDTO[] {
  const incidents: IncidentRecordDTO[] = [];
  const sorted = [...input.events].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const eventById = new Map(sorted.map((e) => [e.eventId, e]));
  const baseTimeline: IncidentTimelineEntryDTO[] = sorted.map((ev) => ({
    timestamp: ev.eventTimestamp,
    eventId: ev.eventId,
    agentName: ev.agentName,
    label: ev.label,
    detail: `${ev.eventType} (${ev.status}, ${ev.durationMs}ms)`,
    kind: 'event',
  }));

  const nowIso = new Date().toISOString();

  // ---- CRYPTOGRAPHICALLY CONFIRMED VIOLATIONS ----
  if (input.chainVerification.status !== 'verified' && input.chainVerification.status !== 'empty') {
    const brokenDetails = input.chainVerification.details.filter((d) => Boolean(d.issue));
    const firstBroken = brokenDetails[0] ?? null;
    const affectedAgents = Array.from(
      new Set(
        input.chainVerification.affectedEventIds
          .map((id) => eventById.get(id)?.agentName)
          .filter((n): n is string => Boolean(n)),
      ),
    );

    const hasDup = brokenDetails.some((d) => d.uniqueEventId === false);
    const hasSeqGap = brokenDetails.some((d) => d.sequenceValid === false && !hasDup);
    const hasPrevBreak = brokenDetails.some((d) => !d.prevLinkValid);
    const hasDigestMismatch = brokenDetails.some((d) => !d.digestValid);

    let type: IncidentRecordDTO['type'] = 'modified_record';
    let title = 'Modified Execution Record Detected';
    let impact = 'Recorded payloads or metadata no longer match their canonical SHA-256 digest.';
    let remediation =
      'Quarantine this execution trace, compare against an exported Proof Passport or backup, and audit write access to the execution store.';

    if (hasDup) {
      type = 'duplicate_event';
      title = 'Duplicate Event Detected in Execution Chain';
      impact = 'Chain contains duplicate event identifiers or sequence indices, preventing unambiguous history reconstruction.';
      remediation = 'Reject duplicate ingestion keys and inspect client retry idempotency logic.';
    } else if (hasSeqGap) {
      type = 'missing_event';
      title = 'Missing Event / Sequence Gap in Execution Chain';
      impact = 'One or more events appear to be absent from the contiguous sequence (0..N-1).';
      remediation = 'Compare event_count against finalized checkpoints or Proof Passports to locate dropped records.';
    } else if (!hasDigestMismatch && hasPrevBreak) {
      type = 'broken_hash_chain';
      title = 'Broken Previous-Hash Linkage';
      impact = 'An event references a previous hash that does not match the preceding event digest.';
      remediation = 'Inspect event ingestion order and verify no records were inserted, deleted, or reordered.';
    }

    const evidence = brokenDetails.slice(0, 6).map(
      (d) =>
        `Event ${d.eventId} (seq #${d.sequenceIndex + 1}): ${d.issue ?? 'Integrity mismatch'} ` +
        `[stored=${d.storedHash.slice(0, 12)}…, recomputed=${d.recomputedHash.slice(0, 12)}…]`,
    );

    incidents.push({
      incidentId: `inc-crypto-${input.executionId}`,
      category: 'cryptographic',
      type,
      severity: 'critical',
      title,
      workflowId: input.workflowId,
      workflowName: input.workflowName,
      executionId: input.executionId,
      affectedAgents: affectedAgents.length > 0 ? affectedAgents : ['Unknown'],
      firstInconsistency: firstBroken
        ? `${firstBroken.eventId} (step #${firstBroken.sequenceIndex + 1}): ${firstBroken.issue}`
        : input.chainVerification.summary,
      evidence,
      potentialImpact: impact,
      remediation,
      detectedAt: nowIso,
      timeline: [
        ...baseTimeline,
        {
          timestamp: nowIso,
          eventId: firstBroken?.eventId ?? null,
          agentName: firstBroken ? (eventById.get(firstBroken.eventId)?.agentName ?? null) : null,
          label: title,
          detail: input.chainVerification.summary,
          kind: 'violation',
        },
      ],
    });
  }

  // Invalid Ed25519 signature violation
  if (input.signatureIssue) {
    incidents.push({
      incidentId: `inc-sig-${input.executionId}`,
      category: 'cryptographic',
      type: 'invalid_signature',
      severity: 'critical',
      title: 'Invalid or Untrusted Commitment Signature',
      workflowId: input.workflowId,
      workflowName: input.workflowName,
      executionId: input.executionId,
      affectedAgents: Array.from(new Set(sorted.map((e) => e.agentName))),
      firstInconsistency: input.signatureIssue,
      evidence: [input.signatureIssue],
      potentialImpact:
        'The finalized commitment cannot be cryptographically attributed to a trusted signing key.',
      remediation:
        'Verify the active signing key ID against /.well-known/proofflow-keys.json and investigate any unauthorized re-signing attempts.',
      detectedAt: nowIso,
      timeline: [
        ...baseTimeline,
        {
          timestamp: nowIso,
          eventId: null,
          agentName: null,
          label: 'Signature Verification Failed',
          detail: input.signatureIssue,
          kind: 'violation',
        },
      ],
    });
  }

  // ---- HEURISTIC ANOMALIES ----
  // 1. Agent execution failures
  const failedEvents = sorted.filter((e) => e.status === 'failed' || e.eventType === 'error');
  if (failedEvents.length > 0) {
    const firstFail = failedEvents[0];
    const affectedAgents = Array.from(new Set(failedEvents.map((e) => e.agentName)));
    incidents.push({
      incidentId: `inc-fail-${input.executionId}`,
      category: 'heuristic',
      type: 'agent_execution_failure',
      severity: input.executionStatus === 'failed' ? 'high' : 'medium',
      title: `Agent Execution Failure (${failedEvents.length} failed step${failedEvents.length > 1 ? 's' : ''})`,
      workflowId: input.workflowId,
      workflowName: input.workflowName,
      executionId: input.executionId,
      affectedAgents,
      firstInconsistency: `${firstFail.eventId} (${firstFail.agentName}): ${firstFail.label} exited with status '${firstFail.status}'`,
      evidence: failedEvents.slice(0, 5).map(
        (e) =>
          `${e.eventId} [${e.agentName}] ${e.label}: ${JSON.stringify(e.outputPayload).slice(0, 140)}`,
      ),
      potentialImpact:
        'Downstream agent handoffs may have halted, fallen back, or produced incomplete outputs. Note: this is a runtime failure, not a cryptographic tamper event.',
      remediation:
        'Inspect the failing node in the Execution Time Machine, verify external API availability, and review retry/fallback handling.',
      detectedAt: firstFail.eventTimestamp,
      timeline: [
        ...baseTimeline,
        {
          timestamp: firstFail.eventTimestamp,
          eventId: firstFail.eventId,
          agentName: firstFail.agentName,
          label: 'Runtime Failure Recorded',
          detail: firstFail.label,
          kind: 'anomaly',
        },
      ],
    });
  }

  // 2. Unexpected state transitions (e.g., error event followed by final_response, or event after final_response)
  const finalIdx = sorted.findIndex((e) => e.eventType === 'final_response');
  if (finalIdx !== -1 && finalIdx < sorted.length - 1) {
    const afterFinal = sorted.slice(finalIdx + 1);
    incidents.push({
      incidentId: `inc-state-${input.executionId}`,
      category: 'heuristic',
      type: 'unexpected_state_transition',
      severity: 'medium',
      title: 'Unexpected Activity After Final Response',
      workflowId: input.workflowId,
      workflowName: input.workflowName,
      executionId: input.executionId,
      affectedAgents: Array.from(new Set(afterFinal.map((e) => e.agentName))),
      firstInconsistency: `${afterFinal[0].eventId} occurred after terminal event ${sorted[finalIdx].eventId}.`,
      evidence: afterFinal.map(
        (e) => `${e.eventId} (seq #${e.sequenceIndex + 1}, ${e.eventType}) recorded after final_response.`,
      ),
      potentialImpact:
        'Workflow state continued mutating after emitting a final output, which can confuse downstream consumers.',
      remediation:
        'Finalize and lock executions immediately after emitting final_response to reject stray trailing events.',
      detectedAt: afterFinal[0].eventTimestamp,
      timeline: baseTimeline,
    });
  }

  // 3. Abnormal execution duration (relative to workflow median)
  if (
    input.medianWorkflowDurationMs !== null &&
    input.medianWorkflowDurationMs > 0 &&
    input.durationMs > Math.max(input.medianWorkflowDurationMs * 2.5, 5000)
  ) {
    const ratio = (input.durationMs / input.medianWorkflowDurationMs).toFixed(1);
    const slowest = [...sorted].sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0))[0];
    incidents.push({
      incidentId: `inc-dur-${input.executionId}`,
      category: 'heuristic',
      type: 'abnormal_execution_duration',
      severity: 'low',
      title: `Abnormal Execution Duration (${ratio}× Workflow Median)`,
      workflowId: input.workflowId,
      workflowName: input.workflowName,
      executionId: input.executionId,
      affectedAgents: slowest ? [slowest.agentName] : [],
      firstInconsistency: `Total duration ${input.durationMs}ms vs workflow median ${Math.round(input.medianWorkflowDurationMs)}ms.`,
      evidence: [
        `Slowest recorded step: ${slowest?.eventId ?? 'n/a'} (${slowest?.label ?? 'n/a'}) took ${slowest?.durationMs ?? 0}ms.`,
      ],
      potentialImpact:
        'Latency regression or upstream tool slowdown. Does not indicate cryptographic tampering.',
      remediation:
        'Review slowest tool invocation latency and compare step durations in the Workflow Comparison Engine.',
      detectedAt: nowIso,
      timeline: baseTimeline,
    });
  }

  // 4. Surface rule-based anomalies stored in DB (excluding duplicate broken_hash_chain already surfaced above)
  for (const a of input.anomalies) {
    if (a.anomalyType === 'broken_hash_chain' && incidents.some((i) => i.category === 'cryptographic')) {
      continue;
    }
    const ev = a.eventId ? eventById.get(a.eventId) : undefined;
    incidents.push({
      incidentId: `inc-anom-${a.alertId}`,
      category: a.anomalyType === 'broken_hash_chain' ? 'cryptographic' : 'heuristic',
      type:
        a.anomalyType === 'broken_hash_chain'
          ? 'broken_hash_chain'
          : 'unexpected_state_transition',
      severity:
        a.severity === 'critical' || a.severity === 'high' || a.severity === 'medium'
          ? a.severity
          : 'low',
      title: `Alert: ${a.anomalyType.replace(/_/g, ' ')}`,
      workflowId: input.workflowId,
      workflowName: input.workflowName,
      executionId: input.executionId,
      affectedAgents: ev ? [ev.agentName] : [],
      firstInconsistency: a.description,
      evidence: [a.detectionReason],
      potentialImpact:
        a.anomalyType === 'broken_hash_chain'
          ? 'Integrity of the recorded event history may be compromised.'
          : 'Behavioral deviation flagged by heuristic anomaly rules.',
      remediation:
        'Review the flagged event in the Execution Inspector and acknowledge or resolve in the Anomaly Center.',
      detectedAt: a.detectedAt,
      timeline: [
        ...baseTimeline,
        {
          timestamp: a.detectedAt,
          eventId: a.eventId,
          agentName: ev?.agentName ?? null,
          label: `Anomaly flagged (${a.anomalyType})`,
          detail: a.detectionReason,
          kind: 'anomaly',
        },
      ],
    });
  }

  return incidents;
}
