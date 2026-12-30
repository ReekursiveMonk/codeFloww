#!/usr/bin/env python3
"""Builds frontend/src/data/algorithms.json from catalog/algorithms.

Run after adding or changing an algorithm folder:

    python scripts/build_catalog.py

The backend reads catalog/algorithms directly; the frontend reads this built
file (loaded only when the explorer opens), so it also works without the
backend. backend/tests/test_catalog.py fails if this file is out of date.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.catalog import Catalog  # noqa: E402

OUT = ROOT / "frontend" / "src" / "data" / "algorithms.json"


def build() -> str:
    catalog = Catalog.load(ROOT / "catalog" / "algorithms")
    entries = []
    for e in catalog.entries:
        entries.append({**{k: v for k, v in e.items() if k != "implementations"},
                        "implementations": {lang: {"code": i["code"], "expectedOutput": i["expectedOutput"],
                                                   "views": i.get("views", [])}
                                            for lang, i in e["implementations"].items()}})
    return json.dumps(entries, indent=1, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    OUT.write_text(build(), encoding="utf-8", newline="\n")
    print(f"wrote {OUT.relative_to(ROOT)} ({len(json.loads(OUT.read_text(encoding='utf-8')))} algorithms)")
