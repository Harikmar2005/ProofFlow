import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeEventHash,
  GENESIS_PREV_HASH,
  HASH_VERSION_V2,
  type StoredChainEvent,
} from '../src/server/crypto.ts';
import { computeMerkleRoot } from '../src/server/merkle.ts';
import { buildProofBundle } from '../src/server/proof-bundle.ts';
import {
  buildExecutionCommitment,
  createEnvEd25519Signer,
  generateEd25519KeyPair,
} from '../src/server/signing.ts';
import { runProofBundleTamperSuite } from '../src/server/tamper-demo.ts';

function buildSyntheticFiveAgentEvents(executionId: string): StoredChainEvent[] {
  const baseTime = Date.parse('2026-06-01T10:00:00.000Z');
  const definitions = [
    {
      eventId: 'evt-demo-01',
      parentEventId: null,
      agentId: 'agent-planner',
      agentName: 'Planner Agent',
      eventType: 'user_request',
      label: 'Received user objective',
      inputPayload: { prompt: 'Summarize cryptographic provenance checks for ProofFlow.' },
      outputPayload: { plan: ['research', 'analyze', 'review', 'respond'] },
      status: 'success',
      durationMs: 12,
    },
    {
      eventId: 'evt-demo-02',
      parentEventId: 'evt-demo-01',
      agentId: 'agent-research',
      agentName: 'Research Agent',
      eventType: 'tool_result',
      label: 'Knowledge corpus lookup',
      inputPayload: { query: 'RFC 8785 Merkle Ed25519' },
      outputPayload: { documents: ['doc-jcs', 'doc-merkle', 'doc-ed25519'] },
      status: 'success',
      durationMs: 38,
    },
    {
      eventId: 'evt-demo-03',
      parentEventId: 'evt-demo-02',
      agentId: 'agent-analysis',
      agentName: 'Analysis Agent',
      eventType: 'agent_decision',
      label: 'Scored verification properties',
      inputPayload: { evidenceCount: 3 },
      outputPayload: { score: 0.96, findings: ['deterministic', 'tamper-evident', 'offline'] },
      status: 'success',
      durationMs: 24,
    },
    {
      eventId: 'evt-demo-04',
      parentEventId: 'evt-demo-03',
      agentId: 'agent-reviewer',
      agentName: 'Reviewer Agent',
      eventType: 'verification_check',
      label: 'Policy and secret-redaction check',
      inputPayload: { redactionCount: 0 },
      outputPayload: { approved: true },
      status: 'success',
      durationMs: 15,
    },
    {
      eventId: 'evt-demo-05',
      parentEventId: 'evt-demo-04',
      agentId: 'agent-final-response',
      agentName: 'Final Response Agent',
      eventType: 'final_response',
      label: 'Synthesized final response',
      inputPayload: { approved: true },
      outputPayload: {
        response: 'ProofFlow binds canonical event hashes, Merkle roots, and Ed25519 commitments.',
      },
      status: 'success',
      durationMs: 19,
    },
  ];

  const events: StoredChainEvent[] = [];
  let prevHash = GENESIS_PREV_HASH;

  definitions.forEach((def, idx) => {
    const eventTimestamp = new Date(baseTime + idx * 1000).toISOString();
    const metadata = { demo: true, provider: 'synthetic-cli' };
    const eventHash = computeEventHash({
      hashVersion: HASH_VERSION_V2,
      eventId: def.eventId,
      executionRef: executionId,
      sequenceIndex: idx,
      parentEventId: def.parentEventId,
      agentId: def.agentId,
      agentName: def.agentName,
      eventType: def.eventType,
      label: def.label,
      inputPayload: def.inputPayload,
      outputPayload: def.outputPayload,
      metadata,
      status: def.status,
      durationMs: def.durationMs,
      eventTimestamp,
      prevHash,
    });
    events.push({
      eventId: def.eventId,
      executionRef: executionId,
      sequenceIndex: idx,
      parentEventId: def.parentEventId,
      agentId: def.agentId,
      agentName: def.agentName,
      eventType: def.eventType,
      label: def.label,
      inputPayload: def.inputPayload,
      outputPayload: def.outputPayload,
      metadata,
      status: def.status,
      durationMs: def.durationMs,
      eventTimestamp,
      hashVersion: HASH_VERSION_V2,
      prevHash,
      eventHash,
    });
    prevHash = eventHash;
  });

  return events;
}

async function main() {
  const executionId = 'exec-cli-tamper-demo';
  const keyPair = generateEd25519KeyPair('pf-ephemeral-demo');
  const signer = createEnvEd25519Signer({
    privateKeyRaw: keyPair.privateKeyPem,
    keyId: keyPair.keyId,
  });

  const events = buildSyntheticFiveAgentEvents(executionId);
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
    workflowId: 'wf-cli-demo',
    events,
    merkleRoot,
    finalEventHash,
    commitment,
    signature: signed.signature,
    publicKeyRecord: signer.publicKeyRecord,
  });

  const report = runProofBundleTamperSuite(bundle);

  console.log('ProofFlow Non-Destructive Tamper Detection Demo');
  console.log('================================================');
  console.log(`Execution ID : ${report.executionId}`);
  console.log(`Events       : ${bundle.event_count} (pf-ev-v2, RFC 8785 JCS)`);
  console.log(`Merkle Root  : ${bundle.merkle_root}`);
  console.log(`Signing Key  : ${signer.keyId} (ephemeral in-memory key)`);
  console.log('');
  console.log(
    `[ORIGINAL]             ${report.original.verified ? 'VERIFIED' : report.original.status.toUpperCase()} — ${report.original.summary}`,
  );
  for (const atk of report.attacks) {
    const tag = atk.verification.verified ? 'BYPASSED' : atk.verification.status.toUpperCase();
    const issue = atk.verification.issues[0] ?? atk.verification.summary;
    console.log(`[${atk.attackId.padEnd(21)}] ${tag.padEnd(10)} — ${issue}`);
  }
  console.log('');

  // Cross-verify the unmodified bundle via Python offline verifier CLI (stdlib only)
  const tmpFile = path.join(os.tmpdir(), `proofflow-demo-${Date.now()}.json`);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(bundle, null, 2), 'utf8');
    const pyOut = execFileSync(
      'python3',
      ['-m', 'proofflow.verify', tmpFile, '--skip-signature'],
      {
        cwd: path.resolve(process.cwd(), 'python-sdk'),
        encoding: 'utf8',
      },
    );
    const pyJson = JSON.parse(pyOut) as { status?: string; verified?: boolean; merkle_valid?: boolean };
    console.log(
      `[PYTHON OFFLINE CLI]   status=${pyJson.status} merkle_valid=${pyJson.merkle_valid} (skipped signature; proofflow.verify includes pure-Python RFC 8032 Ed25519 verification)`,
    );
  } catch (err) {
    console.log(
      `[PYTHON OFFLINE CLI]   skipped (${err instanceof Error ? err.message : String(err)})`,
    );
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }

  if (!report.original.verified || !report.allAttacksDetected) {
    console.error('\nERROR: Expected original bundle VERIFIED and all 8 attacks rejected.');
    process.exitCode = 1;
  } else {
    console.log(`\nPASS: Original verified and all ${report.attacks.length}/8 tampered clones rejected.`);
  }
}

void main();
