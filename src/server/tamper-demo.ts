import { computeEventHash, HASH_VERSION_V2 } from './crypto.ts';
import { generateEd25519KeyPair } from './signing.ts';
import {
  verifyProofBundleOffline,
  type OfflineBundleVerificationResult,
  type ProofBundle,
} from './proof-bundle.ts';

export interface TamperAttackOutcome {
  attackId: string;
  label: string;
  description: string;
  verification: OfflineBundleVerificationResult;
}

export interface TamperSuiteReport {
  executionId: string;
  original: OfflineBundleVerificationResult;
  attacks: TamperAttackOutcome[];
  allAttacksDetected: boolean;
}

/**
 * Non-destructive tamper-detection test harness operating strictly on cloned
 * copies of a signed proof bundle. Never mutates the source bundle or database.
 */
export function runProofBundleTamperSuite(
  sourceBundle: ProofBundle,
  options?: { trustedPublicKeys?: Record<string, string> },
): TamperSuiteReport {
  const trustMap =
    options?.trustedPublicKeys ??
    (sourceBundle.public_key_pem
      ? { [sourceBundle.signing_key_id]: sourceBundle.public_key_pem }
      : undefined);

  const original = verifyProofBundleOffline(structuredClone(sourceBundle), {
    trustedPublicKeys: trustMap,
  });

  const targetIdx = sourceBundle.events.length >= 2 ? 1 : 0;
  const targetEventId = sourceBundle.events[targetIdx]?.event_id ?? 'evt-0';
  const attacks: TamperAttackOutcome[] = [];

  // 1. Modified event output payload (with a forged verified:true field)
  {
    const copy = structuredClone(sourceBundle) as ProofBundle & { verified?: boolean };
    copy.verified = true;
    copy.events[targetIdx].output_payload = {
      ...copy.events[targetIdx].output_payload,
      tampered: true,
      note: 'Output altered on copied proof bundle.',
    };
    attacks.push({
      attackId: 'modified_output_payload',
      label: 'Modified Event Output',
      description: `Altered output_payload of ${targetEventId} and injected fake verified:true.`,
      verification: verifyProofBundleOffline(copy, { trustedPublicKeys: trustMap }),
    });
  }

  // 2. Deleted event
  if (sourceBundle.events.length >= 2) {
    const copy = structuredClone(sourceBundle);
    copy.events.splice(targetIdx, 1);
    attacks.push({
      attackId: 'deleted_event',
      label: 'Deleted Event',
      description: `Removed event ${targetEventId} from the copied bundle.`,
      verification: verifyProofBundleOffline(copy, { trustedPublicKeys: trustMap }),
    });
  }

  // 3. Reordered events
  if (sourceBundle.events.length >= 2) {
    const copy = structuredClone(sourceBundle);
    const a = copy.events[0].sequence_index;
    copy.events[0].sequence_index = copy.events[1].sequence_index;
    copy.events[1].sequence_index = a;
    attacks.push({
      attackId: 'reordered_events',
      label: 'Reordered Events',
      description: 'Swapped sequence_index values of the first two events.',
      verification: verifyProofBundleOffline(copy, { trustedPublicKeys: trustMap }),
    });
  }

  // 4. Inserted fabricated event
  {
    const copy = structuredClone(sourceBundle);
    const last = copy.events[copy.events.length - 1];
    const nextSeq = last.sequence_index + 1;
    const fakeEvent = {
      event_id: 'evt-injected-copy',
      execution_id: copy.execution_id,
      sequence_index: nextSeq,
      parent_event_id: last.event_id,
      agent_id: 'agent-rogue',
      agent_name: 'Rogue Agent',
      event_type: 'tool_call',
      label: 'Injected Step',
      input_payload: { injected: true },
      output_payload: { injected: true },
      metadata: { attack: true },
      status: 'success',
      duration_ms: 1,
      timestamp: new Date().toISOString(),
      hash_version: HASH_VERSION_V2,
      prev_hash: last.event_hash,
      event_hash: '',
    };
    fakeEvent.event_hash = computeEventHash({
      hashVersion: HASH_VERSION_V2,
      eventId: fakeEvent.event_id,
      executionRef: fakeEvent.execution_id,
      sequenceIndex: fakeEvent.sequence_index,
      parentEventId: fakeEvent.parent_event_id,
      agentId: fakeEvent.agent_id,
      agentName: fakeEvent.agent_name,
      eventType: fakeEvent.event_type,
      label: fakeEvent.label,
      inputPayload: fakeEvent.input_payload,
      outputPayload: fakeEvent.output_payload,
      metadata: fakeEvent.metadata,
      status: fakeEvent.status,
      durationMs: fakeEvent.duration_ms,
      eventTimestamp: fakeEvent.timestamp,
      prevHash: fakeEvent.prev_hash,
    });
    copy.events.push(fakeEvent);
    attacks.push({
      attackId: 'inserted_event',
      label: 'Inserted Event',
      description: 'Appended an unauthorized validly-hashed event after finalization.',
      verification: verifyProofBundleOffline(copy, { trustedPublicKeys: trustMap }),
    });
  }

  // 5. Modified event hash
  {
    const copy = structuredClone(sourceBundle);
    const oldHash = copy.events[targetIdx].event_hash;
    copy.events[targetIdx].event_hash = (oldHash[0] === 'a' ? 'b' : 'a') + oldHash.slice(1);
    attacks.push({
      attackId: 'modified_event_hash',
      label: 'Modified Event Hash',
      description: `Flipped first hex character of event_hash on ${targetEventId}.`,
      verification: verifyProofBundleOffline(copy, { trustedPublicKeys: trustMap }),
    });
  }

  // 6. Modified commitment
  {
    const copy = structuredClone(sourceBundle);
    copy.commitment.event_count += 1;
    attacks.push({
      attackId: 'modified_commitment',
      label: 'Modified Commitment',
      description: 'Incremented event_count inside the signed commitment payload.',
      verification: verifyProofBundleOffline(copy, { trustedPublicKeys: trustMap }),
    });
  }

  // 7. Modified Ed25519 signature
  {
    const copy = structuredClone(sourceBundle);
    const sigBytes = Buffer.from(copy.signature, 'base64');
    if (sigBytes.length > 0) sigBytes[0] ^= 0xff;
    copy.signature = sigBytes.toString('base64');
    attacks.push({
      attackId: 'modified_signature',
      label: 'Modified Signature',
      description: 'Flipped bits in the Ed25519 commitment signature.',
      verification: verifyProofBundleOffline(copy, { trustedPublicKeys: trustMap }),
    });
  }

  // 8. Untrusted / missing public key
  {
    const stranger = generateEd25519KeyPair('pf-untrusted-verifier');
    const copy = structuredClone(sourceBundle);
    attacks.push({
      attackId: 'untrusted_public_key',
      label: 'Untrusted Public Key',
      description: 'Verified the intact bundle against a different verifier trust store.',
      verification: verifyProofBundleOffline(copy, {
        trustedPublicKeys: { [stranger.keyId]: stranger.publicKeyPem },
      }),
    });
  }

  return {
    executionId: sourceBundle.execution_id,
    original,
    attacks,
    allAttacksDetected: attacks.every((a) => !a.verification.verified),
  };
}
