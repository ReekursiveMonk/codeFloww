"""A sandbox stand-in, so the decision tree can be tested without Docker.

It never executes anything: it replays a payload the test chose.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from app.sandbox.base import Availability, Job, SandboxOutcome


@dataclass
class FakeSandbox:
    outcome: SandboxOutcome | None = None
    available: bool = True
    detail: str = "fake"
    raises: Exception | None = None
    jobs: list[Job] = field(default_factory=list)

    def availability(self) -> Availability:
        return Availability(self.available, "fake", self.detail)

    def run(self, job: Job) -> SandboxOutcome:
        self.jobs.append(job)
        if self.raises is not None:
            raise self.raises
        return self.outcome or SandboxOutcome(kind="sandbox_error", detail="no outcome set")


def completed(result: str, **payload: Any) -> SandboxOutcome:
    body: dict[str, Any] = {"result": result, "runtime": "CPython 3.13.1", "stdout": ""}
    body.update(payload)
    return SandboxOutcome(kind="completed", payload=body, duration_ms=7)
