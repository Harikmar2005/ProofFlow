"""Multi-agent workflow example demonstrating handoffs and verification.

Runs in two modes:
1. Live API mode (when PROOFFLOW_API_KEY is set): uses the ProofFlow HTTP client
   (`ProofFlow(api_url=..., api_key=...)`) against a running ProofFlow server.
2. Offline local mode (default when PROOFFLOW_API_KEY is unset): constructs and
   verifies the same 4-agent handoff chain locally using only the Python stdlib.

Run:
    PYTHONPATH=python-sdk python3 examples/multi_agent_workflow.py
    PROOFFLOW_API_URL=http://localhost:3000 PROOFFLOW_API_KEY=pf_... \
        PYTHONPATH=python-sdk python3 examples/multi_agent_workflow.py
"""

from __future__ import annotations

import os
from proofflow import (
    GENESIS_PREV_HASH,
    HASH_VERSION_V2,
    compute_event_hash,
    compute_merkle_root,
    verify_event_chain,
)


def run_live_api(api_url: str, api_key: str) -> None:
    from proofflow import ProofFlow

    with ProofFlow(api_url=api_url, api_key=api_key) as pf:
        wf = pf.create_workflow(
            name="Vendor Audit Swarm",
            description="Multi-agent research, analysis, and synthesis workflow",
            tags=["example", "multi-agent"],
        )
        workflow_id = wf["workflow"]["workflowId"]

        with pf.workflow(workflow_id, prompt="Evaluate vendor AI auditability controls") as run:
            with run.agent("Research Agent", agent_id="agent-research") as research:
                research.tool_call(
                    tool_name="source_lookup",
                    input_payload={"query": "EU AI Act Article 12"},
                    output_payload={"sources": ["Art. 12 Record-Keeping", "RFC 8785"]},
                    duration_ms=110,
                )
                research.handoff_to("Analysis Agent", reason="evidence_ready")

            with run.agent("Analysis Agent", agent_id="agent-analysis") as analysis:
                analysis.decision(
                    label="Risk Assessment Generated",
                    input_payload={"sources_found": 2},
                    output_payload={"risk_level": "MEDIUM", "requires_dual_review": True},
                    duration_ms=95,
                )
                analysis.handoff_to("Report Generation Agent", reason="analysis_complete")

            with run.agent("Report Generation Agent", agent_id="agent-report") as report:
                report.decision(
                    label="Synthesize Executive Report",
                    input_payload={"risk_level": "MEDIUM"},
                    output_payload={"recommendation": "Require signed Proof Passport before approval."},
                    duration_ms=70,
                )

            verification = run.verify()
            finalized = run.finalize()
            print(f"[live] Execution verified: {verification['status']}")
            print(f"[live] Finalized Merkle root: {finalized.get('merkleRoot', 'n/a')}")


def run_offline_demo() -> None:
    execution_id = "exec-example-swarm-001"
    steps = [
        ("evt-01", "agent-research", "Research Agent", "user_request", "Accept Audit Task", {"topic": "Vendor AI auditability"}, {"accepted": True}, 15),
        ("evt-02", "agent-research", "Research Agent", "tool_result", "source_lookup Result", {"query": "EU AI Act Art. 12"}, {"matches": 2}, 110),
        ("evt-03", "agent-research", "Research Agent", "agent_handoff", "Research Agent -> Analysis Agent", {"reason": "evidence_ready"}, {"target_agent": "Analysis Agent"}, 20),
        ("evt-04", "agent-analysis", "Analysis Agent", "agent_decision", "Risk Assessment Generated", {"matches": 2}, {"risk_level": "MEDIUM", "requires_dual_review": True}, 95),
        ("evt-05", "agent-analysis", "Analysis Agent", "agent_handoff", "Analysis Agent -> Report Generation Agent", {"reason": "analysis_complete"}, {"target_agent": "Report Generation Agent"}, 18),
        ("evt-06", "agent-report", "Report Generation Agent", "final_response", "Audit Readiness Report", {"risk_level": "MEDIUM"}, {"recommendation": "Export Proof Passport"}, 70),
    ]

    events: list[dict] = []
    prev_hash = GENESIS_PREV_HASH
    parent_id: str | None = None

    for idx, (eid, aid, aname, etype, label, inp, out, dur) in enumerate(steps):
        ts = f"2026-12-31T10:01:0{idx}.000Z"
        ehash = compute_event_hash(
            hash_version=HASH_VERSION_V2,
            event_id=eid,
            execution_id=execution_id,
            sequence_index=idx,
            parent_event_id=parent_id,
            agent_id=aid,
            agent_name=aname,
            event_type=etype,
            label=label,
            input_payload=inp,
            output_payload=out,
            metadata={"mode": "offline_example"},
            status="success",
            duration_ms=dur,
            timestamp=ts,
            prev_hash=prev_hash,
        )
        events.append({
            "hash_version": HASH_VERSION_V2,
            "event_id": eid,
            "execution_id": execution_id,
            "sequence_index": idx,
            "parent_event_id": parent_id,
            "agent_id": aid,
            "agent_name": aname,
            "event_type": etype,
            "label": label,
            "input_payload": inp,
            "output_payload": out,
            "metadata": {"mode": "offline_example"},
            "status": "success",
            "duration_ms": dur,
            "timestamp": ts,
            "prev_hash": prev_hash,
            "event_hash": ehash,
        })
        prev_hash = ehash
        parent_id = eid

    result = verify_event_chain(execution_id, events)
    merkle_root = compute_merkle_root([ev["event_hash"] for ev in events])

    print("[offline] PROOFFLOW_API_KEY not set — ran local multi-agent chain example.")
    print(f"[offline] Execution:   {execution_id}")
    print(f"[offline] Events:      {result['total_events_checked']} ({result['valid_events_count']} valid)")
    print(f"[offline] Status:      {result['status']}")
    print(f"[offline] Merkle root: {merkle_root}")
    assert result["status"] == "verified", result["summary"]


def main() -> None:
    api_key = os.environ.get("PROOFFLOW_API_KEY", "").strip()
    api_url = os.environ.get("PROOFFLOW_API_URL", "http://localhost:3000").strip()
    if api_key:
        run_live_api(api_url, api_key)
    else:
        run_offline_demo()


if __name__ == "__main__":
    main()
