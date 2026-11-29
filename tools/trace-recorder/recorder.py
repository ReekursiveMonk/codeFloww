"""Records a real execution trace of a Python program using sys.settrace.

WARNING: this module is NOT a sandbox. It runs code with the full privileges of
the calling process. Two callers are intended:

  * tools/trace-recorder/record_samples.py, a development tool, on CodeFlow's own
    sample programs only;
  * backend/app/sandbox/runner.py, which runs INSIDE an isolated container.

Never call it on untrusted input from an ordinary process.

The limits here (steps, output, time) keep a trace small and bounded. They are
not security controls: a program that ignores them is stopped by the container,
not by this file.
"""
from __future__ import annotations

import ast
import contextlib
import io
import platform
import sys
import time
import types

FILENAME = "<codeflow>"
TRACE_VERSION = 1
MAX_ITEMS = 100
MAX_DEPTH = 6
MAX_TEXT = 200
MAX_OUTPUT = 10_000


class _Stop(BaseException):
    """Base for our own limits.

    Deriving from BaseException means an `except Exception:` inside the recorded
    program cannot swallow the stop and keep running.
    """


class _StepLimit(_Stop):
    """Too many snapshots."""


class _TimeLimit(_Stop):
    """The recorder ran past its deadline."""


class _OutputLimit(_Stop):
    """The program printed more than the cap allows."""


class _CappedOutput(io.StringIO):
    """Collects printed text, and stops the program once the cap is reached.

    Without a cap a loop that prints would grow this buffer until the container
    ran out of memory, which costs a whole execution slot to learn nothing.
    """

    def __init__(self, cap: int) -> None:
        super().__init__()
        self._cap = cap
        self._written = 0

    def write(self, text: str) -> int:  # type: ignore[override]
        room = self._cap - self._written
        self._written += len(text)
        if len(text) > room:
            if room > 0:
                super().write(text[:room])  # keep the part that fits
            raise _OutputLimit()
        return super().write(text)


def _clip(text: str) -> str:
    return text if len(text) <= MAX_TEXT else text[:MAX_TEXT] + "..."


class _Serializer:
    """Gives objects small, stable ids in order of first appearance."""

    def __init__(self) -> None:
        self._ids: dict[int, int] = {}
        self._alive: list[object] = []  # stops CPython from reusing id()

    def value(self, obj: object, heap: dict, depth: int = 0) -> dict:
        kind = type(obj)
        if kind in (int, float, str, bool, type(None)):
            return {"k": "prim", "t": kind.__name__, "v": _clip(repr(obj))}
        if isinstance(obj, types.FunctionType):
            return {"k": "func", "name": obj.__name__}
        if kind in (list, tuple, set, dict) and depth < MAX_DEPTH:
            if id(obj) not in self._ids:
                self._ids[id(obj)] = len(self._ids) + 1
                self._alive.append(obj)
            ref = self._ids[id(obj)]
            key = str(ref)
            if key not in heap:
                heap[key] = {}  # placeholder first, so cycles terminate
                heap[key] = self._container(obj, heap, depth + 1)
            return {"k": "ref", "id": ref}
        # Never use repr() here: it can run user code and often embeds addresses.
        return {"k": "other", "t": kind.__name__, "v": f"<{kind.__name__}>"}

    def _container(self, obj, heap: dict, depth: int) -> dict:
        truncated = len(obj) > MAX_ITEMS
        if type(obj) is dict:
            entries = [
                [self.value(k, heap, depth), self.value(v, heap, depth)]
                for k, v in list(obj.items())[:MAX_ITEMS]
            ]
            result = {"type": "dict", "entries": entries}
        else:
            items = list(obj)
            if type(obj) is set:
                items.sort(key=repr)  # string hashing is randomised per process
            result = {
                "type": type(obj).__name__,
                "items": [self.value(i, heap, depth) for i in items[:MAX_ITEMS]],
            }
        if truncated:
            result["truncated"] = True
        return result


def analyze(source: str) -> dict:
    """Static facts about the source: loops, conditions and subscripts."""
    loops, branches, subscripts = [], [], []
    lines = source.split("\n")
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, (ast.For, ast.While)):
            kind = "for" if isinstance(node, ast.For) else "while"
            if kind == "for":
                header = (f"for {ast.get_source_segment(source, node.target)} in "
                          f"{ast.get_source_segment(source, node.iter)}")
            else:
                header = f"while {ast.get_source_segment(source, node.test)}"
            loops.append({
                "kind": kind, "line": node.lineno,
                "bodyStart": node.body[0].lineno,
                "endLine": node.body[-1].end_lineno, "header": header,
            })
        if isinstance(node, (ast.If, ast.While)):
            branch = {
                "kind": "if" if isinstance(node, ast.If) else "while",
                "line": node.lineno, "bodyStart": node.body[0].lineno,
                "bodyEnd": node.body[-1].end_lineno,
                "test": ast.get_source_segment(source, node.test),
            }
            if isinstance(node, ast.If) and node.orelse:
                # Where the other side of the decision lives. Static structure
                # only: whether it ran is read from the steps, never assumed.
                first = node.orelse[0]
                branch["orelseStart"] = first.lineno
                branch["orelseEnd"] = node.orelse[-1].end_lineno
                is_elif = (len(node.orelse) == 1 and isinstance(first, ast.If)
                           and lines[first.lineno - 1].lstrip().startswith("elif"))
                branch["orelseKind"] = "elif" if is_elif else "else"
            branches.append(branch)
        if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name):
            index = _simple_index(node.slice)
            if index is not None:
                subscripts.append({"line": node.lineno, "array": node.value.id,
                                   "name": index[0], "offset": index[1]})
    loops.sort(key=lambda item: item["line"])
    branches.sort(key=lambda item: item["line"])
    unique = {(s["line"], s["array"], s["name"] or "", s["offset"]): s for s in subscripts}
    return {"loops": loops, "branches": branches,
            "subscripts": [unique[key] for key in sorted(unique)]}


def _simple_index(node: ast.expr):
    """Returns (name, offset) for `i`, `i + 1`, `i - 1` or `2`; otherwise None."""
    if isinstance(node, ast.Name):
        return node.id, 0
    if isinstance(node, ast.Constant) and type(node.value) is int:
        return None, node.value
    if (isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub))
            and isinstance(node.left, ast.Name)
            and isinstance(node.right, ast.Constant) and type(node.right.value) is int):
        sign = 1 if isinstance(node.op, ast.Add) else -1
        return node.left.id, sign * node.right.value
    return None


def record(source: str, max_steps: int = 1000, **options) -> dict:
    """Runs `source` and returns a trace of what really happened.

    Raises SyntaxError when the source does not compile: a program that never ran
    has no trace, so the caller decides how to report that.
    """
    return record_detailed(source, max_steps, **options)[0]


def record_detailed(
    source: str,
    max_steps: int = 1000,
    *,
    stdin: str = "",
    max_output: int = MAX_OUTPUT,
    time_limit: float | None = None,
) -> tuple[dict, str]:
    """Like `record`, and also says why recording stopped.

    The reason is one of: "completed", "error", "steps", "time", "output".
    It is returned separately because the trace format has no field for it —
    `Trace.status` describes the trace, not the limit that ended it.
    """
    code = compile(source, FILENAME, "exec")
    structure = analyze(source)

    serializer = _Serializer()
    steps: list[dict] = []
    frame_ids: dict[types.FrameType, int] = {}
    unwinding: set[types.FrameType] = set()
    output = _CappedOutput(max_output)
    reported: list[BaseException] = []
    deadline = None if time_limit is None else time.monotonic() + time_limit
    next_frame_id = 0

    def is_traced(frame) -> bool:
        name = frame.f_code.co_name
        return frame.f_code.co_filename == FILENAME and (
            name == "<module>" or not name.startswith("<"))

    def snapshot(frame, event: str, **extra) -> None:
        if len(steps) >= max_steps:
            raise _StepLimit()
        # Checked here because every recorded step passes through this function.
        if deadline is not None and time.monotonic() > deadline:
            raise _TimeLimit()
        heap: dict = {}
        chain = []
        current = frame
        while current is not None:
            if is_traced(current):
                chain.append(current)
            current = current.f_back
        frames = []
        for item in reversed(chain):
            local_vars = [
                {"name": name, "value": serializer.value(value, heap)}
                for name, value in list(item.f_locals.items())
                if not name.startswith("__")
            ]
            frames.append({"id": frame_ids[item], "name": item.f_code.co_name,
                           "line": item.f_lineno, "locals": local_vars})
        if "returned" in extra:
            extra["returnValue"] = serializer.value(extra.pop("returned"), heap)
        steps.append({"event": event, "line": frame.f_lineno, "frames": frames,
                      "heap": heap, "stdout": output.getvalue()[:max_output], **extra})

    def tracer(frame, event, arg):
        nonlocal next_frame_id
        if not is_traced(frame):
            return None
        is_module = frame.f_code.co_name == "<module>"
        if event == "call":
            next_frame_id += 1
            frame_ids[frame] = next_frame_id
            if not is_module:
                snapshot(frame, "call")
        elif event == "line":
            unwinding.discard(frame)
            snapshot(frame, "line")
        elif event == "exception":
            # Report an exception once, where it started, not in every caller.
            kind, value, _ = arg
            if not any(value is seen for seen in reported):
                reported.append(value)
                snapshot(frame, "exception",
                         error={"type": kind.__name__, "message": _clip(str(value))})
            unwinding.add(frame)
        elif event == "return":
            if frame in unwinding:
                unwinding.discard(frame)
            elif not is_module:
                snapshot(frame, "return", returned=arg)
            else:
                snapshot(frame, "end")
            frame_ids.pop(frame, None)
        return tracer

    status, reason = "completed", "completed"
    previous_trace = sys.gettrace()
    previous_stdin = sys.stdin
    namespace = {"__name__": "__main__"}
    try:
        with contextlib.redirect_stdout(output):
            # The program reads the input it was given, never the real stdin.
            sys.stdin = io.StringIO(stdin)
            sys.settrace(tracer)
            try:
                exec(code, namespace)
            finally:
                sys.settrace(previous_trace)
                sys.stdin = previous_stdin
    except _StepLimit:
        status, reason = "truncated", "steps"
    except _TimeLimit:
        status, reason = "truncated", "time"
    except _OutputLimit:
        status, reason = "truncated", "output"
    except (Exception, SystemExit):
        # SystemExit is included so that a program calling exit() does not take
        # the recorder down with it. Anything not derived from Exception, such as
        # the sandbox runner's wall-clock alarm, is deliberately left to escape.
        status, reason = "error", "error"

    trace = {"version": TRACE_VERSION, "language": "python",
             "runtime": f"CPython {platform.python_version()}", "source": source,
             "status": status, "structure": structure, "steps": steps}
    return trace, reason
