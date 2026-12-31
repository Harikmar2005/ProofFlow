import crypto from 'node:crypto';
import canonicalize from 'canonicalize';
import type { IntegrityEventDetail, VerificationStatus } from '../shared/types.ts';

export const GENESIS_PREV_HASH = '0'.repeat(64);
export const HASH_VERSION_V1 = 'pf-ev-v1';
export const HASH_VERSION_V2 = 'pf-ev-v2';
export const SUPPORTED_HASH_VERSIONS = [HASH_VERSION_V1, HASH_VERSION_V2] as const;
export type HashVersion = (typeof SUPPORTED_HASH_VERSIONS)[number];

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export interface HashableEventInput {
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
}

export interface StoredChainEvent extends HashableEventInput {
  eventHash: string;
}

export interface ChainVerificationResult {
  status: VerificationStatus;
  totalEventsChecked: number;
  validEventsCount: number;
  firstBrokenEventId: string | null;
  affectedEventIds: string[];
  details: IntegrityEventDetail[];
  summary: string;
  hashVersionsSeen: string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Validates that a value contains only RFC 8785-representable JSON data:
 * rejects undefined, non-finite numbers (NaN/Infinity/-Infinity), bigints,
 * symbols, functions, and non-plain objects (Date/Map/Set/RegExp/etc.).
 */
function validateCanonicalValue(value: unknown, path = '$'): void {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Non-finite number (${String(value)}) is not allowed at ${path}.`);
    }
    return;
  }
  if (value === undefined) {
    throw new TypeError(`Undefined value is not allowed in canonical JSON at ${path}.`);
  }
  if (typeof value === 'bigint' || typeof value === 'symbol' || typeof value === 'function') {
    throw new TypeError(`Unsupported data type (${typeof value}) at ${path}.`);
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      validateCanonicalValue(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (typeof k !== 'string') {
        throw new TypeError(`Object key must be a string at ${path}.`);
      }
      validateCanonicalValue(v, `${path}.${k}`);
    }
    return;
  }
  throw new TypeError(`Unsupported object type at ${path}.`);
}

/**
 * RFC 8785 JSON Canonicalization Scheme (JCS) using the maintained `canonicalize`
 * library with strict pre-validation rejecting undefined, NaN, Infinity, and
 * unsupported JS types.
 */
export function canonicalizeJson(value: unknown): string {
  validateCanonicalValue(value);
  const serialized = canonicalize(value);
  if (typeof serialized !== 'string') {
    throw new TypeError('Failed to serialize value as RFC 8785 canonical JSON.');
  }
  return serialized;
}

/**
 * Preserved legacy v1 serializer (pre-Phase 2B) used strictly to verify
 * historical `pf-ev-v1` events without silently reinterpreting stored digests.
 */
export function legacyCanonicalizeJsonV1(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => legacyCanonicalizeJsonV1(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${legacyCanonicalizeJsonV1(v)}`)
    .join(',')}}`;
}

export function sha256HexUtf8(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function isValidSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && SHA256_HEX_REGEX.test(value);
}

export function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_TIMESTAMP_REGEX.test(value)) {
    return false;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}

export function isSupportedHashVersion(version: string): version is HashVersion {
  return version === HASH_VERSION_V1 || version === HASH_VERSION_V2;
}

/**
 * Computes the SHA-256 event hash using either the versioned RFC 8785 v2
 * envelope (default) or the preserved legacy v1 format for backward compatibility.
 */
export function computeEventHash(event: HashableEventInput): string {
  const version = event.hashVersion ?? HASH_VERSION_V2;

  if (version === HASH_VERSION_V1) {
    const legacyPayload = legacyCanonicalizeJsonV1({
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
    return sha256HexUtf8(legacyPayload);
  }

  if (version !== HASH_VERSION_V2) {
    throw new Error(`Unsupported event hash version: ${version}`);
  }

  const envelopeV2 = {
    hash_version: HASH_VERSION_V2,
    schema_version: 2,
    event_id: event.eventId,
    execution_id: event.executionRef,
    sequence_index: event.sequenceIndex,
    parent_event_id: event.parentEventId,
    agent_id: event.agentId ?? null,
    agent_name: event.agentName,
    event_type: event.eventType,
    label: event.label,
    input_payload: event.inputPayload,
    output_payload: event.outputPayload,
    metadata: event.metadata,
    status: event.status,
    duration_ms: event.durationMs ?? 0,
    timestamp: event.eventTimestamp,
    prev_hash: event.prevHash,
  };

  return sha256HexUtf8(canonicalizeJson(envelopeV2));
}

/**
 * Complete hash-chain verification implementing all 12 checks from audit CRYPTO-003.
 * Returns distinct statuses: 'verified' | 'tampered' | 'invalid' | 'empty' | 'unsupported_version'.
 */
export function verifyExecutionChain(
  executionRef: string,
  events: StoredChainEvent[],
): ChainVerificationResult {
  if (events.length === 0) {
    return {
      status: 'empty',
      totalEventsChecked: 0,
      validEventsCount: 0,
      firstBrokenEventId: null,
      affectedEventIds: [],
      details: [],
      summary: 'No events available in this execution record to verify.',
      hashVersionsSeen: [],
    };
  }

  const hashVersionsSeenSet = new Set<string>();
  const sequenceCounts = new Map<number, number>();
  const eventIdCounts = new Map<string, number>();

  for (const ev of events) {
    const version = ev.hashVersion ?? HASH_VERSION_V1;
    hashVersionsSeenSet.add(version);
    sequenceCounts.set(ev.sequenceIndex, (sequenceCounts.get(ev.sequenceIndex) ?? 0) + 1);
    eventIdCounts.set(ev.eventId, (eventIdCounts.get(ev.eventId) ?? 0) + 1);
  }

  const sorted = [...events].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const seenEvents = new Map<string, StoredChainEvent>();
  const details: IntegrityEventDetail[] = [];
  const affectedEventIds: string[] = [];

  let validEventsCount = 0;
  let firstBrokenEventId: string | null = null;
  let previousActualStoredHash = GENESIS_PREV_HASH;
  let upstreamTampered = false;
  let sawUnsupportedVersion = false;
  let sawTampered = false;
  let sawInvalid = false;

  for (let i = 0; i < sorted.length; i += 1) {
    const ev = sorted[i];
    const hashVersion = ev.hashVersion ?? HASH_VERSION_V1;
    const expectedPrevHash = i === 0 ? GENESIS_PREV_HASH : previousActualStoredHash;

    const versionSupported = isSupportedHashVersion(hashVersion);
    const sequenceValid =
      Number.isInteger(ev.sequenceIndex) &&
      ev.sequenceIndex === i &&
      (sequenceCounts.get(ev.sequenceIndex) ?? 0) === 1;
    const uniqueEventId =
      typeof ev.eventId === 'string' &&
      ev.eventId.length > 0 &&
      (eventIdCounts.get(ev.eventId) ?? 0) === 1;
    const executionIdValid = ev.executionRef === executionRef;
    const hashFormatValid = isValidSha256Hex(ev.prevHash) && isValidSha256Hex(ev.eventHash);
    const prevLinkValid = ev.prevHash === expectedPrevHash;
    const timestampValid = isValidIsoTimestamp(ev.eventTimestamp);

    let recomputedHash = '';
    let digestValid = false;
    let hashComputeError: string | null = null;

    if (!versionSupported) {
      sawUnsupportedVersion = true;
    } else if (!hashFormatValid) {
      hashComputeError = 'Stored hash or previous-hash is not valid 64-character lowercase SHA-256 hex.';
    } else {
      try {
        recomputedHash = computeEventHash({
          hashVersion,
          eventId: ev.eventId,
          executionRef: ev.executionRef,
          sequenceIndex: ev.sequenceIndex,
          parentEventId: ev.parentEventId,
          agentId: ev.agentId ?? null,
          agentName: ev.agentName,
          eventType: ev.eventType,
          label: ev.label,
          inputPayload: ev.inputPayload,
          outputPayload: ev.outputPayload,
          metadata: ev.metadata,
          status: ev.status,
          durationMs: ev.durationMs ?? 0,
          eventTimestamp: ev.eventTimestamp,
          prevHash: ev.prevHash,
        });
        digestValid = recomputedHash === ev.eventHash;
      } catch (err) {
        hashComputeError = err instanceof Error ? err.message : 'Unable to canonicalize event payload.';
      }
    }

    let parentValid = true;
    let parentIssue: string | null = null;
    if (ev.parentEventId !== null) {
      const parentEv = seenEvents.get(ev.parentEventId);
      if (!parentEv) {
        parentValid = false;
        parentIssue = `Missing parent event reference (${ev.parentEventId}) in preceding sequence.`;
      } else if (parentEv.executionRef !== executionRef) {
        parentValid = false;
        parentIssue = `Parent event (${ev.parentEventId}) belongs to a different execution (${parentEv.executionRef}).`;
      }
    }

    const issues: string[] = [];
    if (!versionSupported) {
      issues.push(`Unsupported event hash version (${hashVersion}).`);
    }
    if (!executionIdValid) {
      issues.push(`Execution ID mismatch: event belongs to '${ev.executionRef}', expected '${executionRef}'.`);
      sawTampered = true;
    }
    if (!uniqueEventId) {
      issues.push(`Duplicate or invalid event ID (${ev.eventId}).`);
      sawInvalid = true;
    }
    if (!sequenceValid) {
      issues.push(
        (sequenceCounts.get(ev.sequenceIndex) ?? 0) > 1
          ? `Duplicate sequence index (${ev.sequenceIndex}).`
          : `Non-contiguous sequence index (${ev.sequenceIndex}, expected ${i}).`,
      );
      sawInvalid = true;
    }
    if (!hashFormatValid) {
      issues.push(hashComputeError ?? 'Invalid SHA-256 hex digest format.');
      sawInvalid = true;
    }
    if (!timestampValid) {
      issues.push(`Invalid ISO-8601 event timestamp (${String(ev.eventTimestamp)}).`);
      sawInvalid = true;
    }
    if (versionSupported && hashFormatValid) {
      if (hashComputeError) {
        issues.push(`Canonicalization error: ${hashComputeError}`);
        sawInvalid = true;
      } else if (!digestValid && !prevLinkValid) {
        issues.push('Both event hash digest and previous-hash link do not match recorded values.');
        sawTampered = true;
      } else if (!digestValid) {
        issues.push('SHA-256 digest mismatch: stored event payload, metadata, duration, agent identity, or status was modified after recording.');
        sawTampered = true;
      } else if (!prevLinkValid) {
        issues.push('Previous-hash link mismatch: chain linkage to the preceding event record is broken.');
        sawTampered = true;
      }
    }
    if (!parentValid && parentIssue) {
      issues.push(parentIssue);
      sawInvalid = true;
    }
    if (upstreamTampered && issues.length === 0) {
      issues.push('Downstream record follows an earlier broken or tampered event; chain trust cannot extend past the failure point.');
    }

    const eventOk =
      versionSupported &&
      sequenceValid &&
      uniqueEventId &&
      executionIdValid &&
      hashFormatValid &&
      prevLinkValid &&
      digestValid &&
      timestampValid &&
      parentValid &&
      !upstreamTampered;

    if (eventOk) {
      validEventsCount += 1;
    } else {
      if (!firstBrokenEventId) {
        firstBrokenEventId = ev.eventId;
      }
      affectedEventIds.push(ev.eventId);
      if (
        !versionSupported ||
        !digestValid ||
        !prevLinkValid ||
        !executionIdValid ||
        !sequenceValid ||
        !uniqueEventId ||
        !hashFormatValid
      ) {
        upstreamTampered = true;
      }
    }

    details.push({
      eventId: ev.eventId,
      sequenceIndex: ev.sequenceIndex,
      label: ev.label,
      hashVersion,
      storedPrevHash: ev.prevHash,
      expectedPrevHash,
      storedHash: ev.eventHash,
      recomputedHash,
      prevLinkValid,
      digestValid,
      parentValid,
      sequenceValid,
      uniqueEventId,
      executionIdValid,
      hashFormatValid,
      timestampValid,
      issue: issues.length > 0 ? issues.join(' ') : null,
    });

    if (!seenEvents.has(ev.eventId)) {
      seenEvents.set(ev.eventId, ev);
    }
    previousActualStoredHash = ev.eventHash;
  }

  let status: VerificationStatus = 'verified';
  let summary = 'Execution integrity verified. No modifications detected in the available event chain.';

  if (affectedEventIds.length > 0) {
    if (sawTampered) {
      status = 'tampered';
      summary = 'Integrity violation detected. One or more execution records have been modified or unlinked.';
    } else if (sawUnsupportedVersion) {
      status = 'unsupported_version';
      summary = 'Verification halted: one or more events use an unsupported hash version.';
    } else if (sawInvalid) {
      status = 'invalid';
      summary = 'Execution chain structure is invalid (sequence gap, duplicate ID/sequence, invalid hash format, timestamp, or parent reference).';
    } else {
      status = 'tampered';
      summary = 'Integrity violation detected.';
    }
  }

  return {
    status,
    totalEventsChecked: sorted.length,
    validEventsCount,
    firstBrokenEventId,
    affectedEventIds,
    details,
    summary,
    hashVersionsSeen: Array.from(hashVersionsSeenSet).sort(),
  };
}
