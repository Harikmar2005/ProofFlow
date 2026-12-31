import crypto from 'node:crypto';
import type { AnomalySeverity } from '../shared/types.ts';
import type { ChainVerificationResult } from './crypto.ts';

export const DEFAULT_ALLOWED_TOOLS = new Set<string>([
  'Search API',
  'Document Reader',
  'Knowledge Database',
  'Citation Verifier',
]);

export interface EvaluableEvent {
  eventId: string;
  sequenceIndex: number;
  parentEventId: string | null;
  agentName: string;
  eventType: string;
  label: string;
  status: string;
  metadata: Record<string, unknown>;
}

export interface DetectedAnomalyInput {
  alertId: string;
  executionDbId: number;
  executionRef: string;
  eventId: string | null;
  anomalyType:
    | 'unexpected_tool'
    | 'unknown_agent'
    | 'broken_hash_chain'
    | 'missing_parent'
    | 'repeated_tool_failure'
    | 'unusual_sequence'
    | 'unexpected_termination';
  severity: AnomalySeverity;
  description: string;
  detectionReason: string;
}

function makeAlertId(): string {
  return `alt-${crypto.randomBytes(4).toString('hex')}`;
}

export function evaluateExecutionAnomalies(params: {
  executionDbId: number;
  executionRef: string;
  executionStatus: string;
  events: EvaluableEvent[];
  registeredAgentNames: Set<string>;
  allowedTools?: Set<string>;
  verificationResult?: ChainVerificationResult;
}): DetectedAnomalyInput[] {
  const {
    executionDbId,
    executionRef,
    executionStatus,
    events,
    registeredAgentNames,
    verificationResult,
  } = params;
  const allowedTools = params.allowedTools ?? DEFAULT_ALLOWED_TOOLS;
  const sorted = [...events].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const found: DetectedAnomalyInput[] = [];
  const seenIds = new Set<string>();
  const toolFailures = new Map<string, number>();

  let sawVerification = false;
  let sawFinalResponse = false;

  for (const ev of sorted) {
    // 1. Missing parent event
    if (ev.parentEventId && !seenIds.has(ev.parentEventId)) {
      found.push({
        alertId: makeAlertId(),
        executionDbId,
        executionRef,
        eventId: ev.eventId,
        anomalyType: 'missing_parent',
        severity: 'medium',
        description: `Event ${ev.eventId} (${ev.label}) references missing parent ${ev.parentEventId}.`,
        detectionReason:
          'Rule PF-PAR-01: parent_event_id was not recorded earlier in the execution event sequence.',
      });
    }

    // 2. Unknown agent
    const normalizedAgent = ev.agentName.trim();
    const isSystemActor =
      normalizedAgent === 'User Request' ||
      normalizedAgent === 'System Output' ||
      normalizedAgent === 'Orchestrator';
    if (!isSystemActor && !registeredAgentNames.has(normalizedAgent.toLowerCase())) {
      found.push({
        alertId: makeAlertId(),
        executionDbId,
        executionRef,
        eventId: ev.eventId,
        anomalyType: 'unknown_agent',
        severity: 'high',
        description: `Unregistered agent "${normalizedAgent}" executed step "${ev.label}".`,
        detectionReason:
          'Rule PF-AGT-02: Calling agent name is absent from the registered ProofFlow agent registry.',
      });
    }

    // 3. Unexpected tool invocation
    const toolName =
      typeof ev.metadata.tool === 'string'
        ? ev.metadata.tool
        : typeof ev.metadata.toolName === 'string'
          ? ev.metadata.toolName
          : null;
    if (ev.eventType === 'tool_call' && toolName && !allowedTools.has(toolName)) {
      found.push({
        alertId: makeAlertId(),
        executionDbId,
        executionRef,
        eventId: ev.eventId,
        anomalyType: 'unexpected_tool',
        severity: 'high',
        description: `Unexpected tool "${toolName}" invoked by ${normalizedAgent}.`,
        detectionReason:
          'Rule PF-TL-03: Invoked tool is outside the project allowlist policy.',
      });
    }

    // 4. Repeated tool failures
    if (toolName && (ev.eventType === 'tool_call' || ev.eventType === 'tool_result') && ev.status === 'failed') {
      const nextCount = (toolFailures.get(toolName) ?? 0) + 1;
      toolFailures.set(toolName, nextCount);
      if (nextCount === 2) {
        found.push({
          alertId: makeAlertId(),
          executionDbId,
          executionRef,
          eventId: ev.eventId,
          anomalyType: 'repeated_tool_failure',
          severity: 'high',
          description: `Tool "${toolName}" failed ${nextCount} times during execution ${executionRef}.`,
          detectionReason:
            'Rule PF-TL-04: Threshold of 2 or more consecutive/repeated tool failures in a single trace was exceeded.',
        });
      }
    }

    // 5. Unusual sequence
    if (ev.eventType === 'verification_check') {
      sawVerification = true;
    }
    if (ev.eventType === 'final_response') {
      sawFinalResponse = true;
      if (!sawVerification && sorted.some((item) => item.eventType === 'agent_start')) {
        found.push({
          alertId: makeAlertId(),
          executionDbId,
          executionRef,
          eventId: ev.eventId,
          anomalyType: 'unusual_sequence',
          severity: 'medium',
          description: `Final response was emitted before any verification check in ${executionRef}.`,
          detectionReason:
            'Rule PF-SEQ-05: Multi-agent policy expects a verification_check event prior to final_response.',
        });
      }
    } else if (sawFinalResponse && ev.eventType !== 'error') {
      found.push({
        alertId: makeAlertId(),
        executionDbId,
        executionRef,
        eventId: ev.eventId,
        anomalyType: 'unusual_sequence',
        severity: 'low',
        description: `Event "${ev.label}" was recorded after final_response.`,
        detectionReason:
          'Rule PF-SEQ-06: Execution emitted additional agent/tool activity after completion response.',
      });
    }

    seenIds.add(ev.eventId);
  }

  // 6. Unexpected termination
  if (executionStatus === 'failed' && !sawFinalResponse) {
    found.push({
      alertId: makeAlertId(),
      executionDbId,
      executionRef,
      eventId: sorted[sorted.length - 1]?.eventId ?? null,
      anomalyType: 'unexpected_termination',
      severity: 'high',
      description: `Execution ${executionRef} terminated in failed state without producing a final response.`,
      detectionReason:
        'Rule PF-TRM-07: Execution status is failed and no final_response event exists in the event chain.',
    });
  }

  // 7. Broken hash chain
  if (verificationResult && verificationResult.status === 'tampered' && verificationResult.firstBrokenEventId) {
    found.push({
      alertId: makeAlertId(),
      executionDbId,
      executionRef,
      eventId: verificationResult.firstBrokenEventId,
      anomalyType: 'broken_hash_chain',
      severity: 'critical',
      description: `Cryptographic hash chain broken at event ${verificationResult.firstBrokenEventId} in ${executionRef}.`,
      detectionReason:
        'Rule PF-CRY-08: SHA-256 recomputed digest or previous-event hash link failed verification.',
    });
  }

  return found;
}
