import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import { checkDbReadiness, closePool, db, isInMemoryDb } from './src/db/index.ts';
import { executions, workflows } from './src/db/schema.ts';
import { canAccessTenantResource } from './src/middleware/auth.ts';
import { createApiRouter } from './src/server/api-routes.ts';
import { logStructured, validateStartupEnv } from './src/server/env-config.ts';
import {
  buildAllowedOriginSet,
  createRealtimeServer,
  isOriginAllowed,
  type WsAuthenticatedUser,
} from './src/server/realtime.ts';
import { getSigningKeyRegistry } from './src/server/signing.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT?.trim() || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function canAccessExecution(user: WsAuthenticatedUser, executionId: string): Promise<boolean> {
  if (user.role === 'admin') return true;
  const [execRow] = await db
    .select({
      workflowId: executions.workflowId,
      isDemo: executions.isDemo,
      ownerId: executions.ownerId,
      orgId: executions.orgId,
      triggeredBy: executions.triggeredBy,
    })
    .from(executions)
    .where(eq(executions.executionId, executionId));
  if (!execRow) return false;
  if (execRow.isDemo) return true;

  const [wfRow] = await db
    .select({ ownerId: workflows.ownerId, orgId: workflows.orgId })
    .from(workflows)
    .where(eq(workflows.id, execRow.workflowId));

  return canAccessTenantResource(
    user,
    {
      isDemo: execRow.isDemo,
      ownerId: execRow.ownerId ?? wfRow?.ownerId ?? null,
      orgId: execRow.orgId ?? wfRow?.orgId ?? null,
      triggeredBy: execRow.triggeredBy,
    },
    'read',
  );
}

async function bootstrap() {
  // Fail fast on invalid configuration without ever logging secret values
  const envReport = validateStartupEnv();
  for (const warning of envReport.warnings) {
    logStructured('warn', 'env_warning', { message: warning });
  }
  if (envReport.errors.length > 0) {
    for (const error of envReport.errors) {
      logStructured('error', 'env_error', { message: error });
    }
    throw new Error('Invalid startup environment configuration. Check server logs.');
  }

  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  // Lightweight secret-safe operational metrics
  const startedAtMs = Date.now();
  const metrics = {
    totalRequests: 0,
    apiRequests: 0,
    apiErrors5xx: 0,
    apiErrors4xx: 0,
    totalApiDurationMs: 0,
  };

  const allowedOrigins = buildAllowedOriginSet(
    process.env.ALLOWED_CORS_ORIGINS
      ? process.env.ALLOWED_CORS_ORIGINS.split(',').map((s) => s.trim())
      : undefined,
  );

  // Request correlation ID, secure HTTP headers (iframe-safe: no X-Frame-Options), and secret-safe request logging
  app.use((req: Request & { requestId?: string }, res: Response, next: NextFunction) => {
    const reqStarted = Date.now();
    const incomingId = req.headers['x-request-id'];
    const reqId =
      typeof incomingId === 'string' && /^[A-Za-z0-9\-_.]{8,80}$/.test(incomingId.trim())
        ? incomingId.trim()
        : `req-${crypto.randomBytes(8).toString('hex')}`;
    req.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (isProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    metrics.totalRequests += 1;
    res.on('finish', () => {
      const durationMs = Date.now() - reqStarted;
      const reqPath = req.path;
      if (reqPath.startsWith('/api/')) {
        metrics.apiRequests += 1;
        metrics.totalApiDurationMs += durationMs;
        if (res.statusCode >= 500) metrics.apiErrors5xx += 1;
        else if (res.statusCode >= 400) metrics.apiErrors4xx += 1;

        // Log metadata only — never log prompts, request bodies, auth headers, or keys
        if (isProduction || res.statusCode >= 400 || process.env.LOG_LEVEL === 'debug') {
          logStructured(res.statusCode >= 500 ? 'error' : 'info', 'http_request', {
            requestId: reqId,
            method: req.method,
            path: reqPath,
            status: res.statusCode,
            durationMs,
          });
        }
      }
    });

    next();
  });

  // Strict CORS allowlist (never wildcard on authenticated routes)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin) {
      const forwardedHost =
        typeof req.headers['x-forwarded-host'] === 'string'
          ? req.headers['x-forwarded-host']
          : undefined;
      if (isOriginAllowed(origin, req.headers.host, forwardedHost, allowedOrigins, isProduction)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Authorization, Content-Type, X-API-Key, X-Request-Id, Idempotency-Key',
        );
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      } else if (req.method === 'OPTIONS') {
        res.status(403).end();
        return;
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Liveness & readiness probes (no sensitive config or credentials exposed)
  const livenessHandler = (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'proofflow',
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
    });
  };
  app.get('/health', livenessHandler);
  app.get('/healthz', livenessHandler);

  const server = http.createServer(app);
  // Bounded timeouts protect against slowloris and hung connections
  server.requestTimeout = 30_000;
  server.headersTimeout = 35_000;
  server.keepAliveTimeout = 65_000;

  const realtime = createRealtimeServer({
    server,
    path: '/ws',
    canAccessExecution,
    isProduction,
  });

  const readinessHandler = async (_req: Request, res: Response) => {
    const dbCheck = await checkDbReadiness();
    const registry = getSigningKeyRegistry();
    const avgApiLatencyMs =
      metrics.apiRequests > 0 ? Math.round(metrics.totalApiDurationMs / metrics.apiRequests) : 0;

    if (!dbCheck.ok) {
      res.status(503).json({
        status: 'unavailable',
        database: 'down',
        latencyMs: dbCheck.latencyMs,
      });
      return;
    }

    res.json({
      status: 'ready',
      service: 'proofflow',
      database: isInMemoryDb ? 'in_memory' : 'ok',
      latencyMs: dbCheck.latencyMs,
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      signingKeyConfigured: Boolean(registry.activeSigner),
      irysIntegrationMode: 'local_adapter',
      liveIrysNetworkConnected: false,
      wsConnections: realtime.wss.clients.size,
      metrics: {
        totalRequests: metrics.totalRequests,
        apiRequests: metrics.apiRequests,
        apiErrors4xx: metrics.apiErrors4xx,
        apiErrors5xx: metrics.apiErrors5xx,
        avgApiLatencyMs,
      },
    });
  };
  app.get('/ready', readinessHandler);
  app.get('/readyz', readinessHandler);

  // Tightened JSON body limit (individual event payloads are further capped in api-routes)
  app.use(express.json({ limit: '256kb' }));
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const e = err as { type?: string; status?: number };
    if (e?.type === 'entity.too.large' || e?.status === 413) {
      res.status(413).json({ error: 'Request payload exceeds maximum allowed size.' });
      return;
    }
    if (err instanceof SyntaxError && e?.status === 400) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    next(err);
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

  // Return clean JSON 404 for unknown API paths instead of SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Never leak stack traces or internal details on uncaught route errors
  app.use((err: unknown, req: Request & { requestId?: string }, res: Response, _next: NextFunction) => {
    logStructured('error', 'unhandled_error', {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      errorName: err instanceof Error ? err.name : 'Error',
    });
    if (res.headersSent) return;
    res.status(500).json({
      error: 'Internal server error.',
      requestId: req.requestId,
    });
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      logStructured('error', 'frontend_dist_missing', {
        message: 'Compiled frontend dist/index.html not found. Run "npm run build" before starting in production.',
      });
    }
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        index: false,
      }),
    );
    app.get('*', (_req, res) => {
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).json({
          error: 'Frontend build (dist/index.html) is missing. Run "npm run build" during deployment.',
        });
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath);
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    logStructured('info', 'server_started', {
      url: `http://0.0.0.0:${PORT}`,
      environment: isProduction ? 'production' : 'development',
      databaseMode: envReport.databaseMode,
      signingKeyConfigured: envReport.signingKeyConfigured,
      geminiConfigured: envReport.geminiConfigured,
      irysMode: envReport.irysMode,
    });
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logStructured('info', 'server_shutdown_started', { signal });
    const forceTimer = setTimeout(() => {
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    realtime
      .close()
      .catch(() => {})
      .finally(() => {
        server.close(() => {
          closePool()
            .catch(() => {})
            .finally(() => {
              clearTimeout(forceTimer);
              logStructured('info', 'server_shutdown_complete');
              process.exit(0);
            });
        });
      });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  const safeName = err instanceof Error ? err.name : 'Error';
  logStructured('error', 'server_boot_failed', { errorName: safeName });
  process.exit(1);
});
