import crypto from 'node:crypto';

export interface EnvValidationReport {
  isProduction: boolean;
  databaseMode: 'postgres_url' | 'postgres_sql_vars' | 'in_memory';
  signingKeyConfigured: boolean;
  geminiConfigured: boolean;
  irysMode: 'local_adapter';
  warnings: string[];
  errors: string[];
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isLocalHost(host: string): boolean {
  const lower = host.toLowerCase();
  return lower.startsWith('/') || lower === 'localhost' || lower === '127.0.0.1' || lower === '::1';
}

function isValidEd25519PrivateKey(raw: string): boolean {
  try {
    const normalized = raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw.trim();
    const key = normalized.includes('BEGIN PRIVATE KEY')
      ? crypto.createPrivateKey({ key: normalized, format: 'pem' })
      : crypto.createPrivateKey({
          key: Buffer.from(normalized, 'base64'),
          format: 'der',
          type: 'pkcs8',
        });
    return key.asymmetricKeyType === 'ed25519';
  } catch {
    return false;
  }
}

/**
 * Validates runtime environment variables without ever logging secret values.
 */
export function validateStartupEnv(env: NodeJS.ProcessEnv = process.env): EnvValidationReport {
  const isProduction = env.NODE_ENV === 'production';
  const warnings: string[] = [];
  const errors: string[] = [];

  // PORT validation
  if (env.PORT !== undefined && env.PORT.trim() !== '') {
    const port = Number(env.PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.push('PORT must be an integer between 1 and 65535.');
    }
  }

  // Database configuration check (supports DATABASE_URL or SQL_HOST/SQL_USER/SQL_DB_NAME)
  const dbUrl = env.DATABASE_URL?.trim();
  const sqlHost = env.SQL_HOST?.trim();
  let databaseMode: EnvValidationReport['databaseMode'] = 'in_memory';

  if (dbUrl) {
    databaseMode = 'postgres_url';
    try {
      const parsed = new URL(dbUrl);
      if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
        errors.push('DATABASE_URL must use the postgres:// or postgresql:// scheme.');
      }
      if (isProduction && env.SQL_SSL === 'false' && !isLocalHost(parsed.hostname)) {
        errors.push('SQL_SSL=false is prohibited for remote DATABASE_URL hosts in production.');
      }
    } catch {
      errors.push('DATABASE_URL is not a valid connection URL.');
    }
  } else if (sqlHost) {
    databaseMode = 'postgres_sql_vars';
    if (!env.SQL_USER?.trim()) errors.push('SQL_USER is required when SQL_HOST is configured.');
    if (!env.SQL_DB_NAME?.trim()) errors.push('SQL_DB_NAME is required when SQL_HOST is configured.');
    if (isProduction && env.SQL_SSL === 'false' && !isLocalHost(sqlHost)) {
      errors.push('SQL_SSL=false is prohibited for remote SQL_HOST in production.');
    }
  } else {
    databaseMode = 'in_memory';
    if (isProduction) {
      warnings.push(
        'Neither DATABASE_URL nor SQL_HOST is set. Running with ephemeral in-memory storage (data resets on restart).',
      );
    }
  }

  // URL / Origin validation
  if (env.APP_URL?.trim() && !isValidHttpUrl(env.APP_URL.trim())) {
    errors.push('APP_URL must be a valid http:// or https:// URL.');
  }
  for (const listKey of ['ALLOWED_CORS_ORIGINS', 'ALLOWED_WS_ORIGINS'] as const) {
    const rawList = env[listKey]?.trim();
    if (!rawList) continue;
    for (const part of rawList.split(',')) {
      const item = part.trim();
      if (!item) continue;
      if (item === '*') {
        errors.push(`${listKey} must not contain wildcard '*' origins.`);
      } else if (!isValidHttpUrl(item)) {
        errors.push(`${listKey} contains an invalid origin URL.`);
      }
    }
  }

  // Signing key check
  const rawSigningKey = env.PROOFFLOW_SIGNING_PRIVATE_KEY?.trim();
  const signingKeyConfigured = Boolean(rawSigningKey);
  if (rawSigningKey && !isValidEd25519PrivateKey(rawSigningKey)) {
    errors.push('PROOFFLOW_SIGNING_PRIVATE_KEY must be a valid PKCS#8 Ed25519 private key (PEM or base64 DER).');
  } else if (!rawSigningKey && isProduction) {
    warnings.push(
      'PROOFFLOW_SIGNING_PRIVATE_KEY is not set. Production finalization is disabled; /demo uses an ephemeral Ed25519 key.',
    );
  }

  // Public keys JSON syntax check
  if (env.PROOFFLOW_PUBLIC_KEYS_JSON?.trim()) {
    try {
      const parsed = JSON.parse(env.PROOFFLOW_PUBLIC_KEYS_JSON);
      if (!Array.isArray(parsed)) {
        errors.push('PROOFFLOW_PUBLIC_KEYS_JSON must be a JSON array.');
      }
    } catch {
      errors.push('PROOFFLOW_PUBLIC_KEYS_JSON is not valid JSON.');
    }
  }

  // AI provider key presence check
  const geminiKey = env.GEMINI_API_KEY?.trim();
  const geminiConfigured = Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY');
  if (!geminiConfigured && isProduction) {
    warnings.push(
      'GEMINI_API_KEY is not set. Live Gemini workflow execution returns 503; deterministic /demo mode remains active.',
    );
  }

  // Safety check: tamper demo mutation flag is always ignored in production
  if (isProduction && env.ENABLE_TAMPER_DEMO === 'true') {
    warnings.push(
      'ENABLE_TAMPER_DEMO=true is ignored in production; DB tamper mutation endpoints stay hard-disabled.',
    );
  }

  // Check Irys integration honesty
  const irysModeEnv = env.IRYS_MODE?.trim().toLowerCase();
  if (irysModeEnv && irysModeEnv !== 'local_adapter') {
    warnings.push(
      `IRYS_MODE="${irysModeEnv}" requested, but upstream dl1683/irys-stateful-swarms has no published SDK. Running local_adapter.`,
    );
  }

  // Ensure server-side secrets are never accidentally exposed via VITE_*
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('VITE_') &&
      /(PRIVATE_KEY|SECRET|PASSWORD|DATABASE_URL|SQL_|GEMINI_API_KEY|ADMIN_EMAIL)/i.test(key)
    ) {
      errors.push(`Refusing to expose sensitive variable "${key}" via VITE_ client prefix.`);
    }
  }

  return {
    isProduction,
    databaseMode,
    signingKeyConfigured,
    geminiConfigured,
    irysMode: 'local_adapter',
    warnings,
    errors,
  };
}

export function logStructured(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Record<string, string | number | boolean | null | undefined> = {},
): void {
  const isProd = process.env.NODE_ENV === 'production';
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...fields,
  };
  const output = isProd
    ? JSON.stringify(entry)
    : `[${entry.level.toUpperCase()}] ${entry.event} ${Object.keys(fields).length > 0 ? JSON.stringify(fields) : ''}`.trim();
  if (level === 'error') console.error(output);
  else if (level === 'warn') console.warn(output);
  else console.log(output);
}
