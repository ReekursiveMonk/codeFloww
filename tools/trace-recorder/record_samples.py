"""Re-records every sample and test-fixture program.

  samples/*.py   ->  frontend/src/data/traces/   (offered to learners)
  fixtures/*.py  ->  frontend/tests/fixtures/    (used only by tests)

Run from the project root:  python tools/trace-recorder/record_samples.py
"""
import json
import re
from pathlib import Path

from recorder import record

_LIMIT = re.compile(r"^# record: max_steps=(\d+)\s*$")


def max_steps_for(source: str) -> int:
    """A fixture may cap its own recording on line 1, to produce a truncated trace."""
    first = source.split("\n", 1)[0]
    match = _LIMIT.match(first)
    return int(match.group(1)) if match else 1000

HERE = Path(__file__).resolve().parent
FRONTEND = HERE.parents[1] / "frontend"
SETS = [
    (HERE / "samples", FRONTEND / "src" / "data" / "traces"),
    (HERE / "fixtures", FRONTEND / "tests" / "fixtures"),
]


def main() -> None:
    for source_dir, out in SETS:
        out.mkdir(parents=True, exist_ok=True)
        for path in sorted(source_dir.glob("*.py")):
            source = path.read_text(encoding="utf-8")
            trace = record(source, max_steps_for(source))
            target = out / f"{path.stem}.json"
            target.write_text(json.dumps(trace, separators=(",", ":")) + "\n",
                              encoding="utf-8", newline="\n")
            print(f"{source_dir.name:8} {path.stem:18} {len(trace['steps']):4} steps  {trace['status']}")


if __name__ == "__main__":
    main()
