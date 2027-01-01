"""ProofFlow Python SDK client with lifecycle tracking, finalization, and offline verification."""

from __future__ import annotations

from dataclasses import dataclass
import time
from typing import Any, Dict, Optional

import httpx

from .verify import verify_proof_bundle_offline


class ProofFlowError(RuntimeError):
    """Base error raised by the ProofFlow SDK."""


class ProofFlowAPIError(ProofFlowError):
    """Raised when the ProofFlow API returns a non-success HTTP status."""

    def __init__(self, status_code: int, message: str, body: Any = None) -> None:
        super().__init__(f"ProofFlow API HTTP {status_code}: {message}")
        self.status_code = status_code
        self.body = body


@dataclass
class RecordedEvent:
    event_id: str
    execution_id: str
    sequence_index: int
    prev_hash: str
    event_hash: str
    hash_version: str = "pf-ev-v2"
    event_timestamp: str = ""


class AgentContext:
    """Tracks one agent's lifecycle, tool calls, decisions, and handoffs."""

    def __init__(
        self,
        workflow_ctx: "WorkflowContext",
        name: str,
        *,
        agent_id: Optional[str] = None,
    ) -> None:
        self._workflow = workflow_ctx
        self.name = name
        self.agent_id = agent_id
        self._entered = False
        self._last_event_id: Optional[str] = None
        self._started_at: float = 0.0

    def __enter__(self) -> "AgentContext":
        self._entered = True
        self._started_at = time.monotonic()
        ev = self.start(task=f"Start {self.name}")
        self._last_event_id = ev.event_id
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        elapsed_ms = max(0, int((time.monotonic() - self._started_at) * 1000))
        if exc_type is not None:
            self.fail(error=str(exc) or exc_type.__name__, duration_ms=elapsed_ms)
            return False
        return False

    def start(
        self,
        *,
        task: str,
        input_payload: Optional[Dict[str, Any]] = None,
        metadata: Optional[Dict[str, Any]] = None,
        parent_event_id: Optional[str] = None,
    ) -> RecordedEvent:
        ev = self._workflow.record_event(
            agent_id=self.agent_id,
            agent_name=self.name,
            event_type="agent_start",
            label=self.name,
            input_payload={"task": task, **(input_payload or {})},
            output_payload={"stage": "started"},
            metadata=metadata or {},
            parent_event_id=parent_event_id or self._last_event_id,
            duration_ms=0,
        )
        self._last_event_id = ev.event_id
        return ev

    def tool_call(
        self,
        *,
        tool_name: str,
        input_payload: Optional[Dict[str, Any]] = None,
        output_payload: Optional[Dict[str, Any]] = None,
        metadata: Optional[Dict[str, Any]] = None,
        status: str = "success",
        duration_ms: int = 0,
        parent_event_id: Optional[str] = None,
    ) -> RecordedEvent:
        ev = self._workflow.record_event(
            agent_id=self.agent_id,
            agent_name=self.name,
            event_type="tool_call",
            label=tool_name,
            input_payload=input_payload or {},
            output_payload=output_payload or {},
            metadata={**(metadata or {}), "tool": tool_name},
            status=status,
            duration_ms=duration_ms,
            parent_event_id=parent_event_id or self._last_event_id,
        )
        self._last_event_id = ev.event_id
        return ev

    def tool_result(
        self,
        *,
        tool_name: str,
        output_payload: Dict[str, Any],
        input_payload: Optional[Dict[str, Any]] = None,
        status: str = "success",
        duration_ms: int = 0,
        parent_event_id: Optional[str] = None,
    ) -> RecordedEvent:
        ev = self._workflow.record_event(
            agent_id=self.agent_id,
            agent_name=self.name,
            event_type="tool_result",
            label=f"{tool_name} Result",
            input_payload=input_payload or {"tool": tool_name},
            output_payload=output_payload,
            metadata={"tool": tool_name},
            status=status,
            duration_ms=duration_ms,
            parent_event_id=parent_event_id or self._last_event_id,
        )
        self._last_event_id = ev.event_id
        return ev

    def decision(
        self,
        *,
        label: str,
        input_payload: Dict[str, Any],
        output_payload: Dict[str, Any],
        metadata: Optional[Dict[str, Any]] = None,
        duration_ms: int = 0,
        parent_event_id: Optional[str] = None,
    ) -> RecordedEvent:
        ev = self._workflow.record_event(
            agent_id=self.agent_id,
            agent_name=self.name,
            event_type="agent_decision",
            label=label,
            input_payload=input_payload,
            output_payload=output_payload,
            metadata=metadata or {},
            duration_ms=duration_ms,
            parent_event_id=parent_event_id or self._last_event_id,
        )
        self._last_event_id = ev.event_id
        return ev

    def handoff_to(
        self,
        target_agent: str,
        *,
        reason: Optional[str] = None,
        payload: Optional[Dict[str, Any]] = None,
        parent_event_id: Optional[str] = None,
    ) -> RecordedEvent:
        ev = self._workflow.record_event(
            agent_id=self.agent_id,
            agent_name=self.name,
            event_type="agent_handoff",
            label=f"{self.name} -> {target_agent}",
            input_payload={"from": self.name, "to": target_agent, **(payload or {})},
            output_payload={"handed_off": True, "reason": reason or "workflow_stage_complete"},
            metadata={"handoff_to": target_agent},
            parent_event_id=parent_event_id or self._last_event_id,
        )
        self._last_event_id = ev.event_id
        return ev

    def fail(
        self,
        *,
        error: str,
        duration_ms: int = 0,
        parent_event_id: Optional[str] = None,
    ) -> RecordedEvent:
        ev = self._workflow.record_event(
            agent_id=self.agent_id,
            agent_name=self.name,
            event_type="error",
            label=f"{self.name} Failed",
            input_payload={"agent": self.name},
            output_payload={"error": error},
            metadata={"failed": True},
            status="failed",
            duration_ms=duration_ms,
            parent_event_id=parent_event_id or self._last_event_id,
        )
        self._last_event_id = ev.event_id
        return ev

    def run(
        self,
        *,
        task: str,
        tool: Optional[str] = None,
        output: Optional[Dict[str, Any]] = None,
        duration_ms: int = 0,
    ) -> RecordedEvent:
        """Backward-compatible single-step helper."""
        if tool:
            return self.tool_call(
                tool_name=tool,
                input_payload={"task": task},
                output_payload=output or {"status": "completed"},
                duration_ms=duration_ms,
            )
        return self.start(task=task, input_payload=output)


class WorkflowContext:
    """Manages a single hash-chained execution lifecycle."""

    def __init__(
        self,
        client: "ProofFlow",
        workflow_id: str,
        prompt: str,
        *,
        auto_finalize: bool = False,
        record_final_response: bool = True,
    ) -> None:
        self._client = client
        self.workflow_id = workflow_id
        self.prompt = prompt
        self.auto_finalize = auto_finalize
        self.record_final_response = record_final_response
        self.execution_id: Optional[str] = None
        self.finalized: bool = False
        self._last_event_id: Optional[str] = None

    def __enter__(self) -> "WorkflowContext":
        data = self._client._request_json(
            "POST",
            "/api/v1/executions",
            json_body={"workflowId": self.workflow_id, "prompt": self.prompt},
            retry_safe=False,
        )
        self.execution_id = data["execution"]["executionId"]
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        if not self.execution_id or self.finalized:
            return False
        if exc_type is not None:
            try:
                self.record_event(
                    agent_name="System",
                    event_type="error",
                    label="Workflow Failed",
                    input_payload={"workflow_id": self.workflow_id},
                    output_payload={"error": str(exc) or exc_type.__name__},
                    metadata={"exception_type": exc_type.__name__},
                    status="failed",
                )
            except ProofFlowError:
                pass
            return False

        if self.record_final_response:
            self.record_event(
                agent_name="Final Response Agent",
                event_type="final_response",
                label="Final Response",
                input_payload={"completed": True},
                output_payload={"summary": "Workflow finished via Python SDK."},
                metadata={},
            )
        if self.auto_finalize:
            self.finalize()
        return False

    def agent(self, name: str, *, agent_id: Optional[str] = None) -> AgentContext:
        return AgentContext(self, name, agent_id=agent_id)

    def record_event(
        self,
        *,
        agent_name: str,
        event_type: str,
        label: str,
        input_payload: Dict[str, Any],
        output_payload: Dict[str, Any],
        metadata: Optional[Dict[str, Any]] = None,
        agent_id: Optional[str] = None,
        parent_event_id: Optional[str] = None,
        status: str = "success",
        duration_ms: int = 0,
    ) -> RecordedEvent:
        if not self.execution_id:
            raise ProofFlowError("Workflow context must be entered before recording events.")

        effective_parent = self._last_event_id if parent_event_id is None else parent_event_id
        data = self._client._request_json(
            "POST",
            "/api/v1/events",
            json_body={
                "executionId": self.execution_id,
                "parentEventId": effective_parent,
                "agentId": agent_id,
                "agentName": agent_name,
                "eventType": event_type,
                "label": label,
                "inputPayload": input_payload,
                "outputPayload": output_payload,
                "metadata": metadata or {},
                "status": status,
                "durationMs": max(0, int(duration_ms)),
            },
            retry_safe=False,
        )
        ev = data["event"]
        self._last_event_id = ev["eventId"]
        return RecordedEvent(
            event_id=ev["eventId"],
            execution_id=ev["executionId"],
            sequence_index=ev["sequenceIndex"],
            prev_hash=ev["prevHash"],
            event_hash=ev["eventHash"],
            hash_version=ev.get("hashVersion", "pf-ev-v2"),
            event_timestamp=ev.get("eventTimestamp", ""),
        )

    def verify(self) -> Dict[str, Any]:
        if not self.execution_id:
            raise ProofFlowError("Workflow context must be entered before verifying.")
        return self._client.verify(self.execution_id)

    def finalize(self) -> Dict[str, Any]:
        if not self.execution_id:
            raise ProofFlowError("Workflow context must be entered before finalizing.")
        result = self._client.finalize(self.execution_id)
        self.finalized = bool(result.get("finalized", False))
        return result

    def get_proof_bundle(self) -> Dict[str, Any]:
        if not self.execution_id:
            raise ProofFlowError("Workflow context must be entered before downloading proof bundle.")
        return self._client.get_proof_bundle(self.execution_id)


class ProofFlow:
    """HTTP client for ProofFlow execution ingestion, finalization, and verification."""

    def __init__(
        self,
        api_url: str,
        api_key: str,
        *,
        timeout: float = 15.0,
        max_retries: int = 2,
        retry_backoff_s: float = 0.25,
        transport: Optional[httpx.BaseTransport] = None,
    ) -> None:
        if not api_url or not api_url.strip():
            raise ValueError("api_url must be a non-empty URL.")
        if not api_key or not api_key.strip():
            raise ValueError("api_key must be a non-empty string.")
        self.api_url = api_url.rstrip("/")
        self.api_key = api_key
        self.max_retries = max(0, max_retries)
        self.retry_backoff_s = max(0.0, retry_backoff_s)
        self._http = httpx.Client(timeout=timeout, transport=transport)

    def __enter__(self) -> "ProofFlow":
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()

    def close(self) -> None:
        self._http.close()

    def _headers(self) -> Dict[str, str]:
        return {
            "X-API-Key": self.api_key,
            "Content-Type": "application/json",
        }

    def _request_json(
        self,
        method: str,
        path: str,
        *,
        json_body: Optional[Dict[str, Any]] = None,
        retry_safe: bool = False,
    ) -> Dict[str, Any]:
        url = f"{self.api_url}{path}"
        attempts = (self.max_retries + 1) if retry_safe else 1
        last_exc: Optional[Exception] = None

        for attempt in range(attempts):
            try:
                resp = self._http.request(
                    method,
                    url,
                    json=json_body,
                    headers=self._headers(),
                )
            except httpx.RequestError as exc:
                last_exc = exc
                if attempt < attempts - 1:
                    time.sleep(self.retry_backoff_s * (2 ** attempt))
                    continue
                raise ProofFlowError(f"Network error calling {method} {path}: {exc}") from exc

            if resp.status_code in {429, 502, 503, 504} and retry_safe and attempt < attempts - 1:
                time.sleep(self.retry_backoff_s * (2 ** attempt))
                continue

            if resp.status_code >= 400:
                body: Any
                message = resp.reason_phrase or "Request failed"
                try:
                    body = resp.json()
                    if isinstance(body, dict) and isinstance(body.get("error"), str):
                        message = body["error"]
                except ValueError:
                    body = resp.text
                raise ProofFlowAPIError(resp.status_code, message, body=body)

            try:
                return resp.json()
            except ValueError as exc:
                raise ProofFlowError(f"Invalid JSON response from {method} {path}.") from exc

        raise ProofFlowError(f"Request failed for {method} {path}: {last_exc}")

    def create_workflow(
        self,
        *,
        name: str,
        description: str,
        tags: Optional[list[str]] = None,
        status: str = "active",
    ) -> Dict[str, Any]:
        return self._request_json(
            "POST",
            "/api/v1/workflows",
            json_body={
                "name": name,
                "description": description,
                "status": status,
                "tags": tags or [],
            },
            retry_safe=False,
        )

    def workflow(
        self,
        workflow_id: str,
        prompt: str = "SDK workflow execution",
        *,
        auto_finalize: bool = False,
        record_final_response: bool = True,
    ) -> WorkflowContext:
        return WorkflowContext(
            self,
            workflow_id,
            prompt,
            auto_finalize=auto_finalize,
            record_final_response=record_final_response,
        )

    def verify(self, execution_id: str) -> Dict[str, Any]:
        data = self._request_json(
            "POST",
            f"/api/v1/executions/{execution_id}/verify",
            retry_safe=True,
        )
        return data["report"]

    def finalize(self, execution_id: str) -> Dict[str, Any]:
        return self._request_json(
            "POST",
            f"/api/v1/executions/{execution_id}/finalize",
            retry_safe=False,
        )

    def get_proof_bundle(self, execution_id: str) -> Dict[str, Any]:
        return self._request_json(
            "GET",
            f"/api/v1/executions/{execution_id}/proof-bundle",
            retry_safe=True,
        )

    def get_public_keys(self) -> Dict[str, Any]:
        return self._request_json(
            "GET",
            "/.well-known/proofflow-keys.json",
            retry_safe=True,
        )

    def get_workflow_history(self, workflow_id: str) -> Dict[str, Any]:
        """Retrieve a workflow definition and its recorded execution history."""
        return self._request_json(
            "GET",
            f"/api/v1/workflows/{workflow_id}",
            retry_safe=True,
        )

    def get_execution_events(self, execution_id: str) -> Dict[str, Any]:
        """Retrieve ordered execution events for playback or auditing."""
        return self._request_json(
            "GET",
            f"/api/v1/executions/{execution_id}/events",
            retry_safe=True,
        )

    def get_trust_score(self, execution_id: str) -> Dict[str, Any]:
        """Retrieve the explainable 0-100 ProofFlow execution assurance score."""
        data = self._request_json(
            "GET",
            f"/api/v1/executions/{execution_id}/trust-score",
            retry_safe=True,
        )
        return data["trustScore"]

    def get_proof_passport(self, execution_id: str) -> Dict[str, Any]:
        """Export a portable, redacted Proof Passport (pf-passport-v1)."""
        return self._request_json(
            "GET",
            f"/api/v1/executions/{execution_id}/passport",
            retry_safe=True,
        )

    def verify_proof_passport(self, passport: Dict[str, Any]) -> Dict[str, Any]:
        """Independently verify a Proof Passport against server checkpoints."""
        data = self._request_json(
            "POST",
            "/api/v1/passport/verify",
            json_body={"passport": passport},
            retry_safe=True,
        )
        return data["result"]

    def compare_executions(self, left_id: str, right_id: str) -> Dict[str, Any]:
        """Compare two recorded executions side by side."""
        data = self._request_json(
            "GET",
            f"/api/v1/compare?leftId={left_id}&rightId={right_id}",
            retry_safe=True,
        )
        return data["comparison"]

    def get_investigations(self, execution_id: Optional[str] = None) -> Dict[str, Any]:
        """Retrieve real incident investigation findings (cryptographic vs heuristic)."""
        path = (
            f"/api/v1/executions/{execution_id}/investigate"
            if execution_id
            else "/api/v1/investigations"
        )
        return self._request_json("GET", path, retry_safe=True)

    @staticmethod
    def verify_bundle_offline(
        bundle: Dict[str, Any],
        *,
        trusted_public_keys: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        return verify_proof_bundle_offline(bundle, trusted_public_keys=trusted_public_keys)

