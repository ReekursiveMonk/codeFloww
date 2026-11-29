"""The execution boundary.

A Sandbox runs untrusted source code somewhere this process cannot be harmed by
it, and returns whatever the in-sandbox runner printed. It never imports or
executes the submitted code itself.

The runner inside the sandbox speaks exactly one JSON shape on stdout:

    {
      "result":  "ok" | "syntax_error" | "runtime_error" | "truncated"
                 | "time_limit" | "output_limit" | "trace_too_large" | "runner_error",
      "trace":   <Trace as defined by shared/trace.ts> | null,
      "error":   {"type": str, "message": str, "line": int|null} | null,
      "runtime": "CPython 3.13.1",
      "stdout":  "...",
      "steps":   int
    }

Anything else on stdout is treated as a failed run, never as a result.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

OutcomeKind = Literal[
    "completed",      # the runner produced a well-formed payload
    "timeout",        # the host had to stop the sandbox
    "unavailable",    # no execution environment
    "sandbox_error",  # the sandbox itself failed (image missing, daemon down)
]


@dataclass(frozen=True)
class Availability:
    available: bool
    kind: str
    detail: str


@dataclass(frozen=True)
class SandboxOutcome:
    kind: OutcomeKind
    payload: dict[str, Any] | None = None
    stderr: str = ""
    exit_code: int | None = None
    duration_ms: int = 0
    detail: str = ""
    # True when the sandbox was stopped for using too much memory.
    out_of_memory: bool = False


@dataclass(frozen=True)
class Job:
    language: str
    source: str
    stdin: str
    max_steps: int
    max_output_bytes: int
    wall_clock_seconds: int
    cpu_seconds: int
    memory_mb: int
    open_files: int
    processes: int
    write_bytes: int
    max_trace_bytes: int

    def to_payload(self) -> dict[str, Any]:
        """The JSON handed to the runner on its stdin."""
        return {
            "source": self.source,
            "stdin": self.stdin,
            "maxSteps": self.max_steps,
            "maxOutputBytes": self.max_output_bytes,
            "wallClockSeconds": self.wall_clock_seconds,
            "cpuSeconds": self.cpu_seconds,
            "memoryMb": self.memory_mb,
            "openFiles": self.open_files,
            "processes": self.processes,
            "writeBytes": self.write_bytes,
            "maxTraceBytes": self.max_trace_bytes,
        }


class Sandbox(Protocol):
    def availability(self) -> Availability: ...
    def run(self, job: Job) -> SandboxOutcome: ...


@dataclass
class UnavailableSandbox:
    """Used when no execution environment exists. It never runs anything."""

    detail: str = "No execution environment is configured."
    kind: str = "none"

    def availability(self) -> Availability:
        return Availability(False, self.kind, self.detail)

    def run(self, job: Job) -> SandboxOutcome:
        return SandboxOutcome(kind="unavailable", detail=self.detail)
