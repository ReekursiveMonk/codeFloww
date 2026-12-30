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
        self._classes: dict[type, bool] = {}  # which classes can be read safely

    def value(self, obj: object, heap: dict, depth: int = 0) -> dict:
        kind = _TYPE(obj)
        if kind in (int, float, str, bool, type(None)):
            return {"k": "prim", "t": kind.__name__, "v": _clip(repr(obj))}
        # An exact type check, not isinstance: isinstance falls back to reading
        # obj.__class__, which runs a class's own __getattribute__.
        if kind is _FUNCTION:
            return {"k": "func", "name": obj.__name__}
        if kind in (list, tuple, set, dict) and depth < MAX_DEPTH:
            return self._ref(obj, heap, lambda: self._container(obj, heap, depth + 1))
        if depth < MAX_DEPTH and _readable_class(kind, self._classes):
            return self._ref(obj, heap, lambda: _instance(self, obj, kind, heap, depth + 1))
        # Never use repr() here: it can run user code and often embeds addresses.
        name = _NAME_OF(kind)
        return {"k": "other", "t": name, "v": f"<{name}>"}

    def _ref(self, obj: object, heap: dict, build) -> dict:
        if id(obj) not in self._ids:
            self._ids[id(obj)] = len(self._ids) + 1
            self._alive.append(obj)
        ref = self._ids[id(obj)]
        key = str(ref)
        if key not in heap:
            heap[key] = {}  # placeholder first, so cycles terminate
            heap[key] = build()
        return {"k": "ref", "id": ref}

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
                # String hashing is randomised per process, so sets are sorted.
                # repr only for builtin scalars: on anything else it could run
                # the program's own __repr__.
                items.sort(key=_set_order)
            result = {
                "type": type(obj).__name__,
                "items": [self.value(i, heap, depth) for i in items[:MAX_ITEMS]],
            }
        if truncated:
            result["truncated"] = True
        return result


# ------------------------------------------------------------ class instances
#
# Instances of classes the recorded program defined are shown field by field.
# Reading them must never run the program's code: no properties, getters,
# __getattr__, __repr__ or __eq__. So fields are read only through the two
# C-level descriptors CPython itself uses for plain attributes:
#   * the instance-dict getset descriptor that `type` creates for a class, and
#   * member descriptors, which is how __slots__ are stored.
# Anything else makes the class unreadable, and its instances are shown by
# class name only, exactly as before.

USER_MODULE = "__main__"
# Captured when the recorder is imported, before any recorded code runs, so a
# program that reassigns builtins.type or the `types` module cannot change what
# these checks mean.
_TYPE = type
_OBJECT = object
_DICT = dict
_STR = str
_GETSET = types.GetSetDescriptorType
_MEMBER = types.MemberDescriptorType
_FUNCTION = types.FunctionType
_MRO_OF = type.__dict__["__mro__"].__get__
_NAMESPACE_OF = type.__dict__["__dict__"].__get__
_NAME_OF = type.__dict__["__name__"].__get__
# Attributes whose presence means the class customises how attributes are found.
_CUSTOM_LOOKUP = ("__getattribute__", "__getattr__", "__dict__")


_SCALARS = (int, float, str, bool, type(None))


def _set_order(item: object) -> tuple:
    kind = _TYPE(item)
    if kind in _SCALARS or (kind is tuple and all(_set_order(i)[0] == 0 for i in item)):
        return (0, repr(item))
    return (1, _NAME_OF(kind))


# ------------------------------------------------------- exception messages
#
# A program's exception must be described without running the program's code:
# a user-defined __str__ or __repr__, or the __str__/__repr__ of an object passed
# as an argument, could print, loop, raise or change state while CodeFlow is
# only trying to report what went wrong.
#
# Builtin exceptions whose arguments and stored fields are all plain values are
# formatted by their own C implementation, so their messages are exactly
# Python's ("list index out of range", "[Errno 2] ..."). Everything else gets a
# message built here from the arguments, the way BaseException.__str__ builds
# one, with any value that is not a plain builtin shown as <TypeName>.

_ARGS_OF = BaseException.__dict__["args"].__get__
_TEXT = str
_PLAIN = (int, float, complex, str, bytes, bool, type(None))
_PLAIN_CONTAINERS = (tuple, list)
_KEY_ERROR = KeyError
_FLAGS_OF = type.__dict__["__flags__"].__get__
_HEAP_TYPE = 1 << 9  # Py_TPFLAGS_HEAPTYPE: set on every class defined in Python code


def _plain(value: object, depth: int = 0) -> bool:
    """True when repr() of `value` can only run CPython's own code."""
    kind = _TYPE(value)
    if kind in _PLAIN:
        return True
    if kind in _PLAIN_CONTAINERS and depth < 3 and len(value) <= 50:
        return all(_plain(item, depth + 1) for item in value)
    return False


def _shown(value: object, quoted: bool) -> str:
    if not _plain(value):
        return f"<{_NAME_OF(_TYPE(value))}>"
    try:
        return repr(value) if quoted else _TEXT(value)
    except ValueError:  # e.g. an int too long to convert to text
        return f"<{_NAME_OF(_TYPE(value))}>"


def exception_type_name(exc: BaseException) -> str:
    return _NAME_OF(_TYPE(exc))


def exception_message(exc: BaseException) -> str:
    """The exception's message, without running any of the program's code."""
    cls = _TYPE(exc)
    mro = _MRO_OF(cls)
    try:
        args = _ARGS_OF(exc)
    except Exception:  # not a BaseException at all
        return f"<{_NAME_OF(cls)}>"
    # Built into CPython: no class in the chain was defined in Python code, so
    # their __str__ is CPython's own.
    builtin = all(not _FLAGS_OF(c) & _HEAP_TYPE for c in mro)
    if builtin and _plain(args) and _plain_fields(exc, cls, mro):
        try:
            return _clip(_TEXT(exc))
        except Exception:
            pass
    # What BaseException.__str__ does, using only plain values.
    if len(args) == 0:
        return ""
    if len(args) == 1:
        # KeyError, and classes built on it, show their single argument quoted.
        return _clip(_shown(args[0], quoted=_KEY_ERROR in mro))
    return _clip("(" + ", ".join(_shown(a, quoted=True) for a in args) + ")")


def _plain_fields(exc: BaseException, cls: type, mro: tuple) -> bool:
    """Builtin exceptions keep extra fields (filename, msg, ...) in member slots."""
    for base in mro:
        for descriptor in _NAMESPACE_OF(base).values():
            if _TYPE(descriptor) is _MEMBER:
                try:
                    value = descriptor.__get__(exc, cls)
                except AttributeError:
                    continue
                if not _plain(value):
                    return False
    return True


def _readable_class(cls: type, cache: dict) -> bool:
    known = cache.get(cls)
    if known is None:
        known = cache[cls] = _check_class(cls)
    return known


def _check_class(cls: type) -> bool:
    # type(cls) is checked first: every attribute read below goes through the
    # metaclass, and only plain `type` is known not to run Python code there.
    if _TYPE(cls) is not _TYPE:
        return False
    mro = _MRO_OF(cls)
    if not mro or mro[-1] is not _OBJECT:
        return False
    for base in mro[:-1]:
        if _TYPE(base) is not _TYPE:
            return False
        namespace = _NAMESPACE_OF(base)
        if namespace.get("__module__") != USER_MODULE:
            return False  # a builtin or imported class in the chain: not the program's own
        for name in _CUSTOM_LOOKUP:
            entry = namespace.get(name)
            if name == "__dict__":
                # `type` puts a getset descriptor here; anything else replaced it.
                if entry is not None and _TYPE(entry) is not _GETSET:
                    return False
            elif entry is not None:
                return False
    return True


def _instance(serializer: "_Serializer", obj: object, cls: type, heap: dict, depth: int) -> dict:
    fields: list[dict] = []
    seen: set[str] = set()
    truncated = False
    mro = _MRO_OF(cls)

    def add(name: object, value: object) -> bool:
        nonlocal truncated
        if _TYPE(name) is not _STR or name in seen or name.startswith("__"):
            return True
        if len(fields) >= MAX_ITEMS:
            truncated = True
            return False
        seen.add(name)
        fields.append({"name": _clip(name), "value": serializer.value(value, heap, depth)})
        return True

    for base in mro[:-1]:
        descriptor = _NAMESPACE_OF(base).get("__dict__")
        if _TYPE(descriptor) is _GETSET:
            attributes = descriptor.__get__(obj, cls)
            if _TYPE(attributes) is _DICT:
                for name, value in list(attributes.items()):
                    if not add(name, value):
                        break
            break
    for base in mro[:-1]:
        for name, descriptor in list(_NAMESPACE_OF(base).items()):
            if _TYPE(descriptor) is not _MEMBER:
                continue
            try:
                value = descriptor.__get__(obj, cls)
            except AttributeError:
                continue  # a slot that was never assigned
            if not add(name, value):
                break
    result = {"type": "object", "className": _clip(_NAME_OF(cls)), "fields": fields}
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
                         error={"type": exception_type_name(value), "message": exception_message(value)})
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
