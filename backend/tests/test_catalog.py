"""The algorithm catalog: every entry real, every claim checked.

- Every entry is valid and its related entries exist.
- frontend/src/data/algorithms.json is exactly what scripts/build_catalog.py
  builds from catalog/algorithms (so the explorer shows what the API serves).
- Every Python implementation runs through the real recorder and prints the
  output its entry says it prints.
- Every view an entry lists for its Python implementation is the view the real
  frontend registry recognises in that recording, and no other.
- Search ranks identically in Python and in the frontend's TypeScript.

The JavaScript, Java and C++ implementations are checked the same way by
tools/tracers/tests/test_catalog_languages.py, which needs their toolchains.
"""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from app.catalog import CATEGORIES, Catalog, CatalogError, load_entry, rank
from app.trace_schema import validate
from tests.test_contract_parity import TSX

ROOT = Path(__file__).resolve().parents[2]
RUNNER = ROOT / "backend" / "app" / "sandbox" / "runner.py"
CONTRACT = Path(__file__).parent / "contract"
CATALOG = Catalog.load()


def record(source: str) -> dict:
    job = {"source": source, "stdin": "", "maxSteps": 1000, "maxOutputBytes": 10_000,
           "wallClockSeconds": 30, "cpuSeconds": 20, "memoryMb": 512, "openFiles": 64,
           "processes": 64, "writeBytes": 1_000_000, "maxTraceBytes": 4_000_000}
    done = subprocess.run([sys.executable, "-I", "-B", str(RUNNER)], input=json.dumps(job),
                          capture_output=True, text=True, encoding="utf-8", timeout=120)
    return json.loads(done.stdout)


@pytest.fixture(scope="module")
def python_runs(tmp_path_factory) -> dict[str, tuple[dict, Path]]:
    folder = tmp_path_factory.mktemp("catalog-traces")
    def one(entry):
        result = record(entry["implementations"]["python"]["code"])
        path = folder / f"{entry['id']}.json"
        if result["trace"]:
            path.write_text(json.dumps(result["trace"]), encoding="utf-8")
        return entry["id"], (result, path)
    with ThreadPoolExecutor(max_workers=4) as pool:
        return dict(pool.map(one, CATALOG.entries))


def test_the_catalog_is_valid_and_covers_every_category():
    assert len(CATALOG.entries) >= 50
    assert len({e["id"] for e in CATALOG.entries}) == len(CATALOG.entries)
    assert {e["category"] for e in CATALOG.entries} == set(CATEGORIES)
    for e in CATALOG.entries:
        assert e["implementations"]["python"]["code"].strip()


def test_a_malformed_entry_is_refused(tmp_path):
    folder = tmp_path / "bad-entry"
    folder.mkdir()
    (folder / "meta.json").write_text(json.dumps({"id": "bad-entry", "name": "x"}), encoding="utf-8")
    with pytest.raises(CatalogError):
        load_entry(folder)


def test_the_frontend_copy_is_up_to_date():
    spec = importlib.util.spec_from_file_location("build_catalog", ROOT / "scripts" / "build_catalog.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    built = (ROOT / "frontend" / "src" / "data" / "algorithms.json").read_text(encoding="utf-8")
    assert built.replace("\r\n", "\n") == module.build(), "run: python scripts/build_catalog.py"


def test_every_python_implementation_prints_what_its_entry_says(python_runs):
    for entry in CATALOG.entries:
        result, _ = python_runs[entry["id"]]
        assert result["result"] == "ok", f"{entry['id']}: {result['result']} {result.get('error')}"
        assert result["stdout"] == entry["implementations"]["python"]["expectedOutput"], entry["id"]
        validate(result["trace"])


@pytest.mark.skipif(TSX is None, reason="tsx is needed to run the frontend's visualizer registry")
def test_every_listed_view_is_really_recognised(python_runs):
    files = [str(path) for _, path in python_runs.values()]
    done = subprocess.run([*TSX, str(CONTRACT / "detect.mts"), *files], capture_output=True, text=True,
                          encoding="utf-8", timeout=300, cwd=ROOT)
    detected = json.loads(done.stdout)
    for entry in CATALOG.entries:
        _, path = python_runs[entry["id"]]
        claimed = entry["implementations"]["python"].get("views", [])
        assert detected[str(path)] == claimed, f"{entry['id']}: lists {claimed}, recognised {detected[str(path)]}"


QUERIES = ["shortest path in a weighted graph", "sort", "bst", "how do I sort numbers quickly",
           "dynamic programming strings", "queens", "tree traversal", "prime numbers", "binary",
           "two sum", "xyzzy", "bfs", "minimum spanning tree", "recursion puzzle disks",
           "Graphs", "heap", "", "longest common subsequence", "cycle in directed graph"]


def test_search_finds_what_a_learner_means():
    top = lambda q: [e["id"] for e, _, _ in rank(CATALOG.entries, q)[:3]]
    assert top("shortest path in a weighted graph")[0] == "dijkstra"
    assert top("bst")[0] == "bst-insert-search"
    assert "quick-sort" == top("how do I sort numbers quickly")[0]
    assert top("queens") == ["n-queens"]
    assert set(top("minimum spanning tree")) == {"kruskal", "prim"}
    assert top("xyzzy") == [] and top("") == []


@pytest.mark.skipif(TSX is None, reason="tsx is needed to run the frontend's search")
def test_search_ranks_identically_in_the_frontend():
    done = subprocess.run([*TSX, str(CONTRACT / "search.mts"), *QUERIES], capture_output=True, text=True,
                          encoding="utf-8", timeout=120, cwd=ROOT)
    theirs = json.loads(done.stdout)
    for query in QUERIES:
        mine = [[e["id"], round(s, 3)] for e, s, _ in rank(CATALOG.entries, query)]
        assert mine == theirs[query], query
