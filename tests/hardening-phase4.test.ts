import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { after, describe, it } from 'node:test';
import express from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { resolveSslConfig } from '../src/db/index.ts';
import {
  canAccessTenantResource,
  type AuthDependencies,
  type AuthRequest,
} from '../src/middleware/auth.ts';
import {
  createInMemoryRateLimitStore,
  createRateLimiter,
} from '../src/middleware/rate-limit.ts';
import { createApiRouter } from '../src/server/api-routes.ts';
import {
  recordSecurityAudit,
  type SecurityAuditInput,
} from '../src/server/audit-log.ts';
import { createRealtimeServer } from '../src/server/realtime.ts';
import { createSigningKeyRegistry } from '../src/server/signing.ts';
import {
  isBlockedIpAddress,
  validateExternalWebhookUrl,
} from '../src/server/url-safety.ts';
import { WebSocket } from 'ws';

describe('Hardening Phase 1 — Multi-Tenant User & Organization Isolation', () => {
  it('enforces owner, server-managed orgId, admin, and demo boundaries accurately', () => {
    const alice = { userId: 1, role: 'developer' as const, orgId: 'org-alpha', label: 'alice@example.com' };
    const alicePeer = { userId: 2, role: 'developer' as const, orgId: 'org-alpha', label: 'peer@example.com' };
    const bob = { userId: 3, role: 'developer' as const, orgId: 'org-beta', label: 'bob@example.com' };
    const solo = { userId: 4, role: 'developer' as const, orgId: null, label: 'solo@example.com' };
    const admin = { userId: 9, role: 'admin' as const, orgId: null, label: 'admin@example.com' };

    const privateAlpha = { isDemo: false, ownerId: 1, orgId: 'org-alpha', triggeredBy: 'alice@example.com' };
    const privateSolo = { isDemo: false, ownerId: 4, orgId: null, triggeredBy: 'solo@example.com' };
    const demoRun = { isDemo: true, ownerId: null, orgId: null, triggeredBy: 'system-demo' };

    // Demo read allowed for guests & users
    assert.equal(canAccessTenantResource(null, demoRun, 'read'), true);
    assert.equal(canAccessTenantResource(null, privateAlpha, 'read'), false);

    // Same user & same server-managed org allowed
    assert.equal(canAccessTenantResource(alice, privateAlpha, 'read'), true);
    assert.equal(canAccessTenantResource(alice, privateAlpha, 'write'), true);
    assert.equal(canAccessTenantResource(alicePeer, privateAlpha, 'read'), true);

    // Cross-org and cross-user denied
    assert.equal(canAccessTenantResource(bob, privateAlpha, 'read'), false);
    assert.equal(canAccessTenantResource(bob, privateAlpha, 'write'), false);
    assert.equal(canAccessTenantResource(alice, privateSolo, 'read'), false);
    assert.equal(canAccessTenantResource(solo, privateSolo, 'read'), true);

    // Admin allowed across tenants
    assert.equal(canAccessTenantResource(admin, privateAlpha, 'read'), true);
    assert.equal(canAccessTenantResource(admin, privateSolo, 'write'), true);
  });
});

describe('Hardening Phase 2 & 3 & 4 — API Key Expiry/Revocation, Ingestion Limits, Rate Limits & SSRF', () => {
  const auditEvents: SecurityAuditInput[] = [];
  const devUser: NonNullable<AuthRequest['userRecord']> = {
    id: 201,
    uid: 'uid-hardening-dev',
    email: 'hardening@example.com',
    displayName: 'Hardening Dev',
    role: 'developer',
    orgId: 'org-hardening',
  };

  const expiredKeyRaw = 'pf_expired_test_key_0000000001';
  const revokedKeyRaw = 'pf_revoked_test_key_0000000002';
  const validIngestRaw = 'pf_valid_ingest_key_0000000003';
  const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

  let touchCount = 0;
  const authDeps: AuthDependencies = {
    verifyIdToken: async (token: string) => {
      if (token === 'valid-dev-token') {
        return { uid: devUser.uid, email: devUser.email, email_verified: true } as unknown as DecodedIdToken;
      }
      throw new Error('Bad token');
    },
    getOrCreateUser: async () => devUser,
    lookupUserById: async (id: number) => (id === devUser.id ? devUser : null),
    lookupApiKey: async (keyHash: string) => {
      if (keyHash === sha(expiredKeyRaw)) {
        return {
          id: 1,
          keyId: 'key-exp-1',
          userId: devUser.id,
          roleScope: 'ingest',
          name: 'Expired',
          isActive: true,
          expiresAt: new Date(Date.now() - 60_000),
          revokedAt: null,
        };
      }
      if (keyHash === sha(revokedKeyRaw)) {
        return {
          id: 2,
          keyId: 'key-rev-2',
          userId: devUser.id,
          roleScope: 'ingest',
          name: 'Revoked',
          isActive: false,
          expiresAt: null,
          revokedAt: new Date(Date.now() - 60_000),
        };
      }
      if (keyHash === sha(validIngestRaw)) {
        return {
          id: 3,
          keyId: 'key-ok-3',
          userId: devUser.id,
          roleScope: 'ingest',
          name: 'Valid Ingest',
          isActive: true,
          expiresAt: new Date(Date.now() + 3600_000),
          revokedAt: null,
        };
      }
      return null;
    },
    touchApiKey: async () => {
      touchCount += 1;
    },
    auditWriter: async (entry) => {
      auditEvents.push(entry);
    },
  };

  const app = express();
  app.use(express.json({ limit: '512kb' }));
  app.use(
    '/api/v1',
    createApiRouter(() => {}, {
      authDeps,
      signingRegistry: createSigningKeyRegistry({ activeSigner: null, env: {} }),
      rateLimitStore: createInMemoryRateLimitStore(),
      rateLimitOverrides: {
        event_ingest: 2,
      },
      auditWriter: async (entry) => {
        auditEvents.push(entry);
      },
      skipSeed: true,
    }),
  );

  const server = http.createServer(app);
  let baseUrl = '';

  after(() => {
    server.close();
  });

  it('rejects expired and revoked API keys immediately with 401 and emits redacted audit events', async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const expRes = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': expiredKeyRaw },
      body: JSON.stringify({ name: 'Test WF', description: 'Valid description' }),
    });
    assert.equal(expRes.status, 401);

    const revRes = await fetch(`${baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': revokedKeyRaw },
      body: JSON.stringify({ name: 'Test WF', description: 'Valid description' }),
    });
    assert.equal(revRes.status, 401);
    assert.equal(touchCount, 0);

    // Wait briefly for fire-and-forget audit callbacks
    await new Promise((r) => setTimeout(r, 20));
    const actions = auditEvents.map((e) => e.action);
    assert.equal(actions.includes('auth.api_key_expired'), true);
    assert.equal(actions.includes('auth.api_key_invalid'), true);
    const dumped = JSON.stringify(auditEvents);
    assert.equal(dumped.includes(expiredKeyRaw), false);
    assert.equal(dumped.includes(revokedKeyRaw), false);
  });

  it('enforces event payload size cap (413) and HTTP 429 rate limits with Retry-After', async () => {
    const huge = 'x'.repeat(70_000);
    const oversizedRes = await fetch(`${baseUrl}/api/v1/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': validIngestRaw },
      body: JSON.stringify({
        executionId: 'exec-missing',
        agentName: 'Planner Agent',
        eventType: 'agent_start',
        label: 'Huge payload',
        inputPayload: { blob: huge },
      }),
    });
    assert.equal(oversizedRes.status, 413);

    // Second request hits limit (2 allowed), third triggers 429
    await fetch(`${baseUrl}/api/v1/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': validIngestRaw },
      body: JSON.stringify({ bad: true }),
    });
    const limitedRes = await fetch(`${baseUrl}/api/v1/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': validIngestRaw },
      body: JSON.stringify({ bad: true }),
    });
    assert.equal(limitedRes.status, 429);
    assert.ok(Number(limitedRes.headers.get('retry-after')) >= 1);
    assert.equal(limitedRes.headers.get('x-ratelimit-limit'), '2');
  });

  it('blocks SSRF webhook URLs and non-admin access to security audit logs', async () => {
    const badWebhook = await fetch(`${baseUrl}/api/v1/settings`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-dev-token',
      },
      body: JSON.stringify({
        notificationPrefs: {
          emailCritical: true,
          emailTampering: true,
          webhookEnabled: true,
          webhookUrl: 'http://169.254.169.254/latest/meta-data/',
          digestCadence: 'realtime',
        },
      }),
    });
    assert.equal(badWebhook.status, 400);

    const devAudit = await fetch(`${baseUrl}/api/v1/security/audit-logs`, {
      headers: { Authorization: 'Bearer valid-dev-token' },
    });
    assert.equal(devAudit.status, 403);
  });
});

describe('Hardening Phase 5, 6 & 7 — SSRF Rules, Audit Redaction, Rate Limiter, DB TLS & WS Org Isolation', () => {
  it('validates external URLs and blocks loopback, private, link-local, metadata, and IPv6 local addresses', () => {
    assert.equal(validateExternalWebhookUrl('').safe, true);
    assert.equal(validateExternalWebhookUrl('https://hooks.example.com/proofflow').safe, true);
    assert.equal(validateExternalWebhookUrl('ftp://example.com/file').safe, false);
    assert.equal(validateExternalWebhookUrl('javascript:alert(1)').safe, false);
    assert.equal(validateExternalWebhookUrl('https://user:pass@example.com/hook').safe, false);
    assert.equal(validateExternalWebhookUrl('http://localhost:8080/hook').safe, false);
    assert.equal(validateExternalWebhookUrl('http://127.0.0.1/admin').safe, false);
    assert.equal(validateExternalWebhookUrl('http://169.254.169.254/latest/meta-data').safe, false);
    assert.equal(validateExternalWebhookUrl('http://10.0.0.5/internal').safe, false);
    assert.equal(validateExternalWebhookUrl('http://172.16.0.1/internal').safe, false);
    assert.equal(validateExternalWebhookUrl('http://192.168.1.1/router').safe, false);
    assert.equal(validateExternalWebhookUrl('http://metadata.google.internal/computeMetadata/v1/').safe, false);
    assert.equal(isBlockedIpAddress('::1'), true);
    assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
    assert.equal(isBlockedIpAddress('fe80::1'), true);
    assert.equal(isBlockedIpAddress('fc00::1'), true);
    assert.equal(isBlockedIpAddress('8.8.8.8'), false);
  });

  it('redacts secrets in audit records and handles failing audit writers safely', async () => {
    let captured: SecurityAuditInput | null = null;
    await recordSecurityAudit(
      {
        action: 'ingestion.rejected',
        outcome: 'denied',
        reason: 'Rejected token pf_secretToken1234567890 and alice@example.com',
        metadata: { password: 'pw', apiKey: 'AIzaSyFakeKey123456789012345' },
      },
      async (entry) => {
        captured = entry;
      },
    );
    assert.ok(captured);
    const serialized = JSON.stringify(captured);
    assert.equal(serialized.includes('pf_secretToken1234567890'), false);
    assert.equal(serialized.includes('alice@example.com'), false);
    assert.equal(serialized.includes('AIzaSyFakeKey123456789012345'), false);
    assert.equal(serialized.includes('"password":"pw"'), false);

    // Must never throw when audit sink fails
    await assert.doesNotReject(() =>
      recordSecurityAudit({ action: 'test', outcome: 'failure' }, async () => {
        throw new Error('Sink offline');
      }),
    );
  });

  it('enforces TLS for remote database hosts in production and rejects SQL_SSL=false', () => {
    assert.throws(() =>
      resolveSslConfig('34.93.10.20', { NODE_ENV: 'production', SQL_SSL: 'false' }),
    );
    assert.deepEqual(
      resolveSslConfig('34.93.10.20', { NODE_ENV: 'production' }),
      { rejectUnauthorized: true },
    );
    assert.equal(resolveSslConfig('127.0.0.1', { NODE_ENV: 'production' }), false);
    assert.equal(resolveSslConfig('/cloudsql/proj:reg:inst', { NODE_ENV: 'production' }), false);
  });

  it('rate limiter unit isolates buckets and resets after window expires', () => {
    const store = createInMemoryRateLimitStore();
    const limiter = createRateLimiter(store);
    assert.equal(typeof limiter, 'function');
    const now = Date.now();
    assert.equal(store.consume('k1', 2, 1000, now).allowed, true);
    assert.equal(store.consume('k1', 2, 1000, now).allowed, true);
    const blocked = store.consume('k1', 2, 1000, now);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterSeconds >= 1, true);
    assert.equal(store.consume('k2', 2, 1000, now).allowed, true);
    assert.equal(store.consume('k1', 2, 1000, now + 1500).allowed, true);
  });

  it('isolates WebSocket broadcasts across organizations', async () => {
    const httpServer = http.createServer();
    const rt = createRealtimeServer({
      server: httpServer,
      path: '/ws',
      canAccessExecution: async (user, execId) =>
        execId === 'exec-org-a' && user.orgId === 'org-a',
      isProduction: false,
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address();
    assert(addr && typeof addr === 'object');
    const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

    const tPeerA = rt.issueTicket({ userId: 2, role: 'developer', orgId: 'org-a', label: 'peer-a' }).ticket;
    const tOrgB = rt.issueTicket({ userId: 3, role: 'developer', orgId: 'org-b', label: 'user-b' }).ticket;

    const wsA = new WebSocket(wsUrl, ['proofflow-v1', `pf-ticket-${tPeerA}`]);
    const wsB = new WebSocket(wsUrl, ['proofflow-v1', `pf-ticket-${tOrgB}`]);
    const receivedA: string[] = [];
    const receivedB: string[] = [];

    wsA.on('message', (d) => receivedA.push(d.toString()));
    wsB.on('message', (d) => receivedB.push(d.toString()));

    await Promise.all([
      new Promise<void>((r) => wsA.once('open', () => r())),
      new Promise<void>((r) => wsB.once('open', () => r())),
    ]);

    rt.broadcast(
      'execution_event',
      { executionId: 'exec-org-a', secret: 'org-a-only' },
      { executionId: 'exec-org-a', ownerUserId: 1, orgId: 'org-a', isDemo: false },
    );

    await new Promise((r) => setTimeout(r, 120));
    assert.equal(receivedA.some((m) => m.includes('org-a-only')), true);
    assert.equal(receivedB.some((m) => m.includes('org-a-only')), false);

    wsA.close();
    wsB.close();
    await rt.close();
    httpServer.close();
  });
});
