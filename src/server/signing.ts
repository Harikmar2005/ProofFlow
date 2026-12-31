import crypto from 'node:crypto';
import { canonicalizeJson } from './crypto.ts';

export const COMMITMENT_VERSION_V1 = 'pf-commit-v1';

export interface ExecutionCommitmentPayload {
  commitment_version: typeof COMMITMENT_VERSION_V1;
  execution_id: string;
  final_event_hash: string;
  event_count: number;
  merkle_root: string;
  committed_at: string;
  key_id: string;
}

export type PublicKeyStatus = 'active' | 'rotated' | 'revoked';

export interface PublicSigningKeyRecord {
  keyId: string;
  algorithm: 'Ed25519';
  status: PublicKeyStatus;
  publicKeyPem: string;
  jwk: Record<string, unknown>;
  createdAt: string;
  rotatedAt?: string | null;
}

export interface SignedCommitmentResult {
  commitment: ExecutionCommitmentPayload;
  signature: string; // base64 Ed25519 signature over canonical UTF-8 bytes
  keyId: string;
  algorithm: 'Ed25519';
  publicKeyPem: string;
  publicKeyJwk: Record<string, unknown>;
}

/**
 * Clean KMS/HSM signer interface so production deployments can swap env-based
 * Ed25519 signing for a hardware or cloud KMS signer without changing callers.
 */
export interface CommitmentSigner {
  readonly keyId: string;
  readonly publicKeyRecord: PublicSigningKeyRecord;
  signCommitment(commitment: ExecutionCommitmentPayload): Promise<SignedCommitmentResult>;
}

export interface SigningKeyRegistry {
  readonly activeSigner: CommitmentSigner | null;
  getPublicKeys(): PublicSigningKeyRecord[];
  getPublicKeyById(keyId: string): PublicSigningKeyRecord | null;
  verifyCommitment(
    commitment: ExecutionCommitmentPayload,
    signatureBase64: string,
    explicitPublicKeyPem?: string,
  ): { valid: boolean; reason: string | null };
}

function decodePemOrBase64(raw: string): crypto.KeyObject {
  const normalized = raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw.trim();
  if (normalized.includes('BEGIN PRIVATE KEY')) {
    return crypto.createPrivateKey({ key: normalized, format: 'pem' });
  }
  const der = Buffer.from(normalized, 'base64');
  return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}

function decodePublicKeyPemOrBase64(raw: string): crypto.KeyObject {
  const normalized = raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw.trim();
  if (normalized.includes('BEGIN PUBLIC KEY')) {
    return crypto.createPublicKey({ key: normalized, format: 'pem' });
  }
  const der = Buffer.from(normalized, 'base64');
  return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
}

export function deriveKeyIdFromPublicKey(publicKey: crypto.KeyObject): string {
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  const digest = crypto.createHash('sha256').update(spki).digest('hex').slice(0, 12);
  return `pf-ed25519-${digest}`;
}

export function generateEd25519KeyPair(explicitKeyId?: string): {
  keyId: string;
  privateKeyPem: string;
  publicKeyPem: string;
  publicKeyJwk: Record<string, unknown>;
} {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const keyId = explicitKeyId?.trim() || deriveKeyIdFromPublicKey(publicKey);
  return {
    keyId,
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKeyPem: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    publicKeyJwk: {
      ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
      kid: keyId,
      use: 'sig',
      alg: 'EdDSA',
    },
  };
}

export function createEnvEd25519Signer(options: {
  privateKeyRaw: string;
  keyId?: string;
  createdAt?: string;
}): CommitmentSigner {
  const privateKey = decodePemOrBase64(options.privateKeyRaw);
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('PROOFFLOW_SIGNING_PRIVATE_KEY must be an Ed25519 private key.');
  }
  const publicKey = crypto.createPublicKey(privateKey);
  const keyId = options.keyId?.trim() || deriveKeyIdFromPublicKey(publicKey);
  const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const publicKeyJwk = {
    ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
    kid: keyId,
    use: 'sig',
    alg: 'EdDSA',
  };

  const publicKeyRecord: PublicSigningKeyRecord = {
    keyId,
    algorithm: 'Ed25519',
    status: 'active',
    publicKeyPem,
    jwk: publicKeyJwk,
    createdAt: options.createdAt ?? new Date().toISOString(),
  };

  return {
    keyId,
    publicKeyRecord,
    async signCommitment(commitment: ExecutionCommitmentPayload): Promise<SignedCommitmentResult> {
      if (commitment.key_id !== keyId) {
        throw new Error(`Commitment key_id '${commitment.key_id}' does not match signer keyId '${keyId}'.`);
      }
      const canonicalBytes = Buffer.from(canonicalizeJson(commitment), 'utf8');
      const signature = crypto.sign(null, canonicalBytes, privateKey).toString('base64');
      return {
        commitment,
        signature,
        keyId,
        algorithm: 'Ed25519',
        publicKeyPem,
        publicKeyJwk,
      };
    },
  };
}

export function verifyCommitmentSignatureWithPublicKey(
  commitment: ExecutionCommitmentPayload,
  signatureBase64: string,
  publicKeyPemOrBase64: string,
): { valid: boolean; reason: string | null } {
  try {
    if (!commitment || commitment.commitment_version !== COMMITMENT_VERSION_V1) {
      return { valid: false, reason: 'Unsupported or missing commitment_version.' };
    }
    if (!signatureBase64 || typeof signatureBase64 !== 'string') {
      return { valid: false, reason: 'Missing Ed25519 signature.' };
    }
    const sigBytes = Buffer.from(signatureBase64, 'base64');
    if (sigBytes.length !== 64) {
      return { valid: false, reason: 'Ed25519 signature must be exactly 64 bytes.' };
    }
    const pubKey = decodePublicKeyPemOrBase64(publicKeyPemOrBase64);
    if (pubKey.asymmetricKeyType !== 'ed25519') {
      return { valid: false, reason: 'Public key is not Ed25519.' };
    }
    const canonicalBytes = Buffer.from(canonicalizeJson(commitment), 'utf8');
    const ok = crypto.verify(null, canonicalBytes, pubKey, sigBytes);
    return ok ? { valid: true, reason: null } : { valid: false, reason: 'Ed25519 signature mismatch.' };
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? `Signature verification error: ${err.message}` : 'Invalid signature or public key.',
    };
  }
}

export function createSigningKeyRegistry(options?: {
  activeSigner?: CommitmentSigner | null;
  additionalPublicKeys?: PublicSigningKeyRecord[];
  env?: NodeJS.ProcessEnv;
}): SigningKeyRegistry {
  const env = options?.env ?? process.env;
  const keyMap = new Map<string, PublicSigningKeyRecord>();

  let activeSigner: CommitmentSigner | null = options?.activeSigner ?? null;

  if (options?.activeSigner === undefined) {
    const rawPrivate = env.PROOFFLOW_SIGNING_PRIVATE_KEY?.trim();
    if (rawPrivate) {
      activeSigner = createEnvEd25519Signer({
        privateKeyRaw: rawPrivate,
        keyId: env.PROOFFLOW_SIGNING_KEY_ID,
        createdAt: env.PROOFFLOW_SIGNING_KEY_CREATED_AT,
      });
    }
  }

  if (activeSigner) {
    keyMap.set(activeSigner.keyId, activeSigner.publicKeyRecord);
  }

  const rawPublicKeys = env.PROOFFLOW_PUBLIC_KEYS_JSON?.trim();
  if (rawPublicKeys) {
    try {
      const parsed = JSON.parse(rawPublicKeys) as Array<{
        keyId: string;
        publicKeyPem: string;
        status?: PublicKeyStatus;
        createdAt?: string;
        rotatedAt?: string | null;
      }>;
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (!entry?.keyId || !entry?.publicKeyPem) continue;
          const pubKey = decodePublicKeyPemOrBase64(entry.publicKeyPem);
          if (pubKey.asymmetricKeyType !== 'ed25519') continue;
          // Do not silently overwrite an active signer key with a conflicting record.
          if (keyMap.has(entry.keyId)) continue;
          keyMap.set(entry.keyId, {
            keyId: entry.keyId,
            algorithm: 'Ed25519',
            status: entry.status ?? 'rotated',
            publicKeyPem: pubKey.export({ format: 'pem', type: 'spki' }).toString(),
            jwk: {
              ...(pubKey.export({ format: 'jwk' }) as Record<string, unknown>),
              kid: entry.keyId,
              use: 'sig',
              alg: 'EdDSA',
            },
            createdAt: entry.createdAt ?? 'unknown',
            rotatedAt: entry.rotatedAt ?? null,
          });
        }
      }
    } catch {
      console.error('Failed to parse PROOFFLOW_PUBLIC_KEYS_JSON; ignoring malformed key ring entry.');
    }
  }

  if (options?.additionalPublicKeys) {
    for (const entry of options.additionalPublicKeys) {
      if (!keyMap.has(entry.keyId)) {
        keyMap.set(entry.keyId, entry);
      }
    }
  }

  return {
    get activeSigner() {
      return activeSigner;
    },
    getPublicKeys() {
      return Array.from(keyMap.values());
    },
    getPublicKeyById(keyId: string) {
      return keyMap.get(keyId) ?? null;
    },
    verifyCommitment(commitment, signatureBase64, explicitPublicKeyPem) {
      if (!commitment || !commitment.key_id) {
        return { valid: false, reason: 'Commitment is missing key_id.' };
      }
      const keyRecord = keyMap.get(commitment.key_id);
      if (!keyRecord && !explicitPublicKeyPem) {
        return { valid: false, reason: `Unknown signing key_id '${commitment.key_id}'.` };
      }
      if (keyRecord && keyRecord.status === 'revoked') {
        return { valid: false, reason: `Signing key '${commitment.key_id}' has been revoked.` };
      }
      const pem = explicitPublicKeyPem ?? keyRecord!.publicKeyPem;
      return verifyCommitmentSignatureWithPublicKey(commitment, signatureBase64, pem);
    },
  };
}

let defaultRegistry: SigningKeyRegistry | null = null;

export function getSigningKeyRegistry(): SigningKeyRegistry {
  if (!defaultRegistry) {
    defaultRegistry = createSigningKeyRegistry();
  }
  return defaultRegistry;
}

/**
 * Helper to create a signed execution commitment payload.
 */
export function buildExecutionCommitment(params: {
  executionId: string;
  finalEventHash: string;
  eventCount: number;
  merkleRoot: string;
  committedAt?: string;
  keyId: string;
}): ExecutionCommitmentPayload {
  return {
    commitment_version: COMMITMENT_VERSION_V1,
    execution_id: params.executionId,
    final_event_hash: params.finalEventHash,
    event_count: params.eventCount,
    merkle_root: params.merkleRoot,
    committed_at: params.committedAt ?? new Date().toISOString(),
    key_id: params.keyId,
  };
}
