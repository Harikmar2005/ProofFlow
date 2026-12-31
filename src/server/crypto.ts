import crypto from 'node:crypto';
import type { IntegrityEventDetail } from '../shared/types.ts';

export const GENESIS_PREV_HASH = '0'.repeat(64);

export interface HashableEventInput {
  eventId: string;
  executionRef: string;
  sequenceIndex: number;
  parentEventId: string | null;
  agentName: string;
  eventType: string;
  label: string;
  inputPayload: Record<string, unknown>;
  outputPayload: Record<string, unknown>;
  metadata: Record<string, unknown>;
  status: string;
  eventTimestamp: string;
  prevHash: string;
}

/**
 * Deterministic canonical JSON serialization with recursively sorted object keys
 * so PostgreSQL JSONB key reordering never introduces false-positive tampering alerts.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeJson(v)}`)
    .join(',')}}`;
}

export function computeEventHash(event: HashableEventInput): string {
  const canonicalPayload = canonicalizeJson({
    event_id: event.eventId,
    execution_id: event.executionRef,
    sequence_index: event.sequenceIndex,
    parent_event_id: event.parentEventId,
    agent_name: event.agentName,
    event_type: event.eventType,
    label: event.label,
    input_payload: event.inputPayload,
    output_payload: event.outputPayload,
    metadata: event.metadata,
    status: event.status,
    timestamp: event.eventTimestamp,
    prev_hash: event.prevHash,
  });

  return crypto.createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}

export interface StoredChainEvent extends HashableEventInput {
  eventHash: string;
}

export interface ChainVerificationResult {
  status: 'verified' | 'tampered';
  totalEventsChecked: number;
  validEventsCount: number;
  firstBrokenEventId: string | null;
  affectedEventIds: string[];
  details: IntegrityEventDetail[];
  summary: string;
}

export function verifyExecutionChain(
  executionRef: string,
  events: StoredChainEvent[],
): ChainVerificationResult {
  const sorted = [...events].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const seenEventIds = new Set<string>();
  const details: IntegrityEventDetail[] = [];
  const affectedEventIds: string[] = [];

  let validEventsCount = 0;
  let firstBrokenEventId: string | null = null;
  let previousActualStoredHash = GENESIS_PREV_HASH;
  let upstreamTampered = false;

  for (let i = 0; i < sorted.length; i += 1) {
    const ev = sorted[i];
    const expectedPrevHash = i === 0 ? GENESIS_PREV_HASH : previousActualStoredHash;
    const prevLinkValid = ev.prevHash === expectedPrevHash;

    const recomputedHash = computeEventHash({
      eventId: ev.eventId,
      executionRef,
      sequenceIndex: ev.sequenceIndex,
      parentEventId: ev.parentEventId,
      agentName: ev.agentName,
      eventType: ev.eventType,
      label: ev.label,
      inputPayload: ev.inputPayload,
      outputPayload: ev.outputPayload,
      metadata: ev.metadata,
      status: ev.status,
      eventTimestamp: ev.eventTimestamp,
      prevHash: ev.prevHash,
    });

    const digestValid = recomputedHash === ev.eventHash;
    const parentValid =
      ev.parentEventId === null || seenEventIds.has(ev.parentEventId);

    let issue: string | null = null;
    if (!digestValid && !prevLinkValid) {
      issue = 'Both event hash digest and previous-hash link do not match recorded values.';
    } else if (!digestValid) {
      issue =
        'SHA-256 digest mismatch: stored event payload, metadata, or status was modified after recording.';
    } else if (!prevLinkValid) {
      issue =
        'Previous-hash link mismatch: chain linkage to the preceding event record is broken.';
    } else if (upstreamTampered) {
      issue =
        'Downstream record follows an earlier modified event; chain trust cannot extend past the tampered record.';
    } else if (!parentValid) {
      issue = `Missing parent event reference (${ev.parentEventId}) in the available event sequence.`;
    }

    if (digestValid && prevLinkValid && !upstreamTampered && parentValid) {
      validEventsCount += 1;
    } else {
      if (!firstBrokenEventId) {
        firstBrokenEventId = ev.eventId;
      }
      affectedEventIds.push(ev.eventId);
      if (!digestValid || !prevLinkValid) {
        upstreamTampered = true;
      }
    }

    details.push({
      eventId: ev.eventId,
      sequenceIndex: ev.sequenceIndex,
      label: ev.label,
      storedPrevHash: ev.prevHash,
      expectedPrevHash,
      storedHash: ev.eventHash,
      recomputedHash,
      prevLinkValid,
      digestValid,
      parentValid,
      issue,
    });

    seenEventIds.add(ev.eventId);
    previousActualStoredHash = ev.eventHash;
  }

  const isVerified = affectedEventIds.length === 0 && sorted.length > 0;
  const summary =
    sorted.length === 0
      ? 'No events available in this execution record to verify.'
      : isVerified
        ? 'Execution integrity verified. No modifications detected in the available event chain.'
        : 'Integrity violation detected. One or more execution records have been modified.';

  return {
    status: isVerified ? 'verified' : 'tampered',
    totalEventsChecked: sorted.length,
    validEventsCount,
    firstBrokenEventId,
    affectedEventIds,
    details,
    summary,
  };
}
