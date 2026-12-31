from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, Optional
import httpx


@dataclass
class RecordedEvent:
    event_id: str
    execution_id: str
    sequence_index: int
    prev_hash: str
    event_hash: str


class AgentContext:
    def __init__(self, workflow_ctx: "WorkflowContext", name: str) -> None:
        self._workflow = workflow_ctx
        self.name = name

    def run(
        self,
        *,
        task: str,
        tool: Optional[str] = None,
        output: Optional[Dict[str, Any]] = None,
        duration_ms: int = 0,
    ) -> RecordedEvent:
        return self._workflow.record_event(
            agent_name=self.name,
            event_type="tool_call" if tool else "agent_start",
            label=tool or self.name,
            input_payload={"task": task},
            output_payload=output or {"status": "completed"},
            metadata={"tool": tool} if tool else {},
            duration_ms=duration_ms,
        )


class WorkflowContext:
    def __init__(self, client: "ProofFlow", workflow_id: str, prompt: str) -> None:
        self._client = client
        self.workflow_id = workflow_id
        self.prompt = prompt
        self.execution_id: Optional[str] = None
        self._last_event_id: Optional[str] = None

    def __enter__(self) -> "WorkflowContext":
        resp = self._client._http.post(
            f"{self._client.api_url}/api/v1/executions",
            json={"workflowId": self.workflow_id, "prompt": self.prompt},
            headers=self._client._headers(),
        )
        resp.raise_for_status()
        self.execution_id = resp.json()["execution"]["executionId"]
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        if self.execution_id and exc_type is None:
            self.record_event(
                agent_name="System Output",
                event_type="final_response",
                label="Final Response",
                input_payload={"completed": True},
                output_payload={"summary": "Workflow finished via Python SDK."},
                metadata={},
            )

    def agent(self, name: str) -> AgentContext:
        return AgentContext(self, name)

    def record_event(
        self,
        *,
        agent_name: str,
        event_type: str,
        label: str,
        input_payload: Dict[str, Any],
        output_payload: Dict[str, Any],
        metadata: Dict[str, Any],
        status: str = "success",
        duration_ms: int = 0,
    ) -> RecordedEvent:
        if not self.execution_id:
            raise RuntimeError("Workflow context must be entered before recording events.")

        resp = self._client._http.post(
            f"{self._client.api_url}/api/v1/events",
            json={
                "executionId": self.execution_id,
                "parentEventId": self._last_event_id,
                "agentName": agent_name,
                "eventType": event_type,
                "label": label,
                "inputPayload": input_payload,
                "outputPayload": output_payload,
                "metadata": metadata,
                "status": status,
                "durationMs": duration_ms,
            },
            headers=self._client._headers(),
        )
        resp.raise_for_status()
        data = resp.json()["event"]
        self._last_event_id = data["eventId"]
        return RecordedEvent(
            event_id=data["eventId"],
            execution_id=data["executionId"],
            sequence_index=data["sequenceIndex"],
            prev_hash=data["prevHash"],
            event_hash=data["eventHash"],
        )


class ProofFlow:
    def __init__(self, api_url: str, api_key: str, timeout: float = 15.0) -> None:
        self.api_url = api_url.rstrip("/")
        self.api_key = api_key
        self._http = httpx.Client(timeout=timeout)

    def _headers(self) -> Dict[str, str]:
        return {
            "X-API-Key": self.api_key,
            "Content-Type": "application/json",
        }

    def workflow(self, workflow_id: str, prompt: str = "SDK workflow execution") -> WorkflowContext:
        return WorkflowContext(self, workflow_id, prompt)

    def verify(self, execution_id: str) -> Dict[str, Any]:
        resp = self._http.post(
            f"{self.api_url}/api/v1/executions/{execution_id}/verify",
            headers=self._headers(),
        )
        resp.raise_for_status()
        return resp.json()["report"]
