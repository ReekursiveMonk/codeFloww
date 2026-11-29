"""HTTP surface for the CodeFlow backend.

This file is deliberately thin. Every decision lives in app/service.py, which has
no web framework in it and is therefore testable without a server.
"""
from __future__ import annotations

from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware

from .config import Settings
from .models import (
    ExecuteRequest,
    ExecuteResponse,
    ExplainRequest,
    ExplainResponse,
    HealthResponse,
    LanguagesResponse,
)
from .trace_schema import TraceInvalid
from .sandbox.docker_sandbox import DockerSandbox
from .service import ExecutionService, http_status_for

settings = Settings.from_env()
service = ExecutionService(DockerSandbox(settings), settings)

app = FastAPI(
    title="CodeFlow API",
    version="0.2.0",
    description="Runs code in a sandbox and returns a real execution trace.",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@app.get("/api/health", response_model=HealthResponse, response_model_by_alias=True)
def health() -> HealthResponse:
    return service.health()


@app.get("/api/languages", response_model=LanguagesResponse, response_model_by_alias=True)
def language_list() -> LanguagesResponse:
    return service.languages()


@app.post("/api/explain", response_model=ExplainResponse, response_model_by_alias=True)
def explain(request: ExplainRequest) -> ExplainResponse:
    try:
        return service.explain(request)
    except TraceInvalid as problem:
        # The caller sent something that is not a CodeFlow trace.
        raise HTTPException(status_code=400, detail=f"Invalid execution trace: {problem}")


@app.post("/api/execute", response_model=ExecuteResponse, response_model_by_alias=True)
def execute(request: ExecuteRequest, response: Response) -> ExecuteResponse:
    result = service.execute(request)
    response.status_code = http_status_for(result.status)
    return result
