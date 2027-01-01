"""Non-destructive tamper detection example (operates on an in-memory clone).

Demonstrates ProofFlow detecting:
1. Silent payload modification (risk_level: MEDIUM -> LOW).
2. Merkle root mismatch against the original committed root.
3. Downstream taint propagation past the first broken event.

Run:
    PYTHONPATH=python-sdk python3 examples/tamper_detection.py
"""

from __future__ import annotations

import copy
from proofflow import (
    GENESIS_PREV_HASH,
    HASH_VERSION_V2,
    compute_event_hash,
    compute_merkle_root,
    verify_event_chain,
)


def build_clean_execution(execution_id: str) -> list[dict]:
    records = [
        ("evt-0", "Research Agent", "agent_start", {"task": "Vendor review"}, {"stage": "started"}),
        ("evt-1", "Analysis Agent", "agent_decision", {"evidence": "3 findings"}, {"risk_level": "MEDIUM", "requires_dual_review": True}),
        ("evt-2", "Report Agent", "final_response", {"risk_level": "MEDIUM"}, {"decision": "Hold for dual review"}),
    ]
    events: list[dict] = []
    prev_hash = GENESIS_PREV_HASH
    parent_id: str | None = None

    for idx, (eid, agent, etype, inp, out) in enumerate(records):
        ts = f"2026-12-31T10:03:0{idx}.000Z"
        ehash = compute_event_hash(
            hash_version=HASH_VERSION_V2,
            event_id=eid,
            execution_id=execution_id,
            sequence_index=idx,
            parent_event_id=parent_id,
            agent_id=f"agent-{idx}",
            agent_name=agent,
            event_type=etype,
            label=f"{agent}: {etype}",
            input_payload=inp,
            output_payload=out,
            metadata={},
            status="success",
            duration_ms=50,
            timestamp=ts,
            prev_hash=prev_hash,
        )
        events.append({
            "hash_version": HASH_VERSION_V2,
            "event_id": eid,
            "execution_id": execution_id,
            "sequence_index": idx,
            "parent_event_id": parent_id,
            "agent_id": f"agent-{idx}",
            "agent_name": agent,
            "event_type": etype,
            "label": f"{agent}: {etype}",
            "input_payload": inp,
            "output_payload": out,
            "metadata": {},
            "status": "success",
            "duration_ms": 50,
            "timestamp": ts,
            "prev_hash": prev_hash,
            "event_hash": ehash,
        })
        prev_hash = ehash
        parent_id = eid

    return events


def main() -> None:
    execution_id = "exec-example-tamper-001"
    original_events = build_clean_execution(execution_id)
    original_root = compute_merkle_root([ev["event_hash"] for ev in original_events])

    clean_check = verify_event_chain(execution_id, original_events)
    print(f"Original check:   status={clean_check['status']} ({clean_check['valid_events_count']}/{clean_check['total_events_checked']})")
    assert clean_check["status"] == "verified"

    # Mutate strictly on a deep copy — original record remains untouched
    tampered_clone = copy.deepcopy(original_events)
    tampered_clone[1]["output_payload"]["risk_level"] = "LOW"
    tampered_clone[1]["output_payload"]["requires_dual_review"] = False

    tampered_check = verify_event_chain(execution_id, tampered_clone)
    tampered_recomputed_root = compute_merkle_root(
        [d["recomputedHash"] or d["storedHash"] for d in tampered_check["details"]]
    )

    print(f"Tampered check:   status={tampered_check['status']} ({tampered_check['valid_events_count']}/{tampered_check['total_events_checked']} valid)")
    print(f"First broken:     {tampered_check['first_broken_event_id']}")
    print(f"Affected events:  {tampered_check['affected_event_ids']}")
    print(f"Merkle matches:   {tampered_recomputed_root == original_root}")
    assert tampered_check["status"] == "tampered"
    assert tampered_check["first_broken_event_id"] == "evt-1"
    assert tampered_recomputed_root != original_root

    # Confirm original events remain untouched and verified
    still_clean = verify_event_chain(execution_id, original_events)
    print(f"Original intact:  status={still_clean['status']}")
    assert still_clean["status"] == "verified"


if __name__ == "__main__":
    main()
