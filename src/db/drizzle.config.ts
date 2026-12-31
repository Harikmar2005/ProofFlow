import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const sqlHost = process.env['SQL_HOST'];
const sqlDbName = process.env['SQL_DB_NAME'];
const user = process.env['SQL_ADMIN_USER'];
const password = process.env['SQL_ADMIN_PASSWORD'];

if (!sqlHost) throw new Error('SQL_HOST must be set in environment variables.');
if (!sqlDbName) throw new Error('SQL_DB_NAME must be set in environment variables.');
if (!user) throw new Error('SQL_ADMIN_USER must be set in environment variables.');
if (!password) throw new Error('SQL_ADMIN_PASSWORD must be set in environment variables.');

function resolveSslConfig(host: string): false | { rejectUnauthorized: boolean } {
  // Explicit opt-out for local proxy/socket setups
  if (process.env['SQL_SSL'] === 'false') return false;
  // Unix domain sockets (e.g. Cloud SQL Auth Proxy) and loopback do not use TCP TLS
  if (host.startsWith('/') || host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return false;
  }
  return { rejectUnauthorized: true };
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host: sqlHost,
    user,
    password,
    database: sqlDbName,
    ssl: resolveSslConfig(sqlHost),
  },
  verbose: true,
});
