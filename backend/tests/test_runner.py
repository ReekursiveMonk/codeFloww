"""Stage B: the in-sandbox runner, exercised as a real subprocess on THIS host.

In production runner.py only ever runs inside the Linux sandbox container. Here
it runs directly on whatever machine is running the tests, which matters:

* On Linux/macOS the host has rlimits and SIGALRM, so the limit tests below are
  genuinely enforced, not mocked.
* On Windows neither exists. Tests that depend on them are skipped there, are
  marked `security`, and are listed as NOT VERIFIED at the end of the run. The
  same properties are verified inside the real container by
  test_docker_sandbox_live.py, which is where they actually matter.

Nothing here tests container isolation; see test_docker_sandbox_live.py.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from app.sandbox.docker_sandbox import REQUIRED_LIMITS, missing_limits
from app.trace_schema import validate

POSIX = os.name == "posix"

# Skipped, never silently: the `security` marker puts these in the end-of-run
# "not verified" summary written by conftest.py.
needs_posix_limits = [
    pytest.mark.security,
    pytest.mark.skipif(
        not POSIX,
        reason=(
            "this host has no POSIX rlimits/SIGALRM, so the runner cannot enforce this "
            "limit here; verified inside the container by test_docker_sandbox_live.py"
        ),
    ),
]

RUNNER = Path(__file__).resolve().parents[1] / "app" / "sandbox" / "runner.py"

BASE_JOB = {
    "stdin": "", "maxSteps": 1000, "maxOutputBytes": 10_000,
    "wallClockSeconds": 10, "cpuSeconds": 5, "memoryMb": 256,
    "openFiles": 64, "processes": 64, "writeBytes": 1_000_000,
    "maxTraceBytes": 4_000_000,
}


def run_job(source: str, **overrides) -> dict:
    job = {**BASE_JOB, "source": source, **overrides}
    finished = subprocess.run(
        [sys.executable, "-I", "-B", str(RUNNER)],
        input=json.dumps(job), capture_output=True, timeout=90,
        text=True, encoding="utf-8", errors="replace",
    )
    assert finished.returncode == 0, f"runner crashed: {finished.stderr[-800:]}"
    assert finished.stdout, f"no result: {finished.stderr[-800:]}"
    return json.loads(finished.stdout)


# ------------------------------------------------------------ happy paths

def test_simple_program_produces_a_valid_trace():
    out = run_job("a = 2\nb = a + 3\nprint(b)\n")
    assert out["result"] == "ok"
    assert out["stdout"] == "5\n"
    validate(out["trace"])
    assert out["trace"]["status"] == "completed"
    assert out["steps"] == len(out["trace"]["steps"])
    assert "CPython" in out["runtime"]


def test_loops_functions_and_recursion_all_record():
    out = run_job(
        "def f(n):\n"
        "    if n <= 1:\n"
        "        return 1\n"
        "    return n * f(n - 1)\n"
        "total = 0\n"
        "for i in [1, 2, 3]:\n"
        "    total += f(i)\n"
        "print(total)\n"
    )
    assert out["result"] == "ok" and out["stdout"] == "9\n"
    trace = validate(out["trace"])
    assert any(s["event"] == "call" for s in trace["steps"])
    assert any(s["event"] == "return" for s in trace["steps"])
    assert max(len(s["frames"]) for s in trace["steps"]) >= 3  # recursion nested
    assert trace["structure"]["loops"], "the for loop must appear in the structure"


def test_stdin_is_delivered_to_the_program():
    out = run_job("name = input()\nage = int(input())\nprint(name, age + 1)\n", stdin="Ada\n35\n")
    assert out["result"] == "ok"
    assert out["stdout"] == "Ada 36\n"


def test_missing_stdin_raises_in_the_program_not_the_runner():
    out = run_job("x = input()\n")
    assert out["result"] == "runtime_error"
    assert out["error"]["type"] == "EOFError"


# ---------------------------------------------------------------- failures

def test_syntax_error_reports_the_line_and_no_trace():
    out = run_job("x = 1\nif x\n    print(x)\n")
    assert out["result"] == "syntax_error"
    assert out["trace"] is None
    assert out["error"]["line"] == 2
    assert out["error"]["type"] == "SyntaxError"


def test_runtime_error_keeps_the_trace_up_to_the_failure():
    out = run_job("nums = [1, 2]\nprint(nums[5])\n")
    assert out["result"] == "runtime_error"
    assert out["error"]["type"] == "IndexError" and out["error"]["line"] == 2
    trace = validate(out["trace"])
    assert trace["status"] == "error"
    assert trace["steps"][-1]["event"] == "exception"


def test_custom_exception_text_is_never_produced_by_the_program(tmp_path):
    """Reporting an error must not run the program's __str__ or __repr__.

    Each hook writes a marker file when it runs. The exceptions here include one
    derived straight from BaseException, which escapes the recorder and is
    reported by the runner itself.
    """
    marker = tmp_path / "ran"
    hooks = (
        f"MARK = {str(marker)!r}\n"
        "def mark(what):\n"
        "    with open(MARK, 'a') as f:\n        f.write(what + '\\n')\n"
        "class Spy:\n"
        "    def __str__(self):\n        mark('arg str')\n        return 'S'\n"
        "    def __repr__(self):\n        mark('arg repr')\n        return 'R'\n"
    )
    cases = {
        "Exception": ("class Loud(Exception):\n"
                      "    def __str__(self):\n        mark('str')\n        return 'custom'\n"
                      "    def __repr__(self):\n        mark('repr')\n        return 'Loud()'\n"
                      "raise Loud('from args')\n", "runtime_error", "Loud", "from args"),
        "BaseException": ("class Escape(BaseException):\n"
                          "    def __str__(self):\n        mark('str')\n        return 'custom'\n"
                          "    def __repr__(self):\n        mark('repr')\n        return 'Escape()'\n"
                          "raise Escape('gone', Spy())\n", "runner_error", "Escape", "('gone', <Spy>)"),
        "argument": ("raise ValueError(Spy())\n", "runtime_error", "ValueError", "<Spy>"),
    }
    for name, (body, result, kind, message) in cases.items():
        out = run_job(hooks + body, writeBytes=1_000_000)
        assert not marker.exists(), f"{name}: the program's code ran: {marker.read_text()}"
        assert out["result"] == result, name
        assert out["error"]["type"] == kind and out["error"]["message"] == message, (name, out["error"])
        if out.get("trace"):
            validate(out["trace"])


def test_exit_does_not_take_the_runner_down():
    out = run_job("print('before')\nexit()\nprint('after')\n")
    assert out["result"] in {"ok", "runtime_error"}
    assert out["stdout"] == "before\n"


# ------------------------------------------------------------ hard limits

def test_infinite_loop_is_truncated_not_hung():
    out = run_job("while True:\n    x = 1\n", maxSteps=50)
    assert out["result"] == "truncated"
    trace = validate(out["trace"])
    assert trace["status"] == "truncated"
    assert len(trace["steps"]) == 50


def test_loop_that_swallows_exceptions_is_still_stopped():
    out = run_job(
        "while True:\n"
        "    try:\n"
        "        x = 1\n"
        "    except BaseException:\n"
        "        pass\n",
        maxSteps=40,
    )
    assert out["result"] == "truncated", "a bare except must not defeat the step limit"


@pytest.mark.security
@pytest.mark.skipif(not POSIX, reason="SIGALRM does not exist on this host; verified in the container by test_docker_sandbox_live.py")
def test_hard_wall_clock_stops_a_statement_that_never_returns():
    """One blocking statement, so the step limit and soft limit never get a chance.

    The elapsed-time check is what makes this test mean something: without the
    SIGALRM backstop the sleep would run its full 60 seconds and the recorder's
    soft limit would fire afterwards, producing the same result word for the
    wrong reason.
    """
    started = time.monotonic()
    out = run_job("import time\ntime.sleep(60)\nprint('never')\n", wallClockSeconds=2)
    elapsed = time.monotonic() - started
    assert out["result"] == "time_limit"
    assert "never" not in (out["stdout"] or "")
    assert elapsed < 15, f"took {elapsed:.1f}s: the hard backstop did not fire"


def test_slow_loop_stops_at_the_soft_time_limit_and_keeps_its_trace():
    out = run_job(
        "import time\n"
        "for i in range(1000):\n"
        "    time.sleep(0.02)\n",
        maxSteps=100_000, wallClockSeconds=2,
    )
    assert out["result"] == "time_limit"
    # The soft limit fires inside the recorder, so partial work survives.
    assert out["trace"] is not None and len(out["trace"]["steps"]) > 1
    validate(out["trace"])


def test_runaway_printing_hits_the_output_limit():
    out = run_job("for i in range(100000):\n    print('x' * 50)\n", maxOutputBytes=2_000, maxSteps=100_000)
    assert out["result"] == "output_limit"
    assert len(out["stdout"]) <= 2_000


@needs_posix_limits[0]
@needs_posix_limits[1]
def test_memory_hog_is_stopped():
    out = run_job("big = [0] * 200_000_000\nprint(len(big))\n", memoryMb=192, wallClockSeconds=20)
    assert out["result"] == "memory_limit", out["result"]
    assert "200000000" not in (out["stdout"] or "")


def test_oversized_trace_is_refused_rather_than_sent():
    out = run_job(
        "rows = []\n"
        "for i in range(300):\n"
        "    rows.append(list(range(100)))\n",
        maxSteps=100_000, maxTraceBytes=50_000,
    )
    assert out["result"] == "trace_too_large"
    assert out["trace"] is None


@needs_posix_limits[0]
@needs_posix_limits[1]
def test_os_limits_were_actually_applied():
    out = run_job("x = 1\n")
    applied = set(out["limitsApplied"])
    for required in REQUIRED_LIMITS:
        assert required in applied, f"{required} limit did not apply: {sorted(applied)}"
    assert out["wallClockArmed"] is True
    assert missing_limits(out) == []


def run_without_platform_limits(source: str) -> dict:
    """Runs the runner as it would behave on a host with no rlimits or SIGALRM.

    On Windows that is simply the real host. On POSIX the `resource` module and
    SIGALRM are removed before the runner starts, so the same code path is
    exercised everywhere.
    """
    launcher = (
        "import runpy, signal, sys\n"
        "sys.modules['resource'] = None\n"
        "if hasattr(signal, 'SIGALRM'):\n"
        "    del signal.SIGALRM\n"
        f"runpy.run_path({str(RUNNER)!r}, run_name='__main__')\n"
    )
    job = {**BASE_JOB, "source": source}
    finished = subprocess.run(
        [sys.executable, "-I", "-B", "-c", launcher],
        input=json.dumps(job), capture_output=True, timeout=90,
        text=True, encoding="utf-8", errors="replace",
    )
    assert finished.returncode == 0, finished.stderr[-800:]
    return json.loads(finished.stdout)


def test_runner_never_claims_limits_it_could_not_apply():
    """Runs on every platform. The report must be the truth, not the intention."""
    out = run_without_platform_limits("x = 1\nprint(x)\n")
    assert out["result"] == "ok", "the program itself still runs"
    assert out["limitsApplied"] == [], f"claimed limits that cannot exist here: {out['limitsApplied']}"
    assert out["wallClockArmed"] is False
    # And the sandbox would refuse exactly this result.
    assert missing_limits(out) == sorted(REQUIRED_LIMITS) + ["wall_clock"]


def test_failures_also_report_their_limits():
    """A syntax error must say whether it ran guarded, like any other outcome."""
    out = run_job("if x\n")
    assert out["result"] == "syntax_error"
    assert "limitsApplied" in out and "wallClockArmed" in out
    if POSIX:
        assert missing_limits(out) == []


@needs_posix_limits[0]
@needs_posix_limits[1]
def test_file_descriptor_limit_applies():
    out = run_job(
        "handles = []\n"
        "for i in range(500):\n"
        "    handles.append(open('/dev/null'))\n"
        "print('opened', len(handles))\n",
        openFiles=24, maxSteps=100_000,
    )
    assert out["result"] == "runtime_error"
    # The specific failure, not merely "some error": EMFILE is what proves the
    # descriptor limit was reached rather than, say, the file being missing.
    assert "Too many open files" in out["error"]["message"], out["error"]
    assert "opened" not in (out["stdout"] or "")


# -------------------------------------------------------- protocol safety

def test_program_writing_to_fd_1_cannot_corrupt_the_result():
    out = run_job(
        "import os\n"
        "os.write(1, b'{\"result\": \"ok\", \"trace\": \"FORGED\"}')\n"
        "print('real')\n"
    )
    assert out["result"] == "ok"
    assert out["trace"] != "FORGED"
    validate(out["trace"])
    assert out["stdout"] == "real\n"


def test_program_cannot_read_the_real_stdin():
    # The job JSON itself arrives on stdin; the program must not be able to see it.
    out = run_job("import sys\nprint(repr(sys.stdin.read()))\n", stdin="only this")
    assert out["result"] == "ok"
    assert out["stdout"] == "'only this'\n"
