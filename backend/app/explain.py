"""Beginner-facing explanations, derived from a trace and nothing else.

This is a deliberate port of frontend/src/core/{format,diff,outcome,explain}.ts.
Both implementations exist because the frontend explains Phase 1's recorded
samples offline while the backend serves /api/explain; neither may contradict
the other, so backend/tests/test_explain_parity.py runs the TypeScript original
and this port over the same traces and requires identical output.

No AI is involved. Every sentence here is a consequence of what the trace says
happened, which is why the output can be trusted next to the visualization.
"""
from __future__ import annotations

from typing import Any, Iterable

Step = dict[str, Any]
Trace = dict[str, Any]

ERROR_HELP: dict[str, str] = {
    "IndexError": "The program asked for a position that is not in the list. "
                  "Positions start at 0, so the last one is the length minus 1.",
    "ZeroDivisionError": "A number was divided by zero, which has no result.",
    "NameError": "A name was used before anything was stored in it. "
                 "Check the spelling and the order of your lines.",
    "TypeError": "An operation was used on a kind of value that does not support it.",
    "KeyError": "The dictionary does not contain that key.",
    "RecursionError": "The function kept calling itself without reaching a stopping case.",
}


# --------------------------------------------------------------- formatting

def format_value(value: dict, heap: dict, seen: tuple[int, ...] = ()) -> str:
    """Renders a value the way Python would print it."""
    kind = value["k"]
    if kind in ("prim", "other"):
        return value["v"]
    if kind == "func":
        return f"function {value['name']}"

    obj = heap.get(str(value["id"]))
    if not obj:
        return "…"
    if value["id"] in seen:
        return "[…]"
    nxt = (*seen, value["id"])
    more = ", …" if obj.get("truncated") else ""

    if obj["type"] == "dict":
        body = ", ".join(
            f"{format_value(k, heap, nxt)}: {format_value(v, heap, nxt)}"
            for k, v in obj["entries"]
        )
        return f"{{{body}{more}}}"

    items = obj["items"]
    body = ", ".join(format_value(item, heap, nxt) for item in items)
    if obj["type"] == "list":
        return f"[{body}{more}]"
    if obj["type"] == "tuple":
        return f"({body},)" if len(items) == 1 else f"({body}{more})"
    return f"{{{body}{more}}}" if items else "set()"


def same_value(a: dict, b: dict) -> bool:
    if a["k"] == "ref" and b["k"] == "ref":
        return a["id"] == b["id"]
    if a["k"] == "func" and b["k"] == "func":
        return a["name"] == b["name"]
    if a["k"] == "prim" and b["k"] == "prim":
        return a["t"] == b["t"] and a["v"] == b["v"]
    if a["k"] == "other" and b["k"] == "other":
        return a["t"] == b["t"] and a["v"] == b["v"]
    return False


def frame_label(name: str) -> str:
    return "Main program" if name == "<module>" else f"{name}()"


def top_frame(step: Step) -> dict:
    return step["frames"][-1]


# ------------------------------------------------------------------- diffing

def find_swap(before: list[str], after: list[str]) -> tuple[int, int] | None:
    """Two positions that exchanged values, if that is the only difference."""
    if len(before) != len(after):
        return None
    moved = [i for i in range(len(before)) if before[i] != after[i]]
    if len(moved) != 2:
        return None
    a, b = moved
    return (a, b) if before[a] == after[b] and before[b] == after[a] else None


def changes_at(trace: Trace, index: int) -> list[dict]:
    """Everything observably different between snapshot `index - 1` and `index`."""
    steps = trace["steps"]
    if index <= 0 or index >= len(steps):
        return []
    step, previous = steps[index], steps[index - 1]
    changes: list[dict] = []
    reported: set[int] = set()

    for frame in step["frames"]:
        old = next((f for f in previous["frames"] if f["id"] == frame["id"]), None)
        if old is None:
            continue  # a new call: its parameters are not "changes"
        for variable in frame["locals"]:
            name, value = variable["name"], variable["value"]
            was = next((v["value"] for v in old["locals"] if v["name"] == name), None)
            after = format_value(value, step["heap"])
            if was is None:
                changes.append({"kind": "new", "frameId": frame["id"], "name": name, "after": after})
            elif not same_value(was, value):
                changes.append({
                    "kind": "update", "frameId": frame["id"], "name": name,
                    "before": format_value(was, previous["heap"]), "after": after,
                })
            elif value["k"] == "ref" and value["id"] not in reported:
                before = format_value(was, previous["heap"])
                if before != after:
                    reported.add(value["id"])

                    def items(snapshot: Step, object_id: int = value["id"]) -> list[str]:
                        obj = snapshot["heap"].get(str(object_id))
                        if not obj or obj["type"] == "dict":
                            return []
                        return [format_value(i, snapshot["heap"]) for i in obj["items"]]

                    changes.append({
                        "kind": "mutate", "frameId": frame["id"], "name": name,
                        "objectId": value["id"], "before": before, "after": after,
                        "swapped": find_swap(items(previous), items(step)),
                    })
        # A name can leave a scope (`del`, the end of an `except ... as` block).
        current_names = {v["name"] for v in frame["locals"]}
        for variable in old["locals"]:
            if variable["name"] not in current_names:
                changes.append({
                    "kind": "removed", "frameId": frame["id"], "name": variable["name"],
                    "before": format_value(variable["value"], previous["heap"]),
                })

    if len(step["stdout"]) > len(previous["stdout"]):
        changes.append({"kind": "output", "text": step["stdout"][len(previous["stdout"]):]})
    return changes


def line_that_ran(trace: Trace, index: int) -> dict | None:
    """The line whose execution led to snapshot `index`, if one finished."""
    steps = trace["steps"]
    if index <= 0 or index >= len(steps):
        return None
    previous = steps[index - 1]
    if previous["event"] == "line":
        return {"line": previous["line"], "frameId": top_frame(previous)["id"]}
    if previous["event"] == "return":
        # Control is back in the caller, which now finishes the line that called.
        frames = previous["frames"]
        caller = frames[-2] if len(frames) >= 2 else None
        if caller and steps[index]["event"] != "call":
            return {"line": caller["line"], "frameId": caller["id"]}
    return None


def outcome_at(trace: Trace, index: int) -> dict | None:
    """What a condition or `for` header decided, read from where execution went."""
    steps = trace["steps"]
    if index <= 0 or index >= len(steps):
        return None
    step, previous = steps[index], steps[index - 1]
    if previous["event"] != "line" or step["event"] != "line":
        return None
    if top_frame(step)["id"] != top_frame(previous)["id"]:
        return None

    branch = next((b for b in trace["structure"]["branches"] if b["line"] == previous["line"]), None)
    if branch and branch["bodyStart"] != branch["line"]:
        inside = branch["bodyStart"] <= step["line"] <= branch["bodyEnd"]
        return {"kind": "branch", "branch": branch, "result": inside}

    loop = next((l for l in trace["structure"]["loops"]
                 if l["kind"] == "for" and l["line"] == previous["line"]), None)
    if loop and loop["bodyStart"] != loop["line"]:
        inside = loop["bodyStart"] <= step["line"] <= loop["endLine"]
        return {"kind": "loop", "loop": loop, "entered": inside}
    return None


# --------------------------------------------------------------- explaining

def source_line(trace: Trace, line: int) -> str:
    lines = trace["source"].split("\n")
    return lines[line - 1].strip() if 0 <= line - 1 < len(lines) else ""


def explain(trace: Trace, index: int) -> dict:
    """One step, in words a beginner can follow."""
    step = trace["steps"][index]
    ran = line_that_ran(trace, index)
    details: list[str] = []

    outcome = outcome_at(trace, index)
    if outcome and outcome["kind"] == "branch":
        test = outcome["branch"]["test"]
        is_while = outcome["branch"]["kind"] == "while"
        if outcome["result"]:
            where = "loop" if is_while else "indented block"
            details.append(f"The condition `{test}` was true, so Python went into the {where}.")
        else:
            where = "past the loop" if is_while else "that block"
            details.append(f"The condition `{test}` was false, so Python skipped {where}.")
    elif outcome and outcome["kind"] == "loop":
        header = outcome["loop"]["header"]
        details.append(
            f"`{header}` had another item, so a new pass of the loop began."
            if outcome["entered"]
            else f"`{header}` had no items left, so the loop ended."
        )

    for change in changes_at(trace, index):
        if change["kind"] == "new":
            details.append(f"`{change['name']}` was created with the value `{change['after']}`.")
        elif change["kind"] == "update":
            details.append(f"`{change['name']}` changed from `{change['before']}` to `{change['after']}`.")
        elif change["kind"] == "mutate":
            if change["swapped"]:
                a, b = change["swapped"]
                details.append(f"Positions {a} and {b} of `{change['name']}` traded places.")
            else:
                details.append(
                    f"The contents of `{change['name']}` changed from "
                    f"`{change['before']}` to `{change['after']}`."
                )
        elif change["kind"] == "removed":
            details.append(f"`{change['name']}` no longer exists.")
        else:
            text = change["text"]
            if text.endswith("\n"):
                text = text[:-1]
            details.append(f"The program printed `{text}`.")

    frame = top_frame(step)
    code = source_line(trace, step["line"])
    nxt = f"Next, line {step['line']} runs: `{code}`"
    if ran:
        title = f"After line {ran['line']}"
    elif index == 0:
        title = "Ready to start"
    else:
        title = f"Inside {frame_label(frame['name'])}"

    if step["event"] == "call":
        args = ", ".join(
            f"`{v['name']} = {format_value(v['value'], step['heap'])}`" for v in frame["locals"]
        )
        title = f"Entered {frame['name']}()"
        details.append(
            f"A new call to `{frame['name']}` started{f' with {args}' if args else ''}. "
            "It gets its own separate variables."
        )
        nxt = "Next, the first line inside the function runs."
    elif step["event"] == "return" and step.get("returnValue") is not None:
        title = f"{frame['name']}() is returning"
        frames = step["frames"]
        caller = frames[-2] if len(frames) >= 2 else None
        destination = (
            f"{frame_label(caller['name'])} at line {caller['line']}" if caller else "the caller"
        )
        value = format_value(step["returnValue"], step["heap"])
        nxt = f"Next, `{value}` goes back to {destination}."
    elif step["event"] == "exception" and step.get("error"):
        error = step["error"]
        title = f"Error on line {step['line']}"
        details.append(f"`{error['type']}: {error['message']}`")
        details.append(ERROR_HELP.get(error["type"], "Python could not complete this line."))
        last = index == len(trace["steps"]) - 1
        nxt = ("The program stopped here." if trace["status"] == "error" and last
               else "Next, Python looks for code that handles this error.")
    elif step["event"] == "end":
        title = "Program finished"
        nxt = "There are no more lines to run."

    if trace["status"] == "truncated" and index == len(trace["steps"]) - 1:
        nxt = "Recording stopped at the step limit. The program may never finish."

    if not details:
        if index == 0:
            details.append("Nothing has run yet. Step forward to run the first line.")
        elif ran:
            details.append("No variables changed and nothing was printed.")
        else:
            details.append("The function is ready to run its first line.")

    return {"title": title, "details": details, "next": nxt}


def explain_all(trace: Trace, indexes: Iterable[int] | None = None) -> list[dict]:
    chosen = range(len(trace["steps"])) if indexes is None else indexes
    return [{"index": i, **explain(trace, i)} for i in chosen]
