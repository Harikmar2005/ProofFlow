import type {
  ExecutionStatus,
  ProofPassportDTO,
  ProofPassportVerifyResultDTO,
  TrustScoreDTO,
} from '../shared/types.ts';
import {
  computeEventHash,
  GENESIS_PREV_HASH,
  sha256HexUtf8,
  verifyExecutionChain,
  type StoredChainEvent,
} from './crypto.ts';
import { computeMerkleRoot } from './merkle.ts';
import { redactSensitiveData } from './redact.ts';
import { verifyCommitmentSignatureWithPublicKey } from './signing.ts';

export const PROOF_PASSPORT_SCHEMA_VERSION = 'pf-passport-v1' as const;

export interface BuildProofPassportInput {
  executionId: string;
  workflowId: string;
  workflowName: string;
  executionStatus: ExecutionStatus;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  events: StoredChainEvent[];
  registeredAgentNames: Set<string>;
  merkleRoot: string | null;
  finalEventHash: string | null;
  commitmentVersion: string | null;
  commitmentSignature: string | null;
  signingKeyId: string | null;
  committedAt: string | null;
  publicKeyPem: string | null;
  trustScore: TrustScoreDTO;
  recentIntegrityCheck?: {
    checkId: string;
    checkedAt: string;
    terminalHash: string;
  } | null;
}

/**
 * Generates a portable, sanitized Proof Passport (`pf-passport-v1`).
 * Never includes private keys, API keys, credentials, or raw secrets.
 */
export function buildProofPassport(input: BuildProofPassportInput): ProofPassportDTO {
  const ordered = [...input.events].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const chainReport = verifyExecutionChain(input.executionId, ordered);
  const computedMerkle = ordered.length > 0 ? computeMerkleRoot(ordered.map((e) => e.eventHash)) : null;
  const terminalHash = ordered.length > 0 ? ordered[ordered.length - 1].eventHash : null;

  const agentMap = new Map<string, { agentId: string | null; agentName: string; registered: boolean }>();
  for (const ev of ordered) {
    if (!agentMap.has(ev.agentName)) {
      agentMap.set(ev.agentName, {
        agentId: ev.agentId ?? null,
        agentName: ev.agentName,
        registered: input.registeredAgentNames.has(ev.agentName),
      });
    }
  }

  const checkpoints: ProofPassportDTO['trustedCheckpointReferences'] = [];
  if (input.committedAt && (input.merkleRoot || input.finalEventHash)) {
    checkpoints.push({
      type: 'server_finalization',
      referenceId: `commit-${input.executionId}`,
      rootOrTerminalHash: input.merkleRoot ?? input.finalEventHash!,
      recordedAt: input.committedAt,
    });
  }
  if (input.recentIntegrityCheck) {
    checkpoints.push({
      type: 'integrity_check',
      referenceId: input.recentIntegrityCheck.checkId,
      rootOrTerminalHash: input.recentIntegrityCheck.terminalHash,
      recordedAt: input.recentIntegrityCheck.checkedAt,
    });
  }

  return {
    passportSchemaVersion: PROOF_PASSPORT_SCHEMA_VERSION,
    issuedAt: new Date().toISOString(),
    executionId: input.executionId,
    workflowId: input.workflowId,
    workflowName: input.workflowName,
    executionStatus: input.executionStatus,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    durationMs: input.durationMs,
    eventCount: ordered.length,
    agents: Array.from(agentMap.values()),
    events: ordered.map((ev) => ({
      eventId: ev.eventId,
      sequenceIndex: ev.sequenceIndex,
      parentEventId: ev.parentEventId,
      agentId: ev.agentId ?? null,
      agentName: ev.agentName,
      eventType: ev.eventType,
      label: ev.label,
      status: ev.status,
      durationMs: ev.durationMs ?? 0,
      timestamp: ev.eventTimestamp,
      hashVersion: ev.hashVersion ?? 'pf-ev-v2',
      prevHash: ev.prevHash,
      eventHash: ev.eventHash,
      sanitizedInput: redactSensitiveData(ev.inputPayload).value,
      sanitizedOutput: redactSensitiveData(ev.outputPayload).value,
      sanitizedMetadata: redactSensitiveData(ev.metadata).value,
    })),
    terminalEventHash: input.finalEventHash ?? terminalHash,
    merkleRoot: input.merkleRoot ?? computedMerkle,
    signature:
      input.commitmentSignature && input.signingKeyId
        ? {
            algorithm: 'Ed25519',
            keyId: input.signingKeyId,
            value: input.commitmentSignature,
            committedAt: input.committedAt,
            commitmentVersion: input.commitmentVersion,
          }
        : null,
    publicVerification: {
      keyDiscoveryPath: '/.well-known/proofflow-keys.json',
      publicKeyPem: input.publicKeyPem,
      publicKeyId: input.signingKeyId,
    },
    trustedCheckpointReferences: checkpoints,
    verificationResult: {
      status: chainReport.status,
      validEventsCount: chainReport.validEventsCount,
      totalEventsChecked: chainReport.totalEventsChecked,
      firstBrokenEventId: chainReport.firstBrokenEventId,
      summary: chainReport.summary,
    },
    trustScore: input.trustScore,
    privacyNotice:
      'All event payloads in this Proof Passport passed automated secret redaction. No private keys, API tokens, or credentials are included.',
  };
}

/**
 * Computes a short deterministic fingerprint for a Proof Passport or public proof.
 */
export function computeProofFingerprint(passport: {
  executionId: string;
  merkleRoot: string | null;
  terminalEventHash: string | null;
  eventCount: number;
}): string {
  const basis = `${passport.executionId}|${passport.eventCount}|${passport.merkleRoot ?? ''}|${passport.terminalEventHash ?? ''}`;
  return sha256HexUtf8(basis);
}

/**
 * Independently verifies an uploaded Proof Passport JSON against:
 *  1. Internal cryptographic consistency (event hashes, chain links, Merkle root, signature)
 *  2. Optional trusted public keys registry
 *  3. Optional known server checkpoint (executionId -> merkleRoot/terminalEventHash)
 */
export function verifyProofPassport(
  rawPassport: unknown,
  options?: {
    trustedPublicKeys?: Record<string, string>;
    knownCheckpoint?: {
      eventCount: number;
      merkleRoot: string | null;
      finalEventHash: string | null;
    } | null;
  },
): ProofPassportVerifyResultDTO {
  const issues: string[] = [];
  const checks: ProofPassportVerifyResultDTO['checks'] = [];

  if (!rawPassport || typeof rawPassport !== 'object') {
    return {
      internallyConsistent: false,
      matchesTrustedCheckpoint: false,
      keyTrustLevel: 'unsigned',
      checkpointStatus: 'unavailable',
      status: 'invalid',
      executionId: null,
      passportSchemaVersion: null,
      checks: [{ id: 'schema', label: 'Schema Format', passed: false, detail: 'Payload is not a JSON object.' }],
      issues: ['Proof Passport must be a valid JSON object.'],
      summary: 'Invalid Proof Passport file.',
    };
  }

  const p = rawPassport as Partial<ProofPassportDTO>;
  const schemaOk = p.passportSchemaVersion === PROOF_PASSPORT_SCHEMA_VERSION && Boolean(p.executionId) && Array.isArray(p.events);
  checks.push({
    id: 'schema',
    label: 'Proof Passport Schema',
    passed: schemaOk,
    detail: schemaOk
      ? `Recognized schema ${p.passportSchemaVersion} with ${p.events?.length ?? 0} event(s).`
      : 'Missing or unsupported passportSchemaVersion / events array.',
  });

  if (!schemaOk || !p.executionId || !p.events) {
    return {
      internallyConsistent: false,
      matchesTrustedCheckpoint: false,
      keyTrustLevel: 'unsigned',
      checkpointStatus: 'unavailable',
      status: 'invalid',
      executionId: p.executionId ?? null,
      passportSchemaVersion: p.passportSchemaVersion ?? null,
      checks,
      issues: ['Invalid or unsupported Proof Passport schema.'],
      summary: 'Unable to verify Proof Passport due to invalid schema.',
    };
  }

  // Reconstruct StoredChainEvent records strictly from the passport
  const reconstructed: StoredChainEvent[] = [];
  for (const ev of p.events) {
    if (!ev || typeof ev !== 'object' || typeof ev.eventId !== 'string' || typeof ev.eventHash !== 'string') {
      return {
        internallyConsistent: false,
        matchesTrustedCheckpoint: false,
        keyTrustLevel: 'unsigned',
        checkpointStatus: 'unavailable',
        status: 'invalid',
        executionId: p.executionId,
        passportSchemaVersion: p.passportSchemaVersion ?? null,
        checks,
        issues: ['Passport contains a malformed event record (missing eventId or eventHash).'],
        summary: 'Unable to verify Proof Passport due to malformed event entry.',
      };
    }
    reconstructed.push({
      eventId: ev.eventId,
      executionRef: p.executionId!,
      sequenceIndex: ev.sequenceIndex,
      parentEventId: ev.parentEventId ?? null,
      agentId: ev.agentId ?? null,
      agentName: ev.agentName,
      eventType: ev.eventType,
      label: ev.label,
      inputPayload: ev.sanitizedInput ?? {},
      outputPayload: ev.sanitizedOutput ?? {},
      metadata: ev.sanitizedMetadata ?? {},
      status: ev.status,
      durationMs: ev.durationMs ?? 0,
      eventTimestamp: ev.timestamp,
      hashVersion: ev.hashVersion ?? 'pf-ev-v2',
      prevHash: ev.prevHash ?? GENESIS_PREV_HASH,
      eventHash: ev.eventHash,
    });
  }

  // 1. Verify chain digests (note: if payloads were redacted at export time, re-check raw hash match honestly)
  const ordered = [...reconstructed].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  let linksValid = true;
  let linkIssue: string | null = null;
  let expectedPrev = GENESIS_PREV_HASH;
  for (let i = 0; i < ordered.length; i += 1) {
    const ev = ordered[i];
    if (ev.sequenceIndex !== i) {
      linksValid = false;
      linkIssue = `Sequence gap at index ${i} (found ${ev.sequenceIndex}).`;
      break;
    }
    if (ev.prevHash !== expectedPrev) {
      linksValid = false;
      linkIssue = `Broken previous-hash link at ${ev.eventId}.`;
      break;
    }
    expectedPrev = ev.eventHash;
  }
  checks.push({
    id: 'chain_links',
    label: 'Hash-Chain Linkage',
    passed: linksValid,
    detail: linksValid
      ? `All ${ordered.length} sequential prevHash pointers connect cleanly from genesis.`
      : (linkIssue ?? 'Hash-chain linkage failed.'),
  });
  if (!linksValid && linkIssue) issues.push(linkIssue);

  // Recompute event digests (will catch payload edits; redaction note if mismatch only on redacted fields)
  let digestsMatch = true;
  let digestIssue: string | null = null;
  for (const ev of ordered) {
    try {
      const recomputed = computeEventHash(ev);
      if (recomputed !== ev.eventHash) {
        digestsMatch = false;
        digestIssue = `Event digest mismatch at ${ev.eventId} (stored ${ev.eventHash.slice(0, 10)}…, recomputed ${recomputed.slice(0, 10)}…).`;
        break;
      }
    } catch (err) {
      digestsMatch = false;
      digestIssue = `Malformed event data at ${ev.eventId}: ${err instanceof Error ? err.message : 'cannot compute digest'}.`;
      break;
    }
  }
  checks.push({
    id: 'event_digests',
    label: 'Event SHA-256 Digests',
    passed: digestsMatch,
    detail: digestsMatch
      ? `All ${ordered.length} event SHA-256 digests match canonical payloads.`
      : (digestIssue ?? 'Event digest mismatch.'),
  });
  if (!digestsMatch && digestIssue) issues.push(digestIssue);

  // 2. Merkle Root & terminal hash
  let computedMerkle: string | null = null;
  let merkleError: string | null = null;
  if (ordered.length > 0) {
    try {
      computedMerkle = computeMerkleRoot(ordered.map((e) => e.eventHash));
    } catch (err) {
      merkleError = err instanceof Error ? err.message : 'Invalid event hash format for Merkle tree.';
    }
  }
  const computedTerminal = ordered.length > 0 ? ordered[ordered.length - 1].eventHash : null;
  const merkleOk = Boolean(
    !merkleError &&
      ordered.length === p.eventCount &&
      (!p.merkleRoot || p.merkleRoot === computedMerkle) &&
      (!p.terminalEventHash || p.terminalEventHash === computedTerminal),
  );
  checks.push({
    id: 'merkle_root',
    label: 'Merkle Root & Terminal Hash',
    passed: merkleOk,
    detail: merkleError
      ? merkleError
      : merkleOk
        ? `Recomputed Merkle root matches passport (${computedMerkle?.slice(0, 14) ?? 'empty'}…).`
        : 'Merkle root, terminal hash, or eventCount does not match event list.',
  });
  if (!merkleOk) issues.push(merkleError ?? 'Merkle root, terminal hash, or eventCount mismatch.');

  // 3. Signature verification (if signed)
  let keyTrustLevel: ProofPassportVerifyResultDTO['keyTrustLevel'] = 'unsigned';
  let sigOk: boolean | null = null;
  if (p.signature?.value && p.signature?.keyId) {
    let pem: string | null = null;
    if (options?.trustedPublicKeys) {
      if (options.trustedPublicKeys[p.signature.keyId]) {
        pem = options.trustedPublicKeys[p.signature.keyId];
        keyTrustLevel = 'trusted_registry';
      } else {
        keyTrustLevel = 'untrusted';
        sigOk = false;
        issues.push(`Signing key '${p.signature.keyId}' is not present in trusted public key registry.`);
      }
    } else if (p.publicVerification?.publicKeyPem) {
      pem = p.publicVerification.publicKeyPem;
      keyTrustLevel = 'self_embedded';
      issues.push('Warning: Signature verified against self-embedded key (no independent trusted key registry provided).');
    } else {
      keyTrustLevel = 'untrusted';
      sigOk = false;
      issues.push('Passport is signed but provides no public key for verification.');
    }

    if (pem && computedMerkle && computedTerminal && p.signature.committedAt) {
      const check = verifyCommitmentSignatureWithPublicKey(
        {
          commitment_version: (p.signature.commitmentVersion ?? 'pf-commit-v1') as 'pf-commit-v1',
          execution_id: p.executionId,
          final_event_hash: computedTerminal,
          event_count: ordered.length,
          merkle_root: computedMerkle,
          key_id: p.signature.keyId,
          committed_at: p.signature.committedAt,
        },
        p.signature.value,
        pem,
      );
      sigOk = check.valid;
      if (!check.valid) issues.push(`Ed25519 signature invalid: ${check.reason ?? 'mismatch'}.`);
    } else if (pem && sigOk !== false) {
      sigOk = false;
      issues.push('Signature metadata is incomplete (missing committedAt or hashes).');
    }
  }
  checks.push({
    id: 'signature',
    label: 'Ed25519 Signature',
    passed: sigOk,
    detail:
      sigOk === null
        ? 'Passport is unsigned (execution was not finalized with a signing key).'
        : sigOk
          ? `Signature valid (${keyTrustLevel === 'trusted_registry' ? 'trusted key registry' : 'self-embedded key'}).`
          : 'Signature verification failed or key is untrusted.',
  });

  // 4. Independent trusted checkpoint comparison
  let checkpointStatus: ProofPassportVerifyResultDTO['checkpointStatus'] = 'unavailable';
  let matchesCheckpoint = false;
  if (options?.knownCheckpoint) {
    const cp = options.knownCheckpoint;
    const matchCount = cp.eventCount === ordered.length;
    const matchMerkle = !cp.merkleRoot || cp.merkleRoot === computedMerkle;
    const matchTerminal = !cp.finalEventHash || cp.finalEventHash === computedTerminal;
    matchesCheckpoint = matchCount && matchMerkle && matchTerminal;
    checkpointStatus = matchesCheckpoint ? 'matched' : 'mismatch';
    if (!matchesCheckpoint) {
      issues.push('Passport does not match the independently stored server checkpoint.');
    }
  }
  checks.push({
    id: 'checkpoint',
    label: 'Trusted Checkpoint Match',
    passed: checkpointStatus === 'unavailable' ? null : matchesCheckpoint,
    detail:
      checkpointStatus === 'matched'
        ? 'Matches the independent server checkpoint (event count, Merkle root, and terminal hash).'
        : checkpointStatus === 'mismatch'
          ? 'Mismatch against the independent server checkpoint.'
          : 'No independent server checkpoint available for this execution.',
  });

  const internallyConsistent = linksValid && digestsMatch && merkleOk && sigOk !== false;
  let status: ProofPassportVerifyResultDTO['status'];
  if (!internallyConsistent || checkpointStatus === 'mismatch') {
    status = 'tampered';
  } else if (keyTrustLevel === 'trusted_registry' || checkpointStatus === 'matched') {
    status = 'verified';
  } else {
    status = 'unverified';
  }

  return {
    internallyConsistent,
    matchesTrustedCheckpoint: matchesCheckpoint,
    keyTrustLevel,
    checkpointStatus,
    status,
    executionId: p.executionId,
    passportSchemaVersion: p.passportSchemaVersion ?? null,
    checks,
    issues,
    summary:
      status === 'verified'
        ? 'Proof Passport is internally consistent and matches independent verification evidence.'
        : status === 'tampered'
          ? 'Proof Passport verification failed: inconsistency or checkpoint mismatch detected.'
          : 'Proof Passport is internally consistent, but no independent trusted checkpoint or pinned signing key confirmed it.',
  };
}

/**
 * Renders a human-readable Markdown audit report from a Proof Passport.
 */
export function formatPassportAuditMarkdown(passport: ProofPassportDTO): string {
  const lines: string[] = [
    `# ProofFlow Audit Report — ${passport.executionId}`,
    '',
    `- **Schema Version**: ${passport.passportSchemaVersion}`,
    `- **Issued At**: ${passport.issuedAt}`,
    `- **Workflow**: ${passport.workflowName} (\`${passport.workflowId}\`)`,
    `- **Execution Status**: ${passport.executionStatus}`,
    `- **Duration**: ${passport.durationMs} ms`,
    `- **Events Recorded**: ${passport.eventCount}`,
    `- **Verification Status**: ${passport.verificationResult.status.toUpperCase()} (${passport.verificationResult.validEventsCount}/${passport.verificationResult.totalEventsChecked} valid)`,
    `- **Trust Score**: ${passport.trustScore.overallScore} / 100 (${passport.trustScore.assuranceLevel.toUpperCase()})`,
    `- **Terminal Event Hash**: \`${passport.terminalEventHash ?? 'none'}\``,
    `- **Merkle Root**: \`${passport.merkleRoot ?? 'none'}\``,
    `- **Signature**: ${passport.signature ? `Ed25519 (key \`${passport.signature.keyId}\`)` : 'Unsigned'}`,
    '',
    `> **Disclaimer**: ${passport.trustScore.disclaimer}`,
    '',
    '## Trust Score Breakdown',
    '',
    '| Factor | Awarded | Max | Status | Notes |',
    '|---|---:|---:|---|---|',
    ...passport.trustScore.factors.map(
      (f) =>
        `| ${f.label} | ${f.awardedPoints === null ? 'unknown' : f.awardedPoints} | ${f.maxPoints} | ${f.status} | ${f.explanation.replace(/\|/g, '/')} |`,
    ),
    '',
    '## Participating Agents',
    '',
    ...passport.agents.map(
      (a) => `- **${a.agentName}** (${a.registered ? 'Registered' : 'Unregistered'})`,
    ),
    '',
    '## Recorded Event Chain',
    '',
    '| # | Event ID | Agent | Type | Status | Duration | Hash |',
    '|---:|---|---|---|---|---:|---|',
    ...passport.events.map(
      (e) =>
        `| ${e.sequenceIndex + 1} | \`${e.eventId}\` | ${e.agentName} | ${e.eventType} | ${e.status} | ${e.durationMs}ms | \`${e.eventHash.slice(0, 14)}…\` |`,
    ),
    '',
    '## Privacy Notice',
    '',
    passport.privacyNotice,
    '',
  ];
  return lines.join('\n');
}
