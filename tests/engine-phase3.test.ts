import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, describe, it } from 'node:test';
import express from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createApiRouter } from '../src/server/api-routes.ts';
import type { AuthDependencies, AuthRequest } from '../src/middleware/auth.ts';
import {
  computeEventHash,
  GENESIS_PREV_HASH,
  HASH_VERSION_V2,
  type StoredChainEvent,
} from '../src/server/crypto.ts';
import {
  createGeminiProvider,
  createMockProvider,
  isGeminiConfigured,
  MissingProviderCredentialsError,
} from '../src/server/llm-provider.ts';
import { computeMerkleRoot } from '../src/server/merkle.ts';
import { buildProofBundle } from '../src/server/proof-bundle.ts';
import { redactSensitiveData } from '../src/server/redact.ts';
import {
  buildExecutionCommitment,
  createEnvEd25519Signer,
  createSigningKeyRegistry,
  generateEd25519KeyPair,
} from '../src/server/signing.ts';
import { runProofBundleTamperSuite } from '../src/server/tamper-demo.ts';

function buildSampleEvents(executionId: string): StoredChainEvent[] {
  const baseMs = Date.parse('2026-07-01T12:00:00.000Z');
  const rows = [
    {
      eventId: 'evt-p3-1',
      parentEventId: null,
      agentId: 'agent-planner',
      agentName: 'Planner Agent',
      eventType: 'user_request',
      label: 'Received task',
      inputPayload: { prompt: 'Check provenance invariants.' },
      outputPayload: { plan: ['research', 'analyze'] },
      status: 'success',
      durationMs: 10,
    },
    {
      eventId: 'evt-p3-2',
      parentEventId: 'evt-p3-1',
      agentId: 'agent-research',
      agentName: 'Research Agent',
      eventType: 'tool_result',
      label: 'Local corpus lookup',
      inputPayload: { query: 'merkle' },
      outputPayload: { hits: ['doc-merkle'] },
      status: 'success',
      durationMs: 25,
    },
    {
      eventId: 'evt-p3-3',
      parentEventId: 'evt-p3-2',
      agentId: 'agent-final-response',
      agentName: 'Final Response Agent',
      eventType: 'final_response',
      label: 'Final brief',
      inputPayload: { hits: 1 },
      outputPayload: { response: 'Merkle tree uses domain separation and promote-up.' },
      status: 'success',
      durationMs: 15,
    },
  ];

  const out: StoredChainEvent[] = [];
  let prevHash = GENESIS_PREV_HASH;
  rows.forEach((r, idx) => {
    const eventTimestamp = new Date(baseMs + idx * 500).toISOString();
    const metadata = { isMock: true, provider: 'mock' };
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
      prevHash,
    });
    out.push({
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
      hashVersion: HASH_VERSION_V2,
      prevHash,
      eventHash,
    });
    prevHash = eventHash;
  });
  return out;
}

describe('Phase 3 — Secret & PII Redaction', () => {
  it('redacts sensitive object keys and secret/PII string patterns recursively', () => {
    const fakePem = [
      '-----BEGIN PRIVATE KEY-----',
      'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg',
      '-----END PRIVATE KEY-----',
    ].join('\n');
    const input = {
      apiKey: 'should-hide',
      nested: {
        authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig',
        password: 'pw',
        note: `Contact alice@example.com with SSN 123-45-6789 card 4111-1111-1111-1111 token AIzaSyFakeKey123456789012345 sk-testSecretKey1234567890 pf_liveSecretKey1234567890 ${fakePem}`,
      },
      safeNumber: 42,
      badNumber: Number.NaN,
    };

    const { value, redactionCount } = redactSensitiveData(input);
    assert.ok(redactionCount >= 8);
    assert.equal(value.apiKey, '[REDACTED]');
    assert.equal(value.nested.authorization, '[REDACTED]');
    assert.equal(value.nested.password, '[REDACTED]');
    assert.equal(value.nested.note.includes('alice@example.com'), false);
    assert.equal(value.nested.note.includes('123-45-6789'), false);
    assert.equal(value.nested.note.includes('4111-1111-1111-1111'), false);
    assert.equal(value.nested.note.includes('AIzaSyFakeKey123456789012345'), false);
    assert.equal(value.nested.note.includes('sk-testSecretKey1234567890'), false);
    assert.equal(value.nested.note.includes('pf_liveSecretKey1234567890'), false);
    assert.equal(value.nested.note.includes('BEGIN PRIVATE KEY'), false);
    assert.equal(value.safeNumber, 42);
    assert.equal(value.badNumber, 'NaN');
  });
});

describe('Phase 3 — Provider Abstraction', () => {
  it('throws MissingProviderCredentialsError for Gemini when credentials are missing (no silent mock fallback)', () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      assert.equal(isGeminiConfigured({}), false);
      assert.throws(
        () => createGeminiProvider(),
        (err: unknown) => err instanceof MissingProviderCredentialsError,
      );
      assert.throws(
        () => createGeminiProvider({ apiKey: 'MY_GEMINI_API_KEY' }),
        (err: unknown) => err instanceof MissingProviderCredentialsError,
      );
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }
  });

  it('labels deterministic mock responses explicitly and honors AbortSignal', async () => {
    const mock = createMockProvider();
    assert.equal(mock.providerId, 'mock');
    assert.equal(mock.isMock, true);

    const res = await mock.generate({
      agentName: 'Planner Agent',
      systemInstruction: 'Plan',
      prompt: 'Verify hash chain integrity',
    });
    assert.equal(res.provider, 'mock');
    assert.equal(res.isMock, true);
    assert.equal(res.model, 'deterministic-mock-v1');
    assert.equal(res.text.includes('[MOCK]'), true);

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () =>
        mock.generate({
          agentName: 'Research Agent',
          systemInstruction: 'Search',
          prompt: 'Aborted run',
          signal: controller.signal,
        }),
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
  });
});

describe('Phase 3 — Non-Destructive 8-Attack Tamper Suite', () => {
  it('verifies intact bundle, rejects all 8 cloned attacks, and leaves source bundle untouched', async () => {
    const kp = generateEd25519KeyPair('pf-test-suite');
    const signer = createEnvEd25519Signer({
      privateKeyRaw: kp.privateKeyPem,
      keyId: kp.keyId,
    });
    const executionId = 'exec-suite-1';
    const events = buildSampleEvents(executionId);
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
      workflowId: 'wf-suite',
      events,
      merkleRoot,
      finalEventHash,
      commitment,
      signature: signed.signature,
      publicKeyRecord: signer.publicKeyRecord,
    });

    const snapshotBefore = JSON.stringify(bundle);
    const report = runProofBundleTamperSuite(bundle);
    const snapshotAfter = JSON.stringify(bundle);

    assert.equal(snapshotAfter, snapshotBefore);
    assert.equal(report.original.verified, true);
    assert.equal(report.attacks.length, 8);
    assert.equal(report.allAttacksDetected, true);
    for (const atk of report.attacks) {
      assert.equal(atk.verification.verified, false, `Expected attack ${atk.attackId} to fail`);
      assert.ok(atk.verification.issues.length > 0, `Expected issue details for ${atk.attackId}`);
    }
  });
});

describe('Phase 3 — API Guards for Providers, Workflows/Run, and Tamper Bundle Demo', () => {
  const devUser: NonNullable<AuthRequest['userRecord']> = {
    id: 101,
    uid: 'uid-dev-p3',
    email: 'dev-p3@example.com',
    displayName: 'Dev P3',
    role: 'developer',
  };

  const readOnlyKeyHash = crypto
    .createHash('sha256')
    .update('pf_readonly_test_key_12345')
    .digest('hex');

  const authDeps: AuthDependencies = {
    verifyIdToken: async (token: string) => {
      if (token === 'dev-token') {
        return {
          uid: devUser.uid,
          email: devUser.email,
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Invalid token');
    },
    getOrCreateUser: async () => devUser,
    lookupApiKey: async (keyHash: string) => {
      if (keyHash === readOnlyKeyHash) {
        return {
          id: 55,
          keyId: 'key-ro-55',
          userId: devUser.id,
          name: 'Readonly Key',
          roleScope: 'read',
          isActive: true,
        };
      }
      return null;
    },
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1',
    createApiRouter(() => {}, {
      authDeps,
      signingRegistry: createSigningKeyRegistry({ activeSigner: null, env: {} }),
      skipSeed: true,
    }),
  );

  const server = http.createServer(app);
  let baseUrl = '';

  after(() => {
    server.close();
  });

  it('lists providers without exposing secret key values', async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const res = await fetch(`${baseUrl}/api/v1/providers`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      providers: Array<{ id: string; isMock: boolean }>;
      agents: Array<{ name: string }>;
      signingConfigured: boolean;
    };
    const ids = body.providers.map((p) => p.id);
    assert.deepEqual(ids, ['gemini', 'mock']);
    assert.equal(body.agents.length, 5);
    assert.equal(body.signingConfigured, false);
    if (process.env.GEMINI_API_KEY) {
      const raw = JSON.stringify(body);
      assert.equal(raw.includes(process.env.GEMINI_API_KEY), false);
    }
  });

  it('enforces 401/403 on workflows/run and tamper-bundle-demo and 503 when Gemini key missing', async () => {
    const anonRun = await fetch(`${baseUrl}/api/v1/workflows/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Hello', provider: 'mock' }),
    });
    assert.equal(anonRun.status, 401);

    const readOnlyRun = await fetch(`${baseUrl}/api/v1/workflows/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': 'pf_readonly_test_key_12345',
      },
      body: JSON.stringify({ prompt: 'Hello', provider: 'mock' }),
    });
    assert.equal(readOnlyRun.status, 403);

    const anonTamper = await fetch(`${baseUrl}/api/v1/executions/exec-1/tamper-bundle-demo`, {
      method: 'POST',
    });
    assert.equal(anonTamper.status, 401);

    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const geminiNoKey = await fetch(`${baseUrl}/api/v1/workflows/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer dev-token',
        },
        body: JSON.stringify({ prompt: 'Live check', provider: 'gemini' }),
      });
      assert.equal(geminiNoKey.status, 503);
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }
  });
});
