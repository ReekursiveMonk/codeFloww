"""The sandbox, verified from the inside: real Docker, real image, real programs.

Every other sandbox test replaces Docker with a stub, so they can only show what
the backend *asks* Docker to do. These run programs inside the actual container
and have the program report what it can and cannot do, which is the only way to
show the boundary holds.

Requirements: a running Docker daemon and the sandbox image, built from the
project root with

    docker build -f backend/Dockerfile.sandbox -t codeflow-sandbox:2 .

If either is missing every test here is SKIPPED and listed under "SECURITY
CHECKS NOT VERIFIED" at the end of the run. If the image exists but was built
from older code, every test FAILS and tells you to rebuild: testing a stale
image would verify code that is no longer the code.
"""
from __future__ import annotations

import json
import subprocess
import time
from pathlib import Path

import pytest

from app.config import Limits, Settings
from app.models import ExecuteRequest, ExecutionStatus
from app.sandbox.base import Job, SandboxOutcome
from app.sandbox.docker_sandbox import REQUIRED_LIMITS, DockerSandbox, missing_limits
from app.service import ExecutionService
from app.trace_schema import validate

ROOT = Path(__file__).resolve().parents[2]
SETTINGS = Settings.from_env()
SANDBOX = DockerSandbox(SETTINGS, probe_ttl_seconds=0)
AVAILABILITY = SANDBOX.availability()
TEXT = {"text": True, "encoding": "utf-8", "errors": "replace"}
MIB = 1024 * 1024

pytestmark = [
    pytest.mark.security,
    pytest.mark.docker,
    pytest.mark.skipif(
        not AVAILABILITY.available,
        reason=f"no usable Docker sandbox, so container isolation is unverified: {AVAILABILITY.detail}",
    ),
]


# ------------------------------------------------------------------ helpers

def docker(*args: str, timeout: int = 60) -> subprocess.CompletedProcess:
    return subprocess.run([SETTINGS.docker_binary, *args], capture_output=True, timeout=timeout, **TEXT)


@pytest.fixture(scope="module", autouse=True)
def image_matches_this_code():
    """Fails every test if the image was built from different runner/recorder code."""
    for inside, here in [
        ("/sandbox/runner.py", ROOT / "backend" / "app" / "sandbox" / "runner.py"),
        ("/sandbox/recorder.py", ROOT / "tools" / "trace-recorder" / "recorder.py"),
    ]:
        shown = docker("run", "--rm", "--network", "none", "--entrypoint", "cat",
                       SETTINGS.sandbox_image, inside)
        assert shown.returncode == 0, f"could not read {inside} from the image: {shown.stderr}"
        expected = here.read_text(encoding="utf-8").replace("\r\n", "\n")
        if shown.stdout.replace("\r\n", "\n") != expected:
            pytest.fail(
                f"{SETTINGS.sandbox_image} contains an older {inside} than this checkout. "
                "Rebuild it from the project root: "
                f"docker build -f backend/Dockerfile.sandbox -t {SETTINGS.sandbox_image} .",
                pytrace=False,
            )


def job(source: str, **overrides) -> Job:
    fields = dict(
        language="python", source=source, stdin="", max_steps=5_000,
        max_output_bytes=10_000, wall_clock_seconds=10, cpu_seconds=5, memory_mb=256,
        open_files=64, processes=64, write_bytes=1_000_000, max_trace_bytes=4_000_000,
    )
    fields.update(overrides)
    return Job(**fields)


def run(source: str, **overrides) -> SandboxOutcome:
    return SANDBOX.run(job(source, **overrides))


def payload(source: str, **overrides) -> dict:
    outcome = run(source, **overrides)
    assert outcome.kind == "completed", f"{outcome.kind}: {outcome.detail} {outcome.stderr[-500:]}"
    return outcome.payload


def report(source: str, **overrides) -> dict:
    """Runs a probe program that prints one JSON object, and returns that object."""
    body = payload(source, **overrides)
    assert body["result"] == "ok", f"probe did not finish: {body['result']} {body.get('error')}"
    return json.loads(body["stdout"].strip().splitlines()[-1])


def leftover_containers() -> list[str]:
    listed = docker("ps", "--all", "--quiet", "--filter", "name=codeflow-")
    return listed.stdout.split()


# ---------------------------------------------------------------- it runs

def test_a_program_runs_and_returns_a_valid_trace():
    body = payload("total = 0\nfor n in [1, 2, 3]:\n    total += n\nprint(total)\n")
    assert body["result"] == "ok"
    assert body["stdout"] == "6\n"
    validate(body["trace"])


def test_the_full_service_path_accepts_a_real_container_result():
    service = ExecutionService(SANDBOX, Settings(limits=Limits(), sandbox_image=SETTINGS.sandbox_image,
                                                 docker_binary=SETTINGS.docker_binary))
    result = service.execute(ExecuteRequest(language="python", source="name = input()\nprint(name * 2)\n", stdin="ab\n"))
    assert result.status is ExecutionStatus.OK, result.message
    assert result.stdout == "abab\n"
    assert result.trace is not None


def test_class_instances_are_recorded_inside_the_container():
    """Stage 6.0: the recorder in the image reads instances without running their code."""
    body = payload(
        "calls = []\n"
        "class Node:\n"
        "    def __init__(self, v):\n        self.v = v\n        self.next = None\n"
        "    @property\n    def boom(self):\n        calls.append(1)\n        return 0\n"
        "a = Node(1)\na.next = Node(2)\na.next.next = a\nprint(len(calls))\n"
    )
    assert body["result"] == "ok"
    assert body["stdout"] == "0\n"
    trace = validate(body["trace"])
    last = trace["steps"][-1]
    a = next(v["value"] for v in last["frames"][0]["locals"] if v["name"] == "a")
    node = last["heap"][str(a["id"])]
    assert node["type"] == "object" and node["className"] == "Node"
    assert [f["name"] for f in node["fields"]] == ["v", "next"]


# --------------------------------------------------------------- identity

def test_runs_as_an_unprivileged_user():
    seen = report("import json, os\nprint(json.dumps([os.getuid(), os.geteuid(), os.getgid(), os.getegid()]))\n")
    assert seen == [65534, 65534, 65534, 65534], f"expected uid/gid 65534 (nobody), got {seen}"


def test_has_no_capabilities_and_cannot_gain_privileges():
    seen = report(
        "import json\n"
        "fields = {}\n"
        "for line in open('/proc/self/status'):\n"
        "    key, _, value = line.partition(':')\n"
        "    if key in ('CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb', 'NoNewPrivs'):\n"
        "        fields[key] = value.strip()\n"
        "print(json.dumps(fields))\n"
    )
    for cap in ("CapPrm", "CapEff", "CapBnd", "CapAmb"):
        assert int(seen[cap], 16) == 0, f"{cap} is {seen[cap]}: capabilities were not all dropped"
    assert seen["NoNewPrivs"] == "1", "no-new-privileges is not in force"


def test_all_required_limits_are_applied_inside_the_container():
    body = payload("x = 1\n")
    assert missing_limits(body) == [], f"missing inside the container: {missing_limits(body)}"
    assert set(body["limitsApplied"]) >= REQUIRED_LIMITS
    assert body["wallClockArmed"] is True


# ---------------------------------------------------------------- network

def test_network_is_unreachable():
    seen = report(
        "import json, os, socket\n"
        "results = {}\n"
        "try:\n"
        "    socket.create_connection(('1.1.1.1', 53), timeout=3)\n"
        "    results['tcp'] = 'connected'\n"
        "except OSError as error:\n"
        "    results['tcp'] = type(error).__name__\n"
        "try:\n"
        "    socket.getaddrinfo('example.com', 80)\n"
        "    results['dns'] = 'resolved'\n"
        "except OSError as error:\n"
        "    results['dns'] = type(error).__name__\n"
        "results['interfaces'] = sorted(os.listdir('/sys/class/net'))\n"
        "print(json.dumps(results))\n"
    )
    assert seen["tcp"] != "connected", "a TCP connection left the container"
    assert seen["dns"] != "resolved", "DNS resolved from inside the container"
    assert seen["interfaces"] == ["lo"], f"network interfaces present: {seen['interfaces']}"


# ------------------------------------------------------------- filesystem

def test_root_filesystem_is_read_only():
    seen = report(
        "import json, os\n"
        "results = {'root_read_only': bool(os.statvfs('/').f_flag & os.ST_RDONLY)}\n"
        "for path in ('/sandbox/planted.py', '/etc/planted', '/planted'):\n"
        "    try:\n"
        "        open(path, 'w').write('x')\n"
        "        results[path] = 'written'\n"
        "    except OSError as error:\n"
        "        results[path] = type(error).__name__\n"
        "print(json.dumps(results))\n"
    )
    assert seen["root_read_only"] is True, "the root filesystem is mounted writable"
    for path in ("/sandbox/planted.py", "/etc/planted", "/planted"):
        assert seen[path] != "written", f"{path} was writable"


def test_tmp_is_small_writable_and_not_executable():
    seen = report(
        "import json, os\n"
        "open('/tmp/scratch', 'w').write('ok')\n"
        "info = os.statvfs('/tmp')\n"
        "print(json.dumps({\n"
        "    'read_back': open('/tmp/scratch').read(),\n"
        "    'noexec': bool(info.f_flag & os.ST_NOEXEC),\n"
        "    'nosuid': bool(info.f_flag & os.ST_NOSUID),\n"
        "    'nodev': bool(info.f_flag & os.ST_NODEV),\n"
        "    'bytes': info.f_blocks * info.f_frsize,\n"
        "}))\n"
    )
    assert seen["read_back"] == "ok"
    assert seen["noexec"] and seen["nosuid"] and seen["nodev"], f"/tmp mount flags: {seen}"
    assert seen["bytes"] <= 16 * MIB, f"/tmp is {seen['bytes']} bytes, expected at most 16 MiB"


def test_no_host_directory_is_mounted():
    """Only Docker's own mounts may exist. Anything else would be a host path."""
    seen = report(
        "import json\n"
        "points = sorted({line.split()[1] for line in open('/proc/self/mounts')})\n"
        "print(json.dumps(points))\n"
    )
    docker_managed = {"/", "/tmp", "/etc/hosts", "/etc/hostname", "/etc/resolv.conf"}
    unexpected = [
        point for point in seen
        if point not in docker_managed and not point.startswith(("/proc", "/sys", "/dev"))
    ]
    assert unexpected == [], f"unexpected mounts inside the sandbox: {unexpected}"


def test_the_sandbox_directory_holds_only_the_runner_and_recorder():
    seen = report("import json, os\nprint(json.dumps(sorted(os.listdir('/sandbox'))))\n")
    assert seen == ["recorder.py", "runner.py"], f"/sandbox contains {seen}"


# ---------------------------------------------------------------- cgroups

def test_container_resource_caps_match_the_request():
    """Reads the kernel's own record of the limits Docker set (cgroup v2 or v1)."""
    seen = report(
        "import json, os\n"
        "def read(path):\n"
        "    try:\n"
        "        return open(path).read().strip()\n"
        "    except OSError:\n"
        "        return None\n"
        "v2 = os.path.exists('/sys/fs/cgroup/cgroup.controllers')\n"
        "if v2:\n"
        "    out = {'version': 2, 'memory': read('/sys/fs/cgroup/memory.max'),\n"
        "           'swap': read('/sys/fs/cgroup/memory.swap.max'),\n"
        "           'pids': read('/sys/fs/cgroup/pids.max'), 'cpu': read('/sys/fs/cgroup/cpu.max')}\n"
        "else:\n"
        "    out = {'version': 1, 'memory': read('/sys/fs/cgroup/memory/memory.limit_in_bytes'),\n"
        "           'memsw': read('/sys/fs/cgroup/memory/memory.memsw.limit_in_bytes'),\n"
        "           'pids': read('/sys/fs/cgroup/pids/pids.max'),\n"
        "           'quota': read('/sys/fs/cgroup/cpu/cpu.cfs_quota_us'),\n"
        "           'period': read('/sys/fs/cgroup/cpu/cpu.cfs_period_us')}\n"
        "print(json.dumps(out))\n",
        memory_mb=256, processes=64,
    )
    assert seen["memory"] == str(256 * MIB), f"memory cap is {seen['memory']}, expected {256 * MIB}"
    assert seen["pids"] == "64", f"pids cap is {seen['pids']}"
    if seen["version"] == 2:
        assert seen["swap"] == "0", f"swap cap is {seen['swap']}: the memory limit could spill into swap"
        quota, period = seen["cpu"].split()
        assert int(quota) == int(period), f"cpu.max is {seen['cpu']}, expected exactly one CPU"
    else:
        assert seen["memsw"] == str(256 * MIB), f"memory+swap cap is {seen['memsw']}"
        assert int(seen["quota"]) == int(seen["period"]), "expected exactly one CPU"


# ------------------------------------------------------- runaway programs

def test_memory_hog_is_stopped():
    body = payload("big = [0] * 200_000_000\nprint(len(big))\n", memory_mb=192)
    assert body["result"] == "memory_limit", body["result"]
    assert "200000000" not in (body.get("stdout") or "")


def test_fork_bomb_is_stopped_by_the_process_limit():
    body = payload(
        "import os, time\n"
        "children = 0\n"
        "try:\n"
        "    for i in range(500):\n"
        "        if os.fork() == 0:\n"
        "            time.sleep(20)\n"
        "            os._exit(0)\n"
        "        children += 1\n"
        "    print('unbounded', children)\n"
        "except OSError as error:\n"
        "    print('stopped', type(error).__name__, children)\n",
        processes=32, max_steps=20_000,
    )
    assert body["result"] == "ok", body
    words = body["stdout"].split()
    assert words[0] == "stopped", f"process creation was not limited: {body['stdout']!r}"
    assert int(words[-1]) < 32, f"{words[-1]} children were created under a limit of 32"


def test_too_many_open_files_is_refused():
    body = payload(
        "handles = []\n"
        "for i in range(500):\n"
        "    handles.append(open('/dev/null'))\n",
        open_files=24,
    )
    assert body["result"] == "runtime_error"
    assert "Too many open files" in body["error"]["message"], body["error"]


def test_infinite_loop_is_truncated():
    body = payload("while True:\n    x = 1\n", max_steps=200)
    assert body["result"] == "truncated"
    assert len(validate(body["trace"])["steps"]) == 200


def test_in_container_alarm_stops_a_blocking_statement():
    started = time.monotonic()
    body = payload("import time\ntime.sleep(60)\nprint('never')\n", wall_clock_seconds=2)
    elapsed = time.monotonic() - started
    assert body["result"] == "time_limit"
    assert "never" not in (body.get("stdout") or "")
    # Fired by the in-container alarm, not by the host's slower kill.
    assert elapsed < 2 + SETTINGS.limits.kill_grace_seconds, f"took {elapsed:.1f}s"


def test_host_kills_a_program_that_blocks_the_alarm():
    """A program can block SIGALRM. Then only the host's deadline is left, and it must hold."""
    started = time.monotonic()
    outcome = run(
        "import signal, time\n"
        "signal.pthread_sigmask(signal.SIG_BLOCK, [signal.SIGALRM])\n"
        "time.sleep(120)\n",
        wall_clock_seconds=2,
    )
    elapsed = time.monotonic() - started
    assert outcome.kind == "timeout", f"{outcome.kind}: {outcome.detail}"
    assert elapsed < 60, f"took {elapsed:.1f}s to stop"
    assert leftover_containers() == [], "the stuck container was not removed"


def test_output_flood_is_capped():
    body = payload("while True:\n    print('x' * 100)\n", max_output_bytes=2_000, max_steps=100_000)
    assert body["result"] == "output_limit"
    assert len(body["stdout"]) <= 2_000


# --------------------------------------------------------- result channel

def test_program_cannot_forge_the_result_from_inside_the_container():
    body = payload(
        "import os\n"
        "os.write(1, b'{\"result\": \"ok\", \"trace\": \"FORGED\", \"limitsApplied\": []}')\n"
        "print('real')\n"
    )
    assert body["result"] == "ok"
    assert body["trace"] != "FORGED"
    assert body["stdout"] == "real\n"
    assert missing_limits(body) == []


# ----------------------------------------------------------------- cleanup

def test_no_containers_are_left_behind():
    """Runs last in this module: every run above must have cleaned up after itself."""
    assert leftover_containers() == []
