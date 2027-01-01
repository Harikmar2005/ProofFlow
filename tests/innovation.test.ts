import assert from 'node:assert/strict';
import http from 'node:http';
import { after, describe, it } from 'node:test';
import express from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { db } from '../src/db/index.ts';
import { users } from '../src/db/schema.ts';
import type { AuthDependencies } from '../src/middleware/auth.ts';
import { createApiRouter } from '../src/server/api-routes.ts';
import {
  computeEventHash,
  GENESIS_PREV_HASH,
  HASH_VERSION_V2,
  verifyExecutionChain,
  type StoredChainEvent,
} from '../src/server/crypto.ts';
import { investigateExecution } from '../src/server/incident-investigator.ts';
import { buildIrysShowcaseTrace } from '../src/server/irys-swarm-adapter.ts';
import { computeMerkleRoot } from '../src/server/merkle.ts';
import {
  buildProofPassport,
  formatPassportAuditMarkdown,
  verifyProofPassport,
} from '../src/server/proof-passport.ts';
import {
  buildExecutionCommitment,
  createEnvEd25519Signer,
  createSigningKeyRegistry,
  generateEd25519KeyPair,
} from '../src/server/signing.ts';
import { runTamperLabScenario, TAMPER_LAB_SCENARIOS } from '../src/server/tamper-demo.ts';
import { computeTrustScore } from '../src/server/trust-score.ts';
import { compareExecutions } from '../src/server/workflow-comparator.ts';

function buildChain(executionId: string): StoredChainEvent[] {
  const baseMs = Date.parse('2026-10-01T10:00:00.000Z');
  const rows = [
    {
      eventId: 'evt-inn-01',
      parentEventId: null,
      agentId: 'agent-research',
      agentName: 'Research Agent',
      eventType: 'user_request',
      label: 'Start research',
      inputPayload: { prompt: 'Check execution assurance' },
      outputPayload: { plan: ['analyze', 'report'] },
      status: 'success',
      durationMs: 25,
    },
    {
      eventId: 'evt-inn-02',
      parentEventId: 'evt-inn-01',
      agentId: 'agent-analysis',
      agentName: 'Analysis Agent',
      eventType: 'tool_result',
      label: 'Search API',
      inputPayload: { query: 'assurance' },
      outputPayload: { apiKey: 'sk-secret-value-should-redact', hits: 4 },
      status: 'success',
      durationMs: 120,
    },
    {
      eventId: 'evt-inn-03',
      parentEventId: 'evt-inn-02',
      agentId: 'agent-report',
      agentName: 'Report Generation Agent',
      eventType: 'final_response',
      label: 'Generated report',
      inputPayload: { hits: 4 },
      outputPayload: { summary: 'Done.' },
      status: 'success',
      durationMs: 40,
    },
  ];
  const out: StoredChainEvent[] = [];
  let prev = GENESIS_PREV_HASH;
  rows.forEach((r, idx) => {
    const eventTimestamp = new Date(baseMs + idx * 1000).toISOString();
    const metadata: Record<string, unknown> = r.eventType === 'tool_result' ? { tool: 'Search API' } : {};
    const eventHash = computeEventHash({
      hashVersion: HASH_VERSION_V2,
      eventId: r.eventId,
      executionRef: executionId,
      sequenceIndex: idx,
      parentEventId: r.parentEventId,
      agentId: r.agentId,
      agentName: r.agentName,
      eventType: r.eventType,
      label: r.label,
      inputPayload: r.inputPayload,
      outputPayload: r.outputPayload,
      metadata,
      status: r.status,
      durationMs: r.durationMs,
      eventTimestamp,
      prevHash: prev,
    });
    out.push({
      hashVersion: HASH_VERSION_V2,
      eventId: r.eventId,
      executionRef: executionId,
      sequenceIndex: idx,
      parentEventId: r.parentEventId,
      agentId: r.agentId,
      agentName: r.agentName,
      eventType: r.eventType,
      label: r.label,
      inputPayload: r.inputPayload,
      outputPayload: r.outputPayload,
      metadata,
      status: r.status,
      durationMs: r.durationMs,
      eventTimestamp,
      prevHash: prev,
      eventHash,
    });
    prev = eventHash;
  });
  return out;
}

describe('Innovation 1 — ProofFlow Trust Score Engine', () => {
  it('awards 100/100 only when all 5 factors pass with trusted signature', () => {
    const events = buildChain('exec-ts-100');
    const chain = verifyExecutionChain('exec-ts-100', events);
    const score = computeTrustScore({
      executionId: 'exec-ts-100',
      workflowId: 'wf-test',
      executionStatus: 'success',
      chainVerification: chain,
      events,
      finalizedAt: new Date().toISOString(),
      signingKeyId: 'pf-key-1',
      signatureVerification: { checked: true, valid: true, keyTrustLevel: 'trusted_registry' },
      registeredAgentNames: new Set(['Research Agent', 'Analysis Agent', 'Report Generation Agent']),
    });
    assert.equal(score.overallScore, 100);
    assert.equal(score.assuranceLevel, 'high');
    assert.equal(score.criticalFailure, false);
    assert.equal(score.hasUnknownEvidence, false);
    assert.match(score.disclaimer, /does NOT measure AI intelligence/i);
  });

  it('marks missing signature and verification as unknown instead of awarding points', () => {
    const events = buildChain('exec-ts-unk');
    const score = computeTrustScore({
      executionId: 'exec-ts-unk',
      workflowId: 'wf-test',
      executionStatus: 'success',
      chainVerification: null,
      events,
      finalizedAt: null,
      signingKeyId: null,
      signatureVerification: { checked: false, valid: false, keyTrustLevel: 'unsigned' },
      registeredAgentNames: new Set(['Research Agent']),
    });
    const cryptoFactor = score.factors.find((f) => f.id === 'cryptographic_integrity')!;
    const sigFactor = score.factors.find((f) => f.id === 'signature_verification')!;
    assert.equal(cryptoFactor.status, 'unknown');
    assert.equal(cryptoFactor.awardedPoints, null);
    assert.equal(sigFactor.status, 'unknown');
    assert.equal(sigFactor.awardedPoints, null);
    assert.equal(score.hasUnknownEvidence, true);
    assert.ok(score.overallScore < 50);
  });

  it('forces criticalFailure and failed assuranceLevel on tampered integrity even with other points', () => {
    const events = buildChain('exec-ts-fail');
    events[1].outputPayload = { hits: 99999 };
    const chain = verifyExecutionChain('exec-ts-fail', events);
    const score = computeTrustScore({
      executionId: 'exec-ts-fail',
      workflowId: 'wf-test',
      executionStatus: 'success',
      chainVerification: chain,
      events,
      finalizedAt: new Date().toISOString(),
      signingKeyId: 'pf-key-1',
      signatureVerification: { checked: true, valid: true, keyTrustLevel: 'trusted_registry' },
      registeredAgentNames: new Set(['Research Agent', 'Analysis Agent', 'Report Generation Agent']),
    });
    assert.equal(score.criticalFailure, true);
    assert.equal(score.assuranceLevel, 'failed');
    assert.ok(score.failureReasons.length > 0);
  });
});

describe('Innovation 2 — Proof Passport Export & Verification', () => {
  it('redacts secrets, formats markdown report, and verifies against trusted checkpoint', async () => {
    const kp = generateEd25519KeyPair('pf-passport-key');
    const signer = createEnvEd25519Signer({ privateKeyRaw: kp.privateKeyPem, keyId: kp.keyId });
    const events = buildChain('exec-pass-1');
    const cleanEvents = events.map((e) => ({
      ...e,
      outputPayload: e.eventId === 'evt-inn-02' ? { hits: 4 } : e.outputPayload,
    }));
    // Recompute clean chain hashes without secret field so digests match redacted export
    let prev = GENESIS_PREV_HASH;
    for (const ev of cleanEvents) {
      ev.prevHash = prev;
      ev.eventHash = computeEventHash(ev);
      prev = ev.eventHash;
    }
    const merkleRoot = computeMerkleRoot(cleanEvents.map((e) => e.eventHash));
    const finalHash = cleanEvents[cleanEvents.length - 1].eventHash;
    const commitment = buildExecutionCommitment({
      executionId: 'exec-pass-1',
      finalEventHash: finalHash,
      eventCount: cleanEvents.length,
      merkleRoot,
      keyId: signer.keyId,
    });
    const signed = await signer.signCommitment(commitment);
    const chain = verifyExecutionChain('exec-pass-1', cleanEvents);
    const trustScore = computeTrustScore({
      executionId: 'exec-pass-1',
      workflowId: 'wf-pass',
      executionStatus: 'success',
      chainVerification: chain,
      events: cleanEvents,
      finalizedAt: commitment.committed_at,
      signingKeyId: signer.keyId,
      signatureVerification: { checked: true, valid: true, keyTrustLevel: 'trusted_registry' },
      registeredAgentNames: new Set(['Research Agent', 'Analysis Agent', 'Report Generation Agent']),
    });

    const passport = buildProofPassport({
      executionId: 'exec-pass-1',
      workflowId: 'wf-pass',
      workflowName: 'Passport Workflow',
      executionStatus: 'success',
      startedAt: cleanEvents[0].eventTimestamp,
      endedAt: cleanEvents[2].eventTimestamp,
      durationMs: 185,
      events: cleanEvents,
      registeredAgentNames: new Set(['Research Agent', 'Analysis Agent', 'Report Generation Agent']),
      merkleRoot,
      finalEventHash: finalHash,
      commitmentVersion: commitment.commitment_version,
      commitmentSignature: signed.signature,
      signingKeyId: signer.keyId,
      committedAt: commitment.committed_at,
      publicKeyPem: kp.publicKeyPem,
      trustScore,
    });

    const md = formatPassportAuditMarkdown(passport);
    assert.match(md, /# ProofFlow Audit Report — exec-pass-1/);

    const verified = verifyProofPassport(passport, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
      knownCheckpoint: {
        eventCount: cleanEvents.length,
        merkleRoot,
        finalEventHash: finalHash,
      },
    });
    assert.equal(verified.status, 'verified');
    assert.equal(verified.internallyConsistent, true);
    assert.equal(verified.matchesTrustedCheckpoint, true);
    assert.equal(verified.keyTrustLevel, 'trusted_registry');

    // Secret redaction check on unredacted event
    const secretPassport = buildProofPassport({
      executionId: 'exec-pass-1',
      workflowId: 'wf-pass',
      workflowName: 'Passport Workflow',
      executionStatus: 'success',
      startedAt: events[0].eventTimestamp,
      endedAt: events[2].eventTimestamp,
      durationMs: 185,
      events,
      registeredAgentNames: new Set(['Research Agent']),
      merkleRoot: null,
      finalEventHash: null,
      commitmentVersion: null,
      commitmentSignature: null,
      signingKeyId: null,
      committedAt: null,
      publicKeyPem: null,
      trustScore,
    });
    assert.ok(!JSON.stringify(secretPassport).includes('sk-secret-value-should-redact'));
  });
});

describe('Innovation 3 — 7-Scenario Isolated Tamper Detection Lab', () => {
  it('verifies original and rejects all 7 isolated attack scenarios including recomputed chain', async () => {
    assert.equal(TAMPER_LAB_SCENARIOS.length, 7);
    for (const sc of TAMPER_LAB_SCENARIOS) {
      const res = await runTamperLabScenario(sc.scenarioId);
      assert.equal(res.isolated, true);
      assert.equal(res.original.verified, true, `original should verify for ${sc.scenarioId}`);
      assert.equal(res.tampered.verified, false, `attack should be rejected for ${sc.scenarioId}`);
      assert.ok(res.firstDetectedInconsistency.length > 0);
      assert.ok(res.verificationLimitations.length > 0);
      assert.ok(res.cryptographicEvidence.length > 0);
    }
  });
});

describe('Innovation 4 — Incident Investigation, Comparison & Irys Showcase', () => {
  it('separates cryptographic violations from heuristic runtime failures', () => {
    const events = buildChain('exec-inv-1');
    events[1].status = 'failed';
    events[1].outputPayload = { hits: 0, error: 'timeout' };
    const chain = verifyExecutionChain('exec-inv-1', events);
    const incidents = investigateExecution({
      executionId: 'exec-inv-1',
      workflowId: 'wf-inv',
      workflowName: 'Investigate Flow',
      executionStatus: 'failed',
      durationMs: 18000,
      medianWorkflowDurationMs: 2000,
      events,
      chainVerification: chain,
      signatureIssue: 'Invalid Ed25519 signature.',
      anomalies: [],
      registeredAgentNames: new Set(['Research Agent']),
    });
    assert.ok(incidents.some((i) => i.category === 'cryptographic' && i.type === 'modified_record'));
    assert.ok(incidents.some((i) => i.category === 'cryptographic' && i.type === 'invalid_signature'));
    assert.ok(incidents.some((i) => i.category === 'heuristic' && i.type === 'agent_execution_failure'));
    assert.ok(incidents.some((i) => i.category === 'heuristic' && i.type === 'abnormal_execution_duration'));
  });

  it('builds a valid 4-component Irys local blackboard showcase trace', () => {
    const trace = buildIrysShowcaseTrace('exec-irys-showcase-t1');
    assert.equal(trace.mode, 'local_adapter');
    assert.equal(trace.verification.status, 'verified');
    const names = new Set(trace.events.map((e) => e.agentName));
    assert.ok(names.has('Research Agent'));
    assert.ok(names.has('Analysis Agent'));
    assert.ok(names.has('Report Generation Agent'));
    assert.ok(names.has('Verification Component'));
  });

  it('compares two executions and surfaces step & tool diffs', () => {
    const left = buildChain('exec-cmp-l');
    const right = buildChain('exec-cmp-r');
    right[2].outputPayload = { summary: 'Different summary.' };
    const ts = computeTrustScore({
      executionId: 'x',
      workflowId: 'wf',
      executionStatus: 'success',
      chainVerification: verifyExecutionChain('exec-cmp-l', left),
      events: left,
      finalizedAt: null,
      signingKeyId: null,
      signatureVerification: { checked: false, valid: false, keyTrustLevel: 'unsigned' },
      registeredAgentNames: new Set(),
    });
    const baseSummary = {
      id: 1,
      executionId: 'exec-cmp-l',
      workflowDbId: 1,
      workflowId: 'wf',
      workflowName: 'Test WF',
      prompt: 'p',
      finalResponse: 'r',
      status: 'success' as const,
      integrityStatus: 'verified' as const,
      startedAt: left[0].eventTimestamp,
      endedAt: left[2].eventTimestamp,
      durationMs: 185,
      totalEvents: 3,
      isDemo: true,
      triggeredBy: 'test',
      agentCount: 3,
      toolCount: 1,
      agents: ['Research Agent', 'Analysis Agent', 'Report Generation Agent'],
    };
    const cmp = compareExecutions({
      leftExecution: baseSummary,
      rightExecution: { ...baseSummary, executionId: 'exec-cmp-r', durationMs: 225 },
      leftEvents: left,
      rightEvents: right,
      leftTrustScore: ts,
      rightTrustScore: ts,
    });
    assert.equal(cmp.durationDeltaMs, 40);
    assert.equal(cmp.agentSequenceMatch, true);
    assert.equal(cmp.stepDiffs[2].status, 'changed');
    assert.deepEqual(cmp.stepDiffs[2].outputDiffKeys, ['summary']);
  });
});

describe('Innovation 5 — End-to-End Innovation API & Public Proof Privacy/Revocation', () => {
  const kp = generateEd25519KeyPair('pf-inn-api-key');
  const activeSigner = createEnvEd25519Signer({
    privateKeyRaw: kp.privateKeyPem,
    keyId: kp.keyId,
  });
  const registry = createSigningKeyRegistry({
    activeSigner,
    additionalPublicKeys: [activeSigner.publicKeyRecord],
  });

  const authDeps: AuthDependencies = {
    verifyIdToken: async (token: string) => {
      if (token === 'tok-inn-owner') {
        return {
          uid: 'uid-inn-owner',
          email: 'owner@innovation.test',
          email_verified: true,
          name: 'Owner',
        } as unknown as DecodedIdToken;
      }
      if (token === 'tok-inn-outsider') {
        return {
          uid: 'uid-inn-outsider',
          email: 'eve@other.test',
          email_verified: true,
          name: 'Eve',
        } as unknown as DecodedIdToken;
      }
      throw new Error('Invalid token');
    },
  };

  const app = express();
  app.use(express.json());
  app.use('/api/v1', createApiRouter(() => {}, { authDeps, signingRegistry: registry }));

  let server: http.Server | null = null;
  let baseUrl = '';

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
  });

  it('runs Irys showcase -> trust score -> passport -> public proof (no leaks) -> revoke', async () => {
    await db
      .insert(users)
      .values([
        {
          uid: 'uid-inn-owner',
          email: 'owner@innovation.test',
          displayName: 'Owner',
          orgName: 'Inn Labs',
          orgId: 'org-inn',
          role: 'admin',
        },
        {
          uid: 'uid-inn-outsider',
          email: 'eve@other.test',
          displayName: 'Eve',
          orgName: 'Other Org',
          orgId: 'org-other',
          role: 'developer',
        },
      ])
      .onConflictDoNothing();

    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // 1. Run Irys showcase
    const irysRes = await fetch(`${baseUrl}/api/v1/irys/showcase/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-inn-owner' },
      body: JSON.stringify({ topic: 'Confidential audit prompt XYZ-999' }),
    });
    assert.equal(irysRes.status, 201);
    const irysJson = (await irysRes.json()) as { executionId: string; liveIrysNetworkConnected: boolean };
    assert.equal(irysJson.liveIrysNetworkConnected, false);
    const execId = irysJson.executionId;

    // 2. Trust Score
    const tsRes = await fetch(`${baseUrl}/api/v1/executions/${execId}/trust-score`, {
      headers: { Authorization: 'Bearer tok-inn-owner' },
    });
    assert.equal(tsRes.status, 200);
    const tsJson = (await tsRes.json()) as { trustScore: { factors: unknown[] } };
    assert.equal(tsJson.trustScore.factors.length, 5);

    // 3. Proof Passport export & server checkpoint verify
    const ppRes = await fetch(`${baseUrl}/api/v1/executions/${execId}/passport`, {
      headers: { Authorization: 'Bearer tok-inn-owner' },
    });
    assert.equal(ppRes.status, 200);
    const passport = (await ppRes.json()) as Record<string, unknown>;
    const vpRes = await fetch(`${baseUrl}/api/v1/passport/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-inn-owner' },
      body: JSON.stringify({ passport }),
    });
    assert.equal(vpRes.status, 200);
    const vpJson = (await vpRes.json()) as {
      result: { matchesTrustedCheckpoint: boolean; internallyConsistent: boolean };
    };
    assert.equal(vpJson.result.matchesTrustedCheckpoint, true);
    assert.equal(vpJson.result.internallyConsistent, true);

    // 4. Publish public proof link & verify confidential prompt/email are NOT exposed
    const pubCreate = await fetch(`${baseUrl}/api/v1/executions/${execId}/public-proof`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok-inn-owner' },
      body: JSON.stringify({ title: 'Public Summary Demo' }),
    });
    assert.equal(pubCreate.status, 201);
    const { share } = (await pubCreate.json()) as { share: { shareId: string } };

    const anonRead = await fetch(`${baseUrl}/api/v1/public/proof/${share.shareId}`);
    assert.equal(anonRead.status, 200);
    const anonText = await anonRead.text();
    assert.ok(!anonText.includes('Confidential audit prompt XYZ-999'));
    assert.ok(!anonText.includes('owner@innovation.test'));

    // 5. Outsider cannot revoke owner's public link
    const badRevoke = await fetch(`${baseUrl}/api/v1/public-proofs/${share.shareId}/revoke`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-inn-outsider' },
    });
    assert.equal(badRevoke.status, 403);

    // 6. Owner revokes link -> public read returns 410 Gone
    const okRevoke = await fetch(`${baseUrl}/api/v1/public-proofs/${share.shareId}/revoke`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-inn-owner' },
    });
    assert.equal(okRevoke.status, 200);

    const revokedRead = await fetch(`${baseUrl}/api/v1/public/proof/${share.shareId}`);
    assert.equal(revokedRead.status, 410);
  });
});
