import type {
  TrustScoreDTO,
  TrustScoreFactorDTO,
  TrustFactorStatus,
} from '../shared/types.ts';
import type { ChainVerificationResult, StoredChainEvent } from './crypto.ts';
import { isValidIsoTimestamp } from './crypto.ts';

export const TRUST_SCORE_DISCLAIMER =
  'This score measures recorded execution assurance (cryptographic integrity, signatures, completeness, sequence consistency, and registered agent identity). It does NOT measure AI intelligence, factual accuracy, safety, or overall trustworthiness.';

export interface TrustScoreInput {
  executionId: string;
  workflowId: string;
  executionStatus: string;
  chainVerification: ChainVerificationResult | null; // null if not yet verified
  events: StoredChainEvent[];
  finalizedAt: Date | string | null;
  signingKeyId: string | null;
  signatureVerification: {
    checked: boolean;
    valid: boolean;
    keyTrustLevel: 'trusted_registry' | 'self_embedded' | 'untrusted' | 'unsigned';
    reason?: string;
  };
  registeredAgentNames: Set<string>;
}

/**
 * Computes an explainable ProofFlow Trust Score (0-100) from measurable
 * execution evidence. Unknown evidence is marked 'unknown' and never silently
 * awarded full points.
 */
export function computeTrustScore(input: TrustScoreInput): TrustScoreDTO {
  const factors: TrustScoreFactorDTO[] = [];
  const failureReasons: string[] = [];
  let criticalFailure = false;

  // 1. Cryptographic integrity (40 pts)
  let cryptoAwarded: number | null = null;
  let cryptoStatus: TrustFactorStatus = 'unknown';
  let cryptoExplanation = 'No cryptographic chain verification result is available yet.';
  const cryptoDeductions: string[] = [];

  if (input.events.length === 0) {
    cryptoStatus = 'unknown';
    cryptoExplanation = 'Execution has no recorded events to verify.';
    cryptoDeductions.push('Zero recorded events available for hash-chain verification.');
  } else if (!input.chainVerification) {
    cryptoStatus = 'unknown';
    cryptoExplanation = 'Chain verification has not been executed for this run yet.';
    cryptoDeductions.push('Run verification to compute cryptographic integrity points.');
  } else if (input.chainVerification.status === 'verified') {
    cryptoAwarded = 40;
    cryptoStatus = 'passed';
    cryptoExplanation = `All ${input.chainVerification.totalEventsChecked} events passed SHA-256 hash-chain and structural checks.`;
  } else if (input.chainVerification.status === 'empty') {
    cryptoStatus = 'unknown';
    cryptoExplanation = 'Execution chain is empty.';
    cryptoDeductions.push('No events exist to verify.');
  } else {
    cryptoAwarded = 0;
    cryptoStatus = 'failed';
    criticalFailure = true;
    const reason = input.chainVerification.firstBrokenEventId
      ? `Cryptographic integrity check failed at event ${input.chainVerification.firstBrokenEventId} (${input.chainVerification.status}).`
      : `Cryptographic integrity check failed (${input.chainVerification.status}).`;
    cryptoExplanation = input.chainVerification.summary;
    cryptoDeductions.push(reason);
    failureReasons.push(reason);
  }

  factors.push({
    id: 'cryptographic_integrity',
    label: 'Cryptographic Integrity',
    maxPoints: 40,
    awardedPoints: cryptoAwarded,
    status: cryptoStatus,
    explanation: cryptoExplanation,
    deductions: cryptoDeductions,
  });

  // 2. Signature verification (20 pts)
  let sigAwarded: number | null = null;
  let sigStatus: TrustFactorStatus = 'unknown';
  let sigExplanation = 'Execution has not been finalized with an Ed25519 signature yet.';
  const sigDeductions: string[] = [];

  if (!input.finalizedAt || input.signatureVerification.keyTrustLevel === 'unsigned') {
    sigStatus = 'unknown';
    sigDeductions.push('No signed Ed25519 execution commitment found.');
  } else if (!input.signatureVerification.checked) {
    sigStatus = 'unknown';
    sigExplanation = 'Signature exists, but could not be verified with current key configuration.';
    sigDeductions.push(input.signatureVerification.reason ?? 'Public key unavailable for signature check.');
  } else if (!input.signatureVerification.valid) {
    sigAwarded = 0;
    sigStatus = 'failed';
    criticalFailure = true;
    const reason = input.signatureVerification.reason ?? 'Ed25519 commitment signature verification failed.';
    sigExplanation = reason;
    sigDeductions.push(reason);
    failureReasons.push(reason);
  } else if (input.signatureVerification.keyTrustLevel === 'trusted_registry') {
    sigAwarded = 20;
    sigStatus = 'passed';
    sigExplanation = `Ed25519 signature verified against trusted signing key '${input.signingKeyId ?? 'unknown'}'.`;
  } else if (input.signatureVerification.keyTrustLevel === 'self_embedded') {
    sigAwarded = 10;
    sigStatus = 'partial';
    sigExplanation = 'Signature mathematically verified using an unpinned self-embedded public key.';
    sigDeductions.push('-10 pts: Signing key is not pinned to an independently trusted registry.');
  } else {
    sigAwarded = 0;
    sigStatus = 'failed';
    criticalFailure = true;
    const reason = `Signing key '${input.signingKeyId ?? 'unknown'}' is not trusted.`;
    sigExplanation = reason;
    sigDeductions.push(reason);
    failureReasons.push(reason);
  }

  factors.push({
    id: 'signature_verification',
    label: 'Signature Verification',
    maxPoints: 20,
    awardedPoints: sigAwarded,
    status: sigStatus,
    explanation: sigExplanation,
    deductions: sigDeductions,
  });

  // 3. Execution record completeness (15 pts)
  const compDeductions: string[] = [];
  let compAwarded: number | null = null;
  let compStatus: TrustFactorStatus = 'unknown';
  let compExplanation = '';

  if (input.events.length === 0) {
    compStatus = 'unknown';
    compExplanation = 'Cannot evaluate record completeness with zero events.';
    compDeductions.push('No recorded events present.');
  } else {
    let score = 0;
    const hasStart = input.events.some(
      (e) => e.eventType === 'user_request' || e.eventType === 'agent_start' || e.sequenceIndex === 0,
    );
    if (hasStart) score += 4;
    else compDeductions.push('-4 pts: Missing initial request or genesis start event.');

    const hasTerminal = input.events.some(
      (e) => e.eventType === 'final_response' || e.eventType === 'error' || e.status === 'failed',
    );
    if (hasTerminal) score += 4;
    else compDeductions.push('-4 pts: Missing terminal final_response or explicit error event.');

    const missingPayloads = input.events.filter(
      (e) =>
        (!e.inputPayload || Object.keys(e.inputPayload).length === 0) &&
        (!e.outputPayload || Object.keys(e.outputPayload).length === 0),
    ).length;
    if (missingPayloads === 0) score += 4;
    else {
      const penalty = Math.min(4, missingPayloads * 2);
      score += 4 - penalty;
      compDeductions.push(`-${penalty} pts: ${missingPayloads} event(s) have empty input and output payloads.`);
    }

    const validTimestamps = input.events.filter((e) => isValidIsoTimestamp(e.eventTimestamp)).length;
    if (validTimestamps === input.events.length) score += 3;
    else {
      const bad = input.events.length - validTimestamps;
      const penalty = Math.min(3, bad);
      score += 3 - penalty;
      compDeductions.push(`-${penalty} pts: ${bad} event(s) have invalid ISO timestamps.`);
    }

    compAwarded = score;
    compStatus = score === 15 ? 'passed' : score >= 9 ? 'partial' : 'failed';
    compExplanation =
      score === 15
        ? 'Execution contains start event, terminal outcome, non-empty payloads, and valid timestamps.'
        : `Execution completeness scored ${score}/15 based on recorded lifecycle artifacts.`;
  }

  factors.push({
    id: 'record_completeness',
    label: 'Execution Record Completeness',
    maxPoints: 15,
    awardedPoints: compAwarded,
    status: compStatus,
    explanation: compExplanation,
    deductions: compDeductions,
  });

  // 4. Recorded sequence consistency (15 pts)
  const seqDeductions: string[] = [];
  let seqAwarded: number | null = null;
  let seqStatus: TrustFactorStatus = 'unknown';
  let seqExplanation = '';

  if (input.events.length === 0) {
    seqStatus = 'unknown';
    seqExplanation = 'Cannot evaluate sequence consistency with zero events.';
    seqDeductions.push('No recorded events present.');
  } else {
    const sorted = [...input.events].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
    let score = 15;

    // Contiguous indices 0..n-1
    const gapExists = sorted.some((e, idx) => e.sequenceIndex !== idx);
    if (gapExists) {
      score -= 5;
      seqDeductions.push('-5 pts: Sequence index gap or non-zero start detected.');
    }

    // Duplicate event IDs
    const seenIds = new Set<string>();
    let duplicateCount = 0;
    for (const ev of sorted) {
      if (seenIds.has(ev.eventId)) duplicateCount += 1;
      seenIds.add(ev.eventId);
    }
    if (duplicateCount > 0) {
      score -= 5;
      seqDeductions.push(`-5 pts: ${duplicateCount} duplicate event ID(s) found.`);
    }

    // Parent references & monotonic timestamps
    let badParents = 0;
    let nonMonotonic = 0;
    const priorIds = new Set<string>();
    let prevTimeMs: number | null = null;
    for (const ev of sorted) {
      if (ev.parentEventId && !priorIds.has(ev.parentEventId)) {
        badParents += 1;
      }
      priorIds.add(ev.eventId);
      const t = Date.parse(ev.eventTimestamp);
      if (Number.isFinite(t)) {
        if (prevTimeMs !== null && t < prevTimeMs) nonMonotonic += 1;
        prevTimeMs = t;
      }
    }
    if (badParents > 0) {
      const p = Math.min(3, badParents * 2);
      score -= p;
      seqDeductions.push(`-${p} pts: ${badParents} event(s) reference a missing or future parentEventId.`);
    }
    if (nonMonotonic > 0) {
      const p = Math.min(2, nonMonotonic);
      score -= p;
      seqDeductions.push(`-${p} pts: ${nonMonotonic} timestamp regression(s) detected across sequence.`);
    }

    seqAwarded = Math.max(0, score);
    seqStatus = seqAwarded === 15 ? 'passed' : seqAwarded >= 9 ? 'partial' : 'failed';
    seqExplanation =
      seqAwarded === 15
        ? 'Contiguous sequence indices, unique event IDs, valid parent links, and monotonic timestamps.'
        : `Sequence consistency scored ${seqAwarded}/15 due to structural irregularities.`;
  }

  factors.push({
    id: 'sequence_consistency',
    label: 'Recorded Sequence Consistency',
    maxPoints: 15,
    awardedPoints: seqAwarded,
    status: seqStatus,
    explanation: seqExplanation,
    deductions: seqDeductions,
  });

  // 5. Agent identity verification (10 pts)
  const idDeductions: string[] = [];
  let idAwarded: number | null = null;
  let idStatus: TrustFactorStatus = 'unknown';
  let idExplanation = '';

  if (input.events.length === 0) {
    idStatus = 'unknown';
    idExplanation = 'No events recorded to evaluate agent identity.';
    idDeductions.push('No recorded events present.');
  } else if (input.registeredAgentNames.size === 0) {
    idStatus = 'unknown';
    idExplanation = 'No registered agent allowlist is configured in the store.';
    idDeductions.push('Cannot verify agent identities without a registered agent roster.');
  } else {
    const distinctAgents = Array.from(
      new Set(input.events.map((e) => e.agentName).filter((n) => Boolean(n && n.trim()))),
    );
    const systemNames = new Set(['User', 'System', 'Verification Component']);
    const checkable = distinctAgents.filter((n) => !systemNames.has(n));
    const unregistered = checkable.filter((n) => !input.registeredAgentNames.has(n));

    if (checkable.length === 0) {
      idAwarded = 10;
      idStatus = 'passed';
      idExplanation = 'Only system/user events recorded; no unregistered external agents present.';
    } else if (unregistered.length === 0) {
      idAwarded = 10;
      idStatus = 'passed';
      idExplanation = `All ${checkable.length} participating agent(s) match the registered agent roster.`;
    } else {
      const ratio = (checkable.length - unregistered.length) / checkable.length;
      idAwarded = Math.round(ratio * 10);
      idStatus = idAwarded >= 6 ? 'partial' : 'failed';
      idExplanation = `${unregistered.length} of ${checkable.length} agent(s) are not in the registered agent roster.`;
      idDeductions.push(
        `-${10 - idAwarded} pts: Unregistered agent identity detected (${unregistered.join(', ')}).`,
      );
    }
  }

  factors.push({
    id: 'agent_identity',
    label: 'Agent Identity Verification',
    maxPoints: 10,
    awardedPoints: idAwarded,
    status: idStatus,
    explanation: idExplanation,
    deductions: idDeductions,
  });

  // Aggregate strictly over known evidence
  let knownPoints = 0;
  let maxVerifiablePoints = 0;
  let hasUnknownEvidence = false;

  for (const f of factors) {
    if (f.awardedPoints === null) {
      hasUnknownEvidence = true;
    } else {
      knownPoints += f.awardedPoints;
      maxVerifiablePoints += f.maxPoints;
    }
  }

  const overallScore =
    maxVerifiablePoints > 0 ? Math.round((knownPoints / 100) * 100) : 0;

  let assuranceLevel: TrustScoreDTO['assuranceLevel'];
  if (criticalFailure) {
    assuranceLevel = 'failed';
  } else if (maxVerifiablePoints === 0) {
    assuranceLevel = 'unverified';
  } else if (overallScore >= 85 && !hasUnknownEvidence) {
    assuranceLevel = 'high';
  } else if (overallScore >= 65) {
    assuranceLevel = 'moderate';
  } else if (hasUnknownEvidence && knownPoints >= 35) {
    assuranceLevel = 'unverified';
  } else {
    assuranceLevel = 'low';
  }

  return {
    executionId: input.executionId,
    workflowId: input.workflowId,
    overallScore,
    maxVerifiablePoints,
    knownPoints,
    hasUnknownEvidence,
    criticalFailure,
    failureReasons,
    assuranceLevel,
    disclaimer: TRUST_SCORE_DISCLAIMER,
    computedAt: new Date().toISOString(),
    factors,
  };
}
