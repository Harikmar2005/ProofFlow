# ProofFlow Python SDK Guide

The ProofFlow Python SDK (`python-sdk/proofflow/`) records multi-agent executions, links parent-child events with matching RFC 8785 (`pf-ev-v2`) SHA-256 hash chaining, finalizes executions, downloads proof bundles, and verifies bundles offline.

## Installation

For full HTTP client support (`httpx`):

```bash
pip install -e python-sdk
```

To enable offline Ed25519 signature verification in Python (in addition to pure-stdlib RFC 8785 hashing, hash-chain checking, and Merkle proof verification):

```bash
pip install -e "python-sdk[crypto]"
```

The offline hash-chain and Merkle verifier (`python -m proofflow.verify --skip-signature`) works with zero third-party packages using Python's standard library only.

## Client Lifecycle & Safety Guarantees

- **Context Manager:** Use `with ProofFlow(...) as pf:` or call `pf.close()` to release HTTP connections cleanly.
- **Timeouts:** Configurable via `timeout=` (seconds, default `15.0`).
- **Safe Retries:** Automatic retries with exponential backoff apply **only to idempotent requests** (`retry_safe=True`, such as `GET` calls for public keys or proof bundles). Non-idempotent `POST` event writes are never blindly retried to avoid duplicate sequence events.
- **Typed Errors:** Non-2xx responses raise `ProofFlowAPIError` (with `.status_code` and `.payload`), inheriting from `ProofFlowError`.

## Recording a Multi-Agent Workflow

```python
from proofflow import ProofFlow

with ProofFlow(
    base_url="http://localhost:3000",
    api_key="pf_your_ingest_key",
    timeout=20.0,
) as pf:
    wf = pf.create_workflow(
        name="Research Assistant",
        description="5-agent provenance workflow",
    )
    with wf.start_execution(triggered_by="python-sdk") as exec_ctx:
        with exec_ctx.agent("Planner Agent", agent_id="agent-planner") as planner:
            req_id = planner.start(
                label="Received objective",
                input_payload={"prompt": "Summarize RFC 8785 canonicalization."},
            )
            planner.handoff_to(
                "Research Agent",
                summary="Gather canonicalization specification notes",
                parent_event_id=req_id,
            )

        with exec_ctx.agent("Research Agent", agent_id="agent-research") as research:
            call_id = research.tool_call(
                tool_name="knowledge_search",
                arguments={"query": "RFC 8785"},
            )
            research.tool_result(
                tool_name="knowledge_search",
                result={"hits": ["doc-jcs"]},
                parent_event_id=call_id,
            )

        report = exec_ctx.verify()
        print("Server verification:", report["status"])

        # Requires PROOFFLOW_SIGNING_PRIVATE_KEY configured on the server
        finalized = exec_ctx.finalize()
        bundle = exec_ctx.get_proof_bundle()

        keys = pf.get_public_keys()
        offline = pf.verify_bundle_offline(bundle, trusted_keys=keys.get("keys", []))
        print("Offline verification:", offline["status"])
```

## Runnable Example

A complete 5-agent example including finalization, bundle export, offline verification, and a non-destructive tamper check on a cloned copy is available at:

```bash
python3 python-sdk/examples/multi_agent_workflow.py
```

## Offline Verification CLI

```bash
PYTHONPATH=python-sdk python3 -m proofflow.verify bundle.json --trusted-keys keys.json
```

Useful flags:
- `--trusted-keys <path>`: JSON file containing `{ "keys": [...] }` from `GET /api/v1/keys` or `{ "<keyId>": "<pem>" }`.
- `--skip-signature`: Checks RFC 8785 canonical hashes, chain linkage, sequence ordering, and Merkle proofs without requiring the optional `cryptography` package.
