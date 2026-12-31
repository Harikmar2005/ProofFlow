import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

function resolveSslConfig(host: string | undefined): false | { rejectUnauthorized: boolean } {
  if (process.env['SQL_SSL'] === 'false' || !host) return false;
  if (host.startsWith('/') || host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return false;
  }
  return { rejectUnauthorized: true };
}

export const createPool = () => {
  if (!global._postgresPool) {
    const sqlHost = process.env['SQL_HOST'];
    global._postgresPool = new Pool({
      host: sqlHost,
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      ssl: resolveSslConfig(sqlHost),
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
