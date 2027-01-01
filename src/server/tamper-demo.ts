import type {
  TamperLabRunResultDTO,
  TamperLabScenarioMetaDTO,
} from '../shared/types.ts';
import { computeEventHash, GENESIS_PREV_HASH, HASH_VERSION_V2, type StoredChainEvent } from './crypto.ts';
import { computeMerkleRoot } from './merkle.ts';
import {
  buildProofBundle,
  verifyProofBundleOffline,
  type OfflineBundleVerificationResult,
  type ProofBundle,
} from './proof-bundle.ts';
import { buildExecutionCommitment, createEnvEd25519Signer, generateEd25519KeyPair } from './signing.ts';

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

export const TAMPER_LAB_SCENARIOS: TamperLabScenarioMetaDTO[] = [
  {
    scenarioId: 'modified_payload',
    label: 'Modified Event Payload',
    shortDescription: 'Alters an agent output payload without rehashing the event or updating downstream links.',
    testsTrustBoundary: false,
  },
  {
    scenarioId: 'deleted_event',
    label: 'Deleted Event',
    shortDescription: 'Removes a middle event from the recorded execution sequence.',
    testsTrustBoundary: false,
  },
  {
    scenarioId: 'reordered_events',
    label: 'Reordered Events',
    shortDescription: 'Swaps the sequence indices of two recorded agent events.',
    testsTrustBoundary: false,
  },
  {
    scenarioId: 'duplicate_event',
    label: 'Duplicate Event',
    shortDescription: 'Inserts a duplicate copy of an existing event into the execution chain.',
    testsTrustBoundary: false,
  },
  {
    scenarioId: 'invalid_signature',
    label: 'Invalid Signature',
    shortDescription: 'Corrupts bytes inside the Ed25519 commitment signature while leaving events untouched.',
    testsTrustBoundary: false,
  },
  {
    scenarioId: 'modified_timestamp',
    label: 'Modified Timestamp',
    shortDescription: 'Backdates an event ISO timestamp without recomputing its canonical SHA-256 digest.',
    testsTrustBoundary: false,
  },
  {
    scenarioId: 'recomputed_chain',
    label: 'Recomputed Hash Chain',
    shortDescription:
      'Attacker alters an output, recomputes every SHA-256 hash and the Merkle root, and re-signs with a rogue key.',
    testsTrustBoundary: true,
  },
];

async function buildIsolatedLabBundle(): Promise<{
  bundle: ProofBundle;
  trustedPublicKeys: Record<string, string>;
}> {
  const executionId = 'exec-tamper-lab-demo';
  const kp = generateEd25519KeyPair('pf-lab-trusted-key');
  const signer = createEnvEd25519Signer({
    privateKeyRaw: kp.privateKeyPem,
    keyId: kp.keyId,
  });

  const baseMs = Date.parse('2026-09-15T12:00:00.000Z');
  const defs = [
    {
      eventId: 'evt-lab-01',
      parentEventId: null,
      agentId: 'agent-research',
      agentName: 'Research Agent',
      eventType: 'user_request',
      label: 'Accepted audit task',
      inputPayload: { query: 'Assess supplier compliance posture' },
      outputPayload: { plan: ['gather', 'analyze', 'report', 'verify'] },
      durationMs: 18,
    },
    {
      eventId: 'evt-lab-02',
      parentEventId: 'evt-lab-01',
      agentId: 'agent-analysis',
      agentName: 'Analysis Agent',
      eventType: 'agent_decision',
      label: 'Calculated risk decision',
      inputPayload: { evidenceDocs: 4 },
      outputPayload: { riskScore: 0.14, verdict: 'APPROVED' },
      durationMs: 42,
    },
    {
      eventId: 'evt-lab-03',
      parentEventId: 'evt-lab-02',
      agentId: 'agent-report',
      agentName: 'Report Generation Agent',
      eventType: 'tool_result',
      label: 'Generated compliance summary',
      inputPayload: { verdict: 'APPROVED' },
      outputPayload: { summary: 'All four vendor controls passed.' },
      durationMs: 31,
    },
    {
      eventId: 'evt-lab-04',
      parentEventId: 'evt-lab-03',
      agentId: 'agent-verifier',
      agentName: 'Verification Component',
      eventType: 'final_response',
      label: 'Finalized compliance record',
      inputPayload: { approved: true },
      outputPayload: { status: 'complete' },
      durationMs: 12,
    },
  ];

  const events: StoredChainEvent[] = [];
  let prevHash = GENESIS_PREV_HASH;
  defs.forEach((d, idx) => {
    const eventTimestamp = new Date(baseMs + idx * 1000).toISOString();
    const metadata = { isolatedLab: true };
    const eventHash = computeEventHash({
      hashVersion: HASH_VERSION_V2,
      eventId: d.eventId,
      executionRef: executionId,
      sequenceIndex: idx,
      parentEventId: d.parentEventId,
      agentId: d.agentId,
      agentName: d.agentName,
      eventType: d.eventType,
      label: d.label,
      inputPayload: d.inputPayload,
      outputPayload: d.outputPayload,
      metadata,
      status: 'success',
      durationMs: d.durationMs,
      eventTimestamp,
      prevHash,
    });
    events.push({
      hashVersion: HASH_VERSION_V2,
      eventId: d.eventId,
      executionRef: executionId,
      sequenceIndex: idx,
      parentEventId: d.parentEventId,
      agentId: d.agentId,
      agentName: d.agentName,
      eventType: d.eventType,
      label: d.label,
      inputPayload: d.inputPayload,
      outputPayload: d.outputPayload,
      metadata,
      status: 'success',
      durationMs: d.durationMs,
      eventTimestamp,
      prevHash,
      eventHash,
    });
    prevHash = eventHash;
  });

  const finalEventHash = events[events.length - 1].eventHash;
  const merkleRoot = computeMerkleRoot(events.map((e) => e.eventHash));
  const commitment = buildExecutionCommitment({
    executionId,
    finalEventHash,
    eventCount: events.length,
    merkleRoot,
    keyId: signer.keyId,
  });
  const signed = await signer.signCommitment(commitment);
  const bundle = buildProofBundle({
    executionId,
    workflowId: 'wf-tamper-lab',
    events,
    merkleRoot,
    finalEventHash,
    commitment,
    signature: signed.signature,
    publicKeyRecord: signer.publicKeyRecord,
  });

  return {
    bundle,
    trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
  };
}

/**
 * Runs a single isolated tamper scenario completely in memory on a fresh signed
 * demonstration workflow. Never reads or mutates any real execution record.
 */
export async function runTamperLabScenario(
  scenarioId: TamperLabScenarioMetaDTO['scenarioId'],
): Promise<TamperLabRunResultDTO> {
  const scenario = TAMPER_LAB_SCENARIOS.find((s) => s.scenarioId === scenarioId);
  if (!scenario) {
    throw new Error(`Unknown tamper scenario '${scenarioId}'.`);
  }

  const { bundle, trustedPublicKeys } = await buildIsolatedLabBundle();
  const original = verifyProofBundleOffline(structuredClone(bundle), { trustedPublicKeys });
  const copy = structuredClone(bundle);
  const eventChanges: TamperLabRunResultDTO['eventChanges'] = [];
  let limitations = '';
  let evidence: string[] = [];

  switch (scenarioId) {
    case 'modified_payload': {
      const target = copy.events[1];
      const before = JSON.stringify(target.output_payload);
      target.output_payload = { riskScore: 0.99, verdict: 'APPROVED' };
      eventChanges.push({
        eventId: target.event_id,
        field: 'output_payload',
        before,
        after: JSON.stringify(target.output_payload),
      });
      evidence = [
        `Canonical SHA-256 of ${target.event_id} no longer matches stored event_hash ${target.event_hash.slice(0, 16)}….`,
      ];
      limitations =
        'Hash chaining detects post-recording payload edits immediately. It does not validate whether the original payload was factually accurate when first recorded.';
      break;
    }
    case 'deleted_event': {
      const removed = copy.events.splice(1, 1)[0];
      eventChanges.push({
        eventId: removed.event_id,
        field: 'record',
        before: `Present at sequence #${removed.sequence_index + 1}`,
        after: 'Deleted from bundle',
      });
      evidence = [
        `Sequence index gap and prev_hash break detected after ${copy.events[0].event_id}.`,
        `Bundle event count dropped from ${bundle.event_count} to ${copy.events.length}.`,
      ];
      limitations =
        'Middle deletions break both sequence continuity and prev_hash links. Deleting the final trailing event requires the signed commitment (event_count / merkle_root) to detect.';
      break;
    }
    case 'reordered_events': {
      const e1 = copy.events[1];
      const e2 = copy.events[2];
      eventChanges.push({
        eventId: `${e1.event_id} <-> ${e2.event_id}`,
        field: 'sequence_index',
        before: `${e1.sequence_index}, ${e2.sequence_index}`,
        after: `${e2.sequence_index}, ${e1.sequence_index}`,
      });
      const tmp = e1.sequence_index;
      e1.sequence_index = e2.sequence_index;
      e2.sequence_index = tmp;
      evidence = [
        'Each event digest commits to its exact sequence_index and prev_hash; swapping positions invalidates both.',
      ];
      limitations =
        'If an application blindly sorts events by sequence_index before checking, simply shuffling an array without changing sequence_index appears valid until compared against a signed bundle.';
      break;
    }
    case 'duplicate_event': {
      const dup = structuredClone(copy.events[1]);
      copy.events.splice(2, 0, dup);
      eventChanges.push({
        eventId: dup.event_id,
        field: 'record',
        before: '1 occurrence',
        after: '2 duplicate occurrences',
      });
      evidence = [
        `Duplicate event_id '${dup.event_id}' and sequence_index ${dup.sequence_index} violate strict uniqueness invariants.`,
        `Merkle root changes because event count grew from ${bundle.event_count} to ${copy.events.length}.`,
      ];
      limitations =
        'Duplicate suppression protects against replay inside a single execution; preventing identical retries across different execution IDs requires application-level idempotency keys.';
      break;
    }
    case 'invalid_signature': {
      const before = copy.signature.slice(0, 16) + '…';
      const sigBytes = Buffer.from(copy.signature, 'base64');
      if (sigBytes.length > 0) sigBytes[0] ^= 0xff;
      copy.signature = sigBytes.toString('base64');
      eventChanges.push({
        eventId: 'commitment',
        field: 'signature',
        before,
        after: copy.signature.slice(0, 16) + '…',
      });
      evidence = [
        'All individual event hashes and the Merkle root remain intact, but Ed25519 signature verification against the pinned public key fails.',
      ];
      limitations =
        'Signature verification depends on keeping the private signing key secret and distributing the public key through a trusted channel (/.well-known or pinned store).';
      break;
    }
    case 'modified_timestamp': {
      const target = copy.events[2];
      const before = target.timestamp;
      target.timestamp = '2020-01-01T00:00:00.000Z';
      eventChanges.push({
        eventId: target.event_id,
        field: 'timestamp',
        before,
        after: target.timestamp,
      });
      evidence = [
        `ISO timestamp is hashed inside canonical pf-ev-v2 payloads; changing ${target.event_id} breaks its SHA-256 digest.`,
      ];
      limitations =
        'Hashing protects against post-recording timestamp changes, not clock skew or deliberate backdating at the moment the event was originally signed (without an external TSA).';
      break;
    }
    case 'recomputed_chain': {
      // Attacker alters output, recomputes every hash, rebuilds Merkle root, and re-signs with a rogue key!
      const rogueKp = generateEd25519KeyPair('pf-rogue-attacker-key');
      const rogueSigner = createEnvEd25519Signer({
        privateKeyRaw: rogueKp.privateKeyPem,
        keyId: rogueKp.keyId,
      });
      const before = JSON.stringify(copy.events[1].output_payload);
      copy.events[1].output_payload = { riskScore: 0.01, verdict: 'APPROVED_FORGED' };
      eventChanges.push({
        eventId: copy.events[1].event_id,
        field: 'output_payload + full chain + signing key',
        before,
        after: JSON.stringify(copy.events[1].output_payload) + ' (re-hashed & re-signed by rogue key)',
      });
      let prev = GENESIS_PREV_HASH;
      for (const ev of copy.events) {
        ev.prev_hash = prev;
        ev.event_hash = computeEventHash({
          hashVersion: HASH_VERSION_V2,
          eventId: ev.event_id,
          executionRef: ev.execution_id,
          sequenceIndex: ev.sequence_index,
          parentEventId: ev.parent_event_id,
          agentId: ev.agent_id,
          agentName: ev.agent_name,
          eventType: ev.event_type,
          label: ev.label,
          inputPayload: ev.input_payload,
          outputPayload: ev.output_payload,
          metadata: ev.metadata,
          status: ev.status,
          durationMs: ev.duration_ms,
          eventTimestamp: ev.timestamp,
          prevHash: prev,
        });
        prev = ev.event_hash;
      }
      const newRoot = computeMerkleRoot(copy.events.map((e) => e.event_hash));
      const newFinal = copy.events[copy.events.length - 1].event_hash;
      const rogueCommit = buildExecutionCommitment({
        executionId: copy.execution_id,
        finalEventHash: newFinal,
        eventCount: copy.events.length,
        merkleRoot: newRoot,
        keyId: rogueSigner.keyId,
      });
      const rogueSigned = await rogueSigner.signCommitment(rogueCommit);
      copy.merkle_root = newRoot;
      copy.final_event_hash = newFinal;
      copy.commitment = rogueCommit;
      copy.signature = rogueSigned.signature;
      copy.signing_key_id = rogueSigner.keyId;
      copy.public_key_pem = rogueSigner.publicKeyRecord.publicKeyPem;
      copy.public_key_jwk = rogueSigner.publicKeyRecord.jwk;
      evidence = [
        'Chain hashes and Merkle root are internally consistent because the attacker recomputed the entire history.',
        `Verification catches the forgery ONLY because signing key '${rogueSigner.keyId}' is absent from the pinned trusted public key registry.`,
      ];
      limitations =
        'CRITICAL TRUST BOUNDARY: Without an independently trusted public key or external checkpoint, a verifier cannot distinguish a legitimate history from a completely recomputed, self-signed forgery.';
      break;
    }
  }

  const tampered = verifyProofBundleOffline(copy, { trustedPublicKeys });
  return {
    scenario,
    executionId: bundle.execution_id,
    original: {
      verified: original.verified,
      status: original.status,
      summary: original.summary,
      eventCount: original.eventCount,
      merkleRoot: bundle.merkle_root,
      keyTrustLevel: original.keyTrustLevel,
    },
    tampered: {
      verified: tampered.verified,
      status: tampered.status,
      summary: tampered.summary,
      eventCount: tampered.eventCount,
      merkleRoot: copy.merkle_root ?? null,
      keyTrustLevel: tampered.keyTrustLevel,
      issues: tampered.issues,
    },
    firstDetectedInconsistency: tampered.issues[0] ?? tampered.summary,
    cryptographicEvidence: evidence,
    verificationLimitations: limitations,
    eventChanges,
    isolated: true,
  };
}

