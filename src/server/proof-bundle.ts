import {
  verifyExecutionChain,
  type StoredChainEvent,
} from './crypto.ts';
import {
  computeMerkleRoot,
  generateMerkleProof,
  MERKLE_CONSTRUCTION_ID,
  verifyMerkleProof,
  type MerkleInclusionProof,
} from './merkle.ts';
import {
  COMMITMENT_VERSION_V1,
  verifyCommitmentSignatureWithPublicKey,
  type ExecutionCommitmentPayload,
  type PublicSigningKeyRecord,
} from './signing.ts';
import type { VerificationStatus } from '../shared/types.ts';

export const PROOF_BUNDLE_FORMAT_VERSION = 'pf-bundle-v1';

export interface ProofBundleEvent {
  event_id: string;
  execution_id: string;
  sequence_index: number;
  parent_event_id: string | null;
  agent_id: string | null;
  agent_name: string;
  event_type: string;
  label: string;
  input_payload: Record<string, unknown>;
  output_payload: Record<string, unknown>;
  metadata: Record<string, unknown>;
  status: string;
  duration_ms: number;
  timestamp: string;
  hash_version: string;
  prev_hash: string;
  event_hash: string;
}

export interface ProofBundle {
  proof_format_version: typeof PROOF_BUNDLE_FORMAT_VERSION;
  execution_id: string;
  workflow_id: string;
  generated_at: string;
  event_count: number;
  final_event_hash: string;
  merkle_root: string;
  events: ProofBundleEvent[];
  merkle_proofs: Record<string, MerkleInclusionProof>;
  commitment: ExecutionCommitmentPayload;
  signature: string;
  signing_key_id: string;
  public_key_pem: string | null;
  public_key_jwk: Record<string, unknown> | null;
  verification_metadata: {
    hash_versions: string[];
    canonicalization: string;
    merkle_construction: string;
    signature_algorithm: 'Ed25519';
    commitment_version: string;
    note: string;
  };
}

export interface OfflineBundleVerificationResult {
  status: VerificationStatus;
  verified: boolean;
  executionId: string | null;
  eventCount: number;
  chainStatus: VerificationStatus;
  merkleValid: boolean;
  merkleProofsValid: boolean;
  commitmentValid: boolean;
  signatureValid: boolean;
  keyTrusted: boolean;
  keyTrustLevel: 'trusted_registry' | 'self_embedded' | 'untrusted';
  issues: string[];
  summary: string;
}

export function buildProofBundle(params: {
  executionId: string;
  workflowId: string;
  events: StoredChainEvent[];
  merkleRoot: string;
  finalEventHash: string;
  commitment: ExecutionCommitmentPayload;
  signature: string;
  publicKeyRecord: PublicSigningKeyRecord | null;
}): ProofBundle {
  const ordered = [...params.events].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const eventHashes = ordered.map((e) => e.eventHash);
  const hashVersions = Array.from(new Set(ordered.map((e) => e.hashVersion ?? 'pf-ev-v1'))).sort();

  const merkleProofs: Record<string, MerkleInclusionProof> = {};
  for (let i = 0; i < ordered.length; i += 1) {
    merkleProofs[ordered[i].eventId] = generateMerkleProof(eventHashes, i);
  }

  return {
    proof_format_version: PROOF_BUNDLE_FORMAT_VERSION,
    execution_id: params.executionId,
    workflow_id: params.workflowId,
    generated_at: new Date().toISOString(),
    event_count: ordered.length,
    final_event_hash: params.finalEventHash,
    merkle_root: params.merkleRoot,
    events: ordered.map((ev) => ({
      event_id: ev.eventId,
      execution_id: ev.executionRef,
      sequence_index: ev.sequenceIndex,
      parent_event_id: ev.parentEventId,
      agent_id: ev.agentId ?? null,
      agent_name: ev.agentName,
      event_type: ev.eventType,
      label: ev.label,
      input_payload: ev.inputPayload,
      output_payload: ev.outputPayload,
      metadata: ev.metadata,
      status: ev.status,
      duration_ms: ev.durationMs ?? 0,
      timestamp: ev.eventTimestamp,
      hash_version: ev.hashVersion ?? 'pf-ev-v1',
      prev_hash: ev.prevHash,
      event_hash: ev.eventHash,
    })),
    merkle_proofs: merkleProofs,
    commitment: params.commitment,
    signature: params.signature,
    signing_key_id: params.commitment.key_id,
    public_key_pem: params.publicKeyRecord?.publicKeyPem ?? null,
    public_key_jwk: params.publicKeyRecord?.jwk ?? null,
    verification_metadata: {
      hash_versions: hashVersions,
      canonicalization: 'RFC-8785-JCS (pf-ev-v2) / legacy-v1-compat (pf-ev-v1)',
      merkle_construction: MERKLE_CONSTRUCTION_ID,
      signature_algorithm: 'Ed25519',
      commitment_version: COMMITMENT_VERSION_V1,
      note: 'Verifiers must ignore any external status claim and recompute chain hashes, Merkle root, inclusion proofs, and Ed25519 signature independently.',
    },
  };
}

/**
 * Independent offline proof-bundle verifier.
 * Never makes network requests and never trusts any bundle-supplied status claim.
 */
export function verifyProofBundleOffline(
  bundle: unknown,
  options?: { trustedPublicKeys?: Record<string, string> },
): OfflineBundleVerificationResult {
  const issues: string[] = [];

  if (!bundle || typeof bundle !== 'object') {
    return {
      status: 'invalid',
      verified: false,
      executionId: null,
      eventCount: 0,
      chainStatus: 'invalid',
      merkleValid: false,
      merkleProofsValid: false,
      commitmentValid: false,
      signatureValid: false,
      keyTrusted: false,
      keyTrustLevel: 'untrusted',
      issues: ['Proof bundle is missing or not a JSON object.'],
      summary: 'Invalid proof bundle.',
    };
  }

  const b = bundle as Partial<ProofBundle>;
  if (b.proof_format_version !== PROOF_BUNDLE_FORMAT_VERSION) {
    issues.push(`Unsupported proof_format_version: ${String(b.proof_format_version)}`);
    return {
      status: 'unsupported_version',
      verified: false,
      executionId: typeof b.execution_id === 'string' ? b.execution_id : null,
      eventCount: Array.isArray(b.events) ? b.events.length : 0,
      chainStatus: 'unsupported_version',
      merkleValid: false,
      merkleProofsValid: false,
      commitmentValid: false,
      signatureValid: false,
      keyTrusted: false,
      keyTrustLevel: 'untrusted',
      issues,
      summary: 'Unsupported proof bundle format version.',
    };
  }

  if (!b.execution_id || !Array.isArray(b.events)) {
    return {
      status: 'invalid',
      verified: false,
      executionId: typeof b.execution_id === 'string' ? b.execution_id : null,
      eventCount: 0,
      chainStatus: 'invalid',
      merkleValid: false,
      merkleProofsValid: false,
      commitmentValid: false,
      signatureValid: false,
      keyTrusted: false,
      keyTrustLevel: 'untrusted',
      issues: ['Proof bundle is missing execution_id or events array.'],
      summary: 'Invalid proof bundle structure.',
    };
  }

  const chainEvents: StoredChainEvent[] = b.events.map((ev) => ({
    hashVersion: ev.hash_version,
    eventId: ev.event_id,
    executionRef: ev.execution_id,
    sequenceIndex: ev.sequence_index,
    parentEventId: ev.parent_event_id ?? null,
    agentId: ev.agent_id ?? null,
    agentName: ev.agent_name,
    eventType: ev.event_type,
    label: ev.label,
    inputPayload: ev.input_payload ?? {},
    outputPayload: ev.output_payload ?? {},
    metadata: ev.metadata ?? {},
    status: ev.status,
    durationMs: ev.duration_ms ?? 0,
    eventTimestamp: ev.timestamp,
    prevHash: ev.prev_hash,
    eventHash: ev.event_hash,
  }));

  const chainResult = verifyExecutionChain(b.execution_id, chainEvents);
  if (chainResult.status !== 'verified') {
    issues.push(`Event chain verification failed (${chainResult.status}): ${chainResult.summary}`);
    for (const d of chainResult.details) {
      if (d.issue) issues.push(`[${d.eventId}] ${d.issue}`);
    }
  }

  // Recompute Merkle root from ordered events
  let merkleValid = false;
  let merkleProofsValid = false;
  const ordered = [...chainEvents].sort((a, bEv) => a.sequenceIndex - bEv.sequenceIndex);
  if (ordered.length > 0) {
    try {
      const eventHashes = ordered.map((e) => e.eventHash);
      const recomputedRoot = computeMerkleRoot(eventHashes);
      merkleValid =
        recomputedRoot === b.merkle_root &&
        b.commitment?.merkle_root === recomputedRoot;
      if (!merkleValid) {
        issues.push(
          `Merkle root mismatch: recomputed '${recomputedRoot}', bundle '${String(b.merkle_root)}', commitment '${String(b.commitment?.merkle_root)}'.`,
        );
      }

      // Verify inclusion proofs when present (including index/count/hash binding)
      if (b.merkle_proofs && typeof b.merkle_proofs === 'object') {
        merkleProofsValid = true;
        for (let i = 0; i < ordered.length; i += 1) {
          const ev = ordered[i];
          const entry = b.merkle_proofs[ev.eventId];
          const metaValid =
            entry &&
            entry.leafIndex === i &&
            entry.eventCount === ordered.length &&
            entry.eventHash === ev.eventHash;
          if (!entry || !metaValid || !verifyMerkleProof(ev.eventHash, entry.proof, recomputedRoot)) {
            merkleProofsValid = false;
            issues.push(`Merkle inclusion proof invalid, mismatched, or missing for event '${ev.eventId}'.`);
          }
        }
      } else {
        merkleProofsValid = false;
        issues.push('Bundle is missing merkle_proofs map.');
      }
    } catch (err) {
      issues.push(err instanceof Error ? `Merkle error: ${err.message}` : 'Failed to compute Merkle root.');
    }
  }

  // Validate commitment fields against recomputed facts
  const lastEventHash = ordered.length > 0 ? ordered[ordered.length - 1].eventHash : '';
  let commitmentValid = false;
  if (!b.commitment || typeof b.commitment !== 'object') {
    issues.push('Bundle is missing signed commitment object.');
  } else {
    const c = b.commitment;
    const checks = [
      [c.commitment_version === COMMITMENT_VERSION_V1, `Unsupported commitment_version '${String(c.commitment_version)}'.`],
      [c.execution_id === b.execution_id, 'Commitment execution_id does not match bundle execution_id.'],
      [c.event_count === ordered.length && b.event_count === ordered.length, 'Commitment/bundle event_count does not match events array length.'],
      [c.final_event_hash === lastEventHash && b.final_event_hash === lastEventHash, 'Commitment/bundle final_event_hash does not match last event hash.'],
      [c.key_id === b.signing_key_id, 'Commitment key_id does not match bundle signing_key_id.'],
    ] as const;
    commitmentValid = true;
    for (const [ok, msg] of checks) {
      if (!ok) {
        commitmentValid = false;
        issues.push(msg);
      }
    }
  }

  // Resolve public key (caller-trusted registry takes precedence over embedded key)
  const keyId = b.commitment?.key_id ?? b.signing_key_id ?? '';
  let keyPemToUse: string | null = null;
  let keyTrusted = false;
  let keyTrustLevel: 'trusted_registry' | 'self_embedded' | 'untrusted' = 'untrusted';

  if (options?.trustedPublicKeys) {
    const trusted = options.trustedPublicKeys[keyId];
    if (trusted) {
      keyPemToUse = trusted;
      keyTrusted = true;
      keyTrustLevel = 'trusted_registry';
    } else {
      issues.push(`Signing key_id '${keyId}' is not present in trusted public keys.`);
    }
  } else if (typeof b.public_key_pem === 'string' && b.public_key_pem.trim().length > 0) {
    keyPemToUse = b.public_key_pem;
    keyTrusted = true;
    keyTrustLevel = 'self_embedded';
    issues.push(
      'Warning: verified against the bundle\'s self-embedded public key (not pinned in a trusted registry). Reconstructed chains signed with a rogue key cannot be ruled out without trustedPublicKeys.',
    );
  } else {
    issues.push('No public signing key provided in bundle or trusted key set.');
  }

  let signatureValid = false;
  if (b.commitment && keyPemToUse && typeof b.signature === 'string') {
    const sigCheck = verifyCommitmentSignatureWithPublicKey(b.commitment, b.signature, keyPemToUse);
    signatureValid = sigCheck.valid;
    if (!sigCheck.valid && sigCheck.reason) {
      issues.push(`Ed25519 signature invalid: ${sigCheck.reason}`);
    }
  } else if (!b.signature) {
    issues.push('Bundle is missing Ed25519 signature.');
  }

  const allValid =
    chainResult.status === 'verified' &&
    merkleValid &&
    merkleProofsValid &&
    commitmentValid &&
    keyTrusted &&
    signatureValid;

  let status: VerificationStatus = 'verified';
  if (!allValid) {
    if (chainResult.status === 'empty') status = 'empty';
    else if (chainResult.status === 'unsupported_version') status = 'unsupported_version';
    else if (
      chainResult.status === 'tampered' ||
      !merkleValid ||
      !merkleProofsValid ||
      !signatureValid ||
      !commitmentValid
    ) {
      status = 'tampered';
    } else {
      status = 'invalid';
    }
  }

  return {
    status,
    verified: allValid,
    executionId: b.execution_id,
    eventCount: ordered.length,
    chainStatus: chainResult.status,
    merkleValid,
    merkleProofsValid,
    commitmentValid,
    signatureValid,
    keyTrusted,
    keyTrustLevel,
    issues,
    summary: allValid
      ? keyTrustLevel === 'trusted_registry'
        ? 'Offline proof bundle verified: event chain, Merkle root, inclusion proofs, commitment, and Ed25519 signature match a trusted public key.'
        : 'Offline proof bundle internally valid (self-embedded key only — pin trustedPublicKeys to prove origin authenticity).'
      : `Offline proof bundle verification failed (${status}): ${issues[0] ?? 'Unknown error.'}`,
  };
}
