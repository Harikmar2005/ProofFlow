# ProofFlow Python SDK & Offline Verifier

Location: `python-sdk/proofflow/`

The Python package provides two cleanly separated capabilities:
1. **HTTP Recording & Query Client** (`ProofFlow`, `WorkflowContext`, `AgentContext`) — requires `httpx`.
2. **Zero-Dependency Offline Cryptographic Verifier** (`canonicalize_json`, `compute_event_hash`, `verify_event_chain`, `compute_merkle_root`, `generate_merkle_proof`, `verify_merkle_proof`, `verify_commitment_signature`, `verify_proof_bundle_offline`) — uses **Python 3.9+ standard library only** (including pure-Python RFC 8032 Ed25519 signature verification).

HTTP client classes are lazy-imported in `proofflow/__init__.py`, so importing offline crypto functions never imports `httpx`.

---

## 1. Installation

Install locally from source (the package is not yet published to PyPI):

```bash
# Full SDK (HTTP client + offline verifier)
pip install -e ./python-sdk

# Offline verification only (zero third-party installs required)
PYTHONPATH=python-sdk python3 -m proofflow.verify path/to/proof-bundle.json
```

---

## 2. Client Constructor & Authentication

```python
from proofflow import ProofFlow

pf = ProofFlow(
    api_url="http://localhost:3000",   # NOT base_url
    api_key="pf_your_ingest_key",      # Scoped API key (read | ingest | admin)
    timeout=15.0,
    max_retries=2,
)
```

Use `with ProofFlow(...) as pf:` or call `pf.close()` when finished.

---

## 3. Recording Multi-Agent Workflows

```python
from proofflow import ProofFlow

with ProofFlow(api_url="http://localhost:3000", api_key="pf_your_ingest_key") as pf:
    wf = pf.create_workflow(
        name="Vendor Compliance Review",
        description="Multi-agent workflow with signed proof bundles",
        tags=["compliance", "demo"],
    )
    workflow_id = wf["workflow"]["workflowId"]

    with pf.workflow(workflow_id, prompt="Evaluate vendor auditability") as run:
        with run.agent("Research Agent", agent_id="agent-research") as research:
            research.tool_call(
                tool_name="source_lookup",
                input_payload={"query": "EU AI Act Article 12"},
                output_payload={"matches": 3},
                duration_ms=120,
            )
            research.handoff_to("Analysis Agent", reason="evidence_ready")

        with run.agent("Analysis Agent", agent_id="agent-analysis") as analysis:
            analysis.decision(
                label="Assess Audit Readiness",
                input_payload={"matches": 3},
                output_payload={"risk_level": "MEDIUM", "requires_dual_review": True},
                duration_ms=85,
            )

        # Verify against the server
        verification = run.verify()
        print("Status:", verification["status"])

        # Finalize & compute Merkle root (+ Ed25519 signature if server key configured)
        finalized = run.finalize()
        bundle = run.get_proof_bundle()
```

### Actual `AgentContext` Methods
- `start(*, task, input_payload=None, metadata=None, parent_event_id=None)`
- `tool_call(*, tool_name, input_payload=None, output_payload=None, metadata=None, status="success", duration_ms=0, parent_event_id=None)`
- `tool_result(*, tool_name, output_payload, input_payload=None, status="success", duration_ms=0, parent_event_id=None)`
- `decision(*, label, input_payload, output_payload, metadata=None, status="success", duration_ms=0, parent_event_id=None)`
- `handoff_to(target_agent, *, reason=None, payload=None, metadata=None, duration_ms=0, parent_event_id=None)`
- `fail(*, error, metadata=None, duration_ms=0, parent_event_id=None)`
- `run(...)` (helper context wrapper)

### Actual `WorkflowContext` Methods
- `agent(name, *, agent_id=None) -> AgentContext`
- `record_event(...) -> RecordedEvent`
- `verify() -> dict`
- `finalize() -> dict`
- `get_proof_bundle() -> dict`

---

## 4. `ProofFlow` Client Query & Verification Methods

| Method | Purpose |
| :--- | :--- |
| `create_workflow(*, name, description, tags=None, status="active")` | Create a workflow (`response["workflow"]["workflowId"]`). |
| `workflow(workflow_id, *, prompt, ...)` | Open a `WorkflowContext` for recording an execution. |
| `verify(execution_id)` | Trigger server-side verification for an execution. |
| `finalize(execution_id)` | Finalize execution and produce Merkle commitment. |
| `get_proof_bundle(execution_id)` | Download portable `pf-bundle-v1` JSON. |
| `get_public_keys()` | Fetch public signing keys from the server. |
| `get_workflow_history(workflow_id)` | Fetch workflow details and prior executions. |
| `get_execution_events(execution_id)` | Fetch ordered execution events. |
| `get_trust_score(execution_id)` | Fetch explainable 0–100 Trust Score breakdown. |
| `get_proof_passport(execution_id)` | Fetch redacted `pf-passport-v1` certificate. |
| `verify_proof_passport(passport)` | Verify a Proof Passport payload against the API. |
| `compare_executions(left_id, right_id)` | Compare two executions side by side. |
| `get_investigations(execution_id=None)` | Fetch incident forensic reports. |
| `ProofFlow.verify_bundle_offline(bundle, *, trusted_public_keys=None)` | Static wrapper around `verify_proof_bundle_offline`. |

---

## 5. Offline Verification (CLI & Library)

### CLI (zero external dependencies)
```bash
PYTHONPATH=python-sdk python3 -m proofflow.verify path/to/proof-bundle.json
```
Exit codes:
- `0` — Verified (`verified: true`).
- `1` — Failed verification (`tampered`, `invalid`, `empty`, or `unsupported_version`).
- `2` — Missing file argument.

> **Note:** There is no `--skip-signature` flag or `cryptography` extra. Pure-Python RFC 8032 Ed25519 verification runs out of the box with the Python standard library.

### Library API
```python
import json
from proofflow import verify_proof_bundle_offline

with open("proof-bundle.json", "r", encoding="utf-8") as fh:
    bundle = json.load(fh)

# Strongly recommended for production: pin trusted public keys out-of-band
trusted_keys = {
    "pf-ed25519-0123456789ab": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
}

result = verify_proof_bundle_offline(bundle, trusted_public_keys=trusted_keys)
print(result["status"], result["verified"], result["issues"])
```

---

## 6. Low-Level Offline Crypto Helpers

```python
from proofflow import (
    GENESIS_PREV_HASH,
    HASH_VERSION_V2,
    canonicalize_json,
    compute_event_hash,
    verify_event_chain,
    compute_merkle_root,
    generate_merkle_proof,
    verify_merkle_proof,
    verify_commitment_signature,
)
```

---

## 7. Runnable Examples

See [`../examples/`](../examples/):
- [`examples/basic_workflow.py`](../examples/basic_workflow.py)
- [`examples/multi_agent_workflow.py`](../examples/multi_agent_workflow.py)
- [`examples/verify_proof.py`](../examples/verify_proof.py)
- [`examples/tamper_detection.py`](../examples/tamper_detection.py)
