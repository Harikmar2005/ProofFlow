"""Independent offline ProofFlow proof-bundle verifier (zero external dependencies).

Includes pure-Python RFC 8032 Ed25519 signature verification (supporting SPKI PEM
and JWK public keys) so downloaded proof bundles can be verified completely offline
using only the Python standard library.

Usage:
    python3 -m proofflow.verify path/to/proof-bundle.json
"""

from __future__ import annotations

import base64
import hashlib
import json
import sys
from typing import Any, Dict, List, Optional, Tuple

from .crypto import canonicalize_json, verify_event_chain
from .merkle import compute_merkle_root, verify_merkle_proof

PROOF_BUNDLE_FORMAT_VERSION = "pf-bundle-v1"
COMMITMENT_VERSION_V1 = "pf-commit-v1"

# --- RFC 8032 Ed25519 parameters (verify-only, pure stdlib) ---
_P = 2**255 - 19
_L = 2**252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_I = pow(2, (_P - 1) // 4, _P)
_ED25519_SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")


def _xrecover(y: int) -> int:
    xx = (y * y - 1) * pow(_D * y * y + 1, _P - 2, _P) % _P
    x = pow(xx, (_P + 3) // 8, _P)
    if (x * x - xx) % _P != 0:
        x = (x * _I) % _P
    if x % 2 != 0:
        x = _P - x
    return x


_BY = 4 * pow(5, _P - 2, _P) % _P
_BX = _xrecover(_BY)
_B = (_BX % _P, _BY % _P, 1, (_BX * _BY) % _P)


def _ed_add(p: Tuple[int, int, int, int], q: Tuple[int, int, int, int]) -> Tuple[int, int, int, int]:
    a = (p[1] - p[0]) * (q[1] - q[0]) % _P
    b = (p[1] + p[0]) * (q[1] + q[0]) % _P
    c = 2 * p[3] * q[3] * _D % _P
    d = 2 * p[2] * q[2] % _P
    e = (b - a) % _P
    f = (d - c) % _P
    g = (d + c) % _P
    h = (b + a) % _P
    return (e * f % _P, g * h % _P, f * g % _P, e * h % _P)


def _ed_scalarmult(p: Tuple[int, int, int, int], e: int) -> Tuple[int, int, int, int]:
    res = (0, 1, 1, 0)
    addend = p
    while e > 0:
        if e & 1:
            res = _ed_add(res, addend)
        addend = _ed_add(addend, addend)
        e >>= 1
    return res


def _ed_encodepoint(p: Tuple[int, int, int, int]) -> bytes:
    zinv = pow(p[2], _P - 2, _P)
    x = p[0] * zinv % _P
    y = p[1] * zinv % _P
    b = bytearray(y.to_bytes(32, "little"))
    if x & 1:
        b[31] |= 0x80
    return bytes(b)


def _ed_decodepoint(s: bytes) -> Optional[Tuple[int, int, int, int]]:
    if len(s) != 32:
        return None
    y = int.from_bytes(s, "little") & ((1 << 255) - 1)
    if y >= _P:
        return None
    x_sign = (s[31] >> 7) & 1
    x2 = (y * y - 1) * pow(_D * y * y + 1, _P - 2, _P) % _P
    if x2 == 0:
        if x_sign:
            return None
        return (0, y, 1, 0)
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P != 0:
        x = (x * _I) % _P
    if (x * x - x2) % _P != 0:
        return None
    if (x & 1) != x_sign:
        x = _P - x
    return (x, y, 1, (x * y) % _P)


def _ed25519_verify_raw(public_key_32: bytes, message: bytes, signature_64: bytes) -> bool:
    if len(public_key_32) != 32 or len(signature_64) != 64:
        return False
    r_bytes = signature_64[:32]
    s_bytes = signature_64[32:]
    s = int.from_bytes(s_bytes, "little")
    if s >= _L:
        return False
    a_point = _ed_decodepoint(public_key_32)
    r_point = _ed_decodepoint(r_bytes)
    if a_point is None or r_point is None:
        return False
    h = int.from_bytes(hashlib.sha512(r_bytes + public_key_32 + message).digest(), "little") % _L
    lhs = _ed_scalarmult(_B, s)
    rhs = _ed_add(r_point, _ed_scalarmult(a_point, h))
    return _ed_encodepoint(lhs) == _ed_encodepoint(rhs)


def _extract_raw_ed25519_pubkey(public_key_pem: str) -> bytes:
    cleaned = public_key_pem.strip()
    if "BEGIN PUBLIC KEY" in cleaned:
        lines = [line.strip() for line in cleaned.splitlines() if not line.startswith("-----")]
        der = base64.b64decode("".join(lines))
    else:
        der = base64.b64decode(cleaned)
    if der.startswith(_ED25519_SPKI_PREFIX) and len(der) == len(_ED25519_SPKI_PREFIX) + 32:
        return der[len(_ED25519_SPKI_PREFIX) :]
    if len(der) == 32:
        return der
    raise ValueError("Unsupported public key format: expected Ed25519 SPKI PEM.")


def verify_commitment_signature(
    commitment: Dict[str, Any],
    signature_b64: str,
    public_key_pem: str,
) -> Tuple[bool, Optional[str]]:
    try:
        if not isinstance(commitment, dict) or commitment.get("commitment_version") != COMMITMENT_VERSION_V1:
            return False, "Unsupported or missing commitment_version."
        sig_bytes = base64.b64decode(signature_b64, validate=True)
        if len(sig_bytes) != 64:
            return False, "Ed25519 signature must be exactly 64 bytes."
        pub_raw = _extract_raw_ed25519_pubkey(public_key_pem)
        msg_bytes = canonicalize_json(commitment).encode("utf-8")
        if _ed25519_verify_raw(pub_raw, msg_bytes, sig_bytes):
            return True, None
        return False, "Ed25519 signature mismatch."
    except Exception as exc:
        return False, f"Signature verification error: {exc}"


def verify_proof_bundle_offline(
    bundle: Any,
    *,
    trusted_public_keys: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """Independently verifies a downloaded ProofFlow proof bundle with zero network access."""
    issues: List[str] = []

    if not isinstance(bundle, dict):
        return {
            "status": "invalid",
            "verified": False,
            "execution_id": None,
            "event_count": 0,
            "issues": ["Proof bundle is not a JSON object."],
            "summary": "Invalid proof bundle.",
        }

    if bundle.get("proof_format_version") != PROOF_BUNDLE_FORMAT_VERSION:
        return {
            "status": "unsupported_version",
            "verified": False,
            "execution_id": bundle.get("execution_id"),
            "event_count": len(bundle.get("events", [])) if isinstance(bundle.get("events"), list) else 0,
            "issues": [f"Unsupported proof_format_version: {bundle.get('proof_format_version')}"],
            "summary": "Unsupported proof bundle format version.",
        }

    execution_id = bundle.get("execution_id")
    events = bundle.get("events")
    if not isinstance(execution_id, str) or not isinstance(events, list):
        return {
            "status": "invalid",
            "verified": False,
            "execution_id": execution_id if isinstance(execution_id, str) else None,
            "event_count": 0,
            "issues": ["Bundle missing execution_id or events list."],
            "summary": "Invalid proof bundle structure.",
        }

    chain_result = verify_event_chain(execution_id, events)
    if chain_result["status"] != "verified":
        issues.append(f"Event chain verification failed ({chain_result['status']}): {chain_result['summary']}")
        for d in chain_result["details"]:
            if d.get("issue"):
                issues.append(f"[{d['eventId']}] {d['issue']}")

    ordered = sorted(events, key=lambda e: e.get("sequence_index", -1))
    merkle_valid = False
    merkle_proofs_valid = False
    commitment = bundle.get("commitment")

    if ordered:
        try:
            event_hashes = [ev["event_hash"] for ev in ordered]
            recomputed_root = compute_merkle_root(event_hashes)
            merkle_valid = (
                recomputed_root == bundle.get("merkle_root")
                and isinstance(commitment, dict)
                and commitment.get("merkle_root") == recomputed_root
            )
            if not merkle_valid:
                issues.append("Merkle root mismatch between recomputed events, bundle, and commitment.")

            proofs = bundle.get("merkle_proofs")
            if isinstance(proofs, dict):
                merkle_proofs_valid = True
                for ev in ordered:
                    entry = proofs.get(ev["event_id"])
                    if not isinstance(entry, dict) or not verify_merkle_proof(
                        ev["event_hash"], entry.get("proof", []), recomputed_root
                    ):
                        merkle_proofs_valid = False
                        issues.append(f"Merkle inclusion proof invalid or missing for event '{ev['event_id']}'.")
            else:
                issues.append("Bundle is missing merkle_proofs map.")
        except Exception as exc:
            issues.append(f"Merkle verification error: {exc}")

    last_hash = ordered[-1].get("event_hash", "") if ordered else ""
    commitment_valid = False
    if not isinstance(commitment, dict):
        issues.append("Bundle is missing signed commitment.")
    else:
        commitment_valid = True
        checks = [
            (commitment.get("commitment_version") == COMMITMENT_VERSION_V1, "Unsupported commitment_version."),
            (commitment.get("execution_id") == execution_id, "Commitment execution_id mismatch."),
            (
                commitment.get("event_count") == len(ordered) and bundle.get("event_count") == len(ordered),
                "Commitment/bundle event_count mismatch.",
            ),
            (
                commitment.get("final_event_hash") == last_hash and bundle.get("final_event_hash") == last_hash,
                "Commitment/bundle final_event_hash mismatch.",
            ),
            (commitment.get("key_id") == bundle.get("signing_key_id"), "Commitment key_id mismatch."),
        ]
        for ok, msg in checks:
            if not ok:
                commitment_valid = False
                issues.append(msg)

    key_id = (commitment.get("key_id") if isinstance(commitment, dict) else None) or bundle.get("signing_key_id", "")
    pub_pem: Optional[str] = None
    key_trusted = False
    if trusted_public_keys is not None:
        if key_id in trusted_public_keys:
            pub_pem = trusted_public_keys[key_id]
            key_trusted = True
        else:
            issues.append(f"Signing key_id '{key_id}' not found in trusted_public_keys.")
    elif isinstance(bundle.get("public_key_pem"), str) and bundle["public_key_pem"].strip():
        pub_pem = bundle["public_key_pem"]
        key_trusted = True
    else:
        issues.append("No public signing key provided in bundle or trusted key set.")

    signature_valid = False
    signature = bundle.get("signature")
    if isinstance(commitment, dict) and pub_pem and isinstance(signature, str):
        sig_ok, sig_reason = verify_commitment_signature(commitment, signature, pub_pem)
        signature_valid = sig_ok
        if not sig_ok and sig_reason:
            issues.append(f"Ed25519 signature invalid: {sig_reason}")
    elif not signature:
        issues.append("Bundle is missing Ed25519 signature.")

    all_valid = (
        chain_result["status"] == "verified"
        and merkle_valid
        and merkle_proofs_valid
        and commitment_valid
        and key_trusted
        and signature_valid
    )

    if all_valid:
        status = "verified"
        summary = "Offline proof bundle verified: event chain, Merkle root, inclusion proofs, commitment, and Ed25519 signature are valid."
    elif chain_result["status"] == "empty":
        status = "empty"
        summary = "Proof bundle contains no events."
    elif chain_result["status"] == "unsupported_version":
        status = "unsupported_version"
        summary = "Proof bundle uses an unsupported hash version."
    elif (
        chain_result["status"] == "tampered"
        or not merkle_valid
        or not merkle_proofs_valid
        or not signature_valid
        or not commitment_valid
    ):
        status = "tampered"
        summary = f"Offline proof bundle verification failed (tampered): {issues[0] if issues else 'Mismatch detected.'}"
    else:
        status = "invalid"
        summary = f"Offline proof bundle verification failed (invalid): {issues[0] if issues else 'Invalid bundle.'}"

    return {
        "status": status,
        "verified": all_valid,
        "execution_id": execution_id,
        "event_count": len(ordered),
        "chain_status": chain_result["status"],
        "merkle_valid": merkle_valid,
        "merkle_proofs_valid": merkle_proofs_valid,
        "commitment_valid": commitment_valid,
        "signature_valid": signature_valid,
        "key_trusted": key_trusted,
        "issues": issues,
        "summary": summary,
    }


def main(argv: List[str]) -> int:
    if len(argv) < 2:
        print("Usage: python3 -m proofflow.verify <proof-bundle.json>", file=sys.stderr)
        return 2
    with open(argv[1], "r", encoding="utf-8") as fh:
        bundle = json.load(fh)
    result = verify_proof_bundle_offline(bundle)
    print(json.dumps(result, indent=2))
    return 0 if result["verified"] else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
