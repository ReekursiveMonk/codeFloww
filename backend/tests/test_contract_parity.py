"""Stage C: the Python side must agree with shared/trace.ts.

Agreement is demonstrated by running the TypeScript itself over traces this
backend produced, rather than by a Python description of what the TypeScript is
assumed to do. If the two implementations ever drift, these tests fail.

Skipped only when Node, or tsx, genuinely cannot be found. tsx is looked for
first in frontend/node_modules (where `npm install` puts it, on every OS) and
then on PATH.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from app.explain import explain_all
from app.trace_schema import validate

ROOT = Path(__file__).resolve().parents[2]
REFERENCE = Path(__file__).parent / "contract" / "reference.mts"
RUNNER = ROOT / "backend" / "app" / "sandbox" / "runner.py"


def tsx_command() -> list[str] | None:
    """How to run tsx on this machine, or None if it cannot be found.

    Prefers the project's own copy and runs its CLI through node directly. That
    avoids Windows .cmd shims, which subprocess cannot launch without a shell.
    """
    node = shutil.which("node")
    if node is None:
        return None
    package = ROOT / "frontend" / "node_modules" / "tsx" / "package.json"
    if package.is_file():
        manifest = json.loads(package.read_text(encoding="utf-8"))
        bin_field = manifest.get("bin")
        relative = bin_field.get("tsx") if isinstance(bin_field, dict) else bin_field
        if relative:
            cli = (package.parent / relative).resolve()
            if cli.is_file():
                return [node, str(cli)]
    on_path = shutil.which("tsx")
    return [on_path] if on_path else None


TSX = tsx_command()

pytestmark = pytest.mark.skipif(
    TSX is None,
    reason="Node, and tsx in frontend/node_modules or on PATH, are needed to run the "
           "TypeScript contract code. Run `npm install` in frontend/.",
)

PROGRAMS = {
    "loop": "total = 0\nfor n in [1, 2, 3]:\n    total += n\nprint(total)\n",
    "nested_loop": "grid = []\nfor i in range(3):\n    for j in range(2):\n        grid.append(i * j)\nprint(grid)\n",
    "branch": "x = 5\nif x > 3:\n    y = 'big'\nelse:\n    y = 'small'\nprint(y)\n",
    "recursion": "def f(n):\n    if n <= 1:\n        return 1\n    return n * f(n - 1)\nprint(f(4))\n",
    "aliasing": "a = [1, 2]\nb = a\nc = a.copy()\nb.append(3)\nprint(a, c)\n",
    "sorting": "nums = [3, 1, 2]\nfor i in range(2):\n    for j in range(2 - i):\n        if nums[j] > nums[j + 1]:\n            nums[j], nums[j + 1] = nums[j + 1], nums[j]\nprint(nums)\n",
    "error": "items = [1]\nprint(items[9])\n",
    "stdin": "n = int(input())\nprint(n * 2)\n",
    "dicts": "d = {'a': 1}\nd['b'] = 2\nprint(sorted(d))\n",
    "truncated": "while True:\n    x = 1\n",
    "removed": "temp = 5\nkeep = temp + 1\ndel temp\nprint(keep)\n",
    "except_as": "try:\n    1 / 0\nexcept ZeroDivisionError as problem:\n    kind = type(problem).__name__\nprint(kind)\n",
    "if_elif_else": "def grade(s):\n    if s >= 90:\n        return 'A'\n    elif s >= 75:\n        return 'B'\n    else:\n        return 'C'\nprint([grade(95), grade(80), grade(10)])\n",
}


def record(source: str, stdin: str = "7\n", max_steps: int = 40) -> dict:
    """Produces a trace the same way the backend does: through the runner."""
    job = {
        "source": source, "stdin": stdin, "maxSteps": max_steps,
        "maxOutputBytes": 10_000, "wallClockSeconds": 20, "cpuSeconds": 10,
        "memoryMb": 256, "openFiles": 64, "processes": 64,
        "writeBytes": 1_000_000, "maxTraceBytes": 4_000_000,
    }
    done = subprocess.run(
        [sys.executable, "-I", "-B", str(RUNNER)],
        input=json.dumps(job), capture_output=True, timeout=90,
        text=True, encoding="utf-8", errors="replace",
    )
    payload = json.loads(done.stdout)
    assert payload["trace"] is not None, f"no trace for {source!r}: {payload['result']}"
    return payload["trace"]


def typescript(trace: dict, tmp_path: Path) -> dict:
    path = tmp_path / "trace.json"
    path.write_text(json.dumps(trace), encoding="utf-8")
    done = subprocess.run(
        [*TSX, str(REFERENCE), str(path)],
        capture_output=True, timeout=120, cwd=ROOT,
        # The explanations contain characters such as an ellipsis. Decoding them
        # with Windows' ANSI code page would make the two sides "differ".
        text=True, encoding="utf-8", errors="strict",
    )
    assert done.returncode == 0, done.stderr[-1500:]
    return json.loads(done.stdout)


@pytest.fixture(scope="module")
def recorded() -> dict[str, dict]:
    return {name: record(source) for name, source in PROGRAMS.items()}


@pytest.mark.parametrize("name", sorted(PROGRAMS))
def test_backend_traces_satisfy_the_typescript_contract(name, recorded, tmp_path):
    """A trace this backend produced must be accepted by the frontend's validator."""
    result = typescript(recorded[name], tmp_path)
    assert result["valid"], f"frontend rejected a backend trace: {result['error']}"


@pytest.mark.parametrize("name", sorted(PROGRAMS))
def test_explanations_match_the_typescript_implementation(name, recorded, tmp_path):
    """Both explainers must say exactly the same thing about the same trace."""
    trace = recorded[name]
    expected = typescript(trace, tmp_path)["explanations"]
    actual = explain_all(trace)
    assert len(actual) == len(expected)
    for mine, theirs in zip(actual, expected):
        assert mine == theirs, (
            f"{name} step {theirs['index']} differs\n"
            f"  python:     {mine}\n  typescript: {theirs}"
        )


def test_committed_sample_traces_also_match(trace_dir, tmp_path):
    """The bundled samples and the frontend's test fixtures explain identically too."""
    fixtures = ROOT / "frontend" / "tests" / "fixtures"
    for path in sorted([*trace_dir.glob("*.json"), *fixtures.glob("*.json")]):
        trace = validate(json.loads(path.read_text(encoding="utf-8")))
        expected = typescript(trace, tmp_path)["explanations"]
        assert explain_all(trace) == expected, f"{path.stem} explanations differ"


def test_the_typescript_validator_rejects_what_python_rejects(tmp_path):
    """A trace Python refuses must not be accepted by the frontend either."""
    trace = record(PROGRAMS["loop"])
    broken = {**trace, "steps": [{**trace["steps"][0], "line": 9_999}]}
    assert typescript(broken, tmp_path)["valid"] is False
