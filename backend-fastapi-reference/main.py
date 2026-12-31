"""
Companion Open-Source FastAPI Reference Blueprint for ProofFlow.

Note: Inside Google AI Studio Build, the live ProofFlow backend runs on
Node.js/Express + Drizzle ORM + Cloud SQL (PostgreSQL) in `server.ts`.
This reference file mirrors the exact REST contract for Python/FastAPI deployments.
"""

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from typing import Any, Dict, List, Optional

app = FastAPI(
    title="ProofFlow API (FastAPI Reference)",
    version="1.0.0",
    description="Verifiable AI workflow infrastructure REST contract.",
)


class WorkflowCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    description: str = Field(..., min_length=4, max_length=600)
    status: str = "active"
    tags: List[str] = Field(default_factory=list)


class ExecutionCreate(BaseModel):
    workflowId: str
    prompt: str


class EventCreate(BaseModel):
    executionId: str
    parentEventId: Optional[str] = None
    agentName: str
    eventType: str
    label: str
    inputPayload: Dict[str, Any] = Field(default_factory=dict)
    outputPayload: Dict[str, Any] = Field(default_factory=dict)
    metadata: Dict[str, Any] = Field(default_factory=dict)
    status: str = "success"
    durationMs: int = 0


@app.get("/api/v1/health")
async def health():
    return {"status": "ok", "service": "proofflow-fastapi-reference"}


@app.post("/api/v1/workflows")
async def create_workflow(payload: WorkflowCreate):
    raise HTTPException(
        status_code=501,
        detail="Reference blueprint only. Configure PostgreSQL/SQLAlchemy session to run standalone FastAPI.",
    )


@app.get("/api/v1/workflows")
async def list_workflows():
    return {"workflows": [], "note": "Connect SQLAlchemy PostgreSQL engine for standalone deployment."}


@app.get("/api/v1/workflows/{workflow_id}")
async def get_workflow(workflow_id: str):
    return {"workflowId": workflow_id, "executions": []}


@app.post("/api/v1/executions")
async def create_execution(payload: ExecutionCreate):
    raise HTTPException(status_code=501, detail="Connect PostgreSQL session for standalone execution creation.")


@app.post("/api/v1/events")
async def record_event(payload: EventCreate):
    raise HTTPException(status_code=501, detail="Connect PostgreSQL session and proofflow.crypto.compute_event_hash.")


@app.post("/api/v1/executions/{execution_id}/verify")
async def verify_execution(execution_id: str):
    raise HTTPException(status_code=501, detail="Connect PostgreSQL session and proofflow.crypto.verify_event_chain.")
