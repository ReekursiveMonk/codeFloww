"""Stage B: the Docker sandbox, with the docker client replaced by a fake.

This verifies the decisions the class makes — when it refuses to run, what
hardening flags it passes, how it cleans up. It does NOT prove the container
isolates anything; only a real Docker daemon can show that.
"""
from __future__ import annotations

import json
import subprocess
import sys
from dataclasses import replace

import pytest

from app.config import Limits, Settings
from app.sandbox.base import Job
from app.sandbox.docker_sandbox import REQUIRED_LIMITS, DockerSandbox, missing_limits

JOB = Job(
    language="python", source="x = 1\n", stdin="", max_steps=1000,
    max_output_bytes=10_000, wall_clock_seconds=10, cpu_seconds=5, memory_mb=256,
    open_files=64, processes=64, write_bytes=1_000_000, max_trace_bytes=4_000_000,
)


class FakeDocker:
    """Stands in for subprocess.run, recording every command it is given."""

    def __init__(self, *, server="27.0.1", image_present=True, result=None,
                 missing_binary=False, run_raises=None):
        self.calls: list[list[str]] = []
        self.server = server
        self.image_present = image_present
        self.result = result
        self.missing_binary = missing_binary
        self.run_raises = run_raises

    def __call__(self, command, **kwargs):
        self.calls.append(list(command))
        if self.missing_binary:
            raise FileNotFoundError("docker")
        verb = command[1]
        if verb == "version":
            code = 0 if self.server else 1
            return subprocess.CompletedProcess(command, code, self.server or "", "")
        if verb == "image":
            return subprocess.CompletedProcess(command, 0 if self.image_present else 1, "", "")
        if verb == "rm":
            return subprocess.CompletedProcess(command, 0, "", "")
        if verb == "run":
            if self.run_raises:
                raise self.run_raises
            return self.result
        raise AssertionError(f"unexpected docker command {command}")

    def commands(self, verb: str) -> list[list[str]]:
        return [c for c in self.calls if len(c) > 1 and c[1] == verb]


def sandbox(fake: FakeDocker) -> DockerSandbox:
    return DockerSandbox(Settings(limits=Limits()), run_command=fake, probe_ttl_seconds=0)


GUARDED = {"limitsApplied": sorted(REQUIRED_LIMITS), "wallClockArmed": True}


def ok_run(payload: dict, *, guarded: bool = True) -> subprocess.CompletedProcess:
    """A container result. Guarded unless a test says otherwise, as a real one is."""
    body = {**GUARDED, **payload} if guarded else payload
    return subprocess.CompletedProcess([], 0, json.dumps(body), "")


# --------------------------------------------------------- availability

def test_missing_docker_binary_is_reported_clearly():
    result = sandbox(FakeDocker(missing_binary=True)).availability()
    assert not result.available
    assert "not installed" in result.detail


def test_stopped_daemon_is_reported_clearly():
    result = sandbox(FakeDocker(server="")).availability()
    assert not result.available
    assert "Docker Desktop" in result.detail


def test_missing_image_tells_you_how_to_build_it():
    result = sandbox(FakeDocker(image_present=False)).availability()
    assert not result.available
    assert "docker build -f backend/Dockerfile.sandbox" in result.detail


def test_working_docker_is_available():
    result = sandbox(FakeDocker()).availability()
    assert result.available and "27.0.1" in result.detail


def test_availability_is_cached_briefly():
    fake = FakeDocker()
    box = DockerSandbox(Settings(limits=Limits()), run_command=fake, probe_ttl_seconds=60)
    box.availability()
    box.availability()
    assert len(fake.commands("version")) == 1


# ----------------------------------------------------------- refusal

def test_nothing_runs_when_docker_is_unavailable():
    fake = FakeDocker(missing_binary=True)
    outcome = sandbox(fake).run(JOB)
    assert outcome.kind == "unavailable"
    assert fake.commands("run") == [], "no container may be started"


# ------------------------------------------------------ hardening flags

def test_container_is_locked_down():
    fake = FakeDocker(result=ok_run({"result": "ok"}))
    sandbox(fake).run(JOB)
    command = fake.commands("run")[0]
    joined = " ".join(command)

    for flag in ["--network none", "--read-only", "--cap-drop ALL",
                 "--security-opt no-new-privileges", "--user 65534:65534",
                 "--memory 256m", "--memory-swap 256m", "--pids-limit 64",
                 "--cpus 1.0", "--rm"]:
        assert flag in joined, f"missing {flag}"
    assert "--ulimit nofile=64:64" in joined
    assert "/tmp:rw,noexec,nosuid,nodev,size=16m" in joined
    assert command[-1] == "codeflow-sandbox:2", "the image must be the final argument"
    assert "--privileged" not in joined
    assert "-v" not in command and "--volume" not in command, "no host path may be mounted"


def test_limits_from_the_job_reach_the_container():
    fake = FakeDocker(result=ok_run({"result": "ok"}))
    job = Job(**{**JOB.__dict__, "memory_mb": 99, "processes": 7, "open_files": 11})
    sandbox(fake).run(job)
    joined = " ".join(fake.commands("run")[0])
    assert "--memory 99m" in joined and "--pids-limit 7" in joined
    assert "--ulimit nofile=11:11" in joined


def test_each_run_gets_its_own_container_name():
    fake = FakeDocker(result=ok_run({"result": "ok"}))
    box = sandbox(fake)
    box.run(JOB)
    box.run(JOB)
    names = [c[c.index("--name") + 1] for c in fake.commands("run")]
    assert names[0] != names[1]


# -------------------------------------------------------------- outcomes

def test_a_result_is_passed_through():
    fake = FakeDocker(result=ok_run({"result": "ok", "trace": {"x": 1}}))
    outcome = sandbox(fake).run(JOB)
    assert outcome.kind == "completed"
    assert outcome.payload["trace"] == {"x": 1}


def test_timeout_force_removes_the_container():
    fake = FakeDocker(run_raises=subprocess.TimeoutExpired("docker", 15))
    outcome = sandbox(fake).run(JOB)
    assert outcome.kind == "timeout"
    removals = fake.commands("rm")
    assert removals and "--force" in removals[0], "a stuck container must be removed"


def lingering_docker(printed: str):
    """subprocess.run itself, with a client that prints `printed` and then never exits.

    What the host sees when the PC goes to sleep, or Docker is slow to clean up,
    after the program has finished: the answer has arrived, the client has not
    returned. A real process, because what a timeout keeps of the output is
    Python's behaviour and differs between Windows and Linux.
    """
    removed: list[list[str]] = []

    def run(command, **kwargs):
        if command[1] != "run":
            if command[1] == "rm":
                removed.append(command)
            return subprocess.CompletedProcess(command, 0, "27.0.1", "")
        script = "import sys, time; sys.stdout.write(sys.argv[1]); sys.stdout.flush(); time.sleep(60)"
        return subprocess.run([sys.executable, "-I", "-c", script, printed], **kwargs)

    run.removed = removed
    return run


def run_lingering(printed: str):
    fake = lingering_docker(printed)
    box = DockerSandbox(Settings(limits=Limits(kill_grace_seconds=2)), run_command=fake, probe_ttl_seconds=0)
    outcome = box.run(replace(JOB, wall_clock_seconds=1))
    assert fake.removed and "--force" in fake.removed[0], "the container must be removed either way"
    return outcome


def test_a_result_that_arrived_before_the_deadline_is_not_thrown_away():
    body = {**GUARDED, "result": "truncated", "trace": {"x": 1}}
    outcome = run_lingering(json.dumps(body))
    assert outcome.kind == "completed", outcome.detail
    assert outcome.payload == body


@pytest.mark.parametrize("printed", ["", '{"result": "ok", "trace": {"st', "[1, 2]", "null"])
def test_anything_less_than_a_whole_result_at_the_deadline_is_still_a_timeout(printed):
    outcome = run_lingering(printed)
    assert outcome.kind == "timeout"
    assert outcome.payload is None


def test_a_result_kept_at_the_deadline_must_still_report_its_limits():
    outcome = run_lingering(json.dumps({"result": "ok", "trace": {"x": 1}, "limitsApplied": ["cpu"]}))
    assert outcome.kind == "sandbox_error"
    assert outcome.payload is None


def test_sigkill_without_output_is_treated_as_out_of_memory():
    fake = FakeDocker(result=subprocess.CompletedProcess([], 137, "", "Killed"))
    outcome = sandbox(fake).run(JOB)
    assert outcome.out_of_memory is True
    assert outcome.payload["result"] == "memory_limit"


def test_unreadable_output_is_a_sandbox_error_not_a_result():
    fake = FakeDocker(result=subprocess.CompletedProcess([], 0, "not json at all", "noise"))
    outcome = sandbox(fake).run(JOB)
    assert outcome.kind == "sandbox_error"
    assert outcome.payload is None


def test_nonzero_exit_with_no_result_is_a_sandbox_error():
    fake = FakeDocker(result=subprocess.CompletedProcess([], 125, "", "no such image"))
    outcome = sandbox(fake).run(JOB)
    assert outcome.kind == "sandbox_error"
    assert "125" in outcome.detail


def test_the_job_is_sent_on_stdin_not_as_an_argument():
    captured = {}

    def fake(command, **kwargs):
        if command[1] == "run":
            captured.update(kwargs)
            return ok_run({"result": "ok"})
        return subprocess.CompletedProcess(command, 0, "27.0.1", "")

    DockerSandbox(Settings(limits=Limits()), run_command=fake, probe_ttl_seconds=0).run(JOB)
    sent = json.loads(captured["input"])
    assert sent["source"] == JOB.source
    assert captured["timeout"] == JOB.wall_clock_seconds + Limits().kill_grace_seconds


# -------------------------------------------------- required-limit enforcement

def test_a_run_without_its_required_limits_is_discarded():
    """The runner reporting a failed limit is only useful if something acts on it."""
    fake = FakeDocker(result=ok_run(
        {"result": "ok", "trace": {"x": 1}, "limitsApplied": ["cpu"], "wallClockArmed": True},
        guarded=False,
    ))
    outcome = sandbox(fake).run(JOB)
    assert outcome.kind == "sandbox_error"
    assert outcome.payload is None, "the unguarded result must not be passed on"
    for name in ("memory", "open_files", "write_bytes", "core_dumps"):
        assert name in outcome.detail
    assert "Rebuild the sandbox image" in outcome.detail


def test_a_run_without_its_wall_clock_is_discarded():
    fake = FakeDocker(result=ok_run(
        {"result": "ok", "limitsApplied": sorted(REQUIRED_LIMITS), "wallClockArmed": False},
        guarded=False,
    ))
    outcome = sandbox(fake).run(JOB)
    assert outcome.kind == "sandbox_error" and "wall_clock" in outcome.detail


def test_a_result_that_does_not_report_its_limits_is_discarded():
    """An old image, or anything else that omits the report, is treated as unguarded."""
    fake = FakeDocker(result=ok_run({"result": "ok"}, guarded=False))
    assert sandbox(fake).run(JOB).kind == "sandbox_error"


def test_failures_must_report_limits_too():
    """A syntax error from an unguarded run is still an unguarded run."""
    fake = FakeDocker(result=ok_run({"result": "syntax_error", "limitsApplied": []}, guarded=False))
    assert sandbox(fake).run(JOB).kind == "sandbox_error"


def test_extra_optional_limits_do_not_matter():
    payload = {"limitsApplied": sorted(REQUIRED_LIMITS | {"processes"}), "wallClockArmed": True}
    assert missing_limits(payload) == []


def test_missing_limits_ignores_malformed_reports():
    assert "cpu" in missing_limits({"limitsApplied": "cpu memory", "wallClockArmed": True})
    assert "wall_clock" in missing_limits({"limitsApplied": sorted(REQUIRED_LIMITS), "wallClockArmed": "yes"})


def test_non_object_result_is_a_sandbox_error():
    fake = FakeDocker(result=subprocess.CompletedProcess([], 0, json.dumps([1, 2, 3]), ""))
    assert sandbox(fake).run(JOB).kind == "sandbox_error"


def test_docker_output_is_decoded_as_utf8():
    """Windows would otherwise decode with the ANSI code page."""
    captured = {}

    def fake(command, **kwargs):
        captured[command[1]] = kwargs
        if command[1] == "run":
            return ok_run({"result": "ok"})
        return subprocess.CompletedProcess(command, 0, "27.0.1", "")

    DockerSandbox(Settings(limits=Limits()), run_command=fake, probe_ttl_seconds=0).run(JOB)
    for verb, kwargs in captured.items():
        assert kwargs.get("encoding") == "utf-8", f"docker {verb} is not decoded as UTF-8"


# ------------------------------------------------------- other languages

def _command_for(language: str) -> list[str]:
    fake = FakeDocker(result=ok_run({"result": "ok"}))
    sandbox(fake).run(Job(**{**JOB.__dict__, "language": language}))
    return fake.commands("run")[0]


def test_each_language_runs_in_its_own_image_with_the_same_lockdown():
    images = {}
    for language in ("python", "javascript", "java", "c", "cpp"):
        command = _command_for(language)
        joined = " ".join(command)
        for flag in ["--network none", "--read-only", "--cap-drop ALL",
                     "--security-opt no-new-privileges", "--user 65534:65534", "--rm",
                     "/tmp:rw,noexec,nosuid,nodev,size=16m"]:
            assert flag in joined, f"{language}: missing {flag}"
        assert "--privileged" not in joined and "-v" not in command and "--volume" not in command
        assert "--mount" not in command, f"{language}: no host path may be mounted"
        images[language] = command[-1]
    assert images == {"python": "codeflow-sandbox:2", "javascript": "codeflow-sandbox-javascript:1",
                      "java": "codeflow-sandbox-java:1", "c": "codeflow-sandbox-c:2", "cpp": "codeflow-sandbox-cpp:3"}


def test_only_c_and_cpp_get_an_executable_scratch_area():
    for language in ("python", "javascript", "java"):
        joined = " ".join(_command_for(language))
        assert "exec," not in joined.replace("noexec,", ""), f"{language} must have no executable tmpfs"
        assert "/scratch" not in joined
    for language in ("c", "cpp"):
        native = _command_for(language)
        mounts = [native[i + 1] for i, arg in enumerate(native) if arg == "--tmpfs"]
        assert mounts == ["/tmp:rw,noexec,nosuid,nodev,size=16m", "/scratch:rw,exec,nosuid,nodev,size=16m"]


def test_missing_language_image_names_its_own_dockerfile():
    box = sandbox(FakeDocker(image_present=False))
    result = box.language_availability("java")
    assert not result.available
    assert "docker build -f backend/Dockerfile.sandbox-java -t codeflow-sandbox-java:1 ." in result.detail
    outcome = box.run(Job(**{**JOB.__dict__, "language": "cpp"}))
    assert outcome.kind == "unavailable" and "Dockerfile.sandbox-cpp" in outcome.detail


def test_availability_is_cached_per_language():
    fake = FakeDocker()
    box = DockerSandbox(Settings(limits=Limits()), run_command=fake, probe_ttl_seconds=60)
    box.language_availability("java")
    box.language_availability("java")
    box.language_availability("cpp")
    images = [c[-1] for c in fake.commands("image")]
    assert images == ["codeflow-sandbox-java:1", "codeflow-sandbox-cpp:3"]


def test_a_language_run_without_its_limits_is_discarded_with_its_build_command():
    fake = FakeDocker(result=ok_run({"result": "ok", "limitsApplied": ["cpu"]}, guarded=False))
    outcome = sandbox(fake).run(Job(**{**JOB.__dict__, "language": "javascript"}))
    assert outcome.kind == "sandbox_error"
    assert "Dockerfile.sandbox-javascript" in outcome.detail
