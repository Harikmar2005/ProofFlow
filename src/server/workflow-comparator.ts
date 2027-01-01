import type {
  ExecutionSummary,
  TrustScoreDTO,
  WorkflowComparisonDTO,
} from '../shared/types.ts';
import type { StoredChainEvent } from './crypto.ts';

function extractToolName(ev: StoredChainEvent): string | null {
  const metaTool = ev.metadata?.tool;
  if (typeof metaTool === 'string' && metaTool.trim()) return metaTool.trim();
  if (ev.eventType === 'tool_call' || ev.eventType === 'tool_result') return ev.label;
  return null;
}

function diffKeys(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  const changed: string[] = [];
  for (const k of keys) {
    if (JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k])) {
      changed.push(k);
    }
  }
  return changed.sort();
}

export function compareExecutions(input: {
  leftExecution: ExecutionSummary;
  rightExecution: ExecutionSummary;
  leftEvents: StoredChainEvent[];
  rightEvents: StoredChainEvent[];
  leftTrustScore: TrustScoreDTO;
  rightTrustScore: TrustScoreDTO;
}): WorkflowComparisonDTO {
  const left = [...input.leftEvents].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const right = [...input.rightEvents].sort((a, b) => a.sequenceIndex - b.sequenceIndex);

  const leftAgentSequence = left.map((e) => e.agentName);
  const rightAgentSequence = right.map((e) => e.agentName);
  const agentSequenceMatch =
    leftAgentSequence.length === rightAgentSequence.length &&
    leftAgentSequence.every((a, idx) => a === rightAgentSequence[idx]);

  const leftTools = Array.from(
    new Set(left.map(extractToolName).filter((t): t is string => Boolean(t))),
  );
  const rightTools = Array.from(
    new Set(right.map(extractToolName).filter((t): t is string => Boolean(t))),
  );
  const leftToolSet = new Set(leftTools);
  const rightToolSet = new Set(rightTools);

  const maxLen = Math.max(left.length, right.length);
  const stepDiffs: WorkflowComparisonDTO['stepDiffs'] = [];

  for (let i = 0; i < maxLen; i += 1) {
    const l = left[i];
    const r = right[i];

    if (l && !r) {
      stepDiffs.push({
        stepIndex: i,
        left: {
          eventId: l.eventId,
          agentName: l.agentName,
          eventType: l.eventType,
          label: l.label,
          status: l.status,
          durationMs: l.durationMs ?? 0,
          eventHash: l.eventHash,
        },
        right: null,
        status: 'removed',
        changedFields: ['event'],
        outputDiffKeys: Object.keys(l.outputPayload ?? {}),
      });
    } else if (!l && r) {
      stepDiffs.push({
        stepIndex: i,
        left: null,
        right: {
          eventId: r.eventId,
          agentName: r.agentName,
          eventType: r.eventType,
          label: r.label,
          status: r.status,
          durationMs: r.durationMs ?? 0,
          eventHash: r.eventHash,
        },
        status: 'added',
        changedFields: ['event'],
        outputDiffKeys: Object.keys(r.outputPayload ?? {}),
      });
    } else if (l && r) {
      const changedFields: string[] = [];
      if (l.agentName !== r.agentName) changedFields.push('agentName');
      if (l.eventType !== r.eventType) changedFields.push('eventType');
      if (l.label !== r.label) changedFields.push('label');
      if (l.status !== r.status) changedFields.push('status');
      const outputDiffKeys = diffKeys(l.outputPayload, r.outputPayload);
      if (outputDiffKeys.length > 0) changedFields.push('outputPayload');

      stepDiffs.push({
        stepIndex: i,
        left: {
          eventId: l.eventId,
          agentName: l.agentName,
          eventType: l.eventType,
          label: l.label,
          status: l.status,
          durationMs: l.durationMs ?? 0,
          eventHash: l.eventHash,
        },
        right: {
          eventId: r.eventId,
          agentName: r.agentName,
          eventType: r.eventType,
          label: r.label,
          status: r.status,
          durationMs: r.durationMs ?? 0,
          eventHash: r.eventHash,
        },
        status: changedFields.length === 0 ? 'match' : 'changed',
        changedFields,
        outputDiffKeys,
      });
    }
  }

  return {
    leftExecution: input.leftExecution,
    rightExecution: input.rightExecution,
    leftTrustScore: input.leftTrustScore,
    rightTrustScore: input.rightTrustScore,
    sameWorkflow: input.leftExecution.workflowId === input.rightExecution.workflowId,
    durationDeltaMs: input.rightExecution.durationMs - input.leftExecution.durationMs,
    agentSequenceMatch,
    leftAgentSequence,
    rightAgentSequence,
    toolCallSummary: {
      leftTools,
      rightTools,
      addedInRight: rightTools.filter((t) => !leftToolSet.has(t)),
      removedFromLeft: leftTools.filter((t) => !rightToolSet.has(t)),
    },
    failureSummary: {
      leftFailures: left.filter((e) => e.status === 'failed' || e.eventType === 'error').length,
      rightFailures: right.filter((e) => e.status === 'failed' || e.eventType === 'error').length,
    },
    stepDiffs,
    disclaimer:
      'Differences in outputs, tool calls, or duration between two AI executions are expected due to non-deterministic models or changed inputs — they are NOT necessarily security violations. Always inspect cryptographic integrity status separately.',
  };
}
