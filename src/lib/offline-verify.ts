import canonicalize from 'canonicalize';
import type { VerificationStatus } from '../shared/types.ts';

const GENESIS_PREV_HASH = '0'.repeat(64);
const HASH_VERSION_V1 = 'pf-ev-v1';
const HASH_VERSION_V2 = 'pf-ev-v2';
const COMMITMENT_VERSION_V1 = 'pf-commit-v1';
const PROOF_BUNDLE_FORMAT_VERSION = 'pf-bundle-v1';
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export interface BrowserOfflineResult {
  status: VerificationStatus;
  verified: boolean;
  executionId: string | null;
  eventCount: number;
  chainStatus: VerificationStatus;
  merkleValid: boolean;
  merkleProofsValid: boolean;
  commitmentValid: boolean;
  signatureValid: boolean;
  keyTrusted: boolean;
  keyTrustLevel: 'trusted_registry' | 'self_embedded' | 'untrusted';
  signingKeyId: string | null;
  merkleRoot: string | null;
  issues: string[];
  summary: string;
}

interface BundleEventShape {
  event_id: string;
  execution_id: string;
  sequence_index: number;
  parent_event_id: string | null;
  agent_id?: string | null;
  agent_name: string;
  event_type: string;
  label: string;
  input_payload?: Record<string, unknown>;
  output_payload?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  status: string;
  duration_ms?: number;
  timestamp: string;
  hash_version?: string;
  prev_hash: string;
  event_hash: string;
}

interface MerkleProofStepShape {
  sibling: string;
  position: 'left' | 'right';
}

interface BundleShape {
  proof_format_version?: string;
  execution_id?: string;
  event_count?: number;
  final_event_hash?: string;
  merkle_root?: string;
  events?: BundleEventShape[];
  merkle_proofs?: Record<
    string,
    {
      leafIndex?: number;
      eventCount?: number;
      eventHash?: string;
      proof?: MerkleProofStepShape[];
    }
  >;
  commitment?: {
    commitment_version?: string;
    execution_id?: string;
    final_event_hash?: string;
    event_count?: number;
    merkle_root?: string;
    committed_at?: string;
    key_id?: string;
  };
  signature?: string;
  signing_key_id?: string;
  public_key_pem?: string | null;
  public_key_jwk?: JsonWebKey | null;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(hex.length / 2);
  const out = new Uint8Array(buf);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64.replace(/\s+/g, ''));
  const buf = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '');
  return base64ToBytes(body);
}

async function sha256Bytes(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function sha256Utf8(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  const buf = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(buf).set(encoded);
  return sha256Bytes(new Uint8Array(buf));
}

function validateCanonicalValue(value: unknown, path = '$'): void {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Non-finite number at ${path}`);
    }
    return;
  }
  if (value === undefined) throw new TypeError(`Undefined value at ${path}`);
  if (Array.isArray(value)) {
    value.forEach((v, i) => validateCanonicalValue(v, `${path}[${i}]`));
    return;
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError(`Unsupported object type at ${path}`);
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      validateCanonicalValue(v, `${path}.${k}`);
    }
    return;
  }
  throw new TypeError(`Unsupported value type (${typeof value}) at ${path}`);
}

function canonicalizeStrict(value: unknown): string {
  validateCanonicalValue(value);
  const serialized = canonicalize(value);
  if (typeof serialized !== 'string') {
    throw new TypeError('RFC 8785 canonicalization failed.');
  }
  return serialized;
}

function legacyCanonicalizeV1(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => legacyCanonicalizeV1(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${legacyCanonicalizeV1(v)}`).join(',')}}`;
}

async function computeEventHashBrowser(ev: BundleEventShape): Promise<string> {
  const version = ev.hash_version ?? HASH_VERSION_V1;
  if (version === HASH_VERSION_V1) {
    return sha256Utf8(
      legacyCanonicalizeV1({
        event_id: ev.event_id,
        execution_id: ev.execution_id,
        sequence_index: ev.sequence_index,
        parent_event_id: ev.parent_event_id ?? null,
        agent_name: ev.agent_name,
        event_type: ev.event_type,
        label: ev.label,
        input_payload: ev.input_payload ?? {},
        output_payload: ev.output_payload ?? {},
        metadata: ev.metadata ?? {},
        status: ev.status,
        timestamp: ev.timestamp,
        prev_hash: ev.prev_hash,
      }),
    );
  }
  if (version !== HASH_VERSION_V2) {
    throw new Error(`Unsupported hash_version: ${version}`);
  }
  return sha256Utf8(
    canonicalizeStrict({
      hash_version: HASH_VERSION_V2,
      schema_version: 2,
      event_id: ev.event_id,
      execution_id: ev.execution_id,
      sequence_index: ev.sequence_index,
      parent_event_id: ev.parent_event_id ?? null,
      agent_id: ev.agent_id ?? null,
      agent_name: ev.agent_name,
      event_type: ev.event_type,
      label: ev.label,
      input_payload: ev.input_payload ?? {},
      output_payload: ev.output_payload ?? {},
      metadata: ev.metadata ?? {},
      status: ev.status,
      duration_ms: ev.duration_ms ?? 0,
      timestamp: ev.timestamp,
      prev_hash: ev.prev_hash,
    }),
  );
}

async function hashLeaf(eventHashHex: string): Promise<string> {
  const raw = hexToBytes(eventHashHex);
  const buf = new ArrayBuffer(1 + raw.byteLength);
  const out = new Uint8Array(buf);
  out[0] = 0x00;
  out.set(raw, 1);
  return sha256Bytes(out);
}

async function hashInternal(leftHex: string, rightHex: string): Promise<string> {
  const left = hexToBytes(leftHex);
  const right = hexToBytes(rightHex);
  const buf = new ArrayBuffer(1 + left.byteLength + right.byteLength);
  const out = new Uint8Array(buf);
  out[0] = 0x01;
  out.set(left, 1);
  out.set(right, 1 + left.byteLength);
  return sha256Bytes(out);
}

async function computeMerkleRootBrowser(eventHashes: string[]): Promise<string> {
  let current = await Promise.all(eventHashes.map((h) => hashLeaf(h)));
  while (current.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < current.length; i += 2) {
      if (i + 1 < current.length) {
        next.push(await hashInternal(current[i], current[i + 1]));
      } else {
        next.push(current[i]);
      }
    }
    current = next;
  }
  return current[0];
}

async function verifyMerkleProofBrowser(
  eventHash: string,
  proof: MerkleProofStepShape[],
  expectedRoot: string,
): Promise<boolean> {
  if (!SHA256_HEX_REGEX.test(eventHash) || !SHA256_HEX_REGEX.test(expectedRoot)) return false;
  let current = await hashLeaf(eventHash);
  for (const step of proof) {
    if (!step || !SHA256_HEX_REGEX.test(step.sibling)) return false;
    if (step.position === 'left') {
      current = await hashInternal(step.sibling, current);
    } else if (step.position === 'right') {
      current = await hashInternal(current, step.sibling);
    } else {
      return false;
    }
  }
  return current === expectedRoot;
}

/**
 * Fully client-side offline verifier using WebCrypto (SHA-256 + Ed25519)
 * and RFC 8785 canonicalization. Makes zero network calls and ignores any
 * bundle-supplied status claim.
 */
export async function verifyProofBundleInBrowser(
  rawBundle: unknown,
  options?: { trustedPublicKeys?: Record<string, string> },
): Promise<BrowserOfflineResult> {
  const issues: string[] = [];

  if (!rawBundle || typeof rawBundle !== 'object') {
    return {
      status: 'invalid',
      verified: false,
      executionId: null,
      eventCount: 0,
      chainStatus: 'invalid',
      merkleValid: false,
      merkleProofsValid: false,
      commitmentValid: false,
      signatureValid: false,
      keyTrusted: false,
      keyTrustLevel: 'untrusted',
      signingKeyId: null,
      merkleRoot: null,
      issues: ['Proof bundle is not a valid JSON object.'],
      summary: 'Invalid proof bundle file.',
    };
  }

  const b = rawBundle as BundleShape;
  if (b.proof_format_version !== PROOF_BUNDLE_FORMAT_VERSION) {
    return {
      status: 'unsupported_version',
      verified: false,
      executionId: b.execution_id ?? null,
      eventCount: Array.isArray(b.events) ? b.events.length : 0,
      chainStatus: 'unsupported_version',
      merkleValid: false,
      merkleProofsValid: false,
      commitmentValid: false,
      signatureValid: false,
      keyTrusted: false,
      keyTrustLevel: 'untrusted',
      signingKeyId: b.signing_key_id ?? null,
      merkleRoot: b.merkle_root ?? null,
      issues: [`Unsupported proof_format_version: ${String(b.proof_format_version)}`],
      summary: 'Unsupported proof bundle format version.',
    };
  }

  if (!b.execution_id || !Array.isArray(b.events)) {
    return {
      status: 'invalid',
      verified: false,
      executionId: b.execution_id ?? null,
      eventCount: 0,
      chainStatus: 'invalid',
      merkleValid: false,
      merkleProofsValid: false,
      commitmentValid: false,
      signatureValid: false,
      keyTrusted: false,
      keyTrustLevel: 'untrusted',
      signingKeyId: b.signing_key_id ?? null,
      merkleRoot: b.merkle_root ?? null,
      issues: ['Proof bundle is missing execution_id or events array.'],
      summary: 'Invalid proof bundle structure.',
    };
  }

  if (b.events.length === 0) {
    return {
      status: 'empty',
      verified: false,
      executionId: b.execution_id,
      eventCount: 0,
      chainStatus: 'empty',
      merkleValid: false,
      merkleProofsValid: false,
      commitmentValid: false,
      signatureValid: false,
      keyTrusted: false,
      keyTrustLevel: 'untrusted',
      signingKeyId: b.signing_key_id ?? null,
      merkleRoot: b.merkle_root ?? null,
      issues: ['Proof bundle contains zero events.'],
      summary: 'Empty proof bundle.',
    };
  }

  const ordered = [...b.events].sort((a, z) => a.sequence_index - z.sequence_index);
  const seqCounts = new Map<number, number>();
  const idCounts = new Map<string, number>();
  for (const ev of ordered) {
    seqCounts.set(ev.sequence_index, (seqCounts.get(ev.sequence_index) ?? 0) + 1);
    idCounts.set(ev.event_id, (idCounts.get(ev.event_id) ?? 0) + 1);
  }

  let sawTampered = false;
  let sawUnsupported = false;
  let sawInvalid = false;
  const seenIds = new Set<string>();
  let expectedPrev = GENESIS_PREV_HASH;

  for (let i = 0; i < ordered.length; i += 1) {
    const ev = ordered[i];
    const ver = ev.hash_version ?? HASH_VERSION_V1;
    if (ver !== HASH_VERSION_V1 && ver !== HASH_VERSION_V2) {
      sawUnsupported = true;
      issues.push(`[${ev.event_id}] Unsupported hash_version '${ver}'.`);
    }
    if (ev.execution_id !== b.execution_id) {
      sawTampered = true;
      issues.push(`[${ev.event_id}] execution_id mismatch.`);
    }
    if (!ev.event_id || (idCounts.get(ev.event_id) ?? 0) !== 1) {
      sawInvalid = true;
      issues.push(`[${ev.event_id}] Duplicate or empty event_id.`);
    }
    if (!Number.isInteger(ev.sequence_index) || ev.sequence_index !== i || (seqCounts.get(ev.sequence_index) ?? 0) !== 1) {
      sawInvalid = true;
      issues.push(`[${ev.event_id}] Sequence index ${ev.sequence_index} invalid (expected ${i}).`);
    }
    if (!SHA256_HEX_REGEX.test(ev.prev_hash) || !SHA256_HEX_REGEX.test(ev.event_hash)) {
      sawInvalid = true;
      issues.push(`[${ev.event_id}] Invalid SHA-256 hex digest format.`);
    } else if (ev.prev_hash !== expectedPrev) {
      sawTampered = true;
      issues.push(`[${ev.event_id}] Previous-hash link mismatch.`);
    }
    if (!ISO_TIMESTAMP_REGEX.test(ev.timestamp) || !Number.isFinite(Date.parse(ev.timestamp))) {
      sawInvalid = true;
      issues.push(`[${ev.event_id}] Invalid ISO-8601 timestamp.`);
    }
    if (ev.parent_event_id && !seenIds.has(ev.parent_event_id)) {
      sawInvalid = true;
      issues.push(`[${ev.event_id}] Missing parent_event_id '${ev.parent_event_id}'.`);
    }
    if ((ver === HASH_VERSION_V1 || ver === HASH_VERSION_V2) && SHA256_HEX_REGEX.test(ev.prev_hash) && SHA256_HEX_REGEX.test(ev.event_hash)) {
      try {
        const recomputed = await computeEventHashBrowser(ev);
        if (recomputed !== ev.event_hash) {
          sawTampered = true;
          issues.push(`[${ev.event_id}] SHA-256 event digest mismatch.`);
        }
      } catch (err) {
        sawInvalid = true;
        issues.push(`[${ev.event_id}] ${err instanceof Error ? err.message : 'Canonicalization failed.'}`);
      }
    }
    seenIds.add(ev.event_id);
    expectedPrev = ev.event_hash;
  }

  let chainStatus: VerificationStatus = 'verified';
  if (sawTampered) chainStatus = 'tampered';
  else if (sawUnsupported) chainStatus = 'unsupported_version';
  else if (sawInvalid) chainStatus = 'invalid';

  let merkleValid = false;
  let merkleProofsValid = false;
  let recomputedRoot: string | null = null;

  try {
    recomputedRoot = await computeMerkleRootBrowser(ordered.map((e) => e.event_hash));
    merkleValid = recomputedRoot === b.merkle_root && b.commitment?.merkle_root === recomputedRoot;
    if (!merkleValid) {
      issues.push('Merkle root does not match recomputed root from event hashes.');
    }

    if (b.merkle_proofs && typeof b.merkle_proofs === 'object') {
      merkleProofsValid = true;
      for (let i = 0; i < ordered.length; i += 1) {
        const ev = ordered[i];
        const entry = b.merkle_proofs[ev.event_id];
        const metaValid =
          entry &&
          (entry.leafIndex === undefined || entry.leafIndex === i) &&
          (entry.eventCount === undefined || entry.eventCount === ordered.length) &&
          (entry.eventHash === undefined || entry.eventHash === ev.event_hash);
        if (!entry || !Array.isArray(entry.proof) || !metaValid) {
          merkleProofsValid = false;
          issues.push(`Missing or mismatched Merkle proof for event '${ev.event_id}'.`);
          continue;
        }
        const ok = await verifyMerkleProofBrowser(ev.event_hash, entry.proof, recomputedRoot);
        if (!ok) {
          merkleProofsValid = false;
          issues.push(`Invalid Merkle proof for event '${ev.event_id}'.`);
        }
      }
    } else {
      issues.push('Bundle is missing merkle_proofs map.');
    }
  } catch (err) {
    issues.push(err instanceof Error ? `Merkle error: ${err.message}` : 'Failed to compute Merkle root.');
  }

  const lastHash = ordered[ordered.length - 1].event_hash;
  let commitmentValid = false;
  if (!b.commitment) {
    issues.push('Bundle is missing commitment object.');
  } else {
    const c = b.commitment;
    commitmentValid =
      c.commitment_version === COMMITMENT_VERSION_V1 &&
      c.execution_id === b.execution_id &&
      c.event_count === ordered.length &&
      b.event_count === ordered.length &&
      c.final_event_hash === lastHash &&
      b.final_event_hash === lastHash &&
      c.key_id === b.signing_key_id;
    if (!commitmentValid) {
      issues.push('Commitment metadata does not match bundle contents.');
    }
  }

  let keyTrusted = false;
  let keyTrustLevel: 'trusted_registry' | 'self_embedded' | 'untrusted' = 'untrusted';
  let signatureValid = false;
  const keyId = b.commitment?.key_id ?? b.signing_key_id ?? '';
  let pemToUse: string | null = null;
  let jwkToUse: JsonWebKey | null = null;

  if (options?.trustedPublicKeys) {
    const trustedPem = options.trustedPublicKeys[keyId];
    if (trustedPem) {
      pemToUse = trustedPem;
      keyTrusted = true;
      keyTrustLevel = 'trusted_registry';
    } else {
      issues.push(`Signing key_id '${keyId}' is not present in trusted public keys.`);
    }
  } else if (b.public_key_pem || b.public_key_jwk) {
    pemToUse = b.public_key_pem ?? null;
    jwkToUse = b.public_key_jwk ?? null;
    keyTrusted = true;
    keyTrustLevel = 'self_embedded';
    issues.push(
      'Warning: verified against the bundle\'s self-embedded public key (not pinned in a trusted registry).',
    );
  } else {
    issues.push('Bundle does not include a public signing key.');
  }

  if (keyTrusted && b.commitment && b.signature) {
    try {
      const cryptoKey = pemToUse
        ? await crypto.subtle.importKey('spki', pemToDer(pemToUse), { name: 'Ed25519' }, false, ['verify'])
        : await crypto.subtle.importKey('jwk', jwkToUse!, { name: 'Ed25519' }, false, ['verify']);
      const sigBytes = base64ToBytes(b.signature);
      const canonical = canonicalizeStrict(b.commitment);
      const msgEncoded = new TextEncoder().encode(canonical);
      const msgBuf = new ArrayBuffer(msgEncoded.byteLength);
      new Uint8Array(msgBuf).set(msgEncoded);
      signatureValid = await crypto.subtle.verify('Ed25519', cryptoKey, sigBytes, msgBuf);
      if (!signatureValid) {
        issues.push('Ed25519 signature verification failed.');
      }
    } catch (err) {
      issues.push(
        err instanceof Error
          ? `Browser Ed25519 verification error: ${err.message}`
          : 'Ed25519 verification unsupported in this browser.',
      );
    }
  } else if (keyTrusted && (!b.commitment || !b.signature)) {
    issues.push('Bundle is missing commitment or Ed25519 signature.');
  }

  const allValid =
    chainStatus === 'verified' &&
    merkleValid &&
    merkleProofsValid &&
    commitmentValid &&
    keyTrusted &&
    signatureValid;

  let status: VerificationStatus = 'verified';
  if (!allValid) {
    if (chainStatus === 'unsupported_version') status = 'unsupported_version';
    else if (chainStatus === 'tampered' || !merkleValid || !merkleProofsValid || !commitmentValid || !signatureValid) {
      status = 'tampered';
    } else {
      status = 'invalid';
    }
  }

  return {
    status,
    verified: allValid,
    executionId: b.execution_id,
    eventCount: ordered.length,
    chainStatus,
    merkleValid,
    merkleProofsValid,
    commitmentValid,
    signatureValid,
    keyTrusted,
    keyTrustLevel,
    signingKeyId: b.signing_key_id ?? b.commitment?.key_id ?? null,
    merkleRoot: recomputedRoot ?? b.merkle_root ?? null,
    issues,
    summary: allValid
      ? keyTrustLevel === 'trusted_registry'
        ? 'Offline proof bundle verified in-browser against a trusted public key registry.'
        : 'Offline proof bundle internally valid (self-embedded key only — not pinned in a trusted registry).'
      : `Offline verification failed (${status}): ${issues[0] ?? 'Unknown error.'}`,
  };
}
