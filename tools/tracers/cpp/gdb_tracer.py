"""Records one C or C++ program as a CodeFlow trace (shared/trace.ts).

Runs INSIDE gdb, inside the C or C++ sandbox container, started by
lang_runner.py after the program has been compiled with `gcc`/`g++ -g -O0`:

    gdb -nx -batch -x gdb_tracer.py

Settings come from CODEFLOW_* environment variables. The result is one JSON
object written to CODEFLOW_RESULT: { runtime, reason, steps, error, stderr }.

How it records:
  * A breakpoint on every statement of the program's own file; the program
    runs from one to the next. Library code (std::vector, iostream) has no
    breakpoints, so it is never shown, while the program's own functions stop
    however they are reached.
  * A FinishBreakpoint on every call the program makes into its own functions
    reports the value the function returned, as the compiler's ABI left it.
  * Values are read from memory only. No function of the program is called and
    no expression is evaluated. Standard containers are read by the libstdc++
    pretty printers, which also only read memory.
  * A local variable is shown from the line after its declaration, so the
    garbage an uninitialised stack slot holds is never presented as a value.
  * A pointer to an array is shown as that array: the array of a calling
    function (a parameter `int a[]` is a pointer), or a block reserved with
    malloc or new[], whose length blocks.c noted. A pointer into the middle of
    one is shown as `&a[3]`. Any other pointer is shown as its address.
  * What `new T` made is one object, whatever type the pointer has. A pointer
    or reference to a base class shows the object by its real class, which the
    object's own type information names.
  * A union is one piece of memory: every member shows what that memory reads
    as. Which member the program means is not recorded anywhere, so a pointer
    in a union is not followed.
  * The program's global variables are listed with the outermost call, main.
"""
from __future__ import annotations

import json
import os
import re
import struct
import time

import gdb  # type: ignore  (provided by gdb)

ENV = os.environ
PROGRAM = ENV["CODEFLOW_PROGRAM"]
SOURCE = ENV["CODEFLOW_SOURCE"]
WORKDIR = ENV["CODEFLOW_WORKDIR"]
MAX_STEPS = int(ENV.get("CODEFLOW_MAX_STEPS", "1000"))
MAX_OUTPUT = int(ENV.get("CODEFLOW_MAX_OUTPUT", "10000"))
DEADLINE = time.monotonic() + float(ENV.get("CODEFLOW_SECONDS", "15"))
RESULT = ENV["CODEFLOW_RESULT"]
MAX_TRACE = int(ENV.get("CODEFLOW_MAX_TRACE", "4000000"))
NULL = "NULL" if ENV.get("CODEFLOW_LANGUAGE") == "c" else "nullptr"
MAX_ITEMS = 100
MAX_DEPTH = 6
MAX_TEXT = 200

STDOUT = os.path.join(WORKDIR, "stdout.txt")
STDERR = os.path.join(WORKDIR, "stderr.txt")
STDIN = os.path.join(WORKDIR, "stdin.txt")
SOURCE_BASENAME = os.path.basename(SOURCE)
with open(SOURCE, encoding="utf-8") as handle:
    SOURCE_LINES = handle.read().split("\n")
CODE = re.sub(r"//[^\n]*|/\*.*?\*/|\"(?:\\\\.|[^\"\\\\])*\"", "", "\n".join(SOURCE_LINES), flags=re.S)


def clip(text: str) -> str:
    return text if len(text) <= MAX_TEXT else text[: MAX_TEXT - 1] + "…"


def read_text(path: str) -> str:
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            return handle.read()
    except OSError:
        return ""


def finish(reason: str, steps: list, error: dict | None = None) -> None:
    runtime = ENV.get("CODEFLOW_COMPILER", "g++") + " " + ENV.get("CODEFLOW_COMPILER_VERSION", "") + " / gdb " + gdb.VERSION.split()[0]
    with open(RESULT, "w", encoding="utf-8") as handle:
        json.dump({"runtime": runtime.strip(), "reason": reason, "steps": steps, "error": error,
                   "stderr": read_text(STDERR)[-2000:]}, handle)
    try:
        gdb.execute("kill", to_string=True)
    except gdb.error:
        pass
    gdb.execute("quit")


class Stop(Exception):
    def __init__(self, reason: str, error: dict | None = None) -> None:
        super().__init__(reason)
        self.reason = reason
        self.error = error


# ---------------------------------------------------------------- values

_heap_ids: dict[tuple[int, str], int] = {}


def heap_id(address: int, type_name: str) -> int:
    key = (address, type_name)
    if key not in _heap_ids:
        _heap_ids[key] = len(_heap_ids) + 1
    return _heap_ids[key]


_DEFAULT_ARGS = ("std::allocator<", "std::less<", "std::char_traits<", "std::hash<",
                 "std::equal_to<", "std::default_delete<")


def _split_template(name: str) -> tuple[str, list[str], str]:
    """`a<b, c<d>> e` -> ("a", ["b", "c<d>"], " e"). No template: (name, [], "")."""
    start = name.find("<")
    if start < 0:
        return name, [], ""
    depth, args, current = 0, [], ""
    for i in range(start + 1, len(name)):
        ch = name[i]
        if ch == "<":
            depth += 1
        elif ch == ">":
            if depth == 0:
                args.append(current.strip())
                return name[:start], args, name[i + 1:]
            depth -= 1
        elif ch == "," and depth == 0:
            args.append(current.strip())
            current = ""
            continue
        current += ch
    return name, [], ""


def short_type(name: str) -> str:
    """`std::vector<int, std::allocator<int> >` -> `vector<int>`, as a reader writes it."""
    def tidy(text: str) -> str:
        text = text.strip()
        if re.match(r"(const\s+)?std::(__cxx11::)?basic_string<char\b", text):
            return ("const " if text.startswith("const") else "") + "string"
        base, args, rest = _split_template(text)
        if args:
            kept = [tidy(a) for a in args if not a.removeprefix("const ").startswith(_DEFAULT_ARGS)]
            text = base + "<" + ", ".join(kept) + ">" + rest
        text = text.replace("std::__cxx11::", "").replace("std::", "")
        return re.sub(r"\s+([*&\[])", r"\1", text)
    return clip(tidy(name))


def prim(t: str, v: str, label: str) -> dict:
    return {"k": "prim", "t": t, "v": v, "label": label}


def other(t: str, v: str) -> dict:
    return {"k": "other", "t": clip(t), "v": clip(v)}


def quote(text: str) -> str:
    return clip(json.dumps(text, ensure_ascii=False))


def is_user_type(t) -> bool:
    # A type without a name (`union { ... } u;`, `typedef struct { ... } P;`) is the program's own.
    name = t.name or t.tag or ""
    return not name.startswith(("std::", "__gnu", "__"))


def class_name(t, written=None) -> str:
    """A struct, class or union as the program names it. `written` is the type before typedefs are resolved."""
    name = t.name or t.tag or (written.unqualified().name if written is not None else None) or ""
    if t.code == gdb.TYPE_CODE_UNION:
        return f"union {short_type(name)}".strip()
    return short_type(name) if name else "struct"


def derives_from(t, base) -> bool:
    return any(f.is_base_class and (str(f.type.strip_typedefs()) == str(base) or derives_from(f.type.strip_typedefs(), base))
               for f in t.fields())


def last_name(name: str) -> str:
    """`Square` in `shapes::Square<int>::~Square(int)`: the last part of a qualified name."""
    return re.sub(r"<.*>", "", name.split("(")[0]).split("::")[-1].lstrip("~")


ESCAPES = {0: "\\0", 9: "\\t", 10: "\\n", 13: "\\r", 39: "\\'", 92: "\\\\"}


def c_string(address: int) -> str:
    """The text at `address`, up to its ending zero, read in pieces that cannot
    run past the memory the program owns."""
    out = b""
    memory = gdb.selected_inferior()
    while len(out) < MAX_TEXT:
        size = min(16, 4096 - (address + len(out)) % 4096)
        piece = bytes(memory.read_memory(address + len(out), size))
        if 0 in piece:
            return (out + piece[: piece.index(0)]).decode("utf-8", "replace")
        out += piece
    return out.decode("utf-8", "replace")


def is_indexed(name: str) -> bool:
    """Whether the program ever writes `name[...]`, that is, uses it as an array."""
    return re.search(rf"\b{re.escape(name)}\s*\[", CODE) is not None


def read_scalar(v, t) -> dict | None:
    code = t.code
    name = t.name or ""
    if code == gdb.TYPE_CODE_BOOL:
        return prim("bool", "true" if int(v) else "false", "bool")
    if code == gdb.TYPE_CODE_CHAR or (code == gdb.TYPE_CODE_INT and name in ("char", "signed char", "unsigned char")):
        n = int(v)
        ch = chr(n & 0xFF)
        shown = ESCAPES.get(n) or (ch if 32 <= n < 127 else f"\\x{n & 0xFF:02x}")
        return prim("str", f"'{shown}'", name or "char")
    if code == gdb.TYPE_CODE_INT:
        return prim("int", str(int(v)), name or "int")
    if code == gdb.TYPE_CODE_FLT:
        return prim("float", repr(float(v)), name or "double")
    if code == gdb.TYPE_CODE_ENUM:
        return other(name or "enum", str(v))
    return None


class Reader:
    """Turns gdb values into trace values, filling one step's heap."""

    def __init__(self) -> None:
        self.heap: dict[str, dict] = {}
        # Arrays met so far, by address: (reference, element type, count, element size, name).
        self.arrays: dict[int, tuple[dict, str, int, int, str]] = {}
        self.blocks = reserved_blocks()
        self.name = ""
        self.function = ""  # the function whose variables are being read
        self.in_union = 0

    def value(self, v, depth: int = 0) -> dict:
        try:
            return self._value(v, depth)
        except (gdb.MemoryError, gdb.error, RuntimeError, ValueError, OverflowError):
            return other(str(v.type), "(unreadable)")

    def _value(self, v, depth: int) -> dict:
        t = v.type.strip_typedefs()
        if t.code == gdb.TYPE_CODE_REF or t.code == gdb.TYPE_CODE_RVALUE_REF:
            v = v.referenced_value()
            target = v.type.strip_typedefs()
            if target.code == gdb.TYPE_CODE_STRUCT and is_user_type(target) and depth < MAX_DEPTH and not self.in_union:
                return self.whole_object(v, target, depth, v.type)
            return self._value(v, depth)
        scalar = read_scalar(v, t)
        if scalar is not None:
            return scalar
        if t.code == gdb.TYPE_CODE_PTR:
            target = t.target().strip_typedefs()
            address = int(v)
            if address == 0:
                return prim("NoneType", NULL, short_type(str(v.type)))
            if self.in_union:
                return self.union_pointer(v, address, target)
            pointed = self.pointed(v, address, target, depth)
            if pointed is not None:
                return pointed
            if target.code == gdb.TYPE_CODE_INT and (target.name or "") in ("char",):
                return prim("str", quote(c_string(address)), "char*")
            if target.code == gdb.TYPE_CODE_STRUCT and is_user_type(target) and depth < MAX_DEPTH:
                return self.whole_object(v.dereference(), target, depth, v.type.strip_typedefs().target())
            return other(short_type(str(v.type)), hex(address))
        if t.code == gdb.TYPE_CODE_FUNC:
            return {"k": "func", "name": clip(str(v).split("<")[-1].rstrip(">").split("(")[0] or "function")}
        if depth >= MAX_DEPTH:
            return other(short_type(str(v.type)), "(not expanded)")
        address = int(v.address) if v.address is not None else id(v)
        if t.code == gdb.TYPE_CODE_ARRAY:
            low, high = t.range()
            return self.array(v, address, t.target(), high - low + 1, short_type(str(v.type)), depth, low)
        if t.code in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
            if self.in_union and not is_user_type(t):
                return other(short_type(str(v.type)), "(not read inside a union)")
            printed = self.printed(v, t, address, depth)
            if printed is not None:
                return printed
            if is_user_type(t):
                return self.struct(v, address, t, depth, v.type)
            return other(short_type(str(v.type)), short_type(str(v.type)))
        return other(short_type(str(v.type)), str(v)[:MAX_TEXT])

    def array(self, v, address: int, element, n: int, label: str, depth: int, low: int = 0) -> dict:
        """`n` elements starting at `address`, read through `v` (an array or a pointer)."""
        plain = element.strip_typedefs()
        ref = {"k": "ref", "id": heap_id(address, str(element) + "[]")}
        if str(ref["id"]) in self.heap:
            return ref
        if n > 1 or address not in self.arrays:
            self.arrays[address] = (ref, str(plain.unqualified()), n, max(1, plain.sizeof), self.name)
        self.heap[str(ref["id"])] = entry = {"type": "list", "items": [], "label": label}
        shown = min(n, MAX_ITEMS)
        if plain.code == gdb.TYPE_CODE_INT and (plain.name or "") == "char":
            # Text: the characters up to and including the one that ends it.
            raw = bytes(gdb.selected_inferior().read_memory(address, n))
            shown = min(shown, raw.index(0) + 1) if 0 in raw else shown
        entry["items"] = [self.value(v[low + i], depth + 1) for i in range(shown)]
        if n > MAX_ITEMS and shown == MAX_ITEMS:
            entry["truncated"] = True
        return ref

    def pointed(self, v, address: int, target, depth: int) -> dict | None:
        """What a pointer refers to, when that is an array of a known length."""
        kind = str(target.unqualified())
        known = self.arrays.get(address)
        if known and known[1] == kind:
            # `int *a` in swap(&v[0], &v[1]) points at one element; `int a[]` is the array.
            if self.name and known[4] and self.name != known[4] and not is_indexed(self.name):
                return other(short_type(str(v.type)), f"&{known[4]}[0]")
            return known[0]
        for start, (_, element, n, size, name) in self.arrays.items():
            if element == kind and name and start < address <= start + n * size and (address - start) % size == 0:
                return other(short_type(str(v.type)), f"&{name}[{(address - start) // size}]")
        size, made_by = self.blocks.get(address, (None, None))
        if size is None or target.code == gdb.TYPE_CODE_VOID or not target.sizeof:
            return None
        if target.code == gdb.TYPE_CODE_STRUCT and (made_by == FROM_NEW or size % target.sizeof):
            # One object, possibly of a larger class derived from `target`. Its
            # size says nothing about how many `target` would fit in it.
            return None
        n = size // target.sizeof
        if n < 2 or depth >= MAX_DEPTH:
            return None  # one element: a node or a single value, not an array
        return self.array(v, address, v.type.strip_typedefs().target(), n, f"{short_type(str(target.unqualified()))}[{n}]", depth)

    def store(self, address: int, type_name: str, entry: dict) -> dict:
        ident = heap_id(address, type_name)
        self.heap[str(ident)] = entry
        return {"k": "ref", "id": ident}

    def union_pointer(self, v, address: int, target) -> dict:
        """A pointer inside a union: its text or its address, since it may really be another member's bytes."""
        if target.code == gdb.TYPE_CODE_INT and (target.name or "") == "char":
            try:
                return prim("str", quote(c_string(address)), "char*")
            except (gdb.MemoryError, gdb.error, OverflowError):
                pass
        return other(short_type(str(v.type)), hex(address))

    def whole_object(self, v, t, depth: int, written) -> dict:
        """The object `v` is, or is the base part of: `Shape *p = new Square(5)` points at a Square."""
        # While an object is being built or destroyed, its type information is
        # not set yet or no longer right, so `this` has the class whose
        # constructor or destructor is running.
        building = self.name == "this" and last_name(self.function) == last_name(t.name or "")
        if not building:
            try:
                real = v.dynamic_type.strip_typedefs().unqualified()
                if str(real) != str(t.unqualified()) and derives_from(real, t.unqualified()):
                    whole = v.address.dynamic_cast(real.pointer()).dereference()
                    return self.struct(whole, int(whole.address), real, depth)
            except (gdb.MemoryError, gdb.error, RuntimeError):
                pass  # no type information: the pointer's own type is all there is to go by
        return self.struct(v, int(v.address), t, depth, written)

    def struct(self, v, address: int, t, depth: int, written=None) -> dict:
        t = t.unqualified()
        key = str(t)
        if not (t.name or t.tag):
            # Unnamed types all read `struct {...}`; an outer and an inner one can share an address.
            key += ",".join(f.name or "" for f in t.fields())
        ident = heap_id(address, key)
        ref = {"k": "ref", "id": ident}
        if str(ident) in self.heap:
            return ref
        name = class_name(t, written)
        self.heap[str(ident)] = {"type": "object", "className": name, "fields": []}
        fields: list[dict] = []
        truncated = False

        def collect(value, vtype) -> None:
            nonlocal truncated
            for field in vtype.fields():
                if field.is_base_class:
                    collect(value.cast(field.type), field.type.strip_typedefs())
                    continue
                if not field.name and hasattr(field, "bitpos") \
                        and field.type.strip_typedefs().code in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
                    # `union { int i; float f; };` in a struct: its members are used as the struct's own.
                    members(value[field], field.type.strip_typedefs())
                    continue
                if not field.name or not hasattr(field, "bitpos") or field.name.startswith("_vptr"):
                    continue  # static members and the vtable pointer
                if len(fields) >= MAX_ITEMS:
                    truncated = True
                    return
                fields.append({"name": clip(field.name), "value": self.value(value[field.name], depth + 1)})

        def members(value, vtype) -> None:
            union = vtype.code == gdb.TYPE_CODE_UNION
            self.in_union += union
            try:
                collect(value, vtype)
            finally:
                self.in_union -= union

        members(v, t)
        entry = {"type": "object", "className": name, "fields": fields}
        if truncated:
            entry["truncated"] = True
        self.heap[str(ident)] = entry
        return ref

    def printed(self, v, t, address: int, depth: int) -> dict | None:
        """A standard library value, read by its libstdc++ pretty printer."""
        name = t.name or ""
        if not name.startswith("std::"):
            return None
        if name.startswith("std::pair<"):
            return self.struct(v, address, t, depth)
        printer = gdb.default_visualizer(v)
        if printer is None:
            return None
        hint = printer.display_hint() if hasattr(printer, "display_hint") else None
        label = short_type(name)
        if hint == "string" or re.match(r"std::(__cxx11::)?basic_string<char", name):
            text = printer.to_string()
            if not isinstance(text, (str, gdb.Value)) and hasattr(text, "value"):
                text = text.value()  # a lazy string: the characters, as an array
            if isinstance(text, gdb.Value):
                text = text.string()
            return prim("str", quote(str(text)), "string")
        if not hasattr(printer, "children"):
            return other(label, str(printer.to_string())[:MAX_TEXT])
        children = []
        truncated = False
        for i, (_, child) in enumerate(printer.children()):
            if i >= MAX_ITEMS * (2 if hint == "map" else 1):
                truncated = True
                break
            children.append(child)
        def convert(c):
            if isinstance(c, gdb.Value):
                return self.value(c, depth + 1)
            if isinstance(c, bool):
                return prim("bool", "true" if c else "false", "bool")
            if isinstance(c, int):
                return prim("int", str(c), "int")
            return other("value", str(c))
        if hint == "map":
            entries = [[convert(children[i]), convert(children[i + 1])] for i in range(0, len(children) - 1, 2)]
            entry = {"type": "dict", "entries": entries, "label": label}
        elif re.match(r"std::(__debug::)?(unordered_)?(multi)?set<", name):
            entry = {"type": "set", "items": [convert(c) for c in children], "label": label}
        else:
            entry = {"type": "list", "items": [convert(c) for c in children], "label": label}
        if truncated:
            entry["truncated"] = True
        return self.store(address, name, entry)


FROM_NEW = 1  # blocks.c: made by `new T`, not by malloc or `new T[n]`


def reserved_blocks() -> dict[int, tuple[int, int]]:
    """Address, size and origin of every block the program holds from malloc or new (blocks.c)."""
    try:
        count = int(gdb.parse_and_eval("*(unsigned long*)&codeflow_block_count"))
        table = int(gdb.parse_and_eval("(unsigned long)&codeflow_blocks"))
        raw = bytes(gdb.selected_inferior().read_memory(table, count * 24)) if count else b""
    except (gdb.error, RuntimeError):
        return {}
    return {a: (n, kind) for a, n, kind in struct.iter_unpack("<QQQ", raw) if a}


# --------------------------------------------------------------- frames

def user_frames() -> list:
    """The program's own frames, outermost first."""
    out = []
    frame = gdb.newest_frame()
    while frame is not None:
        sal = frame.find_sal()
        if sal.symtab is not None and os.path.basename(sal.symtab.filename) == SOURCE_BASENAME and frame.function() is not None:
            out.append(frame)
        frame = frame.older()
    out.reverse()
    return out


_revealed: dict[int, set[str]] = {}


# Lines that have machine code; set once the program is loaded.
CODE_LINES: set[int] = set()
LINE_TABLE: list[tuple[int, int]] = []  # (address, line)


_last_lines: dict[int, int] = {}


def last_line(block) -> int:
    """The last source line with code inside this block."""
    if block.start not in _last_lines:
        _last_lines[block.start] = max((l for pc, l in LINE_TABLE if block.start <= pc < block.end), default=0)
    return _last_lines[block.start]


def frame_locals(frame, frame_id: int, line: int, previous: int | None, arguments_only: bool,
                 reader: Reader) -> list[dict]:
    """The frame's arguments and the locals whose declaration has run.

    A local is shown once execution has moved past its declaration: from the
    declaration's own line to a later one, or, for a declaration without code
    (`int x;`), across it. Stopping at a later line alone is not enough, because
    the compiler can place code for a later line (cleanup, `return`) earlier.
    """
    revealed = _revealed.setdefault(frame_id, set())
    try:
        block = frame.block()
    except RuntimeError:
        return []
    reader.function = frame.name() or ""
    found: dict[str, dict] = {}
    blocks: list[list[str]] = []
    args: list[str] = []
    while block is not None:
        order: list[str] = []
        blocks.append(order)
        for symbol in block:
            if not (symbol.is_variable or symbol.is_argument) or symbol.name in found:
                continue
            if symbol.name.startswith("__"):
                continue  # compiler-made (range-for internals)
            if not symbol.is_argument:
                if arguments_only:
                    continue
                key = f"{symbol.name}:{symbol.line}"
                if key in revealed and line == symbol.line and previous is not None \
                        and not symbol.line <= previous <= last_line(block):
                    # Back at the declaration from outside its block: a new pass
                    # of an outer loop. What memory still holds is the old value.
                    revealed.discard(key)
                if key not in revealed:
                    d = symbol.line
                    # At a call's first stop there is no previous line: what is
                    # declared above it without a value (`int x;`) exists already.
                    passed = line > d and (d not in CODE_LINES if previous is None else
                                           previous == d if d in CODE_LINES else previous < d)
                    if not passed:
                        continue
                    revealed.add(key)
            try:
                value = symbol.value(frame)
            except (gdb.error, RuntimeError):
                continue
            reader.name = symbol.name
            found[symbol.name] = {"name": symbol.name, "value": reader.value(value)}
            (args if symbol.is_argument else order).append(symbol.name)
        if block.function is not None:
            break
        block = block.superblock
    # Parameters, then the function's own variables, then inner blocks', each
    # in declaration order: the order a reader meets them.
    names = args + [name for order in reversed(blocks) for name in order]
    return [found[name] for name in names]


def program_globals(reader: Reader) -> list[dict]:
    """The global and file-level variables declared in the program's own file."""
    out = []
    for symbol in GLOBALS:
        try:
            reader.name = symbol.name
            out.append({"name": clip(symbol.name), "value": reader.value(symbol.value())})
        except (gdb.error, RuntimeError):
            continue
    return out


GLOBALS: list = []


def find_globals(symtab) -> None:
    for block in (symtab.global_block(), symtab.static_block()):
        for symbol in block:
            if symbol.is_variable and symbol.symtab is not None and not symbol.name.startswith("__") \
                    and "::" not in symbol.name and os.path.basename(symbol.symtab.filename) == SOURCE_BASENAME:
                GLOBALS.append(symbol)
    GLOBALS.sort(key=lambda s: s.line)
    del GLOBALS[MAX_ITEMS:]


def function_name(frame) -> str:
    name = frame.name() or "function"
    return clip(name.split("(")[0])


# ----------------------------------------------------------- recording

class Recorder:
    def __init__(self) -> None:
        self.steps: list[dict] = []
        self.bytes = 0
        self.stack: list[dict] = []  # {id, key, returned, snapshot}
        self.counter = 0
        self.last_line: dict[int, int] = {}
        self.returns: list[tuple[int, object]] = []  # (frame id, gdb.Value|None)
        self.stdout = ""
        self.end_candidate: dict | None = None
        self.visited: dict[int, set[int]] = {}  # frame id -> addresses hit in this run of its line
        self.previous_line: dict[int, int] = {}  # frame id -> line of its previous stop
        self.finish_hit = False

    def sync(self, frames: list) -> list[int]:
        keep = 0
        while keep < len(self.stack) and keep < len(frames) \
                and self.stack[keep]["key"] == str(frames[keep].function()) \
                and not self.stack[keep]["returned"]:
            keep += 1
        del self.stack[keep:]
        added = []
        for i in range(keep, len(frames)):
            self.counter += 1
            self.stack.append({"id": self.counter, "key": str(frames[i].function()), "returned": False,
                               "snapshot": None})
            added.append(i)
        return added

    def read_output(self) -> None:
        text = read_text(STDOUT)
        if len(text.encode("utf-8")) > MAX_OUTPUT:
            raise Stop("output")
        self.stdout = text

    def snapshot(self, frames: list, event: str, top_line: int | None = None, arguments_only: bool = False) -> dict:
        reader = Reader()
        out = []
        shared = program_globals(reader)
        for i, frame in enumerate(frames):
            entry = self.stack[i]
            line = frame.find_sal().line or 1
            if i == len(frames) - 1 and top_line:
                line = top_line
            out.append({"id": entry["id"], "name": function_name(frame), "line": line,
                        "locals": (shared if i == 0 else []) + frame_locals(frame, entry["id"], frame.find_sal().line or 1,
                                               self.previous_line.get(entry["id"]),
                                               arguments_only and i == len(frames) - 1, reader)})
        return {"event": event, "line": out[-1]["line"], "frames": out, "heap": reader.heap, "stdout": self.stdout}

    def push(self, step: dict) -> None:
        self.steps.append(step)
        # A program with large arrays reaches the size limit before the step
        # limit. Stopping there keeps what was recorded instead of losing it all.
        self.bytes += len(json.dumps(step, separators=(", ", ": ")))
        if len(self.steps) >= MAX_STEPS or self.bytes > MAX_TRACE * 0.9:
            raise Stop("steps")

    def flush_returns(self) -> None:
        """A `return` step for each call the program finished since the last stop."""
        while self.returns:
            frame_id, value = self.returns.pop(0)
            entry = next((e for e in self.stack if e["id"] == frame_id), None)
            if entry is None or entry["snapshot"] is None:
                continue
            step = json.loads(json.dumps(entry["snapshot"]))
            step["event"] = "return"
            step["line"] = self.last_line.get(frame_id, step["line"])
            step["frames"][-1]["line"] = step["line"]
            step.pop("error", None)
            reader = Reader()
            step["returnValue"] = reader.value(value) if value is not None else prim("NoneType", "void", "void")
            step["heap"].update(reader.heap)
            step["stdout"] = self.stdout
            entry["returned"] = True
            self.push(step)

    def at_stop(self, returned_only: bool) -> None:
        frames = user_frames()
        if not frames:
            return
        self.read_output()
        self.flush_returns()
        if returned_only:
            # Stopped where a call returned, in the middle of the caller's
            # line: the return is recorded, the line was shown already.
            self.sync(frames)
            return
        added = self.sync(frames)
        for at in added:
            if at == 0:
                continue  # main itself: its first line is the first step
            function = frames[at].function()
            entry = self.stack[at]
            FinishWatch(frames[at], entry["id"], self)
            self.push(self.snapshot(frames[: at + 1], "call", function.line or None, arguments_only=True))
        top = self.stack[-1]
        line = frames[-1].find_sal().line or 1
        text = SOURCE_LINES[line - 1].strip() if 0 < line <= len(SOURCE_LINES) else ""
        state = self.snapshot(frames, "line")
        for i, entry in enumerate(self.stack):
            entry["snapshot"] = {**state, "frames": state["frames"][: i + 1],
                                 "line": state["frames"][i]["line"]}
        if text.startswith("}"):
            # The closing brace: nothing new runs here, but its state is the
            # most recent one for a return or the end of the program.
            if len(self.stack) == 1:
                self.end_candidate = state
            self.previous_line[top["id"]] = line
            return
        self.previous_line[top["id"]] = line
        # A line has several breakpoint addresses. They are one step until an
        # address repeats: then the line is running again (a loop on one line).
        pc = gdb.newest_frame().pc()
        seen = self.visited.get(top["id"])
        if self.last_line.get(top["id"]) != line or seen is None or pc in seen:
            self.last_line[top["id"]] = line
            self.visited[top["id"]] = {pc}
            self.push(state)
        else:
            seen.add(pc)


class FinishWatch(gdb.FinishBreakpoint):
    """Catches one call's return value as it returns to its caller."""

    def __init__(self, frame, frame_id: int, recorder: Recorder) -> None:
        super().__init__(frame, internal=True)
        self.frame_id = frame_id
        self.recorder = recorder
        self.silent = True

    def stop(self) -> bool:
        value = self.return_value
        self.recorder.returns.append((self.frame_id, value))
        self.recorder.finish_hit = True
        return True

    def out_of_scope(self) -> None:
        pass


_signal: list[str] = []
_exit: list[int] = []


def on_stop(event) -> None:
    if isinstance(event, gdb.SignalEvent):
        _signal.append(event.stop_signal)


def on_exit(event) -> None:
    if hasattr(event, "exit_code"):
        _exit.append(event.exit_code or 0)
    else:
        _killed.append(True)  # ended by a signal it could not catch


_killed: list[bool] = []


SIGNAL_ERRORS = {
    "SIGSEGV": ("SegmentationFault", "The program read or wrote memory it does not own (a bad pointer or index)."),
    "SIGBUS": ("BusError", "The program accessed memory in a way the processor does not allow."),
    "SIGFPE": ("ArithmeticError", "Integer division by zero, or another arithmetic error."),
    "SIGILL": ("IllegalInstruction", "The program reached an instruction it cannot run."),
}


def abort_error() -> tuple[str, str]:
    """What `std::terminate` printed for an exception nothing caught."""
    err = read_text(STDERR)
    thrown = re.search(r"terminate called after throwing an instance of '([^']+)'", err)
    what = re.search(r"what\(\):\s*(.*)", err)
    if thrown:
        return thrown.group(1), clip(what.group(1).strip() if what else "")
    return "Abort", clip(err.strip().split("\n")[-1] if err.strip() else "The program called abort().")


def set_line_breakpoints() -> set[int]:
    """A breakpoint on every statement address of the program's own file.

    Running from breakpoint to breakpoint (rather than `step`) stops each time
    a line starts again, including the next pass of a loop written on one line,
    and stops in the program's own functions however they are reached (a
    comparator called by std::sort), while library code never stops at all.
    A function's first address is left out: its arguments are not in place
    until the prologue has run, so the first stop is its first real line.
    """
    symtab = gdb.selected_frame().find_sal().symtab
    addresses: set[int] = set()
    if symtab is None:
        return addresses
    find_globals(symtab)
    for entry in symtab.linetable():
        if entry.line > 0:
            CODE_LINES.add(entry.line)
            LINE_TABLE.append((entry.pc, entry.line))
        if entry.line <= 0 or not entry.pc or not getattr(entry, "is_stmt", True):
            continue
        block = gdb.block_for_pc(entry.pc)
        while block is not None and block.function is None:
            block = block.superblock
        if block is None or block.start == entry.pc:
            continue
        addresses.add(entry.pc)
    for pc in sorted(addresses):
        gdb.Breakpoint(f"*{pc:#x}", internal=True)
    return addresses


def main() -> None:
    gdb.events.stop.connect(on_stop)
    gdb.events.exited.connect(on_exit)
    for command in ("set pagination off", "set confirm off", "set width 0",
                    "set disable-randomization off", "set print elements 200",
                    "set breakpoint pending on"):
        gdb.execute(command, to_string=True)
    gdb.execute(f"file {PROGRAM}", to_string=True)
    # The program may use less than the sandbox as a whole, so that asking for
    # too much fails as it does on any machine (malloc returns NULL, new throws)
    # while the recorder still has room to say so.
    if ENV.get("CODEFLOW_PROGRAM_BYTES"):
        gdb.execute(f"set exec-wrapper prlimit --as={int(ENV['CODEFLOW_PROGRAM_BYTES'])}", to_string=True)
    gdb.execute("tbreak main", to_string=True)
    gdb.execute(f"run < {STDIN} > {STDOUT} 2> {STDERR}", to_string=True)
    # Output reaches the file as it is written, not when the buffer fills.
    try:
        gdb.execute("call (int) setvbuf(*(void**)&stdout, (char*)0, 2, 0)", to_string=True)
    except gdb.error:
        pass

    line_addresses = set_line_breakpoints()
    recorder = Recorder()
    try:
        while True:
            if time.monotonic() > DEADLINE:
                raise Stop("time")
            if _killed:
                raise Stop("memory")
            if _exit:
                break
            if _signal:
                name = _signal.pop()
                frames = user_frames()
                if name == "SIGABRT":
                    error_type, message = abort_error()
                else:
                    error_type, message = SIGNAL_ERRORS.get(name, (name, f"The program was stopped by {name}."))
                if frames:
                    recorder.read_output()
                    recorder.flush_returns()
                    recorder.sync(frames)
                    step = recorder.snapshot(frames, "exception")
                    step["error"] = {"type": error_type, "message": message}
                    recorder.steps.append(step)
                    raise Stop("error", {"type": error_type, "message": message, "line": step["line"]})
                raise Stop("error", {"type": error_type, "message": message, "line": None})
            returned_only = recorder.finish_hit and gdb.newest_frame().pc() not in line_addresses
            recorder.finish_hit = False
            recorder.at_stop(returned_only)
            gdb.execute("continue", to_string=True)
    except Stop as stop:
        finish(stop.reason, recorder.steps, stop.error)
        return
    except gdb.error as problem:
        if _killed:
            finish("memory", recorder.steps)
            return
        if not _exit:
            finish("runner", recorder.steps, {"type": "TracerError", "message": clip(str(problem)), "line": None})
            return

    recorder.stdout = read_text(STDOUT)
    if len(recorder.stdout.encode("utf-8")) > MAX_OUTPUT:
        finish("output", recorder.steps)
        return
    end = recorder.end_candidate or (recorder.steps[-1] if recorder.steps else None)
    if end is not None:
        end = json.loads(json.dumps(end))
        end["event"] = "end"
        end.pop("returnValue", None)
        end.pop("error", None)
        main_frame = end["frames"][0]
        end["frames"] = [main_frame]
        main_line = recorder.last_line.get(main_frame["id"], main_frame["line"])
        main_frame["line"] = main_line
        end["line"] = main_line
        end["stdout"] = recorder.stdout
        recorder.steps.append(end)
    finish("completed", recorder.steps)


try:
    main()
except Exception as problem:  # the tracer must always leave a result
    finish("runner", [], {"type": "TracerError", "message": clip(type(problem).__name__ + ": " + str(problem)), "line": None})
