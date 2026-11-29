"""Execution limits and runtime settings.

Every limit is readable from the environment with a CODEFLOW_ prefix so that a
deployment can tighten them without editing code. Defaults are deliberately
conservative: this service runs code written by strangers.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, replace

SANDBOX_IMAGE_DEFAULT = "codeflow-sandbox:1"


def _int(name: str, default: int, *, low: int, high: int) -> int:
    """Reads an int from the environment, clamped. A bad value never widens a limit."""
    raw = os.environ.get(name)
    if raw is None:
        return default
    try:
        return max(low, min(high, int(raw)))
    except ValueError:
        return default


@dataclass(frozen=True)
class Limits:
    """What a single execution is allowed to consume."""

    # Request size, checked before anything is started.
    max_source_bytes: int = 64_000
    max_stdin_bytes: int = 64_000

    # Enforced by the recorder inside the sandbox.
    max_steps: int = 1_000
    max_output_bytes: int = 10_000

    # Enforced by the operating system inside the sandbox.
    cpu_seconds: int = 5
    memory_mb: int = 256
    open_files: int = 64
    processes: int = 64
    write_bytes: int = 1_000_000

    # Enforced by the host, as a backstop if the sandbox fails to stop itself.
    wall_clock_seconds: int = 10
    kill_grace_seconds: int = 5

    # Checked after the sandbox returns, before anything reaches the browser.
    max_trace_bytes: int = 4_000_000

    @classmethod
    def from_env(cls) -> "Limits":
        base = cls()
        return replace(
            base,
            max_source_bytes=_int("CODEFLOW_MAX_SOURCE_BYTES", base.max_source_bytes, low=1, high=1_000_000),
            max_stdin_bytes=_int("CODEFLOW_MAX_STDIN_BYTES", base.max_stdin_bytes, low=0, high=1_000_000),
            max_steps=_int("CODEFLOW_MAX_STEPS", base.max_steps, low=1, high=20_000),
            max_output_bytes=_int("CODEFLOW_MAX_OUTPUT_BYTES", base.max_output_bytes, low=1, high=1_000_000),
            cpu_seconds=_int("CODEFLOW_CPU_SECONDS", base.cpu_seconds, low=1, high=60),
            memory_mb=_int("CODEFLOW_MEMORY_MB", base.memory_mb, low=32, high=2_048),
            wall_clock_seconds=_int("CODEFLOW_WALL_CLOCK_SECONDS", base.wall_clock_seconds, low=1, high=120),
            max_trace_bytes=_int("CODEFLOW_MAX_TRACE_BYTES", base.max_trace_bytes, low=10_000, high=50_000_000),
        )


@dataclass(frozen=True)
class Settings:
    limits: Limits
    sandbox_image: str = SANDBOX_IMAGE_DEFAULT
    docker_binary: str = "docker"
    # Browser origins allowed to call this API. The Vite dev server by default.
    cors_origins: tuple[str, ...] = ("http://localhost:5173", "http://127.0.0.1:5173")

    @classmethod
    def from_env(cls) -> "Settings":
        origins = os.environ.get("CODEFLOW_CORS_ORIGINS")
        return cls(
            limits=Limits.from_env(),
            sandbox_image=os.environ.get("CODEFLOW_SANDBOX_IMAGE", SANDBOX_IMAGE_DEFAULT),
            docker_binary=os.environ.get("CODEFLOW_DOCKER_BINARY", "docker"),
            cors_origins=tuple(o.strip() for o in origins.split(",") if o.strip())
            if origins
            else cls.cors_origins,
        )
