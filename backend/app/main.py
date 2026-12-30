"""HTTP surface for the CodeFlow backend.

This file is deliberately thin. Every decision lives in app/service.py, which has
no web framework in it and is therefore testable without a server.
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware

from .ai import AIService, provider_from_env
from .catalog import Catalog
from .config import DEV_ORIGINS, Settings, ai_environment
from .models import (
    AIAskRequest,
    AICodeRequest,
    AIComplexityRequest,
    AIErrorRequest,
    AISearchRequest,
    AIStepRequest,
    AITraceRequest,
    AITutorRequest,
    ExecuteRequest,
    ExecuteResponse,
    ExplainRequest,
    ExplainResponse,
    HealthResponse,
    LanguagesResponse,
)
from .trace_schema import TraceInvalid, validate as validate_trace
from .sandbox.docker_sandbox import DockerSandbox
from .service import ExecutionService, http_status_for

settings = Settings.from_env()
service = ExecutionService(DockerSandbox(settings), settings)
catalog = Catalog.load()
ai = AIService(provider_from_env(ai_environment()), catalog)


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    await ai.provider.close()


app = FastAPI(
    lifespan=lifespan,
    title="CodeFlow API",
    version="0.2.0",
    description="Runs code in a sandbox and returns a real execution trace.",
)


def cors_options(settings: Settings) -> dict:
    """Exactly which browsers may call this API. Used for the app below and its tests."""
    return {
        "allow_origins": list(settings.cors_origins),
        "allow_methods": ["GET", "POST"],
        "allow_headers": ["Content-Type"],
    }


def describe_allowed(settings: Settings) -> str:
    if settings.cors_origins == DEV_ORIGINS:
        return "the local frontend dev servers (localhost, 127.0.0.1 or [::1], ports 5173-5179 and 4173)"
    return ", ".join(settings.cors_origins) or "none"


app.add_middleware(CORSMiddleware, **cors_options(settings))

log = logging.getLogger("codeflow.cors")
_reported_origins: set[str] = set()


@app.middleware("http")
async def report_refused_origins(request: Request, call_next):
    """Says once, in the server log, which browser origin was refused and why.

    A refused origin otherwise shows up only as a vague CORS error in the
    browser, while the API itself looks healthy. This changes no response.
    """
    origin = request.headers.get("origin")
    if origin and origin not in settings.cors_origins and origin not in _reported_origins:
        _reported_origins.add(origin)
        log.warning(
            "Refused a browser request from origin %s. Allowed: %s. "
            "Open the frontend at an allowed address, or list its origin in CODEFLOW_CORS_ORIGINS.",
            origin, describe_allowed(settings),
        )
    return await call_next(request)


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


@app.get("/api/algorithms")
def algorithms() -> dict:
    """Every algorithm in the catalog, without code."""
    return {"algorithms": catalog.summaries()}


@app.get("/api/algorithms/search")
def algorithm_search(q: str = "", limit: int = 20) -> dict:
    """Algorithms matching a query, best first, by the catalog's own words."""
    return {"query": q, "results": catalog.search(q[:200], max(1, min(limit, 60)))}


@app.get("/api/algorithms/{algorithm_id}")
def algorithm(algorithm_id: str) -> dict:
    entry = catalog.get(algorithm_id)
    if entry is None:
        raise HTTPException(status_code=404, detail=f"No algorithm {algorithm_id!r} in the catalog.")
    return entry


# --------------------------------------------------------------------- AI
# Optional. Without GROQ_API_KEY these answer with the rules-based result
# or say that AI is unavailable; nothing else in CodeFlow needs them.

async def _trace(raw: dict) -> dict:
    try:
        # Up to 4 MB to check, so not on the event loop.
        return await run_in_threadpool(validate_trace, raw, max_bytes=settings.limits.max_trace_bytes)
    except TraceInvalid as problem:
        raise HTTPException(status_code=400, detail=f"Invalid execution trace: {problem}")


@app.get("/api/ai/status")
def ai_status() -> dict:
    return ai.status()


@app.post("/api/ai/search")
async def ai_search(request: AISearchRequest) -> dict:
    return await ai.search(request.query)


@app.post("/api/ai/explain-step")
async def ai_explain_step(request: AIStepRequest) -> dict:
    trace = await _trace(request.trace)
    if not 0 <= request.step_index < len(trace["steps"]):
        raise HTTPException(status_code=400, detail="That step is not in this recording.")
    return await ai.explain_step(trace, request.step_index)


@app.post("/api/ai/ask")
async def ai_ask(request: AIAskRequest) -> dict:
    """A question about the learner's own run, answered from its recording up to one step."""
    trace = await _trace(request.trace)
    if not 0 <= request.step_index < len(trace["steps"]):
        raise HTTPException(status_code=400, detail="That step is not in this recording.")
    return await ai.ask(trace, request.step_index, request.question)


@app.post("/api/ai/explain-error")
async def ai_explain_error(request: AIErrorRequest) -> dict:
    trace = await _trace(request.trace) if request.trace is not None else None
    return await ai.explain_error(trace, request.language, request.source, request.error)


@app.post("/api/ai/explain-code")
async def ai_explain_code(request: AICodeRequest) -> dict:
    return await ai.explain_code(request.language, request.source)


@app.post("/api/ai/complexity")
async def ai_complexity(request: AIComplexityRequest) -> dict:
    return await ai.complexity(request.algorithm_id, request.language, request.source)


@app.post("/api/ai/tutor")
async def ai_tutor(request: AITutorRequest) -> dict:
    return await ai.tutor(request.algorithm_id, request.question)


@app.post("/api/ai/suggest-view")
async def ai_suggest_view(request: AITraceRequest) -> dict:
    return await ai.suggest_view(await _trace(request.trace))


@app.post("/api/execute", response_model=ExecuteResponse, response_model_by_alias=True)
def execute(request: ExecuteRequest, response: Response) -> ExecuteResponse:
    result = service.execute(request)
    response.status_code = http_status_for(result.status)
    return result
