import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const databaseUrl = process.env['DATABASE_URL']?.trim();
const sqlHost = process.env['SQL_HOST']?.trim();
const sqlDbName = process.env['SQL_DB_NAME']?.trim();
const user = process.env['SQL_ADMIN_USER']?.trim() || process.env['SQL_USER']?.trim();
const password = process.env['SQL_ADMIN_PASSWORD'] ?? process.env['SQL_PASSWORD'];

function resolveSslConfig(host: string): false | { rejectUnauthorized: boolean } {
  if (process.env['SQL_SSL'] === 'false') return false;
  if (host.startsWith('/') || host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return false;
  }
  return { rejectUnauthorized: true };
}

let dbCredentials:
  | { url: string }
  | { host: string; user: string; password: string; database: string; ssl: false | { rejectUnauthorized: boolean } };

if (databaseUrl) {
  dbCredentials = { url: databaseUrl };
} else {
  if (!sqlHost) throw new Error('Set DATABASE_URL or SQL_HOST in environment variables.');
  if (!sqlDbName) throw new Error('SQL_DB_NAME must be set when using SQL_HOST.');
  if (!user) throw new Error('SQL_ADMIN_USER (or SQL_USER) must be set when using SQL_HOST.');
  if (!password) throw new Error('SQL_ADMIN_PASSWORD (or SQL_PASSWORD) must be set when using SQL_HOST.');
  dbCredentials = {
    host: sqlHost,
    user,
    password,
    database: sqlDbName,
    ssl: resolveSslConfig(sqlHost),
  };
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials,
  verbose: true,
});
