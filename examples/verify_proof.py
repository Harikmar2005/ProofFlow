"""Zero-dependency offline ProofFlow verification example.

Usage:
    # Verify a downloaded pf-bundle-v1 proof bundle JSON file:
    PYTHONPATH=python-sdk python3 examples/verify_proof.py path/to/proof-bundle.json

    # Run self-contained Merkle inclusion proof + unsigned-bundle rejection demo:
    PYTHONPATH=python-sdk python3 examples/verify_proof.py
"""

from __future__ import annotations

import json
import sys
from proofflow import (
    GENESIS_PREV_HASH,
    HASH_VERSION_V2,
    PROOF_BUNDLE_FORMAT_VERSION,
    compute_event_hash,
    compute_merkle_root,
    generate_merkle_proof,
    verify_event_chain,
    verify_merkle_proof,
    verify_proof_bundle_offline,
)


def run_self_contained_demo() -> None:
    execution_id = "exec-example-verify-001"
    events: list[dict] = []
    prev_hash = GENESIS_PREV_HASH

    for i in range(3):
        ts = f"2026-12-31T10:02:0{i}.000Z"
        parent_id = None if i == 0 else f"evt-{i - 1}"
        ehash = compute_event_hash(
            hash_version=HASH_VERSION_V2,
            event_id=f"evt-{i}",
            execution_id=execution_id,
            sequence_index=i,
            parent_event_id=parent_id,
            agent_id="agent-verifier",
            agent_name="Verification Agent",
            event_type="agent_decision",
            label=f"Step {i}",
            input_payload={"step": i},
            output_payload={"ok": True},
            metadata={},
            status="success",
            duration_ms=15 + i,
            timestamp=ts,
            prev_hash=prev_hash,
        )
        events.append({
            "hash_version": HASH_VERSION_V2,
            "event_id": f"evt-{i}",
            "execution_id": execution_id,
            "sequence_index": i,
            "parent_event_id": parent_id,
            "agent_id": "agent-verifier",
            "agent_name": "Verification Agent",
            "event_type": "agent_decision",
            "label": f"Step {i}",
            "input_payload": {"step": i},
            "output_payload": {"ok": True},
            "metadata": {},
            "status": "success",
            "duration_ms": 15 + i,
            "timestamp": ts,
            "prev_hash": prev_hash,
            "event_hash": ehash,
        })
        prev_hash = ehash

    chain_res = verify_event_chain(execution_id, events)
    hashes = [ev["event_hash"] for ev in events]
    root = compute_merkle_root(hashes)
    merkle_proofs = {
        ev["event_id"]: generate_merkle_proof(hashes, idx)
        for idx, ev in enumerate(events)
    }

    all_proofs_ok = all(
        verify_merkle_proof(ev["event_hash"], merkle_proofs[ev["event_id"]]["proof"], root)
        for ev in events
    )

    print(f"Chain status:           {chain_res['status']} ({chain_res['valid_events_count']}/{chain_res['total_events_checked']})")
    print(f"Merkle root:            {root}")
    print(f"All inclusion proofs:   {all_proofs_ok}")
    assert chain_res["status"] == "verified"
    assert all_proofs_ok is True

    # Demonstrate that verify_proof_bundle_offline strictly rejects unsigned bundles
    unsigned_bundle = {
        "proof_format_version": PROOF_BUNDLE_FORMAT_VERSION,
        "execution_id": execution_id,
        "event_count": len(events),
        "final_event_hash": hashes[-1],
        "merkle_root": root,
        "merkle_proofs": merkle_proofs,
        "events": events,
    }
    unsigned_check = verify_proof_bundle_offline(unsigned_bundle)
    print(f"Unsigned bundle check:  verified={unsigned_check['verified']} (status={unsigned_check['status']})")
    print(f"Rejection reason:       {unsigned_check['issues'][0]}")
    assert unsigned_check["verified"] is False


def main(argv: list[str]) -> int:
    if len(argv) >= 2:
        with open(argv[1], "r", encoding="utf-8") as fh:
            bundle = json.load(fh)
        result = verify_proof_bundle_offline(bundle)
        print(json.dumps(result, indent=2))
        return 0 if result["verified"] else 1

    run_self_contained_demo()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
