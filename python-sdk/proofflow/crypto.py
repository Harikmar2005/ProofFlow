"""RFC 8785 Canonical JSON (JCS), versioned event hashing, and complete chain verification.

Zero third-party dependencies so offline verification works in any Python 3.9+ environment.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from datetime import datetime
from typing import Any, Dict, List, Optional

GENESIS_PREV_HASH = "0" * 64
HASH_VERSION_V1 = "pf-ev-v1"
HASH_VERSION_V2 = "pf-ev-v2"
SUPPORTED_HASH_VERSIONS = (HASH_VERSION_V1, HASH_VERSION_V2)

_SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")
_ISO_TS_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$"
)


def _format_jcs_number(num: int | float) -> str:
    """Formats a finite int/float identically to ECMAScript Number.toString() (RFC 8785 §3.2.2.3)."""
    if isinstance(num, bool):
        raise TypeError("Boolean is not a JSON number.")
    if isinstance(num, int):
        # Match IEEE-754 double behavior when integer exceeds exact float precision
        if -9007199254740991 <= num <= 9007199254740991:
            return str(num)
        num = float(num)

    if not math.isfinite(num):
        raise ValueError(f"Non-finite number ({num!r}) is not allowed in RFC 8785 JCS.")
    if num == 0.0:
        return "0"

    sign = "-" if num < 0 else ""
    abs_val = abs(num)
    # Python's repr(float) returns the shortest round-trip IEEE-754 representation.
    s = repr(abs_val).lower()
    if "e" in s:
        mantissa_str, exp_str = s.split("e")
        exp = int(exp_str)
    else:
        mantissa_str = s
        exp = 0

    if "." in mantissa_str:
        int_part, frac_part = mantissa_str.split(".")
        digits = int_part + frac_part
        exp -= len(frac_part)
    else:
        digits = mantissa_str

    # Strip leading zeros and trailing zeros from digits
    digits = digits.lstrip("0")
    if not digits:
        return "0"
    trailing_zeros = len(digits) - len(digits.rstrip("0"))
    if trailing_zeros:
        digits = digits[:-trailing_zeros]
        exp += trailing_zeros

    # Scientific notation exponent `n` such that value = d.ddd * 10^(n - 1)
    k = len(digits)
    n = k + exp

    if k <= n <= 21:
        return sign + digits + ("0" * (n - k))
    if 0 < n <= 21:
        return sign + digits[:n] + "." + digits[n:]
    if -6 < n <= 0:
        return sign + "0." + ("0" * (-n)) + digits
    if k == 1:
        e_sign = "+" if (n - 1) >= 0 else "-"
        return f"{sign}{digits}e{e_sign}{abs(n - 1)}"
    e_sign = "+" if (n - 1) >= 0 else "-"
    return f"{sign}{digits[0]}.{digits[1:]}e{e_sign}{abs(n - 1)}"


def _escape_jcs_string(value: str) -> str:
    """Serializes a JSON string per RFC 8785 §3.2.2.2."""
    out = ['"']
    for ch in value:
        code = ord(ch)
        if ch == '"':
            out.append('\\"')
        elif ch == "\\":
            out.append("\\\\")
        elif code == 0x08:
            out.append("\\b")
        elif code == 0x09:
            out.append("\\t")
        elif code == 0x0A:
            out.append("\\n")
        elif code == 0x0C:
            out.append("\\f")
        elif code == 0x0D:
            out.append("\\r")
        elif code < 0x20:
            out.append(f"\\u{code:04x}")
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def canonicalize_json(value: Any) -> str:
    """RFC 8785 JSON Canonicalization Scheme (JCS).

    - Rejects NaN, Infinity, -Infinity, and unsupported Python types.
    - Sorts object keys by UTF-16BE code units (exact ECMA/RFC 8785 order).
    - Emits shortest round-trip ECMAScript numeric literals.
    """
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return _format_jcs_number(value)
    if isinstance(value, str):
        return _escape_jcs_string(value)
    if isinstance(value, list):
        return "[" + ",".join(canonicalize_json(item) for item in value) + "]"
    if isinstance(value, dict):
        items = []
        for k in value.keys():
            if not isinstance(k, str):
                raise TypeError(f"JSON object key must be str, got {type(k).__name__}.")
        # RFC 8785 §3.2.3 sorts by UTF-16 code units (matches JavaScript's UTF-16 ordering).
        for k in sorted(value.keys(), key=lambda key: key.encode("utf-16-be")):
            items.append(f"{_escape_jcs_string(k)}:{canonicalize_json(value[k])}")
        return "{" + ",".join(items) + "}"
    raise TypeError(f"Unsupported data type in canonical JSON: {type(value).__name__}.")


def legacy_canonicalize_json_v1(value: Any) -> str:
    """Legacy pre-Phase-2B serializer retained strictly for pf-ev-v1 verification."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def is_valid_sha256_hex(value: Any) -> bool:
    return isinstance(value, str) and bool(_SHA256_HEX_RE.match(value))


def is_valid_iso_timestamp(value: Any) -> bool:
    if not isinstance(value, str) or not _ISO_TS_RE.match(value):
        return False
    try:
        normalized = value[:-1] + "+00:00" if value.endswith("Z") else value
        datetime.fromisoformat(normalized)
        return True
    except ValueError:
        return False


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
    agent_id: Optional[str] = None,
    duration_ms: int = 0,
    hash_version: str = HASH_VERSION_V2,
) -> str:
    if hash_version == HASH_VERSION_V1:
        legacy_payload = {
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
        return hashlib.sha256(legacy_canonicalize_json_v1(legacy_payload).encode("utf-8")).hexdigest()

    if hash_version != HASH_VERSION_V2:
        raise ValueError(f"Unsupported event hash version: {hash_version}")

    envelope_v2 = {
        "hash_version": HASH_VERSION_V2,
        "schema_version": 2,
        "event_id": event_id,
        "execution_id": execution_id,
        "sequence_index": sequence_index,
        "parent_event_id": parent_event_id,
        "agent_id": agent_id,
        "agent_name": agent_name,
        "event_type": event_type,
        "label": label,
        "input_payload": input_payload,
        "output_payload": output_payload,
        "metadata": metadata,
        "status": status,
        "duration_ms": duration_ms,
        "timestamp": timestamp,
        "prev_hash": prev_hash,
    }
    return hashlib.sha256(canonicalize_json(envelope_v2).encode("utf-8")).hexdigest()


def _get_field(ev: Dict[str, Any], snake: str, camel: str, default: Any = None) -> Any:
    if snake in ev:
        return ev[snake]
    if camel in ev:
        return ev[camel]
    return default


def verify_event_chain(execution_id: str, events: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Complete 12-check hash-chain verification matching src/server/crypto.ts."""
    if len(events) == 0:
        return {
            "status": "empty",
            "total_events_checked": 0,
            "valid_events_count": 0,
            "first_broken_event_id": None,
            "affected_event_ids": [],
            "details": [],
            "summary": "No events available in this execution record to verify.",
            "hash_versions_seen": [],
        }

    hash_versions_seen = set()
    seq_counts: Dict[int, int] = {}
    id_counts: Dict[str, int] = {}

    for ev in events:
        seq = _get_field(ev, "sequence_index", "sequenceIndex")
        eid = _get_field(ev, "event_id", "eventId")
        ver = _get_field(ev, "hash_version", "hashVersion", HASH_VERSION_V1)
        hash_versions_seen.add(ver)
        seq_counts[seq] = seq_counts.get(seq, 0) + 1
        id_counts[eid] = id_counts.get(eid, 0) + 1

    ordered = sorted(events, key=lambda e: _get_field(e, "sequence_index", "sequenceIndex", -1))
    seen_events: Dict[str, Dict[str, Any]] = {}
    details: List[Dict[str, Any]] = []
    affected: List[str] = []

    valid_count = 0
    first_broken: Optional[str] = None
    prev_actual_hash = GENESIS_PREV_HASH
    upstream_tampered = False
    saw_unsupported = False
    saw_tampered = False
    saw_invalid = False

    for i, ev in enumerate(ordered):
        event_id = _get_field(ev, "event_id", "eventId", "")
        ev_exec_id = _get_field(ev, "execution_id", "executionRef", _get_field(ev, "executionId", "execution_id", execution_id))
        seq = _get_field(ev, "sequence_index", "sequenceIndex")
        parent_id = _get_field(ev, "parent_event_id", "parentEventId")
        agent_id = _get_field(ev, "agent_id", "agentId")
        agent_name = _get_field(ev, "agent_name", "agentName", "")
        event_type = _get_field(ev, "event_type", "eventType", "")
        label = _get_field(ev, "label", "label", "")
        input_payload = _get_field(ev, "input_payload", "inputPayload", {})
        output_payload = _get_field(ev, "output_payload", "outputPayload", {})
        metadata = _get_field(ev, "metadata", "metadata", {})
        status = _get_field(ev, "status", "status", "")
        duration_ms = _get_field(ev, "duration_ms", "durationMs", 0)
        timestamp = _get_field(ev, "timestamp", "eventTimestamp", "")
        prev_hash = _get_field(ev, "prev_hash", "prevHash", "")
        event_hash = _get_field(ev, "event_hash", "eventHash", "")
        hash_version = _get_field(ev, "hash_version", "hashVersion", HASH_VERSION_V1)

        expected_prev = GENESIS_PREV_HASH if i == 0 else prev_actual_hash
        version_supported = hash_version in SUPPORTED_HASH_VERSIONS
        sequence_valid = isinstance(seq, int) and not isinstance(seq, bool) and seq == i and seq_counts.get(seq, 0) == 1
        unique_event_id = isinstance(event_id, str) and len(event_id) > 0 and id_counts.get(event_id, 0) == 1
        exec_id_valid = ev_exec_id == execution_id
        hash_format_valid = is_valid_sha256_hex(prev_hash) and is_valid_sha256_hex(event_hash)
        prev_link_valid = prev_hash == expected_prev
        timestamp_valid = is_valid_iso_timestamp(timestamp)

        recomputed = ""
        digest_valid = False
        compute_error: Optional[str] = None

        if not version_supported:
            saw_unsupported = True
        elif not hash_format_valid:
            compute_error = "Stored hash or previous-hash is not valid 64-character lowercase SHA-256 hex."
        else:
            try:
                recomputed = compute_event_hash(
                    event_id=event_id,
                    execution_id=ev_exec_id,
                    sequence_index=seq,
                    parent_event_id=parent_id,
                    agent_id=agent_id,
                    agent_name=agent_name,
                    event_type=event_type,
                    label=label,
                    input_payload=input_payload,
                    output_payload=output_payload,
                    metadata=metadata,
                    status=status,
                    duration_ms=duration_ms,
                    timestamp=timestamp,
                    prev_hash=prev_hash,
                    hash_version=hash_version,
                )
                digest_valid = recomputed == event_hash
            except (TypeError, ValueError) as exc:
                compute_error = str(exc)

        parent_valid = True
        parent_issue: Optional[str] = None
        if parent_id is not None:
            parent_ev = seen_events.get(parent_id)
            if parent_ev is None:
                parent_valid = False
                parent_issue = f"Missing parent event reference ({parent_id}) in preceding sequence."
            else:
                p_exec = _get_field(parent_ev, "execution_id", "executionRef", _get_field(parent_ev, "executionId", "execution_id", execution_id))
                if p_exec != execution_id:
                    parent_valid = False
                    parent_issue = f"Parent event ({parent_id}) belongs to a different execution ({p_exec})."

        issues: List[str] = []
        if not version_supported:
            issues.append(f"Unsupported event hash version ({hash_version}).")
        if not exec_id_valid:
            issues.append(f"Execution ID mismatch: event belongs to '{ev_exec_id}', expected '{execution_id}'.")
            saw_tampered = True
        if not unique_event_id:
            issues.append(f"Duplicate or invalid event ID ({event_id}).")
            saw_invalid = True
        if not sequence_valid:
            if seq_counts.get(seq, 0) > 1:
                issues.append(f"Duplicate sequence index ({seq}).")
            else:
                issues.append(f"Non-contiguous sequence index ({seq}, expected {i}).")
            saw_invalid = True
        if not hash_format_valid:
            issues.append(compute_error or "Invalid SHA-256 hex digest format.")
            saw_invalid = True
        if not timestamp_valid:
            issues.append(f"Invalid ISO-8601 event timestamp ({timestamp}).")
            saw_invalid = True
        if version_supported and hash_format_valid:
            if compute_error:
                issues.append(f"Canonicalization error: {compute_error}")
                saw_invalid = True
            elif not digest_valid and not prev_link_valid:
                issues.append("Both event hash digest and previous-hash link do not match recorded values.")
                saw_tampered = True
            elif not digest_valid:
                issues.append("SHA-256 digest mismatch: stored event payload, metadata, duration, agent identity, or status was modified after recording.")
                saw_tampered = True
            elif not prev_link_valid:
                issues.append("Previous-hash link mismatch: chain linkage to the preceding event record is broken.")
                saw_tampered = True
        if not parent_valid and parent_issue:
            issues.append(parent_issue)
            saw_invalid = True
        if upstream_tampered and not issues:
            issues.append("Downstream record follows an earlier broken or tampered event; chain trust cannot extend past the failure point.")

        event_ok = (
            version_supported
            and sequence_valid
            and unique_event_id
            and exec_id_valid
            and hash_format_valid
            and prev_link_valid
            and digest_valid
            and timestamp_valid
            and parent_valid
            and not upstream_tampered
        )

        if event_ok:
            valid_count += 1
        else:
            if first_broken is None:
                first_broken = event_id
            affected.append(event_id)
            if (
                not version_supported
                or not digest_valid
                or not prev_link_valid
                or not exec_id_valid
                or not sequence_valid
                or not unique_event_id
                or not hash_format_valid
            ):
                upstream_tampered = True

        details.append({
            "eventId": event_id,
            "sequenceIndex": seq,
            "label": label,
            "hashVersion": hash_version,
            "storedPrevHash": prev_hash,
            "expectedPrevHash": expected_prev,
            "storedHash": event_hash,
            "recomputedHash": recomputed,
            "prevLinkValid": prev_link_valid,
            "digestValid": digest_valid,
            "parentValid": parent_valid,
            "sequenceValid": sequence_valid,
            "uniqueEventId": unique_event_id,
            "executionIdValid": exec_id_valid,
            "hashFormatValid": hash_format_valid,
            "timestampValid": timestamp_valid,
            "issue": " ".join(issues) if issues else None,
        })

        if event_id not in seen_events:
            seen_events[event_id] = ev
        prev_actual_hash = event_hash

    final_status = "verified"
    summary = "Execution integrity verified. No modifications detected in the available event chain."
    if affected:
        if saw_tampered:
            final_status = "tampered"
            summary = "Integrity violation detected. One or more execution records have been modified or unlinked."
        elif saw_unsupported:
            final_status = "unsupported_version"
            summary = "Verification halted: one or more events use an unsupported hash version."
        elif saw_invalid:
            final_status = "invalid"
            summary = "Execution chain structure is invalid (sequence gap, duplicate ID/sequence, invalid hash format, timestamp, or parent reference)."
        else:
            final_status = "tampered"
            summary = "Integrity violation detected."

    return {
        "status": final_status,
        "total_events_checked": len(ordered),
        "valid_events_count": valid_count,
        "first_broken_event_id": first_broken,
        "affected_event_ids": affected,
        "details": details,
        "summary": summary,
        "hash_versions_seen": sorted(hash_versions_seen),
    }
