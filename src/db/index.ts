import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';
import { createInMemoryDb } from './in-memory.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const databaseUrl = process.env['DATABASE_URL']?.trim();
const hasConfiguredPostgres = Boolean(databaseUrl || process.env['SQL_HOST']?.trim());
export const isInMemoryDb = !hasConfiguredPostgres;

function isLocalOrSocketHost(host: string | undefined): boolean {
  if (!host) return true;
  return host.startsWith('/') || host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function extractHostFromUrl(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

export function resolveSslConfig(
  host: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): false | { rejectUnauthorized: boolean } {
  const isProd = env.NODE_ENV === 'production';
  const localOrSocket = isLocalOrSocketHost(host);

  if (env.SQL_SSL === 'false') {
    // Refuse to silently disable TLS for remote TCP hosts in production.
    if (isProd && !localOrSocket) {
      throw new Error('SQL_SSL=false is prohibited for remote database hosts in production.');
    }
    return false;
  }

  if (localOrSocket) {
    return false;
  }

  return { rejectUnauthorized: true };
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min) return fallback;
  return Math.min(Math.floor(n), max);
}

export const createPool = () => {
  if (!global._postgresPool) {
    const connUrl = process.env['DATABASE_URL']?.trim();
    const sqlHost = process.env['SQL_HOST']?.trim();
    const targetHost = connUrl ? extractHostFromUrl(connUrl) : sqlHost;
    const poolMax = parsePositiveInt(process.env['SQL_POOL_MAX'], 10, 1, 50);
    const idleTimeoutMillis = parsePositiveInt(process.env['SQL_IDLE_TIMEOUT_MS'], 30_000, 1_000, 300_000);
    const connectionTimeoutMillis = parsePositiveInt(
      process.env['SQL_CONNECT_TIMEOUT_MS'],
      15_000,
      1_000,
      60_000,
    );
    const statementTimeoutMs = parsePositiveInt(
      process.env['SQL_STATEMENT_TIMEOUT_MS'],
      30_000,
      1_000,
      120_000,
    );

    const commonConfig = {
      ssl: resolveSslConfig(targetHost),
      max: poolMax,
      idleTimeoutMillis,
      connectionTimeoutMillis,
      options: `-c statement_timeout=${statementTimeoutMs}`,
    };

    global._postgresPool = connUrl
      ? new Pool({ connectionString: connUrl, ...commonConfig })
      : new Pool({
          host: sqlHost,
          user: process.env['SQL_USER'],
          password: process.env['SQL_PASSWORD'],
          database: process.env['SQL_DB_NAME'],
          ...commonConfig,
        });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err instanceof Error ? err.name : 'Error');
    });
  }
  return global._postgresPool;
};

let pool: Pool | null = null;
let dbInstance: ReturnType<typeof drizzle<typeof schema>>;

if (hasConfiguredPostgres) {
  pool = createPool();
  dbInstance = drizzle(pool, { schema });
} else {
  console.warn(
    '[AI Studio] SQL_HOST not configured — using in-memory database (data resets on restart). Provision Cloud SQL for persistence.',
  );
  dbInstance = createInMemoryDb();
}

export const db = dbInstance;

export async function checkDbReadiness(): Promise<{ ok: boolean; latencyMs: number }> {
  if (isInMemoryDb || !pool) {
    return { ok: true, latencyMs: 1 };
  }
  const started = Date.now();
  try {
    await pool.query('SELECT 1');
    return { ok: true, latencyMs: Math.max(1, Date.now() - started) };
  } catch {
    return { ok: false, latencyMs: Math.max(1, Date.now() - started) };
  }
}

export async function closePool(): Promise<void> {
  if (global._postgresPool) {
    const active = global._postgresPool;
    global._postgresPool = undefined;
    await active.end();
  }
}
