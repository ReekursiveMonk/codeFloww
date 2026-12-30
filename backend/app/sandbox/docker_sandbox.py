"""Runs submitted code in a one-shot Docker container.

Every execution gets a fresh container with no network, a read-only filesystem,
no capabilities, a non-root user and hard memory, CPU, process and file limits.
The container is the security boundary. The limits inside runner.py keep traces
small; they are not what stops hostile code.

If Docker is not reachable this class reports itself unavailable and runs
nothing. There is deliberately no second, weaker execution path: a fallback that
ran user code in this process would be the whole vulnerability.
"""
from __future__ import annotations

import json
import subprocess
import time
import uuid
from typing import Callable

from ..config import EXECUTABLE_SCRATCH, Settings
from .base import Availability, Job, SandboxOutcome

# Exit code Docker reports when the container was killed with SIGKILL, which is
# what the kernel's out-of-memory killer uses.
_SIGKILL_EXIT = 137

# Limits the runner must report as applied inside the container. A result from a
# run that lacked any of them is refused rather than shown: the runner reporting
# a failed limit is only useful if something acts on the report.
#
# RLIMIT_NPROC ("processes") is deliberately not on this list. Docker's
# --pids-limit is the control that bounds process creation; the rlimit is a
# second layer that some kernels refuse for non-root users.
REQUIRED_LIMITS = frozenset({"cpu", "memory", "open_files", "write_bytes", "core_dumps"})

# Docker and Python both write UTF-8. Without this, Windows decodes their output
# with the ANSI code page and a non-ASCII byte becomes an exception.
_TEXT = {"text": True, "encoding": "utf-8", "errors": "replace"}


def missing_limits(payload: dict) -> list[str]:
    """Required protections the runner did not report as active, sorted."""
    applied = payload.get("limitsApplied")
    applied = set(applied) if isinstance(applied, list) else set()
    missing = sorted(REQUIRED_LIMITS - applied)
    if payload.get("wallClockArmed") is not True:
        missing.append("wall_clock")
    return missing


def _received(output: str | bytes | None) -> str:
    """What a timed-out client had already printed. Text on Windows, bytes elsewhere."""
    return output.decode("utf-8", "replace") if isinstance(output, bytes) else output or ""


def _is_whole_result(stdout: str) -> bool:
    """Whether this is a complete result, not nothing and not the start of one."""
    try:
        return isinstance(json.loads(stdout), dict)
    except json.JSONDecodeError:
        return False


CommandRunner = Callable[..., subprocess.CompletedProcess]


class DockerSandbox:
    def __init__(
        self,
        settings: Settings,
        run_command: CommandRunner | None = None,
        *,
        probe_ttl_seconds: float = 5.0,
    ) -> None:
        self._settings = settings
        self._run = run_command or subprocess.run
        self._probe_ttl = probe_ttl_seconds
        self._cached: dict[str, tuple[float, Availability]] = {}

    # ----------------------------------------------------------- availability

    def availability(self) -> Availability:
        """Whether Docker and the Python sandbox image are both usable."""
        return self.language_availability("python")

    def language_availability(self, language: str) -> Availability:
        """Whether Docker and one language's sandbox image are both usable.

        Cached briefly so that polling /api/health does not start a Docker client
        process per request, while still noticing within seconds when Docker is
        started or stopped, or an image is built.
        """
        now = time.monotonic()
        cached = self._cached.get(language)
        if cached and now - cached[0] < self._probe_ttl:
            return cached[1]
        result = self._probe(language)
        self._cached[language] = (now, result)
        return result

    def _probe(self, language: str = "python") -> Availability:
        image = self._settings.image_for(language)
        try:
            daemon = self._run(
                [self._settings.docker_binary, "version", "--format", "{{.Server.Version}}"],
                capture_output=True, timeout=10, **_TEXT,
            )
        except FileNotFoundError:
            return Availability(False, "docker", "Docker is not installed, or not on PATH.")
        except subprocess.TimeoutExpired:
            return Availability(False, "docker", "Docker did not respond.")
        except OSError as exc:
            return Availability(False, "docker", f"Docker could not be started: {exc}.")

        if daemon.returncode != 0:
            return Availability(
                False, "docker",
                "The Docker daemon is not running. Start Docker Desktop and try again.",
            )

        try:
            has_image = self._run(
                [self._settings.docker_binary, "image", "inspect", image],
                capture_output=True, timeout=20, **_TEXT,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            return Availability(False, "docker", f"Could not check for the sandbox image: {exc}.")

        if has_image.returncode != 0:
            return Availability(
                False, "docker",
                f"The sandbox image {image} has not been built. Run: "
                f"{self._settings.build_command(language)}",
            )

        version = (daemon.stdout or "").strip() or "unknown"
        return Availability(True, "docker", f"Docker {version}, image {image}.")

    # -------------------------------------------------------------- execution

    def _command(self, job: Job, container_name: str) -> list[str]:
        """The full docker run command. Separated out so tests can inspect it."""
        # Only C++ gets an executable scratch area, for its compiled program.
        # It is in memory, as small as /tmp, and nosuid: nothing in it can gain
        # privileges, and nothing written anywhere else can be executed.
        scratch = EXECUTABLE_SCRATCH.get(job.language)
        extra = ["--tmpfs", scratch] if scratch else []
        return [
            self._settings.docker_binary, "run",
            "--rm",
            "--interactive",
            "--name", container_name,
            # No route to anywhere: no exfiltration, no fetching a second stage.
            "--network", "none",
            # The image is immutable; only an explicit small tmpfs is writable.
            "--read-only",
            "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m",
            *extra,
            "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges",
            "--user", "65534:65534",
            "--pids-limit", str(job.processes),
            "--memory", f"{job.memory_mb}m",
            # Equal to --memory so the container cannot escape the cap into swap.
            "--memory-swap", f"{job.memory_mb}m",
            "--cpus", "1.0",
            "--ulimit", f"nofile={job.open_files}:{job.open_files}",
            "--ulimit", f"fsize={job.write_bytes}:{job.write_bytes}",
            "--ulimit", "core=0:0",
            self._settings.image_for(job.language),
        ]

    def run(self, job: Job) -> SandboxOutcome:
        availability = self.language_availability(job.language)
        if not availability.available:
            return SandboxOutcome(kind="unavailable", detail=availability.detail)

        name = f"codeflow-{uuid.uuid4().hex[:16]}"
        deadline = job.wall_clock_seconds + self._settings.limits.kill_grace_seconds
        started = time.monotonic()

        try:
            finished = self._run(
                self._command(job, name),
                input=json.dumps(job.to_payload()),
                capture_output=True,
                timeout=deadline,
                **_TEXT,
            )
        except subprocess.TimeoutExpired as exc:
            # The docker client gave up; the container may still be alive.
            self._force_remove(name)
            received = _received(exc.stdout)
            if not _is_whole_result(received):
                return SandboxOutcome(
                    kind="timeout",
                    duration_ms=int((time.monotonic() - started) * 1000),
                    detail=f"No result within {deadline} seconds.",
                )
            # The runner had already answered, and only the client was late to
            # exit: the computer slept, or Docker was slow to remove the
            # container. The answer goes through every check below, like any other.
            finished = subprocess.CompletedProcess(exc.cmd, None, received, _received(exc.stderr))
        except (OSError, ValueError) as exc:
            self._force_remove(name)
            return SandboxOutcome(kind="sandbox_error", detail=f"{type(exc).__name__}: {exc}")

        duration_ms = int((time.monotonic() - started) * 1000)
        stderr = (finished.stderr or "")[-2000:]
        stdout = finished.stdout or ""

        if finished.returncode == _SIGKILL_EXIT and not stdout.strip():
            return SandboxOutcome(
                kind="completed", payload={"result": "memory_limit"}, stderr=stderr,
                exit_code=finished.returncode, duration_ms=duration_ms, out_of_memory=True,
            )

        try:
            payload = json.loads(stdout)
        except (json.JSONDecodeError, TypeError):
            return SandboxOutcome(
                kind="sandbox_error", stderr=stderr, exit_code=finished.returncode,
                duration_ms=duration_ms,
                detail="The sandbox did not return a result." if finished.returncode == 0
                else f"The sandbox exited with code {finished.returncode}.",
            )

        if not isinstance(payload, dict):
            return SandboxOutcome(
                kind="sandbox_error", stderr=stderr, exit_code=finished.returncode,
                duration_ms=duration_ms, detail="The sandbox returned a result that is not an object.",
            )

        missing = missing_limits(payload)
        if missing:
            return SandboxOutcome(
                kind="sandbox_error", stderr=stderr, exit_code=finished.returncode,
                duration_ms=duration_ms,
                detail=(
                    "The sandbox ran without required limits ("
                    + ", ".join(missing)
                    + "), so its result was discarded. Rebuild the sandbox image: "
                    + self._settings.build_command(job.language)
                ),
            )

        return SandboxOutcome(
            kind="completed", payload=payload, stderr=stderr,
            exit_code=finished.returncode, duration_ms=duration_ms,
        )

    def _force_remove(self, name: str) -> None:
        """Best-effort cleanup. A container left running would hold its memory."""
        try:
            self._run(
                [self._settings.docker_binary, "rm", "--force", name],
                capture_output=True, timeout=15, **_TEXT,
            )
        except (OSError, subprocess.TimeoutExpired, ValueError):
            pass
