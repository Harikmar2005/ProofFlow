import hashlib
import json
from typing import Any, Dict, List, Optional

GENESIS_PREV_HASH = "0" * 64


def canonicalize_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def compute_event_hash(
    *,
    event_id: str,
    execution_id: str,
    sequence_index: int,
    parent_event_id: Optional[str],
    agent_name: str,
    event_type: str,
    label: str,
    input_payload: Dict[str, Any],
    output_payload: Dict[str, Any],
    metadata: Dict[str, Any],
    status: str,
    timestamp: str,
    prev_hash: str,
) -> str:
    payload = {
        "event_id": event_id,
        "execution_id": execution_id,
        "sequence_index": sequence_index,
        "parent_event_id": parent_event_id,
        "agent_name": agent_name,
        "event_type": event_type,
        "label": label,
        "input_payload": input_payload,
        "output_payload": output_payload,
        "metadata": metadata,
        "status": status,
        "timestamp": timestamp,
        "prev_hash": prev_hash,
    }
    encoded = canonicalize_json(payload).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def verify_event_chain(execution_id: str, events: List[Dict[str, Any]]) -> Dict[str, Any]:
    ordered = sorted(events, key=lambda e: e["sequenceIndex"])
    prev_hash = GENESIS_PREV_HASH
    affected: List[str] = []

    for ev in ordered:
        recomputed = compute_event_hash(
            event_id=ev["eventId"],
            execution_id=execution_id,
            sequence_index=ev["sequenceIndex"],
            parent_event_id=ev.get("parentEventId"),
            agent_name=ev["agentName"],
            event_type=ev["eventType"],
            label=ev["label"],
            input_payload=ev["inputPayload"],
            output_payload=ev["outputPayload"],
            metadata=ev["metadata"],
            status=ev["status"],
            timestamp=ev["eventTimestamp"],
            prev_hash=ev["prevHash"],
        )
        if ev["prevHash"] != prev_hash or recomputed != ev["eventHash"]:
            affected.append(ev["eventId"])
        prev_hash = ev["eventHash"]

    return {
        "status": "verified" if not affected and ordered else "tampered",
        "total_events": len(ordered),
        "affected_event_ids": affected,
    }
