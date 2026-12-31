import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import { db } from './src/db/index.ts';
import { executions, workflows } from './src/db/schema.ts';
import { createApiRouter } from './src/server/api-routes.ts';
import { createRealtimeServer, type WsAuthenticatedUser } from './src/server/realtime.ts';
import { getSigningKeyRegistry } from './src/server/signing.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function canAccessExecution(user: WsAuthenticatedUser, executionId: string): Promise<boolean> {
  if (user.role === 'admin') return true;
  const [execRow] = await db
    .select({
      workflowId: executions.workflowId,
      isDemo: executions.isDemo,
      triggeredBy: executions.triggeredBy,
    })
    .from(executions)
    .where(eq(executions.executionId, executionId));
  if (!execRow) return false;
  if (execRow.isDemo) return true;

  const [wfRow] = await db
    .select({ ownerId: workflows.ownerId })
    .from(workflows)
    .where(eq(workflows.id, execRow.workflowId));

  if (wfRow?.ownerId != null) {
    return wfRow.ownerId === user.userId;
  }
  return Boolean(user.label && execRow.triggeredBy === user.label);
}

async function bootstrap() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));

  const server = http.createServer(app);
  const realtime = createRealtimeServer({
    server,
    path: '/ws',
    canAccessExecution,
    isProduction,
  });

  // Public signing key discovery (exposes public keys ONLY — never private keys)
  app.get('/.well-known/proofflow-keys.json', (_req, res) => {
    const registry = getSigningKeyRegistry();
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      issuer: 'proofflow',
      algorithm: 'Ed25519',
      keys: registry.getPublicKeys().map((k) => ({
        keyId: k.keyId,
        algorithm: k.algorithm,
        status: k.status,
        publicKeyPem: k.publicKeyPem,
        jwk: k.jwk,
        createdAt: k.createdAt,
        rotatedAt: k.rotatedAt ?? null,
      })),
    });
  });

  app.use(
    '/api/v1',
    createApiRouter(realtime.broadcast, {
      issueWsTicket: realtime.issueTicket,
    }),
  );

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ProofFlow server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    realtime.close().finally(() => {
      server.close(() => process.exit(0));
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

bootstrap().catch((err) => {
  const safeName = err instanceof Error ? err.name : 'Error';
  console.error('Failed to start ProofFlow server:', safeName);
  process.exit(1);
});
