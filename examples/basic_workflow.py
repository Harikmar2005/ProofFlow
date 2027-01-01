"""Basic offline ProofFlow workflow hashing and chain verification example.

Uses only the Python standard library and the ProofFlow offline crypto helpers
(zero network calls or API keys required).

Run:
    PYTHONPATH=python-sdk python3 examples/basic_workflow.py
"""

from __future__ import annotations

from proofflow import (
    GENESIS_PREV_HASH,
    HASH_VERSION_V2,
    compute_event_hash,
    compute_merkle_root,
    verify_event_chain,
)


def append_event(
    chain: list[dict],
    *,
    execution_id: str,
    event_id: str,
    agent_id: str,
    agent_name: str,
    event_type: str,
    label: str,
    input_payload: dict,
    output_payload: dict,
    timestamp: str,
    duration_ms: int = 0,
) -> dict:
    prev_hash = GENESIS_PREV_HASH if not chain else chain[-1]["event_hash"]
    parent_event_id = None if not chain else chain[-1]["event_id"]

    event = {
        "hash_version": HASH_VERSION_V2,
        "event_id": event_id,
        "execution_id": execution_id,
        "sequence_index": len(chain),
        "parent_event_id": parent_event_id,
        "agent_id": agent_id,
        "agent_name": agent_name,
        "event_type": event_type,
        "label": label,
        "input_payload": input_payload,
        "output_payload": output_payload,
        "metadata": {"example": "basic_workflow"},
        "status": "success",
        "duration_ms": duration_ms,
        "timestamp": timestamp,
        "prev_hash": prev_hash,
    }
    event["event_hash"] = compute_event_hash(
        hash_version=event["hash_version"],
        event_id=event["event_id"],
        execution_id=event["execution_id"],
        sequence_index=event["sequence_index"],
        parent_event_id=event["parent_event_id"],
        agent_id=event["agent_id"],
        agent_name=event["agent_name"],
        event_type=event["event_type"],
        label=event["label"],
        input_payload=event["input_payload"],
        output_payload=event["output_payload"],
        metadata=event["metadata"],
        status=event["status"],
        duration_ms=event["duration_ms"],
        timestamp=event["timestamp"],
        prev_hash=event["prev_hash"],
    )
    chain.append(event)
    return event


def main() -> None:
    execution_id = "exec-example-basic-001"
    events: list[dict] = []

    append_event(
        events,
        execution_id=execution_id,
        event_id="evt-001",
        agent_id="agent-research",
        agent_name="Research Agent",
        event_type="agent_start",
        label="Start Research Agent",
        input_payload={"topic": "AI execution auditability"},
        output_payload={"stage": "started"},
        timestamp="2026-12-31T10:00:00.000Z",
        duration_ms=10,
    )
    append_event(
        events,
        execution_id=execution_id,
        event_id="evt-002",
        agent_id="agent-research",
        agent_name="Research Agent",
        event_type="tool_call",
        label="source_lookup",
        input_payload={"query": "RFC 8785 canonical JSON"},
        output_payload={"matches": 3},
        timestamp="2026-12-31T10:00:01.000Z",
        duration_ms=125,
    )
    append_event(
        events,
        execution_id=execution_id,
        event_id="evt-003",
        agent_id="agent-research",
        agent_name="Research Agent",
        event_type="final_response",
        label="Complete Research",
        input_payload={"matches": 3},
        output_payload={"summary": "Canonicalization ensures identical JS/Python digests."},
        timestamp="2026-12-31T10:00:02.000Z",
        duration_ms=42,
    )

    result = verify_event_chain(execution_id, events)
    merkle_root = compute_merkle_root([ev["event_hash"] for ev in events])

    print(f"Execution:   {execution_id}")
    print(f"Events:      {result['total_events_checked']} ({result['valid_events_count']} valid)")
    print(f"Status:      {result['status']}")
    print(f"Merkle root: {merkle_root}")
    assert result["status"] == "verified", result["summary"]


if __name__ == "__main__":
    main()
