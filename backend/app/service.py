"""The execution service.

Deliberately free of FastAPI: everything here is plain Python over Pydantic
models, so the whole decision tree can be tested without starting a web server.
app/main.py is a thin adapter that turns these results into HTTP responses.
"""
from __future__ import annotations

import time
from typing import Any

from . import languages, trace_schema
from .config import Settings
from .explain import explain_all
from .models import (
    ErrorInfo,
    ExecuteRequest,
    ExecuteResponse,
    ExecutionStatus,
    HealthResponse,
    LanguageInfo,
    ExplainRequest,
    ExplainResponse,
    LanguagesResponse,
    SandboxInfo,
    StepExplanation,
)
from .sandbox.base import Job, Sandbox

VERSION = "0.2.0"

# How the runner's own result word maps onto an API status.
_RUNNER_RESULTS: dict[str, ExecutionStatus] = {
    "ok": ExecutionStatus.OK,
    "syntax_error": ExecutionStatus.SYNTAX_ERROR,
    "runtime_error": ExecutionStatus.RUNTIME_ERROR,
    "truncated": ExecutionStatus.TRUNCATED,
    "time_limit": ExecutionStatus.TIMEOUT,
    "output_limit": ExecutionStatus.RESOURCE_LIMIT,
    "trace_too_large": ExecutionStatus.RESOURCE_LIMIT,
    "memory_limit": ExecutionStatus.RESOURCE_LIMIT,
    "runner_error": ExecutionStatus.INTERNAL_ERROR,
}

_HTTP_STATUS: dict[ExecutionStatus, int] = {
    # A program that fails to compile or crashes is a successful API call with a
    # real answer, so these are 200. Only the request or the server being wrong
    # is an HTTP error.
    ExecutionStatus.OK: 200,
    ExecutionStatus.SYNTAX_ERROR: 200,
    ExecutionStatus.RUNTIME_ERROR: 200,
    ExecutionStatus.TIMEOUT: 200,
    ExecutionStatus.RESOURCE_LIMIT: 200,
    ExecutionStatus.TRUNCATED: 200,
    ExecutionStatus.UNSUPPORTED_LANGUAGE: 400,
    ExecutionStatus.INVALID_REQUEST: 413,
    ExecutionStatus.ENVIRONMENT_UNAVAILABLE: 503,
    ExecutionStatus.INVALID_TRACE: 500,
    ExecutionStatus.INTERNAL_ERROR: 500,
}


def http_status_for(status: ExecutionStatus) -> int:
    return _HTTP_STATUS.get(status, 500)


class ExecutionService:
    def __init__(self, sandbox: Sandbox, settings: Settings) -> None:
        self._sandbox = sandbox
        self._settings = settings

    # ------------------------------------------------------------------ info

    def health(self) -> HealthResponse:
        availability = self._sandbox.availability()
        return HealthResponse(
            status="ok" if availability.available else "degraded",
            version=VERSION,
            trace_version=trace_schema.TRACE_VERSION,
            sandbox=SandboxInfo(
                available=availability.available,
                kind=availability.kind,
                detail=availability.detail,
            ),
            limits=self._limit_summary(),
        )

    def _availability(self, language: str):
        """Whether this language's execution environment is usable right now."""
        probe = getattr(self._sandbox, "language_availability", None)
        return probe(language) if probe else self._sandbox.availability()

    def languages(self) -> LanguagesResponse:
        listed = []
        for l in languages.LANGUAGES:
            ready = self._availability(l.id) if l.executable else None
            listed.append(LanguageInfo(
                id=l.id, name=l.name, executable=l.executable, note=l.note,
                available=ready.available if ready else None,
                detail=ready.detail if ready else None,
            ))
        return LanguagesResponse(languages=listed)

    def _limit_summary(self) -> dict[str, int]:
        limits = self._settings.limits
        return {
            "maxSourceBytes": limits.max_source_bytes,
            "maxStdinBytes": limits.max_stdin_bytes,
            "maxSteps": limits.max_steps,
            "maxOutputBytes": limits.max_output_bytes,
            "wallClockSeconds": limits.wall_clock_seconds,
            "memoryMb": limits.memory_mb,
            "maxTraceBytes": limits.max_trace_bytes,
        }

    # --------------------------------------------------------------- explain

    def explain(self, request: ExplainRequest) -> ExplainResponse:
        """Describes a recorded run in plain language.

        Raises TraceInvalid if the trace is not one CodeFlow produced. Nothing
        here can change the trace: explanations are read from it, never added to
        it, which is what keeps the words and the visualization in agreement.
        """
        trace = trace_schema.validate(
            request.trace, max_bytes=self._settings.limits.max_trace_bytes
        )
        count = len(trace["steps"])
        indexes = None
        if request.step_index is not None:
            if not 0 <= request.step_index < count:
                raise trace_schema.TraceInvalid(
                    f"step {request.step_index} is outside this trace (0 to {count - 1})"
                )
            indexes = [request.step_index]
        return ExplainResponse(
            source="rules",
            explanations=[StepExplanation(**item) for item in explain_all(trace, indexes)],
        )

    # --------------------------------------------------------------- execute

    def execute(self, request: ExecuteRequest) -> ExecuteResponse:
        limits = self._settings.limits

        language = languages.get(request.language)
        if language is None:
            return self._refuse(
                ExecutionStatus.UNSUPPORTED_LANGUAGE,
                f"CodeFlow does not know the language {request.language!r}.",
            )
        if not language.executable:
            return self._refuse(
                ExecutionStatus.UNSUPPORTED_LANGUAGE,
                f"{language.name} cannot be run yet. {language.note}",
            )

        source_bytes = len(request.source.encode("utf-8"))
        if source_bytes > limits.max_source_bytes:
            return self._refuse(
                ExecutionStatus.INVALID_REQUEST,
                f"Your program is {source_bytes:,} bytes. The limit is "
                f"{limits.max_source_bytes:,} bytes.",
            )
        stdin_bytes = len(request.stdin.encode("utf-8"))
        if stdin_bytes > limits.max_stdin_bytes:
            return self._refuse(
                ExecutionStatus.INVALID_REQUEST,
                f"Your input is {stdin_bytes:,} bytes. The limit is "
                f"{limits.max_stdin_bytes:,} bytes.",
            )
        if not request.source.strip():
            return self._refuse(
                ExecutionStatus.INVALID_REQUEST, "There is no code to run."
            )

        availability = self._availability(language.id)
        if not availability.available:
            return self._refuse(
                ExecutionStatus.ENVIRONMENT_UNAVAILABLE,
                f"The {language.name} execution environment is unavailable, so no code can be run. "
                + availability.detail
                if language.id != "python" else
                "The execution environment is unavailable, so no code can be run. "
                + availability.detail,
            )

        limits = self._settings.limits_for(language.id)
        job = Job(
            language=language.id,
            source=request.source,
            stdin=request.stdin,
            max_steps=limits.max_steps,
            max_output_bytes=limits.max_output_bytes,
            wall_clock_seconds=limits.wall_clock_seconds,
            cpu_seconds=limits.cpu_seconds,
            memory_mb=limits.memory_mb,
            open_files=limits.open_files,
            processes=limits.processes,
            write_bytes=limits.write_bytes,
            max_trace_bytes=limits.max_trace_bytes,
        )

        started = time.monotonic()
        try:
            outcome = self._sandbox.run(job)
        except Exception as exc:  # the sandbox must never take the API down
            return self._refuse(
                ExecutionStatus.INTERNAL_ERROR,
                "The execution environment failed while starting your program.",
                detail=f"{type(exc).__name__}: {exc}",
            )
        duration_ms = outcome.duration_ms or int((time.monotonic() - started) * 1000)

        return self._from_outcome(outcome, duration_ms, language.id)

    # --------------------------------------------------------------- mapping

    def _from_outcome(self, outcome: Any, duration_ms: int, language: str = "python") -> ExecuteResponse:
        limits = self._settings.limits_for(language)

        if outcome.kind == "unavailable":
            return self._refuse(
                ExecutionStatus.ENVIRONMENT_UNAVAILABLE,
                "The execution environment is unavailable, so no code can be run. "
                + outcome.detail,
                duration_ms=duration_ms,
            )
        if outcome.kind == "sandbox_error":
            return self._refuse(
                ExecutionStatus.INTERNAL_ERROR,
                "The execution environment failed to run your program.",
                detail=outcome.detail or outcome.stderr,
                duration_ms=duration_ms,
            )
        if outcome.kind == "timeout":
            return self._refuse(
                ExecutionStatus.TIMEOUT,
                f"Your program was still running after {limits.wall_clock_seconds} "
                "seconds, so it was stopped. A loop that never ends is the usual cause.",
                duration_ms=duration_ms,
            )
        if outcome.out_of_memory:
            return self._refuse(
                ExecutionStatus.RESOURCE_LIMIT,
                f"Your program used more than {limits.memory_mb} MB of memory and was stopped.",
                duration_ms=duration_ms,
            )

        payload = outcome.payload
        if not isinstance(payload, dict) or payload.get("result") not in _RUNNER_RESULTS:
            return self._refuse(
                ExecutionStatus.INTERNAL_ERROR,
                "The execution environment returned something CodeFlow could not read.",
                detail=(outcome.stderr or "")[:500],
                duration_ms=duration_ms,
            )

        status = _RUNNER_RESULTS[payload["result"]]
        error = self._error_from(payload)
        stdout = payload.get("stdout") or ""
        runtime = payload.get("runtime")
        trace = payload.get("trace")

        # A trace is shown only when it is both expected and valid.
        if status.has_usable_trace:
            if trace is None:
                return self._refuse(
                    ExecutionStatus.INTERNAL_ERROR,
                    "The execution environment reported a run but returned no trace.",
                    duration_ms=duration_ms,
                )
            try:
                trace = trace_schema.validate(trace, max_bytes=limits.max_trace_bytes)
            except trace_schema.TraceInvalid as exc:
                return self._refuse(
                    ExecutionStatus.INVALID_TRACE,
                    "CodeFlow recorded your program but the recording was not usable, "
                    "so nothing is shown rather than something wrong.",
                    detail=str(exc),
                    duration_ms=duration_ms,
                )
        else:
            trace = None

        return ExecuteResponse(
            status=status,
            message=self._message_for(status, payload, error, language),
            trace=trace,
            stdout=stdout,
            error=error,
            runtime=runtime,
            duration_ms=duration_ms,
            limits=self._limit_summary(),
        )

    def _error_from(self, payload: dict[str, Any]) -> ErrorInfo | None:
        raw = payload.get("error")
        if not isinstance(raw, dict):
            return None
        return ErrorInfo(
            type=str(raw.get("type") or "Error"),
            message=str(raw.get("message") or ""),
            line=raw.get("line") if isinstance(raw.get("line"), int) else None,
            column=raw.get("column") if isinstance(raw.get("column"), int) else None,
        )

    def _message_for(
        self, status: ExecutionStatus, payload: dict[str, Any], error: ErrorInfo | None,
        language: str = "python",
    ) -> str:
        limits = self._settings.limits_for(language)
        steps = payload.get("steps")
        where = f" on line {error.line}" if error and error.line else ""

        if status is ExecutionStatus.OK:
            return "Your program ran to the end."
        if status is ExecutionStatus.SYNTAX_ERROR:
            detail = f" {error.message}" if error and error.message else ""
            reader = {
                "python": "Python could not read your program",
                "javascript": "JavaScript could not read your program",
                "java": "The Java compiler could not compile your program",
                "c": "The C compiler could not compile your program",
                "cpp": "The C++ compiler could not compile your program",
            }.get(language, "Your program could not be read")
            return f"{reader}{where}.{detail}"
        if status is ExecutionStatus.RUNTIME_ERROR:
            name = error.type if error else "An error"
            return f"Your program stopped{where} with {name}. Step through it to see why."
        if status is ExecutionStatus.TRUNCATED:
            return (
                f"Recording stopped after {steps or limits.max_steps} steps. "
                "Everything up to that point is real, but the program had not finished."
            )
        if status is ExecutionStatus.TIMEOUT:
            return (
                f"Your program was still running after {limits.wall_clock_seconds} seconds, "
                "so it was stopped. Everything recorded before that is shown."
            )
        if status is ExecutionStatus.RESOURCE_LIMIT:
            if payload.get("result") == "output_limit":
                return (
                    f"Your program printed more than {limits.max_output_bytes:,} characters "
                    "and was stopped."
                )
            if payload.get("result") == "trace_too_large":
                return (
                    "Your program produced more detail than CodeFlow can display. "
                    "Try a smaller example."
                )
            return "Your program used more resources than CodeFlow allows and was stopped."
        return "CodeFlow could not finish running your program."

    def _refuse(
        self,
        status: ExecutionStatus,
        message: str,
        *,
        detail: str = "",
        duration_ms: int = 0,
    ) -> ExecuteResponse:
        return ExecuteResponse(
            status=status,
            message=message,
            error=ErrorInfo(type=status.value, message=detail) if detail else None,
            duration_ms=duration_ms,
            limits=self._limit_summary(),
        )
