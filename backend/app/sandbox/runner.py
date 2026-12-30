#!/usr/bin/env python3
"""Runs ONE submitted program and reports a trace as JSON.

This file executes INSIDE the sandbox container. The API process must never
import or call it: it does the dangerous thing, in the place built to contain it.

Protocol
    stdin   one JSON job (see app/sandbox/base.py Job.to_payload)
    stdout  one JSON result, and nothing else
    exit 0  a result was written, whatever the program did

The program's own output never reaches the real stdout: file descriptor 1 is
redirected to /dev/null immediately, and a private duplicate is kept for the
result. A program that writes straight to fd 1 therefore cannot forge or corrupt
the result CodeFlow reads.
"""
from __future__ import annotations

import json
import os
import sys
import traceback

_HERE = os.path.dirname(os.path.abspath(__file__))
for _candidate in (_HERE, os.path.join(_HERE, "..", "..", "..", "tools", "trace-recorder")):
    if os.path.isfile(os.path.join(_candidate, "recorder.py")):
        sys.path.insert(0, os.path.abspath(_candidate))
        break

import recorder  # noqa: E402  (path is set above)


class _WallClock(BaseException):
    """The hard deadline fired.

    Not derived from Exception so neither the recorded program nor the recorder
    can catch it by accident.
    """


def _apply_os_limits(job: dict) -> list[str]:
    """Caps what the process may consume. Returns the limits actually applied.

    Reported rather than assumed: a limit that silently failed to apply would be
    a security control that exists only in the documentation.
    """
    applied: list[str] = []
    try:
        import resource
    except ImportError:
        return applied  # not POSIX; the container provides the real boundary

    cpu = int(job.get("cpuSeconds", 5))
    memory = int(job.get("memoryMb", 256)) * 1024 * 1024
    wanted = [
        ("cpu", resource.RLIMIT_CPU, (cpu, cpu + 1)),
        ("memory", getattr(resource, "RLIMIT_AS", None), (memory, memory)),
        ("open_files", resource.RLIMIT_NOFILE, (int(job.get("openFiles", 64)),) * 2),
        ("processes", getattr(resource, "RLIMIT_NPROC", None), (int(job.get("processes", 64)),) * 2),
        ("write_bytes", resource.RLIMIT_FSIZE, (int(job.get("writeBytes", 1_000_000)),) * 2),
        ("core_dumps", resource.RLIMIT_CORE, (0, 0)),
    ]
    for name, which, values in wanted:
        if which is None:
            continue
        try:
            resource.setrlimit(which, values)
            applied.append(name)
        except (ValueError, OSError):
            pass  # reported by omission from `applied`
    return applied


def _arm_wall_clock(seconds: float) -> bool:
    """Hard backstop for a step that never returns to the recorder."""
    try:
        import signal
    except ImportError:
        return False

    def fire(_signum, _frame):
        raise _WallClock()

    try:
        signal.signal(signal.SIGALRM, fire)
        signal.setitimer(signal.ITIMER_REAL, seconds)
        return True
    except (AttributeError, ValueError, OSError):
        return False


def _disarm_wall_clock() -> None:
    try:
        import signal

        signal.setitimer(signal.ITIMER_REAL, 0)
    except Exception:
        pass


def _error_from_trace(trace: dict) -> dict | None:
    for step in reversed(trace.get("steps", [])):
        if step.get("error"):
            return {
                "type": step["error"].get("type", "Error"),
                "message": step["error"].get("message", ""),
                "line": step.get("line"),
            }
    return None


def _measured_size(value: object, cap: int) -> int | None:
    """Byte length of `value` as JSON, or None once it is known to exceed `cap`.

    Streamed rather than built with json.dumps: a runaway trace can be far larger
    than the memory limit, and measuring it must not be the thing that runs out
    of memory. Encoding stops as soon as the cap is passed.
    """
    total = 0
    for chunk in json.JSONEncoder(ensure_ascii=False).iterencode(value):
        total += len(chunk.encode("utf-8"))
        if total > cap:
            return None
    return total


def _result(result: str, **extra) -> dict:
    # limitsApplied and wallClockArmed default to "nothing" so that a result
    # produced before the limits were set can never be mistaken for a guarded run.
    body = {"result": result, "trace": None, "error": None,
            "runtime": f"CPython {sys.version.split()[0]}", "stdout": "", "steps": 0,
            "limitsApplied": [], "wallClockArmed": False}
    body.update(extra)
    return body


def execute(job: dict) -> dict:
    """Runs the job and returns the result payload. Never raises."""
    source = job.get("source", "")
    max_steps = int(job.get("maxSteps", 1000))
    max_output = int(job.get("maxOutputBytes", 10_000))
    max_trace = int(job.get("maxTraceBytes", 4_000_000))
    wall = float(job.get("wallClockSeconds", 10))

    applied = _apply_os_limits(job)
    # The recorder stops itself slightly early so a partial trace survives; the
    # signal below only fires if a single step never hands control back.
    armed = _arm_wall_clock(wall)
    soft_limit = max(0.2, wall * 0.8)

    def answer(result: str, **extra) -> dict:
        # Every outcome, including failures, reports which limits were in force:
        # the sandbox refuses any result that ran without the required ones.
        return _result(result, limitsApplied=applied, wallClockArmed=armed, **extra)

    try:
        trace, reason = recorder.record_detailed(
            source, max_steps, stdin=job.get("stdin", ""),
            max_output=max_output, time_limit=soft_limit,
        )
    except SyntaxError as exc:
        return answer("syntax_error", error={
            "type": type(exc).__name__,
            "message": exc.msg or str(exc),
            "line": exc.lineno,
            "column": exc.offset,
        })
    except _WallClock:
        return answer("time_limit",
                       error={"type": "Timeout", "message": "The program did not finish in time.", "line": None})
    except MemoryError:
        return answer("memory_limit",
                       error={"type": "MemoryError", "message": "The program ran out of memory.", "line": None})
    except BaseException as exc:  # the runner must always answer
        # This can be the program's own exception (one derived directly from
        # BaseException escapes the recorder), so it is described without
        # running its __str__ or __repr__.
        return answer("runner_error", error={
            "type": recorder.exception_type_name(exc),
            "message": recorder.exception_message(exc)[:500], "line": None,
        })
    finally:
        _disarm_wall_clock()

    error = _error_from_trace(trace)
    stdout = trace["steps"][-1]["stdout"] if trace["steps"] else ""

    if error and error["type"] == "MemoryError":
        result = "memory_limit"
    else:
        result = {
            "completed": "ok",
            "error": "runtime_error",
            "steps": "truncated",
            "time": "time_limit",
            "output": "output_limit",
        }[reason]

    # Measured after recording: a trace too big to send is a resource failure,
    # not a successful run.
    try:
        size = _measured_size(trace, max_trace)
    except (TypeError, ValueError):
        return answer("runner_error",
                       error={"type": "TraceError", "message": "The trace could not be serialised.", "line": None})
    except MemoryError:
        # Too large even to measure, which answers the question.
        size = None
    if size is None:
        return answer("trace_too_large", steps=len(trace["steps"]),
                       error={"type": "TraceTooLarge",
                              "message": f"over {max_trace} bytes", "line": None})

    return answer(result, trace=trace, error=error, stdout=stdout,
                  steps=len(trace["steps"]), runtime=trace["runtime"])


def main() -> int:
    # Take the result channel before any submitted code can reach fd 1.
    result_fd = os.dup(1)
    try:
        devnull = os.open(os.devnull, os.O_WRONLY)
        os.dup2(devnull, 1)
        os.close(devnull)
    except OSError:
        pass

    try:
        job = json.loads(sys.stdin.read() or "{}")
        if not isinstance(job, dict):
            raise ValueError("job is not an object")
        payload = execute(job)
    except BaseException as exc:
        # format_exc() would call str() on the exception, which may be the
        # program's own; the frames alone are enough to debug the runner.
        name = recorder.exception_type_name(exc)
        sys.stderr.write((name + "\n" + "".join(traceback.format_tb(exc.__traceback__)))[-2000:])
        payload = _result("runner_error", error={
            "type": name, "message": recorder.exception_message(exc)[:500], "line": None})

    try:
        os.write(result_fd, json.dumps(payload).encode("utf-8"))
    except OSError:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
