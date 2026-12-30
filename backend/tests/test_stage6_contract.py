"""Stage 6.0: the additive trace contract and the per-language settings.

Every addition must leave version 1 traces valid and unchanged in meaning, and
must not make any language other than Python runnable.
"""
from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from app import languages
from app.config import LANGUAGE_IMAGES, Limits, Settings
from app.explain import explain_all, format_value
from app.trace_schema import TRACE_VERSION, TraceInvalid, validate

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "frontend" / "tests" / "fixtures"
SAMPLES = ROOT / "frontend" / "src" / "data" / "traces"


def fixture(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text(encoding="utf-8"))


# ------------------------------------------------------------ compatibility

def test_the_version_is_still_1():
    assert TRACE_VERSION == 1


def test_every_existing_recording_is_still_valid():
    paths = sorted(SAMPLES.glob("*.json"))
    assert len(paths) == 14  # 13 original examples + Fibonacci sequence (loop), Stage 6.2
    for path in [*paths, *sorted(FIXTURES.glob("*.json"))]:
        validate(json.loads(path.read_text(encoding="utf-8")))


# ------------------------------------------------------------ new contract

def test_object_fixtures_are_valid_and_hold_objects():
    for name in ("objects-linked-list", "objects-tree", "objects-cycle"):
        trace = validate(fixture(name))
        kinds = {o["type"] for s in trace["steps"] for o in s["heap"].values()}
        assert "object" in kinds, name


def test_other_languages_and_labels_are_accepted():
    trace = copy.deepcopy(fixture("objects-cycle"))
    for language in ("javascript", "java", "c", "cpp"):
        changed = {**trace, "language": language}
        validate(changed)
    labelled = copy.deepcopy(trace)
    step = labelled["steps"][-1]
    step["frames"][0]["locals"].append({"name": "d", "value": {"k": "prim", "t": "float", "v": "1.5", "label": "double"}})
    validate(labelled)


def test_non_python_traces_may_start_in_a_named_entry_function():
    trace = copy.deepcopy(fixture("objects-cycle"))
    for step in trace["steps"]:
        step["frames"][0]["name"] = "main"
    with pytest.raises(TraceInvalid):
        validate(trace)  # still Python: the outermost frame must be the module
    validate({**trace, "language": "java"})


@pytest.mark.parametrize("breakage, why", [
    (lambda o: o.pop("className"), "class name"),
    (lambda o: o.update(className=""), "class name"),
    (lambda o: o.update(fields="x"), "fields"),
    (lambda o: o["fields"].append({"value": {"k": "prim", "t": "int", "v": "1"}}), "no name"),
    (lambda o: o["fields"].append(dict(o["fields"][0])), "repeats"),
    (lambda o: o["fields"].append({"name": "z", "value": {"k": "nope"}}), "unknown kind"),
])
def test_malformed_objects_are_rejected(breakage, why):
    trace = copy.deepcopy(fixture("objects-cycle"))
    heap = trace["steps"][-1]["heap"]
    obj = next(o for o in heap.values() if o["type"] == "object")
    breakage(obj)
    with pytest.raises(TraceInvalid, match=why):
        validate(trace)


def test_unknown_languages_and_heap_types_are_rejected():
    trace = fixture("objects-cycle")
    with pytest.raises(TraceInvalid, match="language"):
        validate({**trace, "language": "rust"})
    broken = copy.deepcopy(trace)
    next(iter(broken["steps"][-1]["heap"].values()))["type"] = "struct"
    with pytest.raises(TraceInvalid, match="unknown type"):
        validate(broken)
    broken = copy.deepcopy(trace)
    broken["steps"][-1]["frames"][0]["locals"][0]["value"] = {"k": "prim", "t": "int", "v": "1", "label": 5}
    with pytest.raises(TraceInvalid, match="label"):
        validate(broken)


def test_objects_are_formatted_like_python_reprs_and_cycles_stop():
    trace = fixture("objects-cycle")
    step = trace["steps"][-1]
    ring = next(v["value"] for v in step["frames"][0]["locals"] if v["name"] == "ring")
    assert format_value(ring, step["heap"]) == "Node(value=1, next=Node(value=2, next=Node(…)))"


def test_field_changes_are_explained_by_field():
    details = [d for e in explain_all(fixture("objects-linked-list")) for d in e["details"]]
    assert "`head.value` changed from `3` to `4`." in details
    assert any(d.startswith("`head.next` changed from `None` to `Node(value=5") for d in details)


# ------------------------------------------------------- per-language settings

def test_every_language_is_executable_in_its_own_image():
    assert [l.id for l in languages.LANGUAGES if l.executable] == ["python", "javascript", "java", "c", "cpp"]
    assert set(LANGUAGE_IMAGES) == {l.id for l in languages.LANGUAGES}
    assert len(set(LANGUAGE_IMAGES.values())) == 5


def test_python_keeps_exactly_the_default_limits_and_its_image():
    settings = Settings(limits=Limits())
    assert settings.limits_for("python") == Limits()
    assert settings.image_for("python") == "codeflow-sandbox:2"
    custom = Settings(limits=Limits(), sandbox_image="mine:7")
    assert custom.image_for("python") == "mine:7"


def test_other_languages_have_their_own_images_and_limits():
    settings = Settings(limits=Limits())
    for language in ("javascript", "java", "c", "cpp"):
        assert settings.image_for(language) != settings.image_for("python")
    assert settings.limits_for("java").memory_mb == 512
    # Overrides only ever change the named limits.
    java = settings.limits_for("java")
    assert java.max_steps == Limits().max_steps and java.processes == Limits().processes
