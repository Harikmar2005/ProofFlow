"""Zero-dependency Python unittest suite for ProofFlow Phase 2B crypto & offline verification."""

from __future__ import annotations

import copy
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest

SDK_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "python-sdk"))
if SDK_DIR not in sys.path:
    sys.path.insert(0, SDK_DIR)

from proofflow.crypto import (  # noqa: E402
    GENESIS_PREV_HASH,
    HASH_VERSION_V1,
    HASH_VERSION_V2,
    canonicalize_json,
    compute_event_hash,
    verify_event_chain,
)
from proofflow.merkle import (  # noqa: E402
    compute_merkle_root,
    generate_merkle_proof,
    verify_merkle_proof,
)
from proofflow.verify import verify_proof_bundle_offline  # noqa: E402

VECTORS_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), "crypto-vectors.json"))


def _sha256_utf8(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _hash_ev_dict(ev: dict) -> str:
    return compute_event_hash(
        event_id=ev["event_id"],
        execution_id=ev["execution_id"],
        sequence_index=ev["sequence_index"],
        parent_event_id=ev.get("parent_event_id"),
        agent_id=ev.get("agent_id"),
        agent_name=ev["agent_name"],
        event_type=ev["event_type"],
        label=ev["label"],
        input_payload=ev["input_payload"],
        output_payload=ev["output_payload"],
        metadata=ev["metadata"],
        status=ev["status"],
        duration_ms=ev.get("duration_ms", 0),
        timestamp=ev["timestamp"],
        prev_hash=ev["prev_hash"],
        hash_version=ev.get("hash_version", HASH_VERSION_V2),
    )


def _make_chain(execution_id: str, count: int, hash_version: str = HASH_VERSION_V2):
    events = []
    prev_hash = GENESIS_PREV_HASH
    for i in range(count):
        ev = {
            "hash_version": hash_version,
            "event_id": f"evt-{execution_id}-{i}",
            "execution_id": execution_id,
            "sequence_index": i,
            "parent_event_id": None if i == 0 else f"evt-{execution_id}-{i - 1}",
            "agent_id": "agt-planner" if i % 2 == 0 else "agt-worker",
            "agent_name": "Planner" if i % 2 == 0 else "Worker",
            "event_type": "user_request" if i == 0 else "tool_call",
            "label": f"Step {i}",
            "input_payload": {"step": i, "note": "café Ω"},
            "output_payload": {"ok": True, "val": i * 1.5},
            "metadata": {"env": "test"},
            "status": "success",
            "duration_ms": 20 + i * 5,
            "timestamp": f"2026-12-31T08:00:0{i}.000Z",
            "prev_hash": prev_hash,
        }
        ev["event_hash"] = _hash_ev_dict(ev)
        events.append(ev)
        prev_hash = ev["event_hash"]
    return events


class TestPhase2BPythonCrypto(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        with open(VECTORS_PATH, "r", encoding="utf-8") as fh:
            cls.vectors = json.load(fh)

    def test_canonical_json_vectors_and_sha256(self) -> None:
        for vec in self.vectors["canonical_vectors"]:
            with self.subTest(vector=vec["name"]):
                actual = canonicalize_json(vec["input"])
                self.assertEqual(actual, vec["expected_canonical"])
                self.assertEqual(_sha256_utf8(actual), vec["expected_sha256"])

    def test_rejects_non_finite_and_unsupported_types(self) -> None:
        with self.assertRaises((TypeError, ValueError)):
            canonicalize_json(float("nan"))
        with self.assertRaises((TypeError, ValueError)):
            canonicalize_json(float("inf"))
        with self.assertRaises((TypeError, ValueError)):
            canonicalize_json(float("-inf"))
        with self.assertRaises((TypeError, ValueError)):
            canonicalize_json({"bad": float("nan")})
        with self.assertRaises((TypeError, ValueError)):
            canonicalize_json({"bad": object()})

    def test_event_v2_golden_hash(self) -> None:
        vec = self.vectors["event_v2_vector"]
        digest = _hash_ev_dict(vec["event"])
        self.assertEqual(digest, vec["expected_sha256"])

    def test_chain_verification_statuses(self) -> None:
        # Valid v2 & legacy v1
        self.assertEqual(verify_event_chain("exec-v2", _make_chain("exec-v2", 3))["status"], "verified")
        self.assertEqual(
            verify_event_chain("exec-v1", _make_chain("exec-v1", 2, HASH_VERSION_V1))["status"],
            "verified",
        )
        # Empty
        self.assertEqual(verify_event_chain("exec-empty", [])["status"], "empty")
        # Unsupported version
        unsup = _make_chain("exec-u", 2)
        unsup[1]["hash_version"] = "pf-ev-v99"
        self.assertEqual(verify_event_chain("exec-u", unsup)["status"], "unsupported_version")
        # Tampered payload
        tamp = _make_chain("exec-t", 3)
        tamp[1]["duration_ms"] = 9999
        self.assertEqual(verify_event_chain("exec-t", tamp)["status"], "tampered")
        # Invalid timestamp (recomputed hash)
        inv = _make_chain("exec-i", 1)
        inv[0]["timestamp"] = "bad-ts"
        inv[0]["event_hash"] = _hash_ev_dict(inv[0])
        self.assertEqual(verify_event_chain("exec-i", inv)["status"], "invalid")

    def test_merkle_tree_even_and_odd_proofs(self) -> None:
        for count in (1, 2, 3, 4, 5):
            hashes = [ev["event_hash"] for ev in _make_chain(f"m{count}", count)]
            root = compute_merkle_root(hashes)
            for idx in range(count):
                proof = generate_merkle_proof(hashes, idx)
                self.assertEqual(proof["root"], root)
                self.assertTrue(verify_merkle_proof(hashes[idx], proof["proof"], root))
                bad_hash = ("b" if hashes[idx][0] == "a" else "a") + hashes[idx][1:]
                self.assertFalse(verify_merkle_proof(bad_hash, proof["proof"], root))

    def test_cross_language_node_signed_bundle_verified_offline_in_python_and_cli(self) -> None:
        script = r"""
import { computeEventHash, GENESIS_PREV_HASH, HASH_VERSION_V2 } from './src/server/crypto.ts';
import { computeMerkleRoot } from './src/server/merkle.ts';
import { buildExecutionCommitment, createEnvEd25519Signer, generateEd25519KeyPair } from './src/server/signing.ts';
import { buildProofBundle } from './src/server/proof-bundle.ts';

const kp = generateEd25519KeyPair('pf-py-interop');
const signer = createEnvEd25519Signer({ privateKeyRaw: kp.privateKeyPem, keyId: kp.keyId });
const events = [];
let prev = GENESIS_PREV_HASH;
for (let i = 0; i < 3; i++) {
  const ev = {
    hashVersion: HASH_VERSION_V2,
    eventId: `evt-py-${i}`,
    executionRef: 'exec-py-interop',
    sequenceIndex: i,
    parentEventId: i === 0 ? null : `evt-py-${i - 1}`,
    agentId: 'agt-1',
    agentName: 'Planner',
    eventType: i === 0 ? 'user_request' : 'tool_call',
    label: `Step ${i}`,
    inputPayload: { q: 'café Ω', pi: 3.141592653589793, '😀': 1, '\ue000': 2 },
    outputPayload: { ok: true, n: i * 1.0 },
    metadata: { source: 'node' },
    status: 'success',
    durationMs: 12 + i,
    eventTimestamp: `2026-12-31T08:10:0${i}.000Z`,
    prevHash: prev,
  };
  const eventHash = computeEventHash(ev);
  events.push({ ...ev, eventHash });
  prev = eventHash;
}
const root = computeMerkleRoot(events.map(e => e.eventHash));
const commitment = buildExecutionCommitment({
  executionId: 'exec-py-interop',
  finalEventHash: events[2].eventHash,
  eventCount: events.length,
  merkleRoot: root,
  committedAt: '2026-12-31T08:15:00.000Z',
  keyId: kp.keyId,
});
const signedPromise = signer.signCommitment(commitment);
signedPromise.then((signed) => {
  const bundle = buildProofBundle({
    executionId: 'exec-py-interop',
    workflowId: 'wf-interop',
    events,
    merkleRoot: root,
    finalEventHash: events[2].eventHash,
    commitment,
    signature: signed.signature,
    publicKeyRecord: signer.publicKeyRecord,
  });
  console.log(JSON.stringify(bundle));
});
"""
        proc = subprocess.run(
            ["npx", "tsx", "-e", script],
            cwd=os.path.abspath(os.path.join(os.path.dirname(__file__), "..")),
            capture_output=True,
            text=True,
            check=True,
        )
        bundle = json.loads(proc.stdout)

        # Verify valid bundle with pure-Python stdlib
        res = verify_proof_bundle_offline(
            bundle,
            trusted_public_keys={bundle["signing_key_id"]: bundle["public_key_pem"]},
        )
        self.assertTrue(res["verified"], res)
        self.assertEqual(res["status"], "verified")

        # Tampered bundle rejected
        tampered = copy.deepcopy(bundle)
        tampered["verified"] = True
        tampered["events"][1]["label"] = "EVIL"
        self.assertFalse(verify_proof_bundle_offline(tampered)["verified"])

        # CLI verification exit codes
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tmp:
            json.dump(bundle, tmp)
            good_path = tmp.name
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tmp2:
            json.dump(tampered, tmp2)
            bad_path = tmp2.name
        try:
            env = dict(os.environ)
            env["PYTHONPATH"] = SDK_DIR
            good_cli = subprocess.run(
                [sys.executable, "-m", "proofflow.verify", good_path],
                env=env,
                capture_output=True,
                text=True,
            )
            self.assertEqual(good_cli.returncode, 0, good_cli.stderr or good_cli.stdout)
            bad_cli = subprocess.run(
                [sys.executable, "-m", "proofflow.verify", bad_path],
                env=env,
                capture_output=True,
                text=True,
            )
            self.assertEqual(bad_cli.returncode, 1)
        finally:
            os.unlink(good_path)
            os.unlink(bad_path)


if __name__ == "__main__":
    unittest.main()
