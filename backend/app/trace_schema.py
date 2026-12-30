"""Validates a trace against the contract in shared/trace.ts.

shared/trace.ts is the source of truth. This module enforces the same rules on
the Python side so that a malformed trace is rejected here, at the boundary,
rather than breaking the visualizations in someone's browser.

Beyond the field checks the frontend performs, this also enforces the sequence
invariants a real interpreter always satisfies, and a size ceiling. Every rule
below was first confirmed against the eleven recorded sample traces and a set of
edge-case programs, so a valid trace is never rejected.
"""
from __future__ import annotations

import json
from typing import Any

TRACE_VERSION = 1
# Languages a trace may name. Naming one here does not make it executable; that
# is decided in app/languages.py once its adapter passes its tests.
LANGUAGES = {"python", "javascript", "java", "c", "cpp"}
TRACE_STATUSES = {"completed", "error", "truncated"}
STEP_EVENTS = {"line", "call", "return", "exception", "end"}
VALUE_KINDS = {"prim", "ref", "func", "other"}
PRIM_TYPES = {"int", "float", "str", "bool", "NoneType"}
HEAP_TYPES = {"list", "tuple", "set", "dict", "object"}


class TraceInvalid(ValueError):
    """The recorder produced something that is not a usable trace."""


def _fail(why: str) -> None:
    raise TraceInvalid(why)


def _check_value(value: Any, where: str) -> None:
    if not isinstance(value, dict):
        _fail(f"{where} is not an object")
    kind = value.get("k")
    if kind not in VALUE_KINDS:
        _fail(f"{where} has unknown kind {kind!r}")
    if kind == "prim":
        if value.get("t") not in PRIM_TYPES:
            _fail(f"{where} has unknown primitive type {value.get('t')!r}")
        if not isinstance(value.get("v"), str):
            _fail(f"{where} is missing its text value")
        if "label" in value and not isinstance(value["label"], str):
            _fail(f"{where} has a non-text type label")
    elif kind == "ref":
        if not isinstance(value.get("id"), int) or isinstance(value.get("id"), bool):
            _fail(f"{where} has a non-integer object id")
    elif kind == "func":
        if not isinstance(value.get("name"), str):
            _fail(f"{where} is missing a function name")
    else:
        if not isinstance(value.get("t"), str) or not isinstance(value.get("v"), str):
            _fail(f"{where} is missing its type or text")


def _check_heap(heap: Any, where: str) -> set[int]:
    if not isinstance(heap, dict):
        _fail(f"{where} heap is not an object")
    ids: set[int] = set()
    for key, obj in heap.items():
        try:
            ids.add(int(key))
        except (TypeError, ValueError):
            _fail(f"{where} heap key {key!r} is not a number")
        if not isinstance(obj, dict) or obj.get("type") not in HEAP_TYPES:
            _fail(f"{where} heap object {key} has unknown type")
        if "label" in obj and not isinstance(obj["label"], str):
            _fail(f"{where} heap object {key} has a non-text type label")
        if obj["type"] == "object":
            if not isinstance(obj.get("className"), str) or not obj["className"]:
                _fail(f"{where} heap object {key} has no class name")
            fields = obj.get("fields")
            if not isinstance(fields, list):
                _fail(f"{where} heap object {key} is missing fields")
            names: set[str] = set()
            for i, field in enumerate(fields):
                if not isinstance(field, dict) or not isinstance(field.get("name"), str):
                    _fail(f"{where} heap object {key} field {i} has no name")
                if field["name"] in names:
                    _fail(f"{where} heap object {key} repeats field {field['name']!r}")
                names.add(field["name"])
                _check_value(field.get("value"), f"{where} heap {key} field {field['name']!r}")
        elif obj["type"] == "dict":
            entries = obj.get("entries")
            if not isinstance(entries, list):
                _fail(f"{where} heap object {key} is missing entries")
            for i, entry in enumerate(entries):
                if not isinstance(entry, list) or len(entry) != 2:
                    _fail(f"{where} heap object {key} entry {i} is not a key/value pair")
                _check_value(entry[0], f"{where} heap {key} key {i}")
                _check_value(entry[1], f"{where} heap {key} value {i}")
        else:
            items = obj.get("items")
            if not isinstance(items, list):
                _fail(f"{where} heap object {key} is missing items")
            for i, item in enumerate(items):
                _check_value(item, f"{where} heap {key} item {i}")
    return ids


def measured_size(value: Any, cap: int) -> int | None:
    """Byte length of `value` as JSON, or None once it exceeds `cap`.

    Streamed so that measuring an enormous trace cannot itself exhaust memory.
    """
    total = 0
    for chunk in json.JSONEncoder(ensure_ascii=False).iterencode(value):
        total += len(chunk.encode("utf-8"))
        if total > cap:
            return None
    return total


def _check_sequence(steps: list[Any], language: str) -> None:
    """Consistency rules that hold for any trace a real interpreter produced."""
    last = len(steps) - 1
    for i, step in enumerate(steps):
        where = f"step {i}"
        event = step["event"]
        frames = step["frames"]

        # Python's outermost frame is always the module. Other languages start in
        # a named entry function (main), so only Python can be held to this.
        if language == "python" and frames[0]["name"] != "<module>":
            _fail(f"{where} does not start at the top level")
        if not frames[0]["name"]:
            _fail(f"{where} has an unnamed outermost frame")
        ids = [f["id"] for f in frames]
        if len(set(ids)) != len(ids):
            _fail(f"{where} repeats a frame id")
        if ids != sorted(ids):
            _fail(f"{where} has frames out of call order")
        if frames[-1]["line"] != step["line"]:
            _fail(f"{where} disagrees with its own active frame about the line")

        if ("returnValue" in step) and event != "return":
            _fail(f"{where} carries a return value but is a {event} step")
        if event == "return" and "returnValue" not in step:
            _fail(f"{where} returns without a value")
        if step.get("error") and event != "exception":
            _fail(f"{where} carries an error but is a {event} step")
        if event == "end" and i != last:
            _fail(f"{where} ends the program but is not the last step")
        if i and not step["stdout"].startswith(steps[i - 1]["stdout"]):
            _fail(f"{where} rewrites output that was already printed")


def _check_ending(status: str, steps: list[Any]) -> None:
    final = steps[-1]["event"]
    if status == "completed" and final != "end":
        _fail(f"a completed trace must end with an end step, not {final}")
    if status == "error" and final != "exception":
        _fail(f"a failed trace must end with an exception step, not {final}")


def validate(data: Any, *, max_bytes: int | None = None) -> dict[str, Any]:
    """Returns the trace, or raises TraceInvalid naming the first problem found."""
    if not isinstance(data, dict):
        _fail("not an object")
    if data.get("version") != TRACE_VERSION:
        _fail(f"unsupported version {data.get('version')!r}")
    if data.get("language") not in LANGUAGES:
        _fail(f"unsupported language {data.get('language')!r}")
    if not isinstance(data.get("runtime"), str):
        _fail("missing runtime")
    source = data.get("source")
    if not isinstance(source, str):
        _fail("missing source")
    if data.get("status") not in TRACE_STATUSES:
        _fail(f"unknown status {data.get('status')!r}")

    structure = data.get("structure")
    if not isinstance(structure, dict):
        _fail("missing structure")
    for key in ("loops", "branches", "subscripts"):
        if not isinstance(structure.get(key), list):
            _fail(f"structure.{key} is missing")

    steps = data.get("steps")
    if not isinstance(steps, list) or not steps:
        _fail("no steps")

    line_count = len(source.split("\n"))
    for i, step in enumerate(steps):
        where = f"step {i}"
        if not isinstance(step, dict):
            _fail(f"{where} is not an object")
        if step.get("event") not in STEP_EVENTS:
            _fail(f"{where} has unknown event {step.get('event')!r}")
        line = step.get("line")
        if not isinstance(line, int) or isinstance(line, bool) or not 1 <= line <= line_count:
            _fail(f"{where} points outside the source")
        if not isinstance(step.get("stdout"), str):
            _fail(f"{where} is missing stdout")
        frames = step.get("frames")
        if not isinstance(frames, list) or not frames:
            _fail(f"{where} has no frames")
        heap_ids = _check_heap(step.get("heap"), where)
        for frame in frames:
            if not isinstance(frame, dict):
                _fail(f"{where} frame is not an object")
            if not isinstance(frame.get("id"), int) or isinstance(frame.get("id"), bool):
                _fail(f"{where} frame has no id")
            if not isinstance(frame.get("name"), str):
                _fail(f"{where} frame has no name")
            if not isinstance(frame.get("line"), int):
                _fail(f"{where} frame has no line")
            locals_ = frame.get("locals")
            if not isinstance(locals_, list):
                _fail(f"{where} frame has no locals")
            for variable in locals_:
                if not isinstance(variable, dict) or not isinstance(variable.get("name"), str):
                    _fail(f"{where} has an unnamed variable")
                _check_value(variable.get("value"), f"{where} variable {variable.get('name')!r}")
                value = variable["value"]
                # A dangling reference would render as an empty box in the UI.
                if value["k"] == "ref" and value["id"] not in heap_ids:
                    _fail(f"{where} variable {variable['name']!r} points at a missing object")
        if "returnValue" in step:
            _check_value(step["returnValue"], f"{where} return value")
        error = step.get("error")
        if error is not None:
            if not isinstance(error, dict) or not isinstance(error.get("type"), str):
                _fail(f"{where} has a malformed error")

    _check_sequence(steps, data["language"])
    _check_ending(data["status"], steps)

    if max_bytes is not None and measured_size(data, max_bytes) is None:
        _fail(f"the trace is larger than {max_bytes} bytes")
    return data
