import json
import os
from pathlib import Path

# Before anything imports app.main: the tests never read a developer's real
# backend/.env, and never see a real key, so no test can reach a real AI service.
os.environ["CODEFLOW_ENV_FILE"] = os.devnull
for _name in ("GROQ_API_KEY", "GROQ_MODEL", "ANTHROPIC_API_KEY", "CODEFLOW_AI_PROVIDER", "CODEFLOW_AI_MODEL", "CODEFLOW_AI_TIMEOUT"):
    os.environ.pop(_name, None)

import pytest

ROOT = Path(__file__).resolve().parents[2]
TRACES = ROOT / "frontend" / "src" / "data" / "traces"


@pytest.fixture(scope="session")
def real_trace() -> dict:
    """A genuine trace recorded in Phase 1, used as a known-good fixture."""
    return json.loads((TRACES / "bubble-sort.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def trace_dir() -> Path:
    return TRACES


def pytest_terminal_summary(terminalreporter, exitstatus, config):
    """Lists every skipped security test, so a skip is never mistaken for a pass."""
    skipped = [
        report for report in terminalreporter.stats.get("skipped", [])
        if "security" in getattr(report, "keywords", {})
    ]
    if not skipped:
        return
    terminalreporter.section("SECURITY CHECKS NOT VERIFIED IN THIS RUN", sep="=", red=True, bold=True)
    for report in skipped:
        reason = report.longrepr[2] if isinstance(report.longrepr, tuple) else str(report.longrepr)
        terminalreporter.write_line(f"  {report.nodeid}")
        terminalreporter.write_line(f"      {reason.removeprefix('Skipped: ')}")
    terminalreporter.write_line("")
    terminalreporter.write_line(
        f"  {len(skipped)} security check(s) were SKIPPED, not passed. "
        "Their properties are unverified by this run."
    )
