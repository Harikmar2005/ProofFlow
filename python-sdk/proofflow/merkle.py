"""Domain-separated SHA-256 Merkle tree (promote-up odd-node rule).

Matches src/server/merkle.ts bit-for-bit:
- Leaf hash:     SHA-256( 0x00 || raw_32_bytes(event_hash) )
- Internal node: SHA-256( 0x01 || raw_32_bytes(left) || raw_32_bytes(right) )
- Odd leaf rule: lone trailing node promoted unmodified to the next level.
"""

from __future__ import annotations

import hashlib
import re
from typing import Dict, List

MERKLE_CONSTRUCTION_ID = "sha256-domain-separated-promote-v1"

_LEAF_PREFIX = b"\x00"
_NODE_PREFIX = b"\x01"
_SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")


def _hex_to_bytes(hex_str: str, label: str) -> bytes:
    if not isinstance(hex_str, str) or not _SHA256_HEX_RE.match(hex_str):
        raise ValueError(f"Invalid {label}: expected 64-character lowercase SHA-256 hex.")
    return bytes.fromhex(hex_str)


def hash_merkle_leaf(event_hash_hex: str) -> str:
    return hashlib.sha256(_LEAF_PREFIX + _hex_to_bytes(event_hash_hex, "event hash")).hexdigest()


def hash_merkle_internal(left_hex: str, right_hex: str) -> str:
    return hashlib.sha256(
        _NODE_PREFIX + _hex_to_bytes(left_hex, "left node hash") + _hex_to_bytes(right_hex, "right node hash")
    ).hexdigest()


def _build_levels(event_hashes: List[str]) -> List[List[str]]:
    if not event_hashes:
        raise ValueError("Cannot build Merkle tree from an empty event list.")
    levels: List[List[str]] = [[hash_merkle_leaf(h) for h in event_hashes]]
    current = levels[0]
    while len(current) > 1:
        next_level: List[str] = []
        for i in range(0, len(current), 2):
            if i + 1 < len(current):
                next_level.append(hash_merkle_internal(current[i], current[i + 1]))
            else:
                next_level.append(current[i])
        levels.append(next_level)
        current = next_level
    return levels


def compute_merkle_root(event_hashes: List[str]) -> str:
    levels = _build_levels(event_hashes)
    return levels[-1][0]


def generate_merkle_proof(event_hashes: List[str], leaf_index: int) -> Dict[str, object]:
    if not isinstance(leaf_index, int) or leaf_index < 0 or leaf_index >= len(event_hashes):
        raise IndexError(f"leaf_index {leaf_index} out of bounds for {len(event_hashes)} events.")
    levels = _build_levels(event_hashes)
    proof: List[Dict[str, str]] = []
    idx = leaf_index

    for level in levels[:-1]:
        if idx % 2 == 1:
            proof.append({"sibling": level[idx - 1], "position": "left"})
        elif idx + 1 < len(level):
            proof.append({"sibling": level[idx + 1], "position": "right"})
        idx //= 2

    return {
        "leafIndex": leaf_index,
        "leafHash": levels[0][leaf_index],
        "eventHash": event_hashes[leaf_index],
        "eventCount": len(event_hashes),
        "root": levels[-1][0],
        "proof": proof,
    }


def verify_merkle_proof(event_hash: str, proof: List[Dict[str, str]], expected_root: str) -> bool:
    if not _SHA256_HEX_RE.match(event_hash or "") or not _SHA256_HEX_RE.match(expected_root or ""):
        return False
    try:
        current = hash_merkle_leaf(event_hash)
        for step in proof:
            sibling = step.get("sibling", "")
            position = step.get("position", "")
            if not _SHA256_HEX_RE.match(sibling):
                return False
            if position == "left":
                current = hash_merkle_internal(sibling, current)
            elif position == "right":
                current = hash_merkle_internal(current, sibling)
            else:
                return False
    except (ValueError, TypeError, AttributeError):
        return False
    return current == expected_root
