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
import {
  convertIrysBlackboardToProofFlowChain,
  IRYS_SWARM_ADAPTER_VERSION,
  IRYS_SWARM_REFERENCE_REPO,
} from '../src/server/irys-swarm-adapter.ts';
import { computeMerkleRoot } from '../src/server/merkle.ts';
import { buildProofBundle, verifyProofBundleOffline } from '../src/server/proof-bundle.ts';
import {
  buildExecutionCommitment,
  createEnvEd25519Signer,
  createSigningKeyRegistry,
  generateEd25519KeyPair,
} from '../src/server/signing.ts';
import { verifyProofBundleInBrowser } from '../src/lib/offline-verify.ts';

function makeChain(executionId: string): StoredChainEvent[] {
  const baseMs = Date.parse('2026-08-01T09:00:00.000Z');
  const defs = [
    {
      eventId: 'evt-aud-01',
      parentEventId: null,
      agentId: 'agent-planner',
      agentName: 'Planner Agent',
      eventType: 'user_request',
      label: 'Received prompt',
      inputPayload: { prompt: 'Verify audit invariants' },
      outputPayload: { plan: ['research', 'decide', 'respond'] },
    },
    {
      eventId: 'evt-aud-02',
      parentEventId: 'evt-aud-01',
      agentId: 'agent-research',
      agentName: 'Research Agent',
      eventType: 'tool_result',
      label: 'Lookup evidence',
      inputPayload: { query: 'audit' },
      outputPayload: { count: 3 },
    },
    {
      eventId: 'evt-aud-03',
      parentEventId: 'evt-aud-02',
      agentId: 'agent-final-response',
      agentName: 'Final Response Agent',
      eventType: 'final_response',
      label: 'Final output',
      inputPayload: { count: 3 },
      outputPayload: { answer: 'All checks completed.' },
    },
  ];

  const out: StoredChainEvent[] = [];
  let prevHash = GENESIS_PREV_HASH;
  defs.forEach((d, idx) => {
    const eventTimestamp = new Date(baseMs + idx * 1000).toISOString();
    const metadata = { suite: 'audit-fixes' };
    const status = 'success';
    const durationMs = 20 + idx * 5;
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
      status,
      durationMs,
      eventTimestamp,
      prevHash,
    });
    out.push({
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
      status,
      durationMs,
      eventTimestamp,
      prevHash,
      eventHash,
    });
    prevHash = eventHash;
  });
  return out;
}

async function makeSignedBundle(executionId: string, keyId = 'pf-audit-key') {
  const kp = generateEd25519KeyPair(keyId);
  const signer = createEnvEd25519Signer({ privateKeyRaw: kp.privateKeyPem, keyId: kp.keyId });
  const events = makeChain(executionId);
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
    workflowId: 'wf-audit',
    events,
    merkleRoot,
    finalEventHash,
    commitment,
    signature: signed.signature,
    publicKeyRecord: signer.publicKeyRecord,
  });
  return { kp, signer, events, bundle };
}

describe('Audit Regression — Cryptographic Verification Scenarios', () => {
  it('verifies original chain and bundle with pinned trusted key registry', async () => {
    const { kp, bundle } = await makeSignedBundle('exec-aud-orig');
    const nodeRes = verifyProofBundleOffline(bundle, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
    });
    assert.equal(nodeRes.verified, true);
    assert.equal(nodeRes.status, 'verified');
    assert.equal(nodeRes.keyTrusted, true);
    assert.equal(nodeRes.keyTrustLevel, 'trusted_registry');

    const browserRes = await verifyProofBundleInBrowser(bundle, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
    });
    assert.equal(browserRes.verified, true);
    assert.equal(browserRes.keyTrustLevel, 'trusted_registry');
  });

  it('detects modified execution record, timestamp, prevHash, middle deletion, reorder, and duplicate', () => {
    const base = makeChain('exec-aud-attacks');

    // Original
    assert.equal(verifyExecutionChain('exec-aud-attacks', base).status, 'verified');

    // Modified payload
    const modPayload = structuredClone(base);
    modPayload[1].outputPayload = { count: 999 };
    assert.notEqual(verifyExecutionChain('exec-aud-attacks', modPayload).status, 'verified');

    // Modified timestamp
    const modTs = structuredClone(base);
    modTs[1].eventTimestamp = '2026-08-01T09:59:59.000Z';
    assert.notEqual(verifyExecutionChain('exec-aud-attacks', modTs).status, 'verified');

    // Invalid previous hash
    const modPrev = structuredClone(base);
    modPrev[2].prevHash = '0'.repeat(64);
    assert.notEqual(verifyExecutionChain('exec-aud-attacks', modPrev).status, 'verified');

    // Deleted middle event
    const delMid = [base[0], base[2]];
    assert.notEqual(verifyExecutionChain('exec-aud-attacks', delMid).status, 'verified');

    // Reordered events (swapping sequence order with rewritten sequenceIndex)
    const reordered = [
      base[0],
      { ...base[2], sequenceIndex: 1 },
      { ...base[1], sequenceIndex: 2 },
    ];
    assert.notEqual(verifyExecutionChain('exec-aud-attacks', reordered).status, 'verified');

    // Duplicate event
    const dup = [base[0], base[1], base[1], base[2]];
    assert.notEqual(verifyExecutionChain('exec-aud-attacks', dup).status, 'verified');
  });

  it('demonstrates tail-truncation trust boundary: chain alone misses it, signed bundle catches it', async () => {
    const { kp, events, bundle } = await makeSignedBundle('exec-aud-trunc');
    const truncatedEvents = events.slice(0, events.length - 1);

    // Without an external commitment checkpoint, trailing deletion leaves a valid prefix chain.
    assert.equal(verifyExecutionChain('exec-aud-trunc', truncatedEvents).status, 'verified');

    // With the signed proof bundle commitment, tail truncation MUST be rejected.
    const truncatedBundle = structuredClone(bundle);
    truncatedBundle.events.pop();
    truncatedBundle.event_count = truncatedBundle.events.length;
    const res = verifyProofBundleOffline(truncatedBundle, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
    });
    assert.equal(res.verified, false);
    assert.notEqual(res.status, 'verified');
  });

  it('rejects invalid signature and distinguishes self-embedded vs untrusted keys', async () => {
    const { kp, bundle } = await makeSignedBundle('exec-aud-sig', 'pf-good-key');

    // Invalid signature
    const badSig = structuredClone(bundle);
    badSig.signature = 'AAAA' + badSig.signature.slice(4);
    const sigRes = verifyProofBundleOffline(badSig, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
    });
    assert.equal(sigRes.verified, false);
    assert.equal(sigRes.signatureValid, false);

    // Reconstructed self-signed bundle without trusted registry
    const attacker = await makeSignedBundle('exec-aud-sig', 'pf-attacker-key');
    const unpinnedNode = verifyProofBundleOffline(attacker.bundle);
    assert.equal(unpinnedNode.keyTrustLevel, 'self_embedded');
    assert.ok(unpinnedNode.issues.some((i) => /self-embedded/i.test(i)));

    const unpinnedBrowser = await verifyProofBundleInBrowser(attacker.bundle);
    assert.equal(unpinnedBrowser.keyTrustLevel, 'self_embedded');
    assert.ok(unpinnedBrowser.issues.some((i) => /self-embedded/i.test(i)));

    // Same self-signed bundle MUST fail when pinned to the real trusted registry
    const pinnedNode = verifyProofBundleOffline(attacker.bundle, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
    });
    assert.equal(pinnedNode.verified, false);
    assert.equal(pinnedNode.keyTrustLevel, 'untrusted');

    const pinnedBrowser = await verifyProofBundleInBrowser(attacker.bundle, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
    });
    assert.equal(pinnedBrowser.verified, false);
    assert.equal(pinnedBrowser.keyTrustLevel, 'untrusted');
  });

  it('rejects spoofed Merkle inclusion proof metadata in both Node and browser verifiers', async () => {
    const { kp, bundle } = await makeSignedBundle('exec-aud-merkle');

    const badProofBundle = structuredClone(bundle);
    const firstKey = Object.keys(badProofBundle.merkle_proofs)[0];
    assert.ok(firstKey, 'expected at least one Merkle inclusion proof');
    badProofBundle.merkle_proofs[firstKey].leafIndex = 99;

    const nodeRes = verifyProofBundleOffline(badProofBundle, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
    });
    assert.equal(nodeRes.verified, false);
    assert.equal(nodeRes.merkleProofsValid, false);

    const browserRes = await verifyProofBundleInBrowser(badProofBundle, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
    });
    assert.equal(browserRes.verified, false);
    assert.equal(browserRes.merkleProofsValid, false);
  });
});

describe('Audit Regression — Irys Stateful Swarms Local Adapter', () => {
  it('converts blackboard entries and handoffs into a valid pf-ev-v2 chain honestly marked local', () => {
    const trace = convertIrysBlackboardToProofFlowChain('exec-irys-test', [
      {
        entryId: 'bb-1',
        swarmRunId: 'swarm-1',
        workerAgentId: 'agent-coordinator',
        workerAgentName: 'Coordinator',
        kind: 'input',
        iteration: 0,
        parentEntryIds: [],
        summary: 'Research Dutch contract law question',
        payload: { question: 'Notice period for breach' },
        timestamp: '2026-08-01T10:00:00.000Z',
      },
      {
        entryId: 'bb-2',
        swarmRunId: 'swarm-1',
        workerAgentId: 'agent-coordinator',
        workerAgentName: 'Coordinator',
        kind: 'handoff',
        iteration: 1,
        parentEntryIds: ['bb-1'],
        targetAgentName: 'Retriever',
        summary: 'Hand off statutory retrieval',
        payload: { statute: 'BW 6:265' },
        timestamp: '2026-08-01T10:00:01.000Z',
      },
      {
        entryId: 'bb-3',
        swarmRunId: 'swarm-1',
        workerAgentId: 'agent-retriever',
        workerAgentName: 'Retriever',
        kind: 'synthesis',
        iteration: 2,
        parentEntryIds: ['bb-2'],
        summary: 'Synthesized finding',
        payload: { answer: 'Reasonable notice required.' },
        confidence: 0.91,
        timestamp: '2026-08-01T10:00:02.000Z',
      },
    ]);

    assert.equal(trace.adapterVersion, IRYS_SWARM_ADAPTER_VERSION);
    assert.equal(trace.referenceRepo, IRYS_SWARM_REFERENCE_REPO);
    assert.equal(trace.mode, 'local_adapter');
    assert.equal(trace.verification.status, 'verified');
    assert.equal(trace.events.length, 3);
    assert.equal(trace.events[1].eventType, 'agent_handoff');
    assert.equal(trace.events[1].metadata.live_irys_network_connected, false);

    // Modifying a blackboard event breaks verification
    const tampered = structuredClone(trace.events);
    tampered[2].outputPayload = { answer: 'Altered finding.' };
    assert.notEqual(verifyExecutionChain('exec-irys-test', tampered).status, 'verified');
  });
});

describe('Audit Regression — End-to-End API Flow & Org-Scoped Finalize Access', () => {
  const kp = generateEd25519KeyPair('pf-e2e-audit-key');
  const activeSigner = createEnvEd25519Signer({
    privateKeyRaw: kp.privateKeyPem,
    keyId: kp.keyId,
  });
  const registry = createSigningKeyRegistry({
    activeSigner,
    additionalPublicKeys: [activeSigner.publicKeyRecord],
  });

  const tokens: Record<string, DecodedIdToken> = {
    'tok-owner': {
      uid: 'uid-aud-owner',
      email: 'owner@acme.test',
      email_verified: true,
      name: 'Alice Owner',
    } as unknown as DecodedIdToken,
    'tok-orgmate': {
      uid: 'uid-aud-orgmate',
      email: 'bob@acme.test',
      email_verified: true,
      name: 'Bob OrgMate',
    } as unknown as DecodedIdToken,
    'tok-outsider': {
      uid: 'uid-aud-outsider',
      email: 'eve@other.test',
      email_verified: true,
      name: 'Eve Outsider',
    } as unknown as DecodedIdToken,
  };

  const authDeps: AuthDependencies = {
    verifyIdToken: async (token: string) => {
      const hit = tokens[token];
      if (!hit) throw new Error('Invalid token');
      return hit;
    },
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1',
    createApiRouter(() => {}, {
      authDeps,
      signingRegistry: registry,
    }),
  );

  let server: http.Server | null = null;
  let baseUrl = '';

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    }
  });

  async function ensureServer() {
    if (server) return;
    // Seed users in the same org (org-acme) and one outsider (org-other)
    await db
      .insert(users)
      .values([
        {
          uid: 'uid-aud-owner',
          email: 'owner@acme.test',
          displayName: 'Alice Owner',
          orgName: 'Acme Labs',
          orgId: 'org-acme',
          role: 'admin',
        },
        {
          uid: 'uid-aud-orgmate',
          email: 'bob@acme.test',
          displayName: 'Bob OrgMate',
          orgName: 'Acme Labs',
          orgId: 'org-acme',
          role: 'developer',
        },
        {
          uid: 'uid-aud-outsider',
          email: 'eve@other.test',
          displayName: 'Eve Outsider',
          orgName: 'Other Corp',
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
  }

  it('completes workflow -> execution -> events -> verify -> finalize (org-scoped) -> bundle -> tamper check', async () => {
    await ensureServer();

    // 1. Create workflow as owner
    const wfRes = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-owner',
      },
      body: JSON.stringify({
        name: 'Audit E2E Workflow',
        description: 'End-to-end verification test workflow',
        status: 'active',
      }),
    });
    assert.equal(wfRes.status, 201);
    const wfJson = (await wfRes.json()) as { workflow: { workflowId: string } };
    const workflowId = wfJson.workflow.workflowId;

    // 2. Create execution as owner
    const exRes = await fetch(`${baseUrl}/api/v1/executions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-owner',
      },
      body: JSON.stringify({
        workflowId,
        prompt: 'Audit E2E prompt',
      }),
    });
    assert.equal(exRes.status, 201);
    const exJson = (await exRes.json()) as { execution: { executionId: string } };
    const executionId = exJson.execution.executionId;

    // 3. Append 2 events
    const ev1 = await fetch(`${baseUrl}/api/v1/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-owner',
      },
      body: JSON.stringify({
        executionId,
        agentName: 'Planner Agent',
        eventType: 'user_request',
        label: 'Step 1',
        inputPayload: { prompt: 'Audit E2E prompt' },
        outputPayload: { plan: ['check'] },
        status: 'success',
        durationMs: 12,
      }),
    });
    assert.equal(ev1.status, 201);
    const ev1Json = (await ev1.json()) as { event: { eventId: string } };

    const ev2 = await fetch(`${baseUrl}/api/v1/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-owner',
      },
      body: JSON.stringify({
        executionId,
        parentEventId: ev1Json.event.eventId,
        agentName: 'Reviewer Agent',
        eventType: 'final_response',
        label: 'Step 2',
        inputPayload: { plan: ['check'] },
        outputPayload: { ok: true },
        status: 'success',
        durationMs: 18,
      }),
    });
    assert.equal(ev2.status, 201);

    // 4. Verify chain
    const verRes = await fetch(`${baseUrl}/api/v1/executions/${executionId}/verify`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-owner' },
    });
    assert.equal(verRes.status, 200);
    const verJson = (await verRes.json()) as { report: { status: string } };
    assert.equal(verJson.report.status, 'verified');

    // 5. Outsider MUST be blocked from finalizing (cross-tenant protection)
    const outsiderFin = await fetch(`${baseUrl}/api/v1/executions/${executionId}/finalize`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-outsider' },
    });
    assert.equal(outsiderFin.status, 403);

    // 6. Owner (and same-org permissions via canAccessTenantResource) finalizes
    const finRes = await fetch(`${baseUrl}/api/v1/executions/${executionId}/finalize`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-owner' },
    });
    assert.equal(finRes.status, 200);

    // 7. Download proof bundle and verify offline against pinned public key
    const bundleRes = await fetch(`${baseUrl}/api/v1/executions/${executionId}/proof-bundle`, {
      headers: { Authorization: 'Bearer tok-owner' },
    });
    assert.equal(bundleRes.status, 200);
    const bundle = (await bundleRes.json()) as Parameters<typeof verifyProofBundleOffline>[0];
    const verified = verifyProofBundleOffline(bundle, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
    });
    assert.equal(verified.verified, true);
    assert.equal(verified.keyTrustLevel, 'trusted_registry');

    // 8. Run non-destructive tamper suite on cloned bundle
    const suiteRes = await fetch(`${baseUrl}/api/v1/executions/${executionId}/tamper-bundle-demo`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-owner' },
    });
    assert.equal(suiteRes.status, 200);
    const suiteJson = (await suiteRes.json()) as {
      allAttacksDetected: boolean;
      attacks: unknown[];
    };
    assert.equal(suiteJson.allAttacksDetected, true);
    assert.equal(suiteJson.attacks.length, 8);
  });
});
