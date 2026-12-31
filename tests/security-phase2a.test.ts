import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import WebSocket from 'ws';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { db } from '../src/db/index.ts';
import {
  canMintApiKeyScope,
  createAuthHandlers,
  getOrCreateUserFromToken,
  hashApiKey,
  isBootstrapAdminEmail,
  isTamperDemoEnabled,
  type AuthDependencies,
} from '../src/middleware/auth.ts';
import { createApiRouter } from '../src/server/api-routes.ts';
import {
  createRealtimeServer,
  WS_SUBPROTOCOL,
  WS_TICKET_PREFIX,
  type BroadcastTarget,
  type WsAuthenticatedUser,
} from '../src/server/realtime.ts';

function fakeToken(overrides: Partial<DecodedIdToken> & { uid: string; email?: string }): DecodedIdToken {
  return {
    aud: 'test-project',
    auth_time: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    firebase: { identities: {}, sign_in_provider: 'google.com' },
    iat: Math.floor(Date.now() / 1000),
    iss: 'https://securetoken.google.com/test-project',
    sub: overrides.uid,
    email_verified: true,
    ...overrides,
  } as DecodedIdToken;
}

interface TestUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: 'admin' | 'developer' | 'auditor';
}

interface TestApiKey {
  id: number;
  keyId: string;
  userId: number;
  roleScope: string;
  name: string;
  isActive: boolean;
}

function buildTestAuthDeps(usersByToken: Record<string, TestUser>, keysByRaw: Record<string, TestApiKey>): AuthDependencies {
  const usersById = new Map<number, TestUser>();
  for (const u of Object.values(usersByToken)) {
    usersById.set(u.id, u);
  }
  const keysByHash = new Map<string, TestApiKey>();
  for (const [raw, k] of Object.entries(keysByRaw)) {
    keysByHash.set(hashApiKey(raw), k);
  }
  return {
    verifyIdToken: async (token) => {
      const user = usersByToken[token];
      if (!user) throw new Error('Invalid token');
      return fakeToken({ uid: user.uid, email: user.email, name: user.displayName });
    },
    getOrCreateUser: async (decoded) => {
      const found = Array.from(usersById.values()).find((u) => u.uid === decoded.uid);
      if (!found) throw new Error('Unknown user');
      return found;
    },
    lookupApiKey: async (digest) => keysByHash.get(digest) ?? null,
    touchApiKey: async () => {},
    lookupUserById: async (userId) => usersById.get(userId) ?? null,
  };
}

function createSelectChain(rows: unknown[]) {
  const result = Promise.resolve(rows);
  const chain: Record<string, unknown> = {
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    then: result.then.bind(result),
    catch: result.catch.bind(result),
    finally: result.finally.bind(result),
  };
  return chain;
}

function createUpdateChain(rows: unknown[] = []) {
  const result = Promise.resolve(rows);
  const chain: Record<string, unknown> = {
    set: () => chain,
    where: () => chain,
    returning: () => Promise.resolve(rows),
    then: result.then.bind(result),
    catch: result.catch.bind(result),
    finally: result.finally.bind(result),
  };
  return chain;
}

function createInsertChain(rows: unknown[] = []) {
  const result = Promise.resolve(rows);
  const chain: Record<string, unknown> = {
    values: () => chain,
    onConflictDoUpdate: () => chain,
    returning: () => Promise.resolve(rows),
    then: result.then.bind(result),
    catch: result.catch.bind(result),
    finally: result.finally.bind(result),
  };
  return chain;
}

async function startTestApp(options: {
  authDeps: AuthDependencies;
  issueWsTicket?: (user: WsAuthenticatedUser) => { ticket: string; expiresInMs: number };
}) {
  const broadcasts: Array<{ eventType: string; payload: unknown; target?: BroadcastTarget }> = [];
  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1',
    createApiRouter(
      (eventType, payload, target) => {
        broadcasts.push({ eventType, payload, target });
      },
      {
        authDeps: options.authDeps,
        issueWsTicket: options.issueWsTicket,
        skipSeed: true,
      },
    ),
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    broadcasts,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('Phase 2A — Authentication, Authorization & Mutation Guards', () => {
  const devUser: TestUser = { id: 1, uid: 'uid-dev', email: 'dev@example.com', displayName: 'Dev', role: 'developer' };
  const adminUser: TestUser = { id: 2, uid: 'uid-admin', email: 'admin@example.com', displayName: 'Admin', role: 'admin' };
  const auditorUser: TestUser = { id: 3, uid: 'uid-auditor', email: 'audit@example.com', displayName: 'Auditor', role: 'auditor' };

  const usersByToken = {
    'tok-dev': devUser,
    'tok-admin': adminUser,
    'tok-auditor': auditorUser,
  };

  const keysByRaw: Record<string, TestApiKey> = {
    'pf_read_key': { id: 10, keyId: 'key-read', userId: devUser.id, roleScope: 'read', name: 'Read Key', isActive: true },
    'pf_ingest_key': { id: 11, keyId: 'key-ingest', userId: devUser.id, roleScope: 'ingest', name: 'Ingest Key', isActive: true },
    'pf_revoked_key': { id: 12, keyId: 'key-rev', userId: devUser.id, roleScope: 'ingest', name: 'Revoked Key', isActive: false },
    'pf_admin_key': { id: 13, keyId: 'key-adm', userId: adminUser.id, roleScope: 'admin', name: 'Admin Key', isActive: true },
  };

  const savedEnv = { ...process.env };
  let appHandle: Awaited<ReturnType<typeof startTestApp>>;

  beforeEach(async () => {
    process.env.NODE_ENV = 'test';
    delete process.env.ENABLE_TAMPER_DEMO;
    delete process.env.ADMIN_EMAILS;
    appHandle = await startTestApp({
      authDeps: buildTestAuthDeps(usersByToken, keysByRaw),
      issueWsTicket: () => ({ ticket: 'test-ticket-1234567890', expiresInMs: 30_000 }),
    });
  });

  afterEach(async () => {
    mock.restoreAll();
    process.env = { ...savedEnv };
    await appHandle.close();
  });

  it('rejects all anonymous mutating requests with 401', async () => {
    const endpoints: Array<[string, string, unknown?]> = [
      ['POST', '/api/v1/workflows', { name: 'Test WF', description: 'Valid description' }],
      ['POST', '/api/v1/executions', { workflowId: 'wf-1', prompt: 'Hello' }],
      ['POST', '/api/v1/events', { executionId: 'exec-1', agentName: 'A', eventType: 'agent_start', label: 'Start' }],
      ['POST', '/api/v1/executions/exec-1/verify'],
      ['POST', '/api/v1/executions/exec-1/tamper-demo', {}],
      ['POST', '/api/v1/executions/exec-1/restore-demo'],
      ['POST', '/api/v1/demo/run', { prompt: 'Test prompt here' }],
      ['PATCH', '/api/v1/anomalies/alt-1', { status: 'acknowledged' }],
      ['POST', '/api/v1/ws-ticket'],
      ['POST', '/api/v1/api-keys', { name: 'Key 1', roleScope: 'read' }],
    ];

    for (const [method, urlPath, body] of endpoints) {
      const res = await fetch(`${appHandle.baseUrl}${urlPath}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 for anonymous ${method} ${urlPath}, got ${res.status}`);
    }
  });

  it('rejects invalid bearer token with 401', async () => {
    const res = await fetch(`${appHandle.baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer invalid-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Test WF', description: 'Valid description' }),
    });
    assert.equal(res.status, 401);
  });

  it('rejects auditor user on write mutation with 403', async () => {
    const res = await fetch(`${appHandle.baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-auditor',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Test WF', description: 'Valid description' }),
    });
    assert.equal(res.status, 403);
  });

  it('rejects read-only API key on create execution, submit events, and create workflow with 403', async () => {
    const createExec = await fetch(`${appHandle.baseUrl}/api/v1/executions`, {
      method: 'POST',
      headers: { 'X-API-Key': 'pf_read_key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ workflowId: 'wf-1', prompt: 'Hello world' }),
    });
    assert.equal(createExec.status, 403);

    const postEvent = await fetch(`${appHandle.baseUrl}/api/v1/events`, {
      method: 'POST',
      headers: { 'X-API-Key': 'pf_read_key', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        executionId: 'exec-1',
        agentName: 'Planner',
        eventType: 'agent_start',
        label: 'Start',
      }),
    });
    assert.equal(postEvent.status, 403);

    const createWf = await fetch(`${appHandle.baseUrl}/api/v1/workflows`, {
      method: 'POST',
      headers: { 'X-API-Key': 'pf_read_key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test WF', description: 'Valid description' }),
    });
    assert.equal(createWf.status, 403);
  });

  it('rejects revoked API key with 401', async () => {
    const res = await fetch(`${appHandle.baseUrl}/api/v1/executions`, {
      method: 'POST',
      headers: { 'X-API-Key': 'pf_revoked_key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ workflowId: 'wf-1', prompt: 'Hello world' }),
    });
    assert.equal(res.status, 401);
  });

  it('blocks ingest API key from updating security anomalies (403)', async () => {
    const res = await fetch(`${appHandle.baseUrl}/api/v1/anomalies/alt-1`, {
      method: 'PATCH',
      headers: { 'X-API-Key': 'pf_ingest_key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'acknowledged' }),
    });
    assert.equal(res.status, 403);
  });

  it('blocks non-admin developer from updating broken_hash_chain integrity alerts (403)', async () => {
    mock.method(db, 'select', () =>
      createSelectChain([
        {
          id: 99,
          alertId: 'alt-cry-1',
          executionId: null,
          executionRef: 'exec-real',
          anomalyType: 'broken_hash_chain',
          severity: 'critical',
        },
      ]),
    );

    const res = await fetch(`${appHandle.baseUrl}/api/v1/anomalies/alt-cry-1`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'acknowledged' }),
    });
    assert.equal(res.status, 403);
  });

  it('enforces demo tamper/restore feature flag and blocks production unconditionally', async () => {
    assert.equal(isTamperDemoEnabled({ NODE_ENV: 'production', ENABLE_TAMPER_DEMO: 'true' }), false);
    assert.equal(isTamperDemoEnabled({ NODE_ENV: 'development' }), false);
    assert.equal(isTamperDemoEnabled({ NODE_ENV: 'development', ENABLE_TAMPER_DEMO: 'true' }), true);

    // Flag unset -> 403
    const disabledRes = await fetch(`${appHandle.baseUrl}/api/v1/executions/exec-demo/tamper-demo`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(disabledRes.status, 403);

    const injectRes = await fetch(`${appHandle.baseUrl}/api/v1/demo/run`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Test prompt here', injectTamper: true }),
    });
    assert.equal(injectRes.status, 403);

    // Production overrides ENABLE_TAMPER_DEMO=true -> 403
    process.env.NODE_ENV = 'production';
    process.env.ENABLE_TAMPER_DEMO = 'true';
    const prodRes = await fetch(`${appHandle.baseUrl}/api/v1/executions/exec-demo/tamper-demo`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(prodRes.status, 403);
  });

  it('blocks tampering and restoring real (isDemo: false) executions with 403 even when flag is enabled', async () => {
    process.env.NODE_ENV = 'test';
    process.env.ENABLE_TAMPER_DEMO = 'true';
    mock.method(db, 'select', () =>
      createSelectChain([
        {
          id: 50,
          executionId: 'exec-real-1',
          workflowId: 1,
          isDemo: false,
        },
      ]),
    );

    const tamperRes = await fetch(`${appHandle.baseUrl}/api/v1/executions/exec-real-1/tamper-demo`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(tamperRes.status, 403);

    const restoreRes = await fetch(`${appHandle.baseUrl}/api/v1/executions/exec-real-1/restore-demo`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(restoreRes.status, 403);
  });

  it('allows tampering a demo execution (isDemo: true) when feature flag is enabled in non-production', async () => {
    process.env.NODE_ENV = 'test';
    process.env.ENABLE_TAMPER_DEMO = 'true';

    let selectCall = 0;
    mock.method(db, 'select', () => {
      selectCall += 1;
      if (selectCall === 1) {
        return createSelectChain([{ id: 60, executionId: 'exec-demo-1', workflowId: 1, isDemo: true }]);
      }
      return createSelectChain([
        {
          id: 601,
          eventId: 'evt-demo-1',
          executionId: 60,
          sequenceIndex: 0,
          outputPayload: { ok: true },
          originalBackup: null,
          status: 'success',
          label: 'Demo Event',
        },
      ]);
    });
    mock.method(db, 'update', () => createUpdateChain([]));

    const res = await fetch(`${appHandle.baseUrl}/api/v1/executions/exec-demo-1/tamper-demo`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId: 'evt-demo-1' }),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { modifiedEventId: string };
    assert.equal(data.modifiedEventId, 'evt-demo-1');
  });

  it('prevents developer from minting admin API keys (403) and enforces scope matrix', async () => {
    assert.equal(canMintApiKeyScope('auditor', 'read'), true);
    assert.equal(canMintApiKeyScope('auditor', 'ingest'), false);
    assert.equal(canMintApiKeyScope('auditor', 'admin'), false);
    assert.equal(canMintApiKeyScope('developer', 'read'), true);
    assert.equal(canMintApiKeyScope('developer', 'ingest'), true);
    assert.equal(canMintApiKeyScope('developer', 'admin'), false);
    assert.equal(canMintApiKeyScope('admin', 'admin'), true);

    const authHandlers = createAuthHandlers(buildTestAuthDeps(usersByToken, keysByRaw));
    assert(authHandlers.requireScope);

    // Stub DB lookup inside POST /api-keys (which calls getOrCreateUserFromToken)
    mock.method(db, 'select', () => createSelectChain([devUser]));
    const devMintAdminRes = await fetch(`${appHandle.baseUrl}/api/v1/api-keys`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Escalated Key', roleScope: 'admin' }),
    });
    assert.equal(devMintAdminRes.status, 403);
  });

  it('provisions ordinary new Firebase users as developer and only verified ADMIN_EMAILS as admin', async () => {
    assert.equal(isBootstrapAdminEmail('boss@example.com', true, 'boss@example.com'), true);
    assert.equal(isBootstrapAdminEmail('boss@example.com', false, 'boss@example.com'), false);
    assert.equal(isBootstrapAdminEmail('normal@example.com', true, 'boss@example.com'), false);

    const insertedRoles: string[] = [];
    mock.method(db, 'select', () => createSelectChain([]));
    mock.method(db, 'insert', () => ({
      values: (val: { role: string; uid: string; email: string }) => {
        insertedRoles.push(val.role);
        return createInsertChain([{ id: 100, ...val, displayName: 'New' }]);
      },
    }));

    const ordinary = await getOrCreateUserFromToken(
      fakeToken({ uid: 'new-dev', email: 'newdev@example.com', email_verified: true }),
      'boss@example.com',
    );
    assert.equal(ordinary.role, 'developer');

    const unverifiedBoss = await getOrCreateUserFromToken(
      fakeToken({ uid: 'fake-boss', email: 'boss@example.com', email_verified: false }),
      'boss@example.com',
    );
    assert.equal(unverifiedBoss.role, 'developer');

    const verifiedBoss = await getOrCreateUserFromToken(
      fakeToken({ uid: 'real-boss', email: 'boss@example.com', email_verified: true }),
      'BOSS@example.com,other@example.com',
    );
    assert.equal(verifiedBoss.role, 'admin');
    assert.deepEqual(insertedRoles, ['developer', 'developer', 'admin']);
  });

  it('allows developer to mint ingest key, admin to mint admin key, and issues WS tickets to authenticated callers', async () => {
    let selectCall = 0;
    mock.method(db, 'select', () => {
      selectCall += 1;
      // First call for dev user, second call for admin user
      return createSelectChain([selectCall === 1 ? devUser : adminUser]);
    });
    mock.method(db, 'insert', () => ({
      values: (val: Record<string, unknown>) =>
        createInsertChain([
          {
            ...val,
            createdAt: new Date(),
          },
        ]),
    }));

    const devKeyRes = await fetch(`${appHandle.baseUrl}/api/v1/api-keys`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dev Ingest Key', roleScope: 'ingest' }),
    });
    assert.equal(devKeyRes.status, 201);

    const adminKeyRes = await fetch(`${appHandle.baseUrl}/api/v1/api-keys`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Admin Key', roleScope: 'admin' }),
    });
    assert.equal(adminKeyRes.status, 201);

    const ticketRes = await fetch(`${appHandle.baseUrl}/api/v1/ws-ticket`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-dev' },
    });
    assert.equal(ticketRes.status, 200);
    const ticketBody = (await ticketRes.json()) as { ticket?: string; subprotocol?: string; expiresInMs?: number };
    assert(ticketBody.ticket && ticketBody.ticket.length > 0);
    assert.equal(ticketBody.subprotocol, WS_SUBPROTOCOL);
  });

  it('blocks developer from creating executions or posting events on another user private workflow', async () => {
    mock.method(db, 'select', () =>
      createSelectChain([
        {
          id: 77,
          workflowId: 'wf-admin-private',
          ownerId: adminUser.id,
          isDemo: false,
        },
      ]),
    );

    const execRes = await fetch(`${appHandle.baseUrl}/api/v1/executions`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ workflowId: 'wf-admin-private', prompt: 'Unauthorized attempt' }),
    });
    assert.equal(execRes.status, 403);

    mock.restoreAll();
    let call = 0;
    mock.method(db, 'select', () => {
      call += 1;
      if (call === 1) {
        return createSelectChain([
          {
            id: 88,
            executionId: 'exec-admin-private',
            workflowId: 77,
            isDemo: false,
            triggeredBy: adminUser.email,
          },
        ]);
      }
      return createSelectChain([{ id: 77, workflowId: 'wf-admin-private', ownerId: adminUser.id, isDemo: false }]);
    });

    const evRes = await fetch(`${appHandle.baseUrl}/api/v1/events`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        executionId: 'exec-admin-private',
        agentName: 'Intruder',
        eventType: 'agent_start',
        label: 'Spoofed step',
      }),
    });
    assert.equal(evRes.status, 403);
  });
});

describe('Phase 2A — WebSocket Security (WS-001)', () => {
  let server: http.Server;
  let realtime: ReturnType<typeof createRealtimeServer>;
  let wsUrl: string;

  const userA: WsAuthenticatedUser = { userId: 1, role: 'developer', uid: 'uid-a', email: 'a@example.com', label: 'a@example.com' };
  const userB: WsAuthenticatedUser = { userId: 2, role: 'developer', uid: 'uid-b', email: 'b@example.com', label: 'b@example.com' };
  const admin: WsAuthenticatedUser = { userId: 3, role: 'admin', uid: 'uid-admin', email: 'admin@example.com', label: 'admin@example.com' };

  const execOwners: Record<string, { ownerUserId: number; isDemo: boolean }> = {
    'exec-a': { ownerUserId: userA.userId, isDemo: false },
    'exec-b': { ownerUserId: userB.userId, isDemo: false },
    'exec-demo': { ownerUserId: admin.userId, isDemo: true },
  };

  beforeEach(async () => {
    server = http.createServer();
    realtime = createRealtimeServer({
      server,
      path: '/ws',
      allowedOrigins: ['https://app.proofflow.test'],
      isProduction: true,
      maxPerUser: 2,
      canAccessExecution: async (user, executionId) => {
        if (user.role === 'admin') return true;
        const meta = execOwners[executionId];
        if (!meta) return false;
        return meta.isDemo || meta.ownerUserId === user.userId;
      },
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
  });

  afterEach(async () => {
    await realtime.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function openRawWs(
    protocols?: string[],
    origin?: string,
  ): Promise<{ ws: WebSocket; waitFor: (predicate: (msg: Record<string, unknown>) => boolean, timeoutMs?: number) => Promise<Record<string, unknown>>; messages: Record<string, unknown>[] }> {
    return new Promise((resolve, reject) => {
      const messages: Record<string, unknown>[] = [];
      const waiters: Array<{
        predicate: (msg: Record<string, unknown>) => boolean;
        resolve: (msg: Record<string, unknown>) => void;
        timer: ReturnType<typeof setTimeout>;
      }> = [];
      const ws = new WebSocket(wsUrl, protocols, origin ? { headers: { Origin: origin } } : undefined);
      ws.on('message', (data) => {
        const parsed = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
        messages.push(parsed);
        for (let i = waiters.length - 1; i >= 0; i -= 1) {
          if (waiters[i].predicate(parsed)) {
            const [w] = waiters.splice(i, 1);
            clearTimeout(w.timer);
            w.resolve(parsed);
          }
        }
      });
      const waitFor = (predicate: (msg: Record<string, unknown>) => boolean, timeoutMs = 1500) => {
        const existing = messages.find(predicate);
        if (existing) return Promise.resolve(existing);
        return new Promise<Record<string, unknown>>((res, rej) => {
          const timer = setTimeout(() => {
            const idx = waiters.findIndex((w) => w.resolve === res);
            if (idx >= 0) waiters.splice(idx, 1);
            rej(new Error('WS_MESSAGE_TIMEOUT'));
          }, timeoutMs);
          waiters.push({ predicate, resolve: res, timer });
        });
      };
      ws.once('open', () => resolve({ ws, waitFor, messages }));
      ws.once('error', reject);
      ws.once('unexpected-response', (_req, res) => {
        reject(new Error(`HTTP_${res.statusCode}`));
      });
    });
  }

  it('rejects anonymous connection with HTTP 401', async () => {
    await assert.rejects(() => openRawWs([WS_SUBPROTOCOL]), /HTTP_401/);
  });

  it('rejects invalid Origin with HTTP 403', async () => {
    const { ticket } = realtime.issueTicket(userA);
    await assert.rejects(
      () => openRawWs([WS_SUBPROTOCOL, `${WS_TICKET_PREFIX}${ticket}`], 'https://evil.example'),
      /HTTP_403/,
    );
  });

  it('rejects ticket reuse with HTTP 401 (single-use)', async () => {
    const { ticket } = realtime.issueTicket(userA);
    const conn1 = await openRawWs([WS_SUBPROTOCOL, `${WS_TICKET_PREFIX}${ticket}`], 'https://app.proofflow.test');
    await assert.rejects(
      () => openRawWs([WS_SUBPROTOCOL, `${WS_TICKET_PREFIX}${ticket}`], 'https://app.proofflow.test'),
      /HTTP_401/,
    );
    conn1.ws.close();
  });

  it('enforces per-user connection limits with HTTP 429', async () => {
    const t1 = realtime.issueTicket(userA).ticket;
    const t2 = realtime.issueTicket(userA).ticket;
    const t3 = realtime.issueTicket(userA).ticket;
    const conn1 = await openRawWs([WS_SUBPROTOCOL, `${WS_TICKET_PREFIX}${t1}`], 'https://app.proofflow.test');
    const conn2 = await openRawWs([WS_SUBPROTOCOL, `${WS_TICKET_PREFIX}${t2}`], 'https://app.proofflow.test');
    await assert.rejects(
      () => openRawWs([WS_SUBPROTOCOL, `${WS_TICKET_PREFIX}${t3}`], 'https://app.proofflow.test'),
      /HTTP_429/,
    );
    conn1.ws.close();
    conn2.ws.close();
  });

  it('blocks User A from subscribing to or receiving User B execution events, while delivering authorized events', async () => {
    const ticketA = realtime.issueTicket(userA).ticket;
    const ticketB = realtime.issueTicket(userB).ticket;

    const connA = await openRawWs([WS_SUBPROTOCOL, `${WS_TICKET_PREFIX}${ticketA}`], 'https://app.proofflow.test');
    const connB = await openRawWs([WS_SUBPROTOCOL, `${WS_TICKET_PREFIX}${ticketB}`], 'https://app.proofflow.test');

    await connA.waitFor((m) => m.type === 'connected');
    await connB.waitFor((m) => m.type === 'connected');

    // User A tries to subscribe to User B's execution -> FORBIDDEN
    connA.ws.send(JSON.stringify({ type: 'subscribe', executionId: 'exec-b' }));
    const errMsg = await connA.waitFor((m) => m.type === 'error');
    assert.equal(errMsg.code, 'FORBIDDEN');

    // User B subscribes to their own execution -> subscribed
    connB.ws.send(JSON.stringify({ type: 'subscribe', executionId: 'exec-b' }));
    await connB.waitFor((m) => m.type === 'subscribed');

    // Broadcast event for User B's execution
    realtime.broadcast(
      'execution_event',
      { executionId: 'exec-b', eventId: 'evt-secret-1', label: 'Private Step' },
      { executionId: 'exec-b', ownerUserId: userB.userId, isDemo: false },
    );

    const received = await connB.waitFor((m) => m.type === 'execution_event');
    assert.equal((received.payload as { eventId: string }).eventId, 'evt-secret-1');
    await new Promise((resolve) => setTimeout(resolve, 150));
    const leaked = connA.messages.some((m) => m.type === 'execution_event');
    assert.equal(leaked, false, 'User A must NOT receive User B execution events');

    connA.ws.close();
    connB.ws.close();
  });

  it('delivers untargeted events only to admins and demo events to authorized subscribers', async () => {
    const ticketA = realtime.issueTicket(userA).ticket;
    const ticketAdmin = realtime.issueTicket(admin).ticket;

    const connA = await openRawWs([WS_SUBPROTOCOL, `${WS_TICKET_PREFIX}${ticketA}`], 'https://app.proofflow.test');
    const connAdmin = await openRawWs([WS_SUBPROTOCOL, `${WS_TICKET_PREFIX}${ticketAdmin}`], 'https://app.proofflow.test');

    await connA.waitFor((m) => m.type === 'connected');
    await connAdmin.waitFor((m) => m.type === 'connected');

    realtime.broadcast('internal_notice', { note: 'admin-only default' });
    await connAdmin.waitFor((m) => m.type === 'internal_notice');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(
      connA.messages.some((m) => m.type === 'internal_notice'),
      false,
      'Untargeted broadcast must default-deny non-admin users',
    );

    connA.ws.send(JSON.stringify({ type: 'subscribe', executionId: 'exec-demo' }));
    await connA.waitFor((m) => m.type === 'subscribed');
    realtime.broadcast(
      'execution_event',
      { executionId: 'exec-demo', eventId: 'evt-demo-1' },
      { executionId: 'exec-demo', isDemo: true },
    );
    await connA.waitFor((m) => m.type === 'execution_event');

    connA.ws.close();
    connAdmin.ws.close();
  });
});
