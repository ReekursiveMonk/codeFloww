"""Request and response shapes for the HTTP API.

The execution trace itself is deliberately NOT modelled here. Its definition
lives in shared/trace.ts and is the single source of truth; app/trace_schema.py
validates against it. Re-declaring the trace as a Pydantic model would create a
second definition that could silently drift from the first.
"""
from __future__ import annotations

from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class Camel(BaseModel):
    """JSON is camelCase, matching the trace format and the TypeScript frontend."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ExecutionStatus(str, Enum):
    """What happened to a run. Only OK means the program finished normally."""

    OK = "ok"
    SYNTAX_ERROR = "syntax_error"
    RUNTIME_ERROR = "runtime_error"
    TIMEOUT = "timeout"
    RESOURCE_LIMIT = "resource_limit"
    TRUNCATED = "truncated"
    UNSUPPORTED_LANGUAGE = "unsupported_language"
    INVALID_REQUEST = "invalid_request"
    INVALID_TRACE = "invalid_trace"
    ENVIRONMENT_UNAVAILABLE = "environment_unavailable"
    INTERNAL_ERROR = "internal_error"

    @property
    def has_usable_trace(self) -> bool:
        """Statuses that still carry a trace worth visualizing."""
        return self in {
            ExecutionStatus.OK,
            ExecutionStatus.RUNTIME_ERROR,
            ExecutionStatus.TRUNCATED,
            ExecutionStatus.TIMEOUT,
        }


class ErrorInfo(Camel):
    type: str
    message: str
    line: int | None = None
    column: int | None = None


class ExecuteRequest(Camel):
    language: str = Field(min_length=1, max_length=40)
    source: str
    stdin: str = ""


class ExecuteResponse(Camel):
    status: ExecutionStatus
    # One sentence a beginner can act on. The UI shows this verbatim.
    message: str
    trace: dict[str, Any] | None = None
    stdout: str = ""
    error: ErrorInfo | None = None
    runtime: str | None = None
    duration_ms: int = 0
    # Echoed so the interface can say *which* limit was reached.
    limits: dict[str, int] = Field(default_factory=dict)


class LanguageInfo(Camel):
    id: str
    name: str
    executable: bool
    note: str


class LanguagesResponse(Camel):
    languages: list[LanguageInfo]


class SandboxInfo(Camel):
    available: bool
    kind: str
    detail: str


class HealthResponse(Camel):
    status: str
    version: str
    trace_version: int
    sandbox: SandboxInfo
    limits: dict[str, int]


class ExplainRequest(Camel):
    trace: dict[str, Any]
    # Omit for every step; give an index for just one.
    step_index: int | None = None


class StepExplanation(Camel):
    index: int
    title: str
    details: list[str]
    next: str


class ExplainResponse(Camel):
    source: str = "rules"  # never "ai" unless an AI engine actually produced it
    explanations: list[StepExplanation]
