"""Execution limits and runtime settings.

Every limit is readable from the environment with a CODEFLOW_ prefix so that a
deployment can tighten them without editing code. Defaults are deliberately
conservative: this service runs code written by strangers.
"""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass, replace
from pathlib import Path

from dotenv import dotenv_values

# Tag 2: the image carries the recorder, and Stage 6.0 changed the recorder
# (class instances). A new tag makes an image built from older code show up as
# missing, with the build command, instead of being used quietly.
SANDBOX_IMAGE_DEFAULT = "codeflow-sandbox:2"

# One image per language, each built from its own backend/Dockerfile.sandbox-*.
LANGUAGE_IMAGES: dict[str, str] = {
    "python": SANDBOX_IMAGE_DEFAULT,
    "javascript": "codeflow-sandbox-javascript:1",
    "java": "codeflow-sandbox-java:1",
    # C and C++ tags were raised when gdb was held to one thread: older images
    # C and C++ tags are raised whenever their tracer changes what it records, so
    # that an image built from older code is reported as missing instead of used.
    "c": "codeflow-sandbox-c:3",
    "cpp": "codeflow-sandbox-cpp:4",
}

# Where a language needs more than the defaults. These run a compiler or a
# second runtime beside the program (Node's inspector, the JVM's debugger, gdb),
# which needs more memory and time than CPython alone. The values were measured
# outside Docker (docs/architecture.md, "Language execution"); the live Docker
# tests check them inside the container. Python has no entry, so its limits are
# exactly the defaults, as before.
LANGUAGE_LIMIT_OVERRIDES: dict[str, dict[str, int]] = {
    "javascript": {"memory_mb": 512, "cpu_seconds": 10, "wall_clock_seconds": 20},
    "java": {"memory_mb": 512, "cpu_seconds": 10, "wall_clock_seconds": 20},
    "c": {"memory_mb": 512, "cpu_seconds": 10, "wall_clock_seconds": 20},
    "cpp": {"memory_mb": 512, "cpu_seconds": 10, "wall_clock_seconds": 20},
}

# The Dockerfile that builds each language's image, for the messages that say
# how to build a missing one.
LANGUAGE_DOCKERFILES: dict[str, str] = {
    "python": "backend/Dockerfile.sandbox",
    "javascript": "backend/Dockerfile.sandbox-javascript",
    "java": "backend/Dockerfile.sandbox-java",
    "c": "backend/Dockerfile.sandbox-c",
    "cpp": "backend/Dockerfile.sandbox-cpp",
}

# C and C++ programs are native executables, so they alone get a small
# executable scratch area to put it in. /tmp stays noexec for every language,
# these two included.
EXECUTABLE_SCRATCH: dict[str, str] = {
    "c": "/scratch:rw,exec,nosuid,nodev,size=16m",
    "cpp": "/scratch:rw,exec,nosuid,nodev,size=16m",
}


ENV_FILE = Path(__file__).resolve().parents[1] / ".env"


def ai_environment() -> dict[str, str]:
    """The environment for the AI settings: backend/.env, under what is really set.

    The file's values are returned, not put into os.environ, so that the key is
    not handed on to the processes this backend starts (docker). A file that
    cannot be read counts as empty: the rest of CodeFlow does not need it.
    CODEFLOW_ENV_FILE names another file; the tests use it to stay away from a
    real key.
    """
    path = Path(os.environ.get("CODEFLOW_ENV_FILE") or ENV_FILE)
    values: dict[str, str | None] = {}
    if path.is_file():
        try:
            # utf-8-sig: Windows editors may put a mark in front of the first name.
            values = dotenv_values(path, encoding="utf-8-sig")
        except (OSError, UnicodeError):
            logging.getLogger("codeflow.ai").warning(
                "%s could not be read. Save it as UTF-8 text.", path)
    # A variable that is set but blank does not hide the file's value.
    return {**{k: v for k, v in values.items() if v}, **{k: v for k, v in os.environ.items() if v.strip()}}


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


# Browser origins allowed by default: the frontend's local development servers
# only. Vite serves on 5173 and, when that port is taken, quietly moves on to
# 5174, 5175 and so on; `vite preview` uses 4173. A browser may name the same
# machine as localhost, 127.0.0.1 or [::1]. Each origin is listed exactly: no
# wildcard and no pattern, so no other site can call the API from a browser.
DEV_HOSTS = ("localhost", "127.0.0.1", "[::1]")
DEV_PORTS = (5173, 5174, 5175, 5176, 5177, 5178, 5179, 4173)
DEV_ORIGINS: tuple[str, ...] = tuple(f"http://{host}:{port}" for host in DEV_HOSTS for port in DEV_PORTS)


def parse_origins(raw: str) -> tuple[str, ...]:
    """CODEFLOW_CORS_ORIGINS as exact origins.

    A trailing slash is removed, because a browser's Origin header never has one
    and "http://localhost:5173/" would silently match nothing. A wildcard is
    refused rather than honoured: setting it would let every website call this
    API from its visitors' browsers.
    """
    origins: list[str] = []
    for item in raw.split(","):
        origin = item.strip().rstrip("/")
        if not origin or "*" in origin:
            continue
        if origin not in origins:
            origins.append(origin)
    return tuple(origins)


@dataclass(frozen=True)
class Settings:
    limits: Limits
    sandbox_image: str = SANDBOX_IMAGE_DEFAULT
    docker_binary: str = "docker"
    # Browser origins allowed to call this API. The local Vite servers by default;
    # a deployment names its own exact origins with CODEFLOW_CORS_ORIGINS, which
    # replaces this list entirely.
    cors_origins: tuple[str, ...] = DEV_ORIGINS

    def limits_for(self, language: str) -> Limits:
        """The limits for one language: the defaults, plus that language's needs."""
        overrides = LANGUAGE_LIMIT_OVERRIDES.get(language)
        return replace(self.limits, **overrides) if overrides else self.limits

    def build_command(self, language: str) -> str:
        """The command that builds one language's sandbox image, from the project root."""
        return f"docker build -f {LANGUAGE_DOCKERFILES[language]} -t {self.image_for(language)} ."

    def image_for(self, language: str) -> str:
        """The sandbox image for one language. Python's can still be set by environment."""
        if language == "python":
            return self.sandbox_image
        return LANGUAGE_IMAGES[language]

    @classmethod
    def from_env(cls) -> "Settings":
        origins = os.environ.get("CODEFLOW_CORS_ORIGINS")
        return cls(
            limits=Limits.from_env(),
            sandbox_image=os.environ.get("CODEFLOW_SANDBOX_IMAGE", SANDBOX_IMAGE_DEFAULT),
            docker_binary=os.environ.get("CODEFLOW_DOCKER_BINARY", "docker"),
            # Unset or blank keeps the local defaults, as before.
            cors_origins=parse_origins(origins) if origins and origins.strip() else cls.cors_origins,
        )
