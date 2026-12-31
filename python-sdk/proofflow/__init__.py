"""ProofFlow Python SDK & zero-dependency offline verification utilities."""

from .crypto import (
    GENESIS_PREV_HASH,
    HASH_VERSION_V1,
    HASH_VERSION_V2,
    canonicalize_json,
    compute_event_hash,
    verify_event_chain,
)
from .merkle import (
    MERKLE_CONSTRUCTION_ID,
    compute_merkle_root,
    generate_merkle_proof,
    verify_merkle_proof,
)
from .verify import (
    PROOF_BUNDLE_FORMAT_VERSION,
    verify_commitment_signature,
    verify_proof_bundle_offline,
)

__all__ = [
    "GENESIS_PREV_HASH",
    "HASH_VERSION_V1",
    "HASH_VERSION_V2",
    "MERKLE_CONSTRUCTION_ID",
    "PROOF_BUNDLE_FORMAT_VERSION",
    "canonicalize_json",
    "compute_event_hash",
    "verify_event_chain",
    "compute_merkle_root",
    "generate_merkle_proof",
    "verify_merkle_proof",
    "verify_commitment_signature",
    "verify_proof_bundle_offline",
    "ProofFlow",
    "WorkflowContext",
    "AgentContext",
    "RecordedEvent",
]


def __getattr__(name: str):
    # Lazy-import HTTP client classes so offline crypto/verification requires only stdlib.
    if name in {"ProofFlow", "WorkflowContext", "AgentContext", "RecordedEvent"}:
        from . import client

        return getattr(client, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
