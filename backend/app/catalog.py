"""The algorithm catalog: what CodeFlow can show, and where to find it.

Source of truth: one folder per algorithm under catalog/algorithms/<id>/, with
meta.json and one working implementation per language (solution.py,
solution.js, Main.java, solution.c, solution.cpp). Adding a folder adds an algorithm; the
frontend reads the same data, built into frontend/src/data/algorithms.json by
scripts/build_catalog.py, so nothing in the interface is rewritten.

Every entry is real: each implementation has the exact output it must print,
and the tests run every one of them through the real recorders and check that
output, and check that each view the entry lists is the one CodeFlow actually
recognises in the recording (backend/tests/test_catalog.py).

Search is plain scoring over the entry's own words (name, aliases, topics,
data structures, category, description). It is deterministic and needs no AI;
the AI search in app/ai.py only ever re-ranks or chooses from these entries.
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DIR = ROOT / "catalog" / "algorithms"

LANGUAGE_FILES = {"python": "solution.py", "javascript": "solution.js", "java": "Main.java", "c": "solution.c", "cpp": "solution.cpp"}
CATEGORIES = ("Sorting", "Searching", "Graphs", "Trees", "Recursion & Backtracking",
              "Dynamic Programming", "Greedy & Other Techniques")
DIFFICULTIES = ("beginner", "intermediate", "advanced")
VIEWS = {"sorting", "fibonacci", "hanoi", "graph", "binary-tree", "linked-list", "table",
         "pattern", "maths", "numbers"}
_ID = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class CatalogError(ValueError):
    """An entry in catalog/algorithms is malformed."""


def _require(condition: bool, why: str) -> None:
    if not condition:
        raise CatalogError(why)


def _strings(value: Any, where: str) -> list[str]:
    _require(isinstance(value, list) and all(isinstance(v, str) and v for v in value), f"{where} must be a list of text")
    return value


def load_entry(folder: Path) -> dict[str, Any]:
    """One algorithm, validated, with its implementations' code attached."""
    meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
    where = folder.name
    _require(meta.get("id") == folder.name and _ID.match(folder.name) is not None, f"{where}: id must match its folder")
    for key in ("name", "description"):
        _require(isinstance(meta.get(key), str) and meta[key].strip() != "", f"{where}: {key} is required")
    _require(meta.get("category") in CATEGORIES, f"{where}: unknown category {meta.get('category')!r}")
    _require(meta.get("difficulty") in DIFFICULTIES, f"{where}: unknown difficulty {meta.get('difficulty')!r}")
    for key in ("topics", "dataStructures", "related", "aliases", "capabilities"):
        _strings(meta.get(key), f"{where}: {key}")
    complexity = meta.get("complexity")
    _require(isinstance(complexity, dict) and isinstance(complexity.get("space"), str)
             and isinstance(complexity.get("time"), dict)
             and all(isinstance(complexity["time"].get(k), str) for k in ("best", "average", "worst")),
             f"{where}: complexity needs time best/average/worst and space")
    impls = meta.get("implementations")
    _require(isinstance(impls, dict) and "python" in impls, f"{where}: needs at least a Python implementation")
    for language, impl in impls.items():
        _require(language in LANGUAGE_FILES, f"{where}: unknown language {language!r}")
        _require(isinstance(impl, dict) and impl.get("file") == LANGUAGE_FILES[language],
                 f"{where}: {language} implementation must be {LANGUAGE_FILES[language]}")
        _require(isinstance(impl.get("expectedOutput"), str), f"{where}: {language} needs its expected output")
        views = _strings(impl.get("views", []), f"{where}: {language} views") if impl.get("views") else []
        _require(set(views) <= VIEWS, f"{where}: {language} lists an unknown view")
        impl["code"] = (folder / impl["file"]).read_text(encoding="utf-8")
    if "sample" in meta:
        _require(isinstance(meta["sample"], str), f"{where}: sample must be an example id")
    return meta


@dataclass(frozen=True)
class Catalog:
    entries: tuple[dict[str, Any], ...]

    @classmethod
    def load(cls, directory: Path | None = None) -> "Catalog":
        directory = Path(os.environ.get("CODEFLOW_CATALOG_DIR", directory or DEFAULT_DIR))
        entries = [load_entry(f) for f in sorted(directory.iterdir()) if (f / "meta.json").is_file()]
        ids = {e["id"] for e in entries}
        for e in entries:
            for other in e["related"]:
                _require(other in ids, f"{e['id']}: related {other!r} is not in the catalog")
        return cls(tuple(entries))

    def get(self, algorithm_id: str) -> dict[str, Any] | None:
        return next((e for e in self.entries if e["id"] == algorithm_id), None)

    def summaries(self) -> list[dict[str, Any]]:
        return [summary(e) for e in self.entries]

    def search(self, query: str, limit: int = 20) -> list[dict[str, Any]]:
        ranked = rank(self.entries, query)
        return [{**summary(e), "score": round(score, 3), "matched": matched} for e, score, matched in ranked[:limit]]


def summary(entry: dict[str, Any]) -> dict[str, Any]:
    """An entry without its code: what lists and search results need."""
    return {
        "id": entry["id"], "name": entry["name"], "category": entry["category"],
        "topics": entry["topics"], "dataStructures": entry["dataStructures"], "aliases": entry["aliases"],
        "difficulty": entry["difficulty"], "description": entry["description"],
        "complexity": entry["complexity"], "related": entry["related"],
        "languages": list(entry["implementations"]),
        "views": sorted({v for impl in entry["implementations"].values() for v in impl.get("views", [])}),
        "sample": entry.get("sample"),
    }


# ------------------------------------------------------------------ search
#
# Mirrored exactly by frontend/src/core/search.ts; a test runs both over the
# same queries and requires the same ranking.

STOP_WORDS = frozenset(
    "a an and algorithm algorithms are by can do does find for from how i in into is it its me my of on "
    "or show that the this to using use what when which with work works".split()
)
SYNONYMS = {
    "sort": "sorting", "sorted": "sorting", "order": "sorting", "ordering": "sorting",
    "search": "searching", "lookup": "searching", "look": "searching",
    "dp": "dynamic", "memo": "dynamic", "memoization": "dynamic", "memoisation": "dynamic", "tabulation": "dynamic",
    "recursive": "recursion", "recurse": "recursion",
    "backtrack": "backtracking",
    "mst": "spanning",
    "shortest": "shortest", "cheapest": "shortest",
    "bst": "binary search tree",
    "prime": "primes",
    "hashing": "hash", "hashmap": "hash", "dictionary": "hash",
}
WEIGHTS = (("name", 6.0), ("aliases", 6.0), ("id", 4.0), ("category", 3.0), ("topics", 3.0),
           ("dataStructures", 2.0), ("description", 1.0))


def tokens(text: str) -> list[str]:
    """Lowercase words, singular, without stop words; synonyms mapped to the catalog's own words."""
    out: list[str] = []
    for raw in re.findall(r"[a-z0-9+]+", text.lower()):
        word = raw[:-1] if len(raw) > 3 and raw.endswith("s") and not raw.endswith("ss") else raw
        if word in STOP_WORDS or raw in STOP_WORDS:
            continue
        mapped = SYNONYMS.get(raw) or SYNONYMS.get(word) or word
        for part in mapped.split():
            if part not in out:
                out.append(part)
    return out


def _fields(entry: dict[str, Any]) -> dict[str, list[str]]:
    return {
        "name": tokens(entry["name"]),
        "aliases": tokens(" ".join(entry["aliases"])),
        "id": tokens(entry["id"].replace("-", " ")),
        "category": tokens(entry["category"]),
        "topics": tokens(" ".join(entry["topics"])),
        "dataStructures": tokens(" ".join(entry["dataStructures"])),
        "description": tokens(entry["description"]),
    }


def score(entry: dict[str, Any], query: str) -> tuple[float, list[str]]:
    words = tokens(query)
    if not words:
        return 0.0, []
    fields = _fields(entry)
    total = 0.0
    matched: list[str] = []
    for word in words:
        best = 0.0
        best_field = ""
        for field, weight in WEIGHTS:
            for candidate in fields[field]:
                if candidate == word:
                    hit = weight
                elif len(word) >= 3 and candidate.startswith(word):
                    hit = weight * 0.6
                elif len(candidate) >= 4 and word.startswith(candidate):
                    hit = weight * 0.5  # "quickly" finds "quick"
                else:
                    continue
                if hit > best:
                    best, best_field = hit, field
        if best:
            total += best
            if best_field not in matched:
                matched.append(best_field)
    # The whole query naming the algorithm outright beats any mix of words.
    phrase = " ".join(words)
    for name in [entry["name"], *entry["aliases"]]:
        if " ".join(tokens(name)) == phrase:
            total += 10.0
            break
    # Most of what was asked must be there, so one common word cannot match everything.
    hits = sum(1 for word in words if any(
        c == word or (len(word) >= 3 and c.startswith(word)) or (len(c) >= 4 and word.startswith(c))
        for f in fields.values() for c in f))
    if hits * 2 < len(words):
        return 0.0, []
    return total, matched


def rank(entries: tuple[dict[str, Any], ...] | list[dict[str, Any]], query: str) -> list[tuple[dict[str, Any], float, list[str]]]:
    scored = [(e, *score(e, query)) for e in entries]
    hits = [s for s in scored if s[1] > 0]
    hits.sort(key=lambda s: (-s[1], s[0]["name"]))
    return hits
