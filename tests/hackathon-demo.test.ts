import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {
  buildHackathonDemoExecution,
  generateDemoExecutionId,
  getDemoPublicKeyForKeyId,
  HACKATHON_DEMO_AGENTS,
  HACKATHON_DEMO_EXECUTION_PREFIX,
  HACKATHON_DEMO_WORKFLOW_ID,
  simulateIsolatedDemoTamper,
} from '../src/server/hackathon-demo.ts';
import { createInnovationRouter } from '../src/server/innovation-routes.ts';
import { verifyExecutionChain } from '../src/server/crypto.ts';
import { createEnvEd25519Signer, createSigningKeyRegistry, generateEd25519KeyPair } from '../src/server/signing.ts';
import { buildProofPassport, verifyProofPassport } from '../src/server/proof-passport.ts';
import { computeTrustScore } from '../src/server/trust-score.ts';
import { db } from '../src/db/index.ts';
import { executions } from '../src/db/schema.ts';
import { eq } from 'drizzle-orm';

const registeredNames = new Set(HACKATHON_DEMO_AGENTS.map((a) => a.name));

test('hackathon demo execution builds valid hash chain, Merkle root, and Ed25519 signature without exposing private key', async () => {
  const keyPair = generateEd25519KeyPair('pf-test-demo-key');
  const signer = createEnvEd25519Signer({
    privateKeyRaw: keyPair.privateKeyPem,
    keyId: keyPair.keyId,
  });
  const registry = createSigningKeyRegistry({ activeSigner: signer });
  const executionId = generateDemoExecutionId();

  assert.ok(executionId.startsWith(HACKATHON_DEMO_EXECUTION_PREFIX));

  const trace = await buildHackathonDemoExecution(
    executionId,
    registry,
    'Audit enterprise AI vendor review controls',
  );

  assert.equal(trace.workflowId, HACKATHON_DEMO_WORKFLOW_ID);
  assert.equal(trace.events.length, 7);
  assert.equal(trace.verification.status, 'verified');
  assert.equal(trace.verification.validEventsCount, 7);
  assert.equal(trace.signatureValid, true);
  assert.equal(trace.signingKeyTrust, 'trusted_registry');
  assert.equal(trace.irysIntegration.mode, 'local_adapter');
  assert.equal(trace.irysIntegration.liveIrysNetworkConnected, false);

  // Confirm historical sequence ordering (Time Machine reconstruction invariant)
  for (let i = 0; i < trace.events.length; i += 1) {
    assert.equal(trace.events[i].sequenceIndex, i);
    if (i > 0) {
      assert.equal(trace.events[i].prevHash, trace.events[i - 1].eventHash);
      assert.equal(trace.events[i].parentEventId, trace.events[i - 1].eventId);
    }
  }

  // Ensure private key never leaks in serialized trace output
  const serialized = JSON.stringify(trace);
  assert.equal(serialized.includes('BEGIN PRIVATE KEY'), false);
  assert.equal(serialized.includes(keyPair.privateKeyPem), false);
});

test('hackathon demo falls back cleanly to ephemeral Ed25519 key when env signing key is absent', async () => {
  const emptyRegistry = createSigningKeyRegistry({ activeSigner: null, env: {} });
  const executionId = generateDemoExecutionId();
  const trace = await buildHackathonDemoExecution(executionId, emptyRegistry);

  assert.equal(trace.verification.status, 'verified');
  assert.equal(trace.signatureValid, true);
  assert.equal(trace.signingKeyTrust, 'ephemeral_demo_key');

  const keyInfo = getDemoPublicKeyForKeyId(trace.signingKeyId, emptyRegistry);
  assert.equal(keyInfo.keyTrust, 'ephemeral_demo_key');
  assert.ok(keyInfo.publicKeyPem?.includes('BEGIN PUBLIC KEY'));
});

test('isolated tamper simulation catches modifications on all fields and never mutates original events', async () => {
  const registry = createSigningKeyRegistry({ activeSigner: null, env: {} });
  const executionId = generateDemoExecutionId();
  const trace = await buildHackathonDemoExecution(executionId, registry);
  const originalSnapshot = structuredClone(trace.events);

  for (const field of ['risk_level', 'executive_summary', 'confidence'] as const) {
    const result = simulateIsolatedDemoTamper({
      executionId,
      workflowId: trace.workflowId,
      workflowName: trace.workflowName,
      executionStatus: 'success',
      durationMs: trace.durationMs,
      originalEvents: trace.events,
      field,
      committedMerkleRoot: trace.merkleRoot,
      committedFinalEventHash: trace.finalEventHash,
      committedSignature: trace.commitmentSignature,
      committedKeyId: trace.signingKeyId,
      committedAt: trace.commitment.committed_at,
      publicKeyPem: trace.publicKeyPem,
      registeredAgentNames: registeredNames,
    });

    assert.equal(result.isolatedCloneOnly, true);
    assert.equal(result.originalDatabaseModified, false);
    assert.equal(result.originalVerification.status, 'verified');
    assert.notEqual(result.tamperedVerification.status, 'verified');
    assert.notEqual(result.originalHash, result.recomputedHash);
    assert.notEqual(
      result.signatureVerification.originalMerkleRoot,
      result.signatureVerification.recomputedMerkleRoot,
    );
    assert.equal(result.signatureVerification.valid, false);
    assert.ok(result.downstreamEventIds.length >= 1);
    assert.ok(
      result.incidents.some((inc) => inc.category === 'cryptographic'),
      `Expected a confirmed cryptographic incident for field ${field}`,
    );
    assert.ok(result.plainEnglishSummary.length > 20);
  }

  // Original events array must remain byte-for-byte identical
  assert.deepEqual(trace.events, originalSnapshot);
  assert.equal(verifyExecutionChain(executionId, trace.events).status, 'verified');
});

test('Proof Passport export and independent verification pass on original and fail on tampered passport', async () => {
  const keyPair = generateEd25519KeyPair('pf-passport-test-key');
  const signer = createEnvEd25519Signer({
    privateKeyRaw: keyPair.privateKeyPem,
    keyId: keyPair.keyId,
  });
  const registry = createSigningKeyRegistry({ activeSigner: signer });
  const executionId = generateDemoExecutionId();
  const trace = await buildHackathonDemoExecution(executionId, registry);

  const trustScore = computeTrustScore({
    executionId,
    workflowId: trace.workflowId,
    executionStatus: 'success',
    chainVerification: trace.verification,
    events: trace.events,
    finalizedAt: new Date(trace.endedAt),
    signingKeyId: trace.signingKeyId,
    signatureVerification: {
      checked: true,
      valid: true,
      keyTrustLevel: 'trusted_registry',
    },
    registeredAgentNames: registeredNames,
  });

  const passport = buildProofPassport({
    executionId,
    workflowId: trace.workflowId,
    workflowName: trace.workflowName,
    executionStatus: 'success',
    startedAt: trace.startedAt,
    endedAt: trace.endedAt,
    durationMs: trace.durationMs,
    events: trace.events,
    registeredAgentNames: registeredNames,
    merkleRoot: trace.merkleRoot,
    finalEventHash: trace.finalEventHash,
    commitmentVersion: trace.commitment.commitment_version,
    commitmentSignature: trace.commitmentSignature,
    signingKeyId: trace.signingKeyId,
    committedAt: trace.commitment.committed_at,
    publicKeyPem: trace.publicKeyPem,
    trustScore,
    recentIntegrityCheck: {
      checkId: 'chk-test-001',
      checkedAt: new Date().toISOString(),
      terminalHash: trace.finalEventHash,
    },
  });

  assert.equal(JSON.stringify(passport).includes('BEGIN PRIVATE KEY'), false);

  const validCheck = verifyProofPassport(passport, {
    trustedPublicKeys: { [keyPair.keyId]: keyPair.publicKeyPem },
    knownCheckpoint: {
      eventCount: trace.events.length,
      merkleRoot: trace.merkleRoot,
      finalEventHash: trace.finalEventHash,
    },
  });
  assert.equal(validCheck.status, 'verified');
  assert.equal(validCheck.internallyConsistent, true);
  assert.equal(validCheck.matchesTrustedCheckpoint, true);

  // Tamper with exported passport copy
  const tamperedPassport = structuredClone(passport);
  tamperedPassport.events[3].sanitizedOutput = {
    ...tamperedPassport.events[3].sanitizedOutput,
    risk_level: 'LOW',
  };
  const tamperedCheck = verifyProofPassport(tamperedPassport, {
    trustedPublicKeys: { [keyPair.keyId]: keyPair.publicKeyPem },
    knownCheckpoint: {
      eventCount: trace.events.length,
      merkleRoot: trace.merkleRoot,
      finalEventHash: trace.finalEventHash,
    },
  });
  assert.notEqual(tamperedCheck.status, 'verified');
  assert.equal(tamperedCheck.internallyConsistent, false);
});

test('hackathon demo HTTP lifecycle: start -> state -> tamper -> verify-passport -> report -> reset', async () => {
  const keyPair = generateEd25519KeyPair('pf-http-demo-key');
  const signer = createEnvEd25519Signer({
    privateKeyRaw: keyPair.privateKeyPem,
    keyId: keyPair.keyId,
  });
  const registry = createSigningKeyRegistry({ activeSigner: signer });

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1',
    createInnovationRouter({
      signingRegistry: registry,
      optionalAuth: (_req, _res, next) => next(),
      requireAuthOrApiKey: (_req, res) => {
        res.status(401).json({ error: 'Unauthorized' });
      },
      requireScope: () => (_req, _res, next) => next(),
      resolveActor: async () => null,
      safeDbError: (res, err, msg) => {
        res.status(500).json({ error: err instanceof Error ? err.message : msg });
      },
      broadcast: () => {},
    }),
  );

  const server = app.listen(0);
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/v1`;

  try {
    // 1. Start isolated demo workflow
    const startRes = await fetch(`${baseUrl}/hackathon-demo/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: 'End-to-end hackathon test topic' }),
    });
    assert.equal(startRes.status, 201);
    const started = await startRes.json();
    const executionId = started.executionId as string;
    assert.ok(executionId.startsWith(HACKATHON_DEMO_EXECUTION_PREFIX));
    assert.equal(started.events.length, 7);
    assert.equal(started.verification.status, 'verified');
    assert.equal(started.irysIntegration.liveIrysNetworkConnected, false);

    // 2. Poll state endpoint
    const stateRes = await fetch(`${baseUrl}/hackathon-demo/${executionId}/state`);
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.equal(state.verification.status, 'verified');
    assert.equal(state.events.length, 7);

    // 3. Invalid tamper field returns 400
    const badTamperRes = await fetch(`${baseUrl}/hackathon-demo/${executionId}/tamper`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ field: 'nonexistent_field' }),
    });
    assert.equal(badTamperRes.status, 400);

    // 4. Isolated tamper simulation detects violation without altering DB
    const tamperRes = await fetch(`${baseUrl}/hackathon-demo/${executionId}/tamper`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ field: 'risk_level' }),
    });
    assert.equal(tamperRes.status, 200);
    const tampered = await tamperRes.json();
    assert.equal(tampered.result.originalDatabaseModified, false);
    assert.notEqual(tampered.result.tamperedVerification.status, 'verified');
    assert.ok(tampered.result.incidents.length >= 1);

    // Verify original DB row is STILL intact & verified
    const afterTamperStateRes = await fetch(`${baseUrl}/hackathon-demo/${executionId}/state`);
    const afterTamperState = await afterTamperStateRes.json();
    assert.equal(afterTamperState.verification.status, 'verified');

    // 5. Independent passport verification (original)
    const verifyRes = await fetch(`${baseUrl}/hackathon-demo/${executionId}/verify-passport`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passport: started.passport }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    assert.equal(verifyJson.result.status, 'verified');
    assert.equal(verifyJson.result.matchesTrustedCheckpoint, true);
    // Ephemeral demo key must never be mislabeled as trusted_registry
    if (started.signingKeyTrust === 'ephemeral_demo_key') {
      assert.equal(verifyJson.result.keyTrustLevel, 'self_embedded');
    }

    // 5b. Tampered passport is rejected against stored checkpoint
    const tamperedPassport = structuredClone(started.passport);
    tamperedPassport.events[0].sanitizedOutput = {
      ...(tamperedPassport.events[0].sanitizedOutput ?? {}),
      tampered: true,
    };
    const tamperedVerifyRes = await fetch(`${baseUrl}/hackathon-demo/${executionId}/verify-passport`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passport: tamperedPassport }),
    });
    assert.equal(tamperedVerifyRes.status, 200);
    const tamperedVerifyJson = await tamperedVerifyRes.json();
    assert.equal(tamperedVerifyJson.result.status, 'tampered');
    assert.equal(tamperedVerifyJson.result.internallyConsistent, false);

    // 5c. Malformed passport with invalid hex eventHash returns 200 invalid (never 500)
    const badHexRes = await fetch(`${baseUrl}/hackathon-demo/${executionId}/verify-passport`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        passport: {
          passportSchemaVersion: 'pf-passport-v1',
          executionId,
          eventCount: 1,
          events: [
            {
              eventId: 'bad-0',
              sequenceIndex: 0,
              parentEventId: null,
              agentName: 'Agent',
              eventType: 'agent_start',
              label: 'Bad',
              sanitizedInput: {},
              sanitizedOutput: {},
              sanitizedMetadata: {},
              status: 'success',
              timestamp: '2026-01-01T00:00:00.000Z',
              prevHash: '0'.repeat(64),
              eventHash: 'NOT_VALID_HEX',
            },
          ],
        },
      }),
    });
    assert.equal(badHexRes.status, 200);
    const badHexJson = await badHexRes.json();
    assert.equal(badHexJson.result.internallyConsistent, false);
    assert.equal(badHexJson.result.status, 'tampered');

    // 6. Export Markdown audit report
    const reportRes = await fetch(`${baseUrl}/hackathon-demo/${executionId}/passport/report`);
    assert.equal(reportRes.status, 200);
    const md = await reportRes.text();
    assert.ok(md.includes(executionId));
    assert.equal(md.includes('BEGIN PRIVATE KEY'), false);

    // 7. Reset rejects non-demo IDs safely
    const rejectReset = await fetch(`${baseUrl}/hackathon-demo/exec-prod-123/reset`, {
      method: 'POST',
    });
    assert.equal(rejectReset.status, 400);

    // 8. Reset deletes ONLY the isolated demo execution
    const resetRes = await fetch(`${baseUrl}/hackathon-demo/${executionId}/reset`, {
      method: 'POST',
    });
    assert.equal(resetRes.status, 200);
    const resetJson = await resetRes.json();
    assert.equal(resetJson.deleted, true);

    const [gone] = await db
      .select()
      .from(executions)
      .where(eq(executions.executionId, executionId));
    assert.equal(gone, undefined);

    // 9. Missing execution returns 404
    const missingRes = await fetch(`${baseUrl}/hackathon-demo/${executionId}/state`);
    assert.equal(missingRes.status, 404);
  } finally {
    server.close();
  }
});
