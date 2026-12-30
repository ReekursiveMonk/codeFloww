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
    # Languages whose image is missing, with the reason the real sandbox gives.
    unavailable_languages: dict[str, str] = field(default_factory=dict)

    def availability(self) -> Availability:
        return Availability(self.available, "fake", self.detail)

    def language_availability(self, language: str) -> Availability:
        if language in self.unavailable_languages:
            return Availability(False, "fake", self.unavailable_languages[language])
        return self.availability()

    def run(self, job: Job) -> SandboxOutcome:
        self.jobs.append(job)
        if self.raises is not None:
            raise self.raises
        return self.outcome or SandboxOutcome(kind="sandbox_error", detail="no outcome set")


def completed(result: str, **payload: Any) -> SandboxOutcome:
    body: dict[str, Any] = {"result": result, "runtime": "CPython 3.13.1", "stdout": ""}
    body.update(payload)
    return SandboxOutcome(kind="completed", payload=body, duration_ms=7)
