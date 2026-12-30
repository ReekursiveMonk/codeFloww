"""Stage A: every path through the execution decision tree."""
from __future__ import annotations

import pytest

from app.config import Limits, Settings
from app.models import ExecuteRequest, ExecutionStatus
from app.sandbox.base import SandboxOutcome
from app.service import ExecutionService, http_status_for
from tests.fakes import FakeSandbox, completed


def make(sandbox: FakeSandbox, **limit_overrides) -> ExecutionService:
    settings = Settings(limits=Limits(**limit_overrides))
    return ExecutionService(sandbox, settings)


def run(service: ExecutionService, source="x = 1\n", language="python", stdin=""):
    return service.execute(ExecuteRequest(language=language, source=source, stdin=stdin))


# ----------------------------------------------------------------- info

def test_health_reports_sandbox_state():
    ok = make(FakeSandbox(available=True)).health()
    assert ok.status == "ok" and ok.sandbox.available
    down = make(FakeSandbox(available=False, detail="Docker is not running.")).health()
    assert down.status == "degraded"
    assert "Docker is not running." in down.sandbox.detail


def test_every_language_with_an_engine_is_advertised_as_executable():
    listed = make(FakeSandbox()).languages().languages
    executable = {l.id for l in listed if l.executable}
    assert executable == {"python", "javascript", "java", "c", "cpp"}
    for language in listed:
        assert language.available is True


def test_a_language_whose_image_is_missing_is_listed_as_unavailable():
    sandbox = FakeSandbox(unavailable_languages={"java": "The sandbox image codeflow-sandbox-java:1 has not been built."})
    listed = {l.id: l for l in make(sandbox).languages().languages}
    assert listed["java"].available is False
    assert "has not been built" in listed["java"].detail
    assert listed["python"].available is True


# ------------------------------------------------------------ refusals

def test_unknown_language_is_refused():
    result = run(make(FakeSandbox()), language="cobol")
    assert result.status is ExecutionStatus.UNSUPPORTED_LANGUAGE
    assert result.trace is None


def test_a_language_without_its_image_is_refused_honestly_and_nothing_runs():
    sandbox = FakeSandbox(unavailable_languages={"java": "Run: docker build -f backend/Dockerfile.sandbox-java -t codeflow-sandbox-java:1 ."})
    result = run(make(sandbox), language="java", source="class Main {}\n")
    assert result.status is ExecutionStatus.ENVIRONMENT_UNAVAILABLE
    assert "Java execution environment is unavailable" in result.message
    assert "Dockerfile.sandbox-java" in result.message
    assert sandbox.jobs == []


def test_each_language_gets_its_own_limits_and_messages():
    sandbox = FakeSandbox(outcome=completed("syntax_error", error={"type": "CompileError", "message": "';' expected", "line": 3}))
    result = run(make(sandbox), language="java", source="class Main {}\n")
    assert result.status is ExecutionStatus.SYNTAX_ERROR
    assert result.message == "The Java compiler could not compile your program on line 3. ';' expected"
    assert sandbox.jobs[0].language == "java"
    assert sandbox.jobs[0].memory_mb == 512 and sandbox.jobs[0].wall_clock_seconds == 20
    python = FakeSandbox(outcome=completed("syntax_error", error={"type": "SyntaxError", "message": "bad", "line": 1}))
    assert run(make(python)).message == "Python could not read your program on line 1. bad"


def test_oversized_source_never_reaches_the_sandbox():
    sandbox = FakeSandbox()
    result = run(make(sandbox, max_source_bytes=10), source="print('x' * 1000)\n")
    assert result.status is ExecutionStatus.INVALID_REQUEST
    assert sandbox.jobs == []


def test_oversized_stdin_never_reaches_the_sandbox():
    sandbox = FakeSandbox()
    result = run(make(sandbox, max_stdin_bytes=4), stdin="far too much input")
    assert result.status is ExecutionStatus.INVALID_REQUEST
    assert sandbox.jobs == []


def test_empty_source_is_refused():
    assert run(make(FakeSandbox()), source="   \n\n").status is ExecutionStatus.INVALID_REQUEST


def test_unavailable_environment_refuses_rather_than_falling_back():
    sandbox = FakeSandbox(available=False, detail="Docker daemon not reachable.")
    result = run(make(sandbox))
    assert result.status is ExecutionStatus.ENVIRONMENT_UNAVAILABLE
    assert http_status_for(result.status) == 503
    assert sandbox.jobs == [], "nothing may be executed when the sandbox is unavailable"
    assert "Docker daemon not reachable." in result.message


def test_sandbox_exception_does_not_escape():
    result = run(make(FakeSandbox(raises=RuntimeError("daemon exploded"))))
    assert result.status is ExecutionStatus.INTERNAL_ERROR
    assert "daemon exploded" in (result.error.message if result.error else "")


# ------------------------------------------------------- result mapping

@pytest.mark.parametrize(
    ("runner_result", "expected"),
    [
        ("ok", ExecutionStatus.OK),
        ("runtime_error", ExecutionStatus.RUNTIME_ERROR),
        ("truncated", ExecutionStatus.TRUNCATED),
        ("time_limit", ExecutionStatus.TIMEOUT),
    ],
)
def test_runner_results_that_carry_a_trace(real_trace, runner_result, expected):
    sandbox = FakeSandbox(outcome=completed(runner_result, trace=real_trace, steps=38))
    result = run(make(sandbox), source=real_trace["source"])
    assert result.status is expected
    assert result.trace is not None
    assert http_status_for(result.status) == 200


@pytest.mark.parametrize(
    ("runner_result", "expected"),
    [
        ("syntax_error", ExecutionStatus.SYNTAX_ERROR),
        ("output_limit", ExecutionStatus.RESOURCE_LIMIT),
        ("trace_too_large", ExecutionStatus.RESOURCE_LIMIT),
        ("memory_limit", ExecutionStatus.RESOURCE_LIMIT),
        ("runner_error", ExecutionStatus.INTERNAL_ERROR),
    ],
)
def test_runner_results_without_a_trace(runner_result, expected):
    sandbox = FakeSandbox(outcome=completed(runner_result))
    result = run(make(sandbox))
    assert result.status is expected
    assert result.trace is None


def test_syntax_error_message_names_the_line():
    sandbox = FakeSandbox(
        outcome=completed(
            "syntax_error",
            error={"type": "SyntaxError", "message": "expected ':'", "line": 3},
        )
    )
    result = run(make(sandbox), source="a\nb\nif x\n")
    assert result.status is ExecutionStatus.SYNTAX_ERROR
    assert result.error and result.error.line == 3
    assert "line 3" in result.message and "expected ':'" in result.message


def test_runtime_error_message_names_the_error(real_trace):
    sandbox = FakeSandbox(
        outcome=completed(
            "runtime_error",
            trace=real_trace,
            error={"type": "ZeroDivisionError", "message": "division by zero", "line": 2},
        )
    )
    result = run(make(sandbox), source=real_trace["source"])
    assert "ZeroDivisionError" in result.message and "line 2" in result.message


def test_host_timeout_reports_timeout_without_a_trace():
    sandbox = FakeSandbox(outcome=SandboxOutcome(kind="timeout", duration_ms=10_000))
    result = make(sandbox, wall_clock_seconds=7)
    out = run(result)
    assert out.status is ExecutionStatus.TIMEOUT
    assert "7 seconds" in out.message and out.trace is None


def test_out_of_memory_is_a_resource_limit():
    sandbox = FakeSandbox(outcome=SandboxOutcome(kind="completed", payload={"result": "ok"}, out_of_memory=True))
    out = run(make(sandbox, memory_mb=128))
    assert out.status is ExecutionStatus.RESOURCE_LIMIT
    assert "128 MB" in out.message


def test_unavailable_outcome_is_reported_as_unavailable():
    sandbox = FakeSandbox(outcome=SandboxOutcome(kind="unavailable", detail="no image"))
    assert run(make(sandbox)).status is ExecutionStatus.ENVIRONMENT_UNAVAILABLE


# ------------------------------------------------------ trace integrity

def test_malformed_trace_is_never_shown(real_trace):
    broken = {**real_trace, "steps": [{**real_trace["steps"][0], "line": 9_999}]}
    sandbox = FakeSandbox(outcome=completed("ok", trace=broken))
    result = run(make(sandbox), source=real_trace["source"])
    assert result.status is ExecutionStatus.INVALID_TRACE
    assert result.trace is None
    assert http_status_for(result.status) == 500


def test_missing_trace_on_a_successful_run_is_an_error():
    result = run(make(FakeSandbox(outcome=completed("ok", trace=None))))
    assert result.status is ExecutionStatus.INTERNAL_ERROR


def test_unreadable_payload_is_an_error():
    sandbox = FakeSandbox(outcome=SandboxOutcome(kind="completed", payload={"nonsense": True}, stderr="boom"))
    result = run(make(sandbox))
    assert result.status is ExecutionStatus.INTERNAL_ERROR
    assert result.trace is None


def test_limits_are_passed_to_the_sandbox_unchanged(real_trace):
    sandbox = FakeSandbox(outcome=completed("ok", trace=real_trace))
    service = make(sandbox, max_steps=321, memory_mb=77, wall_clock_seconds=9)
    run(service, source=real_trace["source"], stdin="hello")
    job = sandbox.jobs[0]
    assert (job.max_steps, job.memory_mb, job.wall_clock_seconds) == (321, 77, 9)
    assert job.stdin == "hello"


def test_response_serialises_as_camel_case(real_trace):
    sandbox = FakeSandbox(outcome=completed("ok", trace=real_trace))
    body = run(make(sandbox), source=real_trace["source"]).model_dump(by_alias=True)
    assert "durationMs" in body and "duration_ms" not in body
