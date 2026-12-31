"""Complete example: Instrument a 5-agent workflow with ProofFlow, finalize, and verify offline.

Usage:
    export PROOFFLOW_API_URL="http://localhost:3000"
    export PROOFFLOW_API_KEY="pf_your_ingest_key"
    PYTHONPATH=python-sdk python3 python-sdk/examples/multi_agent_workflow.py
"""

from __future__ import annotations

import copy
import json
import os
import sys

from proofflow import ProofFlow, ProofFlowAPIError


def main() -> int:
    api_url = os.environ.get("PROOFFLOW_API_URL", "http://localhost:3000")
    api_key = os.environ.get("PROOFFLOW_API_KEY", "").strip()
    if not api_key:
        print("Error: set PROOFFLOW_API_KEY before running this example.", file=sys.stderr)
        return 2

    workflow_id = os.environ.get("PROOFFLOW_WORKFLOW_ID", "wf-research-assistant")
    prompt = "Explain how RFC 8785 and Ed25519 commitments protect multi-agent audit logs."

    with ProofFlow(api_url=api_url, api_key=api_key, timeout=20.0, max_retries=2) as client:
        with client.workflow(workflow_id, prompt=prompt, record_final_response=False) as wf:
            print(f"Started execution: {wf.execution_id}")

            with wf.agent("Planner Agent", agent_id="agent-planner") as planner:
                planner.decision(
                    label="Execution Plan",
                    input_payload={"prompt": prompt},
                    output_payload={"steps": ["retrieve", "analyze", "review", "respond"]},
                    duration_ms=25,
                )
                planner.handoff_to("Research Agent", reason="plan_ready")

            with wf.agent("Research Agent", agent_id="agent-research") as researcher:
                researcher.tool_call(
                    tool_name="Knowledge Database",
                    input_payload={"query": "RFC 8785 Ed25519 provenance", "top_k": 3},
                    output_payload={"hits": 3, "doc_ids": ["doc-jcs", "doc-merkle", "doc-ed25519"]},
                    duration_ms=42,
                )
                researcher.tool_result(
                    tool_name="Knowledge Database",
                    output_payload={"summary": "Retrieved canonical JSON, Merkle, and Ed25519 specs."},
                    duration_ms=5,
                )
                researcher.handoff_to("Analysis Agent", reason="evidence_collected")

            with wf.agent("Analysis Agent", agent_id="agent-analysis") as analyst:
                analyst.decision(
                    label="Technical Synthesis",
                    input_payload={"evidence_count": 3},
                    output_payload={
                        "takeaways": [
                            "RFC 8785 guarantees identical SHA-256 digests in TS and Python.",
                            "Domain-separated Merkle trees prove inclusion without ambiguity.",
                            "Ed25519 commitments detect rewritten chains when verified offline.",
                        ]
                    },
                    duration_ms=30,
                )
                analyst.handoff_to("Reviewer Agent", reason="analysis_complete")

            with wf.agent("Reviewer Agent", agent_id="agent-reviewer") as reviewer:
                reviewer.tool_call(
                    tool_name="Citation Verifier",
                    input_payload={"claims": 3},
                    output_payload={"decision": "PASS", "verified_claims": 3},
                    duration_ms=18,
                )
                reviewer.handoff_to("Final Response Agent", reason="review_passed")

            wf.record_event(
                agent_id="agent-final-response",
                agent_name="Final Response Agent",
                event_type="final_response",
                label="Final Response",
                input_payload={"review_decision": "PASS"},
                output_payload={
                    "summary": "Multi-agent execution recorded and verified across all 5 agents."
                },
                metadata={"sdk": "proofflow-python"},
                duration_ms=12,
            )

            server_report = wf.verify()
            print(f"Server verification: {server_report['status']} ({server_report['validEventsCount']}/{server_report['totalEventsChecked']})")

            try:
                finalized = wf.finalize()
                print(f"Finalized with key: {finalized['signingKeyId']}")
            except ProofFlowAPIError as exc:
                print(f"Finalization skipped ({exc.status_code}): {exc}")
                return 0

            bundle = wf.get_proof_bundle()
            keys_doc = client.get_public_keys()
            trusted = {k["keyId"]: k["publicKeyPem"] for k in keys_doc.get("keys", [])}

            good_result = client.verify_bundle_offline(bundle, trusted_public_keys=trusted)
            print("Original bundle offline check:", json.dumps(good_result, indent=2))

            # Non-destructive tamper demonstration on a cloned copy only
            tampered_copy = copy.deepcopy(bundle)
            tampered_copy["verified"] = True  # Forged flag must be ignored
            tampered_copy["events"][1]["output_payload"]["tampered"] = True
            bad_result = client.verify_bundle_offline(tampered_copy, trusted_public_keys=trusted)
            print("Tampered copy offline check:", json.dumps(bad_result, indent=2))

            return 0 if (good_result["verified"] and not bad_result["verified"]) else 1


if __name__ == "__main__":
    raise SystemExit(main())
