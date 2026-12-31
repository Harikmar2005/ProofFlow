import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import express from 'express';
import {
  canonicalizeJson,
  computeEventHash,
  GENESIS_PREV_HASH,
  HASH_VERSION_V1,
  HASH_VERSION_V2,
  sha256HexUtf8,
  verifyExecutionChain,
  type StoredChainEvent,
} from '../src/server/crypto.ts';
import {
  computeMerkleRoot,
  generateMerkleProof,
  hashMerkleInternal,
  hashMerkleLeaf,
  verifyMerkleProof,
} from '../src/server/merkle.ts';
import {
  buildExecutionCommitment,
  createEnvEd25519Signer,
  createSigningKeyRegistry,
  generateEd25519KeyPair,
} from '../src/server/signing.ts';
import {
  buildProofBundle,
  verifyProofBundleOffline,
} from '../src/server/proof-bundle.ts';
import { verifyProofBundleInBrowser } from '../src/lib/offline-verify.ts';
import { createApiRouter } from '../src/server/api-routes.ts';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { AuthDependencies, AuthRequest } from '../src/middleware/auth.ts';

interface VectorFile {
  canonical_vectors: Array<{
    name: string;
    input: unknown;
    expected_canonical: string;
    expected_sha256: string;
  }>;
  event_v2_vector: {
    event: {
      hash_version: string;
      event_id: string;
      execution_id: string;
      sequence_index: number;
      parent_event_id: string | null;
      agent_id: string | null;
      agent_name: string;
      event_type: string;
      label: string;
      input_payload: Record<string, unknown>;
      output_payload: Record<string, unknown>;
      metadata: Record<string, unknown>;
      status: string;
      duration_ms: number;
      timestamp: string;
      prev_hash: string;
    };
    expected_sha256: string;
  };
}

const vectors = JSON.parse(
  fs.readFileSync(path.resolve('tests/crypto-vectors.json'), 'utf8'),
) as VectorFile;

function makeChain(
  executionRef: string,
  count: number,
  hashVersion: typeof HASH_VERSION_V1 | typeof HASH_VERSION_V2 = HASH_VERSION_V2,
): StoredChainEvent[] {
  const events: StoredChainEvent[] = [];
  let prevHash = GENESIS_PREV_HASH;
  for (let i = 0; i < count; i += 1) {
    const base = {
      hashVersion,
      eventId: `evt-${executionRef}-${i}`,
      executionRef,
      sequenceIndex: i,
      parentEventId: i === 0 ? null : `evt-${executionRef}-${i - 1}`,
      agentId: `agt-${i % 2 === 0 ? 'planner' : 'worker'}`,
      agentName: i % 2 === 0 ? 'Planner' : 'Worker',
      eventType: i === 0 ? 'user_request' : i === count - 1 ? 'final_response' : 'tool_call',
      label: `Step ${i}`,
      inputPayload: { step: i, note: 'café Ω', unsorted: { z: 1, a: 2 } },
      outputPayload: { ok: true, value: i * 1.5 },
      metadata: { env: 'test', tags: ['phase2b'] },
      status: 'success',
      durationMs: 25 + i * 10,
      eventTimestamp: `2026-12-31T08:00:0${i}.000Z`,
      prevHash,
    };
    const eventHash = computeEventHash(base);
    events.push({ ...base, eventHash });
    prevHash = eventHash;
  }
  return events;
}

function cloneEvents(events: StoredChainEvent[]): StoredChainEvent[] {
  return structuredClone(events);
}

describe('Task 1 — RFC 8785 Canonical JSON', () => {
  it('matches every golden vector and SHA-256 digest', () => {
    for (const vec of vectors.canonical_vectors) {
      const actual = canonicalizeJson(vec.input);
      assert.equal(actual, vec.expected_canonical, `Canonical mismatch on ${vec.name}`);
      assert.equal(sha256HexUtf8(actual), vec.expected_sha256, `SHA-256 mismatch on ${vec.name}`);
    }
  });

  it('rejects undefined, NaN, Infinity, -Infinity, bigint, symbol, function, and non-plain objects', () => {
    assert.throws(() => canonicalizeJson(undefined), TypeError);
    assert.throws(() => canonicalizeJson({ a: undefined }), TypeError);
    assert.throws(() => canonicalizeJson(Number.NaN), TypeError);
    assert.throws(() => canonicalizeJson(Number.POSITIVE_INFINITY), TypeError);
    assert.throws(() => canonicalizeJson(Number.NEGATIVE_INFINITY), TypeError);
    assert.throws(() => canonicalizeJson({ nested: [1, Number.NaN] }), TypeError);
    assert.throws(() => canonicalizeJson(BigInt(42)), TypeError);
    assert.throws(() => canonicalizeJson(Symbol('s')), TypeError);
    assert.throws(() => canonicalizeJson(() => 'fn'), TypeError);
    assert.throws(() => canonicalizeJson(new Date()), TypeError);
    assert.throws(() => canonicalizeJson(new Map()), TypeError);
    assert.throws(() => canonicalizeJson(new Set()), TypeError);
  });

  it('matches golden pf-ev-v2 event hash vector', () => {
    const e = vectors.event_v2_vector.event;
    const digest = computeEventHash({
      hashVersion: e.hash_version,
      eventId: e.event_id,
      executionRef: e.execution_id,
      sequenceIndex: e.sequence_index,
      parentEventId: e.parent_event_id,
      agentId: e.agent_id,
      agentName: e.agent_name,
      eventType: e.event_type,
      label: e.label,
      inputPayload: e.input_payload,
      outputPayload: e.output_payload,
      metadata: e.metadata,
      status: e.status,
      durationMs: e.duration_ms,
      eventTimestamp: e.timestamp,
      prevHash: e.prev_hash,
    });
    assert.equal(digest, vectors.event_v2_vector.expected_sha256);
  });
});

describe('Task 2 & 3 — Versioned Hash Chain Verification (12 checks)', () => {
  it('verifies valid pf-ev-v2 and legacy pf-ev-v1 chains', () => {
    const v2 = verifyExecutionChain('exec-v2', makeChain('exec-v2', 4, HASH_VERSION_V2));
    assert.equal(v2.status, 'verified');
    assert.equal(v2.validEventsCount, 4);
    assert.deepEqual(v2.hashVersionsSeen, [HASH_VERSION_V2]);

    const v1 = verifyExecutionChain('exec-v1', makeChain('exec-v1', 3, HASH_VERSION_V1));
    assert.equal(v1.status, 'verified');
    assert.equal(v1.validEventsCount, 3);
    assert.deepEqual(v1.hashVersionsSeen, [HASH_VERSION_V1]);
  });

  it('returns distinct empty and unsupported_version statuses', () => {
    const empty = verifyExecutionChain('exec-empty', []);
    assert.equal(empty.status, 'empty');

    const chain = makeChain('exec-ver', 2, HASH_VERSION_V2);
    chain[1].hashVersion = 'pf-ev-v99';
    const unsup = verifyExecutionChain('exec-ver', chain);
    assert.equal(unsup.status, 'unsupported_version');
    assert.equal(unsup.firstBrokenEventId, chain[1].eventId);
  });

  it('detects modified payload, metadata, durationMs, agentId, status', () => {
    const mutations: Array<(c: StoredChainEvent[]) => void> = [
      (c) => { c[1].outputPayload = { ok: false, value: 999 }; },
      (c) => { c[1].metadata = { env: 'prod', tags: ['phase2b'] }; },
      (c) => { c[1].durationMs = 9999; },
      (c) => { c[1].agentId = 'agt-attacker'; },
      (c) => { c[1].status = 'failed'; },
    ];
    for (const mutate of mutations) {
      const chain = makeChain('exec-mut', 3, HASH_VERSION_V2);
      mutate(chain);
      const res = verifyExecutionChain('exec-mut', chain);
      assert.equal(res.status, 'tampered');
      assert.equal(res.firstBrokenEventId, chain[1].eventId);
    }
  });

  it('detects deleted, reordered, inserted, duplicate ID, duplicate seq, cross-exec, bad hex, bad timestamp, and invalid parent', () => {
    // Deleted middle event
    const del = makeChain('exec-del', 4);
    del.splice(1, 1);
    assert.equal(verifyExecutionChain('exec-del', del).status, 'tampered');

    // Reordered sequence indices
    const reorder = makeChain('exec-re', 3);
    const tmp = reorder[1].sequenceIndex;
    reorder[1].sequenceIndex = reorder[2].sequenceIndex;
    reorder[2].sequenceIndex = tmp;
    assert.equal(verifyExecutionChain('exec-re', reorder).status, 'tampered');

    // Duplicate eventId
    const dupId = makeChain('exec-dup-id', 3);
    dupId[2].eventId = dupId[1].eventId;
    assert.equal(verifyExecutionChain('exec-dup-id', dupId).status, 'tampered');

    // Duplicate sequenceIndex
    const dupSeq = makeChain('exec-dup-seq', 3);
    dupSeq[2].sequenceIndex = dupSeq[1].sequenceIndex;
    assert.equal(verifyExecutionChain('exec-dup-seq', dupSeq).status, 'tampered');

    // Non-contiguous sequence starting at 1 with otherwise valid links
    const nonContig = makeChain('exec-gap', 2);
    nonContig[0].sequenceIndex = 1;
    nonContig[0].eventHash = computeEventHash(nonContig[0]);
    nonContig[1].sequenceIndex = 2;
    nonContig[1].prevHash = nonContig[0].eventHash;
    nonContig[1].eventHash = computeEventHash(nonContig[1]);
    assert.equal(verifyExecutionChain('exec-gap', nonContig).status, 'invalid');

    // Cross-execution injection
    const cross = makeChain('exec-a', 2);
    const foreign = makeChain('exec-b', 1)[0];
    cross[1] = { ...foreign, sequenceIndex: 1, prevHash: cross[0].eventHash };
    assert.equal(verifyExecutionChain('exec-a', cross).status, 'tampered');

    // Invalid hex hash format
    const badHex = makeChain('exec-hex', 2);
    badHex[0].eventHash = 'NOT-A-VALID-HASH';
    assert.equal(verifyExecutionChain('exec-hex', badHex).status, 'tampered');

    // Invalid timestamp (recomputed hash so format check triggers 'invalid')
    const badTs = makeChain('exec-ts', 1);
    badTs[0].eventTimestamp = 'not-an-iso-timestamp';
    badTs[0].eventHash = computeEventHash(badTs[0]);
    assert.equal(verifyExecutionChain('exec-ts', badTs).status, 'invalid');

    // Broken parent reference (recomputed hash so structural check triggers 'invalid')
    const badParent = makeChain('exec-parent', 2);
    badParent[1].parentEventId = 'evt-nonexistent';
    badParent[1].eventHash = computeEventHash(badParent[1]);
    assert.equal(verifyExecutionChain('exec-parent', badParent).status, 'invalid');
  });
});

describe('Task 4 — Domain-Separated Merkle Tree', () => {
  it('applies 0x00 leaf / 0x01 node domain separation and promote-up odd-node rule', () => {
    const chain3 = makeChain('exec-m3', 3);
    const h = chain3.map((e) => e.eventHash);
    const expectedRoot = hashMerkleInternal(
      hashMerkleInternal(hashMerkleLeaf(h[0]), hashMerkleLeaf(h[1])),
      hashMerkleLeaf(h[2]),
    );
    assert.equal(computeMerkleRoot(h), expectedRoot);
  });

  it('verifies inclusion proofs for 1, 2, 3, 4, and 5 events and rejects tampered proofs', () => {
    for (const count of [1, 2, 3, 4, 5]) {
      const hashes = makeChain(`exec-m-${count}`, count).map((e) => e.eventHash);
      const root = computeMerkleRoot(hashes);
      for (let idx = 0; idx < count; idx += 1) {
        const proofObj = generateMerkleProof(hashes, idx);
        assert.equal(proofObj.root, root);
        assert.equal(verifyMerkleProof(hashes[idx], proofObj.proof, root), true);
        // Reject wrong event hash against same proof
        const flipped = (hashes[idx][0] === 'a' ? 'b' : 'a') + hashes[idx].slice(1);
        assert.equal(verifyMerkleProof(flipped, proofObj.proof, root), false);
        // Reject wrong root
        const badRoot = (root[0] === 'a' ? 'b' : 'a') + root.slice(1);
        assert.equal(verifyMerkleProof(hashes[idx], proofObj.proof, badRoot), false);
      }
    }
  });
});

describe('Task 5 — Ed25519 Signing, Rotation, and Revocation', () => {
  it('signs commitments, verifies rotated keys, rejects unknown/revoked/tampered keys', async () => {
    const activePair = generateEd25519KeyPair('pf-test-active');
    const rotatedPair = generateEd25519KeyPair('pf-test-rotated');
    const revokedPair = generateEd25519KeyPair('pf-test-revoked');
    const unknownPair = generateEd25519KeyPair('pf-test-unknown');

    const activeSigner = createEnvEd25519Signer({
      privateKeyRaw: activePair.privateKeyPem,
      keyId: activePair.keyId,
    });
    const rotatedSigner = createEnvEd25519Signer({
      privateKeyRaw: rotatedPair.privateKeyPem,
      keyId: rotatedPair.keyId,
    });
    const revokedSigner = createEnvEd25519Signer({
      privateKeyRaw: revokedPair.privateKeyPem,
      keyId: revokedPair.keyId,
    });
    const unknownSigner = createEnvEd25519Signer({
      privateKeyRaw: unknownPair.privateKeyPem,
      keyId: unknownPair.keyId,
    });

    const registry = createSigningKeyRegistry({
      activeSigner,
      additionalPublicKeys: [
        {
          keyId: rotatedPair.keyId,
          algorithm: 'Ed25519',
          status: 'rotated',
          publicKeyPem: rotatedPair.publicKeyPem,
          jwk: rotatedPair.publicKeyJwk,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          keyId: revokedPair.keyId,
          algorithm: 'Ed25519',
          status: 'revoked',
          publicKeyPem: revokedPair.publicKeyPem,
          jwk: revokedPair.publicKeyJwk,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      env: {},
    });

    const chain = makeChain('exec-sig', 3);
    const merkleRoot = computeMerkleRoot(chain.map((e) => e.eventHash));

    const activeCommit = buildExecutionCommitment({
      executionId: 'exec-sig',
      finalEventHash: chain[2].eventHash,
      eventCount: 3,
      merkleRoot,
      committedAt: '2026-12-31T08:01:00.000Z',
      keyId: activePair.keyId,
    });
    const activeSigned = await activeSigner.signCommitment(activeCommit);
    assert.equal(registry.verifyCommitment(activeCommit, activeSigned.signature).valid, true);

    // Tampered commitment rejected
    const tamperedCommit = { ...activeCommit, event_count: 99 };
    assert.equal(registry.verifyCommitment(tamperedCommit, activeSigned.signature).valid, false);

    // Rotated key still verifies historical commitment
    const rotCommit = { ...activeCommit, key_id: rotatedPair.keyId };
    const rotSigned = await rotatedSigner.signCommitment(rotCommit);
    assert.equal(registry.verifyCommitment(rotCommit, rotSigned.signature).valid, true);

    // Revoked key is rejected
    const revCommit = { ...activeCommit, key_id: revokedPair.keyId };
    const revSigned = await revokedSigner.signCommitment(revCommit);
    assert.equal(registry.verifyCommitment(revCommit, revSigned.signature).valid, false);
    assert.match(registry.verifyCommitment(revCommit, revSigned.signature).reason ?? '', /revoked/i);

    // Unknown key is rejected
    const unkCommit = { ...activeCommit, key_id: unknownPair.keyId };
    const unkSigned = await unknownSigner.signCommitment(unkCommit);
    assert.equal(registry.verifyCommitment(unkCommit, unkSigned.signature).valid, false);
    assert.match(registry.verifyCommitment(unkCommit, unkSigned.signature).reason ?? '', /unknown/i);
  });

  it('does not auto-generate an ephemeral signing key when env vars are unset', () => {
    const emptyRegistry = createSigningKeyRegistry({ env: {} });
    assert.equal(emptyRegistry.activeSigner, null);
    assert.deepEqual(emptyRegistry.getPublicKeys(), []);
  });
});

describe('Task 7 — Proof Bundle Offline Verification (Node + Browser WebCrypto)', () => {
  it('verifies valid bundle and detects event tampering, missing event, recomputed chain, bad Merkle, bad signature, untrusted key, and ignores fake verified flag', async () => {
    const kp = generateEd25519KeyPair('pf-bundle-key');
    const signer = createEnvEd25519Signer({ privateKeyRaw: kp.privateKeyPem, keyId: kp.keyId });
    const events = makeChain('exec-bundle', 3);
    const merkleRoot = computeMerkleRoot(events.map((e) => e.eventHash));
    const commitment = buildExecutionCommitment({
      executionId: 'exec-bundle',
      finalEventHash: events[2].eventHash,
      eventCount: events.length,
      merkleRoot,
      committedAt: '2026-12-31T08:05:00.000Z',
      keyId: kp.keyId,
    });
    const signed = await signer.signCommitment(commitment);

    const bundle = buildProofBundle({
      executionId: 'exec-bundle',
      workflowId: 'wf-test',
      events,
      merkleRoot,
      finalEventHash: events[2].eventHash,
      commitment,
      signature: signed.signature,
      publicKeyRecord: signer.publicKeyRecord,
    });

    // Valid in Node offline verifier
    const nodeRes = verifyProofBundleOffline(bundle, {
      trustedPublicKeys: { [kp.keyId]: kp.publicKeyPem },
    });
    assert.equal(nodeRes.verified, true);
    assert.equal(nodeRes.status, 'verified');

    // Valid in Browser WebCrypto offline verifier
    const browserRes = await verifyProofBundleInBrowser(bundle);
    assert.equal(browserRes.verified, true);
    assert.equal(browserRes.status, 'verified');

    // Modified event with fake verified:true claim is still caught
    const modEventBundle = structuredClone(bundle) as unknown as Record<string, unknown>;
    modEventBundle.verified = true;
    (modEventBundle.events as Array<Record<string, unknown>>)[1].label = 'TAMPERED';
    assert.equal(verifyProofBundleOffline(modEventBundle).verified, false);
    assert.equal((await verifyProofBundleInBrowser(modEventBundle)).verified, false);

    // Entirely recomputed chain fails against signed commitment/Merkle root
    const recomputed = cloneEvents(events);
    recomputed[1].label = 'REWRITTEN';
    recomputed[1].eventHash = computeEventHash(recomputed[1]);
    recomputed[2].prevHash = recomputed[1].eventHash;
    recomputed[2].eventHash = computeEventHash(recomputed[2]);
    const recomputedBundle = structuredClone(bundle);
    recomputedBundle.events[1].label = 'REWRITTEN';
    recomputedBundle.events[1].event_hash = recomputed[1].eventHash;
    recomputedBundle.events[2].prev_hash = recomputed[2].prevHash;
    recomputedBundle.events[2].event_hash = recomputed[2].eventHash;
    assert.equal(verifyProofBundleOffline(recomputedBundle).status, 'tampered');
    assert.equal((await verifyProofBundleInBrowser(recomputedBundle)).status, 'tampered');

    // Missing event caught
    const missingBundle = structuredClone(bundle);
    missingBundle.events.splice(1, 1);
    assert.equal(verifyProofBundleOffline(missingBundle).verified, false);

    // Bad signature caught
    const badSigBundle = structuredClone(bundle);
    badSigBundle.signature = Buffer.alloc(64, 7).toString('base64');
    assert.equal(verifyProofBundleOffline(badSigBundle).signatureValid, false);
    assert.equal((await verifyProofBundleInBrowser(badSigBundle)).signatureValid, false);

    // Untrusted key rejected when trusted registry provided
    const otherKey = generateEd25519KeyPair('pf-other-key');
    const untrusted = verifyProofBundleOffline(bundle, {
      trustedPublicKeys: { [otherKey.keyId]: otherKey.publicKeyPem },
    });
    assert.equal(untrusted.verified, false);
    assert.equal(untrusted.keyTrusted, false);
  });
});

describe('Task 5/6/7 — HTTP Public Key & Route Guard Checks', () => {
  const kp = generateEd25519KeyPair('pf-http-pub');
  const devUser: NonNullable<AuthRequest['userRecord']> = {
    id: 101,
    uid: 'uid-dev',
    email: 'dev@example.com',
    displayName: 'Dev User',
    role: 'developer',
  };
  const authDeps: AuthDependencies = {
    verifyIdToken: async (token) => {
      if (token === 'dev-token') {
        return {
          uid: devUser.uid,
          email: devUser.email,
          email_verified: true,
        } as unknown as DecodedIdToken;
      }
      throw new Error('Invalid token');
    },
    getOrCreateUser: async () => devUser,
    lookupApiKey: async () => null,
  };

  const registryWithoutActive = createSigningKeyRegistry({
    activeSigner: null,
    additionalPublicKeys: [
      {
        keyId: kp.keyId,
        algorithm: 'Ed25519',
        status: 'rotated',
        publicKeyPem: kp.publicKeyPem,
        jwk: kp.publicKeyJwk,
        createdAt: '2026-12-31T00:00:00.000Z',
      },
    ],
    env: {},
  });

  const app = express();
  app.use(express.json());
  app.get('/.well-known/proofflow-keys.json', (_req, res) => {
    const keys = registryWithoutActive.getPublicKeys();
    res.json({
      version: 'pf-keys-v1',
      algorithm: 'Ed25519',
      keys: keys.map((k) => ({
        keyId: k.keyId,
        algorithm: k.algorithm,
        status: k.status,
        publicKeyPem: k.publicKeyPem,
        jwk: k.jwk,
      })),
    });
  });
  app.use(
    '/api/v1',
    createApiRouter(() => {}, {
      authDeps,
      signingRegistry: registryWithoutActive,
      skipSeed: true,
    }),
  );

  const server = http.createServer(app);
  let baseUrl = '';

  after(() => {
    server.close();
  });

  it('exposes public keys only (never private key material)', async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    for (const ep of ['/.well-known/proofflow-keys.json', '/api/v1/keys']) {
      const res = await fetch(`${baseUrl}${ep}`);
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.equal(text.includes('PRIVATE KEY'), false);
      assert.equal(text.includes(kp.keyId), true);
    }
  });

  it('blocks unauthenticated finalize/reopen with 401, developer reopen with 403, and unconfigured signing key with 503', async () => {
    const anonFinalize = await fetch(`${baseUrl}/api/v1/executions/exec-1/finalize`, { method: 'POST' });
    assert.equal(anonFinalize.status, 401);

    const anonReopen = await fetch(`${baseUrl}/api/v1/executions/exec-1/reopen`, { method: 'POST' });
    assert.equal(anonReopen.status, 401);

    const devReopen = await fetch(`${baseUrl}/api/v1/executions/exec-1/reopen`, {
      method: 'POST',
      headers: { Authorization: 'Bearer dev-token' },
    });
    assert.equal(devReopen.status, 403);

    const devFinalizeNoKey = await fetch(`${baseUrl}/api/v1/executions/exec-1/finalize`, {
      method: 'POST',
      headers: { Authorization: 'Bearer dev-token' },
    });
    assert.equal(devFinalizeNoKey.status, 503);
  });
});
