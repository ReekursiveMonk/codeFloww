"""Runs real JavaScript, Java, C and C++ programs through lang_runner.py.

These tests execute the tracers directly with the real toolchains, OUTSIDE any
container, so they only ever run programs written in this file. They check the
recording itself: every value shown must be the one the program really had.
Sandbox security is tested separately, against the Docker images
(backend/tests/test_docker_sandbox_live.py).

A language whose toolchain is not installed is skipped and reported as such.
Run:  python -m unittest discover -s tools/tracers/tests -v
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
TRACERS = os.path.dirname(HERE)
ROOT = os.path.dirname(os.path.dirname(TRACERS))
sys.path.insert(0, os.path.join(ROOT, "backend"))
sys.path.insert(0, TRACERS)

from app import trace_schema  # noqa: E402
import clike_structure  # noqa: E402
import lang_runner  # noqa: E402
from tests.language_programs import PROGRAMS, problems  # noqa: E402

# The tracers run inside Linux containers. On Windows they are verified only
# through the live Docker tests (backend/tests/test_docker_languages_live.py).
POSIX = os.name == "posix"
HAS = {
    "javascript": POSIX and shutil.which("node") is not None,
    "java": POSIX and shutil.which("javac") is not None and shutil.which("java") is not None,
    "c": POSIX and shutil.which("gcc") is not None and shutil.which("gdb") is not None,
    "cpp": POSIX and shutil.which("g++") is not None and shutil.which("gdb") is not None,
}

JOB = {"maxSteps": 1000, "maxOutputBytes": 10_000, "wallClockSeconds": 30, "cpuSeconds": 20,
       "memoryMb": 512, "openFiles": 64, "processes": 256, "writeBytes": 1_000_000,
       "maxTraceBytes": 4_000_000}

_java_classes = None
_java_lock = threading.Lock()


def java_tracer_classes() -> str:
    """The Java tracer, compiled once (as the image build does), safe across threads."""
    global _java_classes
    with _java_lock:
        if _java_classes is None:
            folder = tempfile.mkdtemp(prefix="cf-java-tracer-")
            sources = [os.path.join(TRACERS, "java", f) for f in ("Tracer.java", "CodeflowLauncher.java")]
            subprocess.run(["javac", "-d", folder, *sources], check=True, capture_output=True)
            _java_classes = folder
    return _java_classes


def run(language: str, source: str, stdin: str = "", **limits) -> dict:
    work = tempfile.mkdtemp(prefix="cf-work-")
    scratch = tempfile.mkdtemp(prefix="cf-scratch-")
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "CODEFLOW_LANGUAGE": language,
           "CODEFLOW_WORKDIR": work, "CODEFLOW_SCRATCH": scratch}
    if "JAVA_HOME" in os.environ:
        env["JAVA_HOME"] = os.environ["JAVA_HOME"]
    if language == "java":
        env["CODEFLOW_JAVA_TRACER_CLASSES"] = java_tracer_classes()
    job = {**JOB, **limits, "source": source, "stdin": stdin}
    try:
        done = subprocess.run([sys.executable, "-I", os.path.join(TRACERS, "lang_runner.py")],
                              input=json.dumps(job), capture_output=True, text=True, env=env, timeout=120)
        return json.loads(done.stdout)
    finally:
        shutil.rmtree(work, ignore_errors=True)
        shutil.rmtree(scratch, ignore_errors=True)


def var(step: dict, name: str, frame: int = -1):
    for v in step["frames"][frame]["locals"]:
        if v["name"] == name:
            return v["value"]
    return None


def items(step: dict, value: dict) -> list[str]:
    return [i["v"] for i in step["heap"][str(value["id"])]["items"]]


class Common:
    """Assertions every language must satisfy on a finished run."""

    def assertValid(self, result: dict) -> dict:
        self.assertIsNotNone(result["trace"], result.get("error"))
        trace_schema.validate(result["trace"])
        self.assertTrue({"cpu", "memory", "open_files", "write_bytes", "core_dumps"} <= set(result["limitsApplied"]))
        self.assertTrue(result["wallClockArmed"])
        return result["trace"]


@unittest.skipUnless(HAS["javascript"], "Node.js is not installed")
class JavaScriptTest(unittest.TestCase, Common):
    def test_loop_values_and_output_are_real(self):
        r = run("javascript", "let total = 0;\nfor (const n of [4, 8, 15]) {\n  total += n;\n}\nconsole.log(total);\n")
        self.assertEqual(r["result"], "ok")
        trace = self.assertValid(r)
        totals = [var(s, "total")["v"] for s in trace["steps"] if var(s, "total")]
        self.assertEqual(totals[-1], "27")
        self.assertEqual(sorted(set(totals), key=int), ["0", "4", "12", "27"])
        self.assertEqual(r["stdout"], "27\n")
        self.assertEqual(trace["steps"][-1]["event"], "end")

    def test_recursion_has_calls_returns_and_values(self):
        source = "function fact(n) {\n  if (n <= 1) {\n    return 1;\n  }\n  return n * fact(n - 1);\n}\nconst r = fact(4);\nconsole.log(r);\n"
        trace = self.assertValid(run("javascript", source))
        returns = [s["returnValue"]["v"] for s in trace["steps"] if s["event"] == "return"]
        self.assertEqual(returns, ["1", "2", "6", "24"])
        calls = [s for s in trace["steps"] if s["event"] == "call"]
        self.assertEqual(len(calls), 4)
        self.assertEqual({s["line"] for s in calls}, {1})
        depth = max(len(s["frames"]) for s in trace["steps"])
        self.assertEqual(depth, 5)
        ids = [s["frames"][-1]["id"] for s in calls]
        self.assertEqual(len(set(ids)), 4)

    def test_shared_array_is_one_object(self):
        source = "const a = [3, 1, 2];\nconst b = a;\nb.push(9);\nconsole.log(a.length);\n"
        trace = self.assertValid(run("javascript", source))
        last = trace["steps"][-1]
        self.assertEqual(var(last, "a")["id"], var(last, "b")["id"])
        self.assertEqual(items(last, var(last, "a")), ["3", "1", "2", "9"])

    def test_getter_is_not_run(self):
        source = "const o = { get boom() { throw new Error('ran'); }, k: 2 };\nconsole.log('done');\n"
        r = run("javascript", source)
        self.assertEqual(r["result"], "ok")
        trace = self.assertValid(r)
        obj = trace["steps"][-1]["heap"][str(var(trace["steps"][-1], "o")["id"])]
        boom = next(f for f in obj["fields"] if f["name"] == "boom")
        self.assertEqual(boom["value"]["t"], "getter")

    def test_runtime_error_is_recorded(self):
        r = run("javascript", "const a = null;\nconsole.log(a.x);\n")
        self.assertEqual(r["result"], "runtime_error")
        trace = self.assertValid(r)
        self.assertEqual(trace["steps"][-1]["event"], "exception")
        self.assertEqual(trace["steps"][-1]["error"]["type"], "TypeError")
        self.assertEqual(r["error"]["line"], 2)

    def test_syntax_error_names_the_line(self):
        r = run("javascript", "let x = 1;\nlet y = ;\n")
        self.assertEqual(r["result"], "syntax_error")
        self.assertEqual(r["error"]["line"], 2)
        self.assertIsNone(r["trace"])

    def test_endless_loop_is_cut_at_the_step_limit(self):
        r = run("javascript", "let i = 0;\nwhile (true) {\n  i++;\n}\n", maxSteps=50)
        self.assertEqual(r["result"], "truncated")
        self.assertEqual(len(self.assertValid(r)["steps"]), 50)

    def test_output_limit(self):
        r = run("javascript", "for (let i = 0; i < 100000; i++) {\n  console.log('xxxxxxxxxxxxxxxxxxxx');\n}\n", maxOutputBytes=200)
        self.assertEqual(r["result"], "output_limit")

    def test_stdin_is_read(self):
        r = run("javascript", "const s = require('fs').readFileSync(0, 'utf8').trim();\nconsole.log(s + '!');\n", stdin="hi\n")
        self.assertEqual(r["stdout"], "hi!\n")


@unittest.skipUnless(HAS["java"], "a JDK (javac and java) is not installed")
class JavaTest(unittest.TestCase, Common):
    SORT = """public class Main {
    public static void main(String[] args) {
        int[] a = {5, 2, 9, 1};
        for (int i = 0; i < a.length; i++) {
            for (int j = 0; j + 1 < a.length - i; j++) {
                if (a[j] > a[j + 1]) {
                    int t = a[j];
                    a[j] = a[j + 1];
                    a[j + 1] = t;
                }
            }
        }
        System.out.println(a[0] + " " + a[3]);
    }
}
"""

    def test_bubble_sort_values_are_real(self):
        r = run("java", self.SORT)
        self.assertEqual(r["result"], "ok", r.get("error"))
        trace = self.assertValid(r)
        last = trace["steps"][-1]
        self.assertEqual(items(last, var(last, "a")), ["1", "2", "5", "9"])
        self.assertEqual(r["stdout"], "1 9\n")
        # `t` only appears once it has been assigned.
        first_t = next(i for i, s in enumerate(trace["steps"]) if var(s, "t"))
        self.assertGreater(trace["steps"][first_t]["line"], 7)
        self.assertEqual(trace["structure"]["loops"][0]["header"], "for (int i = 0; i < a.length; i++)")

    def test_objects_and_collections_are_read_from_fields(self):
        source = """import java.util.*;
public class Main {
    static class Node {
        int value;
        Node next;
        Node(int value) { this.value = value; }
    }
    public static void main(String[] args) {
        Node head = new Node(1);
        head.next = new Node(2);
        List<Integer> xs = new ArrayList<>(List.of(3, 4));
        Map<String, Integer> m = new HashMap<>();
        m.put("k", 7);
        System.out.println(xs.size());
    }
}
"""
        trace = self.assertValid(run("java", source))
        last = trace["steps"][-1]
        head = last["heap"][str(var(last, "head")["id"])]
        self.assertEqual(head["className"], "Node")
        nxt = next(f for f in head["fields"] if f["name"] == "next")["value"]
        self.assertEqual(last["heap"][str(nxt["id"])]["fields"][0]["value"]["v"], "2")
        self.assertEqual(items(last, var(last, "xs")), ["3", "4"])
        m = last["heap"][str(var(last, "m")["id"])]
        self.assertEqual([(k["v"], v["v"]) for k, v in m["entries"]], [('"k"', "7")])

    def test_recursion_and_return_values(self):
        source = """public class Main {
    static int fib(int n) {
        if (n < 2) {
            return n;
        }
        return fib(n - 1) + fib(n - 2);
    }
    public static void main(String[] args) {
        System.out.println(fib(4));
    }
}
"""
        trace = self.assertValid(run("java", source))
        returns = [s["returnValue"]["v"] for s in trace["steps"] if s["event"] == "return"]
        self.assertEqual(returns[-1], "3")
        self.assertEqual({s["line"] for s in trace["steps"] if s["event"] == "call"}, {2})

    def test_uncaught_exception(self):
        source = "public class Main {\n    public static void main(String[] args) {\n        int[] a = new int[2];\n        a[5] = 1;\n    }\n}\n"
        r = run("java", source)
        self.assertEqual(r["result"], "runtime_error")
        trace = self.assertValid(r)
        self.assertEqual(trace["steps"][-1]["error"]["type"], "ArrayIndexOutOfBoundsException")
        self.assertEqual(r["error"]["line"], 4)

    def test_compile_error(self):
        r = run("java", "public class Main {\n    public static void main(String[] args) {\n        int x = \n    }\n}\n")
        self.assertEqual(r["result"], "syntax_error")
        self.assertIsNotNone(r["error"]["line"])

    def test_class_name_and_print_without_newline(self):
        source = "public class Greeter {\n    public static void main(String[] args) {\n        System.out.print(\"a\");\n        System.out.print(\"b\");\n    }\n}\n"
        r = run("java", source)
        self.assertEqual(r["result"], "ok", r.get("error"))
        trace = self.assertValid(r)
        # Output appears on the step after the print, not at the end.
        self.assertEqual(trace["steps"][1]["stdout"], "a")

    def test_endless_loop_is_cut(self):
        source = "public class Main {\n    public static void main(String[] args) {\n        int i = 0;\n        while (true) {\n            i++;\n        }\n    }\n}\n"
        r = run("java", source, maxSteps=40)
        self.assertEqual(r["result"], "truncated")
        self.assertEqual(len(self.assertValid(r)["steps"]), 40)


@unittest.skipUnless(HAS["cpp"], "g++ and gdb are not installed")
class CppTest(unittest.TestCase, Common):
    def test_vector_loop_and_output(self):
        source = """#include <iostream>
#include <vector>
using namespace std;

int main() {
    vector<int> a = {5, 2, 9};
    int total = 0;
    for (int i = 0; i < (int)a.size(); i++) {
        total += a[i];
    }
    cout << total << endl;
    return 0;
}
"""
        r = run("cpp", source)
        self.assertEqual(r["result"], "ok", r.get("error"))
        trace = self.assertValid(r)
        last = trace["steps"][-1]
        self.assertEqual(var(last, "total")["v"], "16")
        self.assertEqual(items(last, var(last, "a")), ["5", "2", "9"])
        self.assertEqual(r["stdout"], "16\n")
        # `total` is never shown before its declaration has run.
        for step in trace["steps"]:
            if step["line"] <= 7:
                self.assertIsNone(var(step, "total"))

    def test_recursion_return_values(self):
        source = "#include <iostream>\nint fact(int n) {\n    if (n <= 1) {\n        return 1;\n    }\n    return n * fact(n - 1);\n}\nint main() {\n    std::cout << fact(4) << std::endl;\n}\n"
        trace = self.assertValid(run("cpp", source))
        returns = [s["returnValue"]["v"] for s in trace["steps"] if s["event"] == "return"]
        self.assertEqual(returns, ["1", "2", "6", "24"])

    def test_linked_nodes_by_pointer(self):
        source = "struct Node {\n    int value;\n    Node* next;\n};\nint main() {\n    Node* head = new Node{1, nullptr};\n    head->next = new Node{2, nullptr};\n    int done = 1;\n    return 0;\n}\n"
        trace = self.assertValid(run("cpp", source))
        last = trace["steps"][-1]
        head = last["heap"][str(var(last, "head")["id"])]
        self.assertEqual(head["className"], "Node")
        nxt = next(f for f in head["fields"] if f["name"] == "next")["value"]
        self.assertEqual(last["heap"][str(nxt["id"])]["fields"][0]["value"]["v"], "2")

    SHAPES = """struct Shape {
    virtual int area() { return 0; }
    virtual ~Shape() {}
};
struct Square : Shape {
    int side;
    Square(int s) : side(s) {}
    int area() override { return side * side; }
};
int main() {
    Shape *p = new Square(5);
    Shape &r = *p;
    int a = r.area();
    return a - 25;
}
"""

    def test_a_base_pointer_shows_the_one_object_it_points_at(self):
        """`new Square(5)` was shown as an array of two Shapes, the second read from unrelated bytes."""
        trace = self.assertValid(run("cpp", self.SHAPES))
        for step in trace["steps"]:
            for entry in step["heap"].values():
                self.assertNotEqual(entry["type"], "list", "the program has no array")
        last = trace["steps"][-1]
        self.assertEqual(var(last, "p"), var(last, "r"), "pointer and reference name the same object")
        square = last["heap"][str(var(last, "p")["id"])]
        self.assertEqual(square["className"], "Square")
        self.assertEqual([(f["name"], f["value"]["v"]) for f in square["fields"]], [("side", "5")])
        inside = next(s for s in trace["steps"] if s["frames"][-1]["name"] == "Square::area")
        self.assertEqual(var(inside, "this"), var(last, "p"), "the object keeps its identity inside its methods")

    def test_without_type_information_the_pointer_type_is_shown_once(self):
        source = "struct B {\n    int a = 1;\n};\nstruct D : B {\n    int b = 2;\n};\nint main() {\n    B *p = new D();\n    p->a = 9;\n    return 0;\n}\n"
        last = self.assertValid(run("cpp", source))["steps"][-1]
        shown = last["heap"][str(var(last, "p")["id"])]
        self.assertEqual((shown["type"], shown.get("className")), ("object", "B"))
        self.assertEqual([(f["name"], f["value"]["v"]) for f in shown["fields"]], [("a", "9")])

    def test_new_array_is_still_an_array(self):
        source = "struct P {\n    int x = 1;\n};\nint main() {\n    P *p = new P[3];\n    p[1].x = 8;\n    int *n = new int[2]{4, 5};\n    return 0;\n}\n"
        last = self.assertValid(run("cpp", source))["steps"][-1]
        cells = last["heap"][str(var(last, "p")["id"])]["items"]
        self.assertEqual([last["heap"][str(c["id"])]["fields"][0]["value"]["v"] for c in cells], ["1", "8", "1"])
        self.assertEqual(items(last, var(last, "n")), ["4", "5"])

    def test_an_object_under_construction_is_never_taken_for_what_was_there_before(self):
        source = ("struct S {\n    virtual int k() { return 0; }\n};\nstruct X : S {\n    int x = 11;\n};\nstruct Y : S {\n    int y = 22;\n};\n"
                  "int f() {\n    X x;\n    return x.k();\n}\nint g() {\n    Y y;\n    return y.k();\n}\nint main() {\n    f();\n    g();\n    return 0;\n}\n")
        trace = self.assertValid(run("cpp", source))
        for step in trace["steps"]:
            if any(f["name"] == "g" for f in step["frames"]):
                self.assertNotIn("X", [o.get("className") for o in step["heap"].values()])

    def test_multiple_inheritance_finds_the_whole_object(self):
        source = ("struct A {\n    int a = 1;\n    virtual ~A() {}\n};\nstruct B {\n    int b = 2;\n    virtual ~B() {}\n};\n"
                  "struct D : A, B {\n    int d = 3;\n};\nint main() {\n    D d;\n    B *p = &d;\n    p->b = 7;\n    return 0;\n}\n")
        trace = self.assertValid(run("cpp", source))
        step = next(s for s in reversed(trace["steps"]) if var(s, "p") and s["event"] == "line")
        self.assertEqual(var(step, "p"), var(step, "d"))
        self.assertEqual([f["value"]["v"] for f in step["heap"][str(var(step, "d")["id"])]["fields"]], ["1", "7", "3"])

    def test_segfault(self):
        source = "int main() {\n    int* p = nullptr;\n    *p = 3;\n    return 0;\n}\n"
        r = run("cpp", source)
        self.assertEqual(r["result"], "runtime_error")
        trace = self.assertValid(r)
        self.assertEqual(trace["steps"][-1]["error"]["type"], "SegmentationFault")
        self.assertEqual(r["error"]["line"], 3)

    def test_uncaught_exception(self):
        source = "#include <vector>\nint main() {\n    std::vector<int> v(2);\n    int x = v.at(5);\n    return x;\n}\n"
        r = run("cpp", source)
        self.assertEqual(r["result"], "runtime_error")
        self.assertEqual(r["error"]["type"], "std::out_of_range")

    def test_compile_error(self):
        r = run("cpp", "int main() {\n    int x = ;\n}\n")
        self.assertEqual(r["result"], "syntax_error")
        self.assertEqual(r["error"]["line"], 2)

    def test_endless_loop_is_cut(self):
        r = run("cpp", "int main() {\n    long i = 0;\n    while (true) {\n        i++;\n    }\n}\n", maxSteps=30)
        self.assertEqual(r["result"], "truncated")
        self.assertEqual(len(self.assertValid(r)["steps"]), 30)

    def test_stdin(self):
        source = "#include <iostream>\n#include <string>\nint main() {\n    std::string w;\n    std::cin >> w;\n    std::cout << w << \"!\";\n}\n"
        r = run("cpp", source, stdin="hey\n")
        self.assertEqual(r["stdout"], "hey!")


@unittest.skipUnless(HAS["c"], "gcc and gdb are not installed")
class CTest(unittest.TestCase, Common):
    def test_an_array_parameter_is_the_callers_array(self):
        source = """void fill(int cells[], int n) {
    for (int i = 0; i < n; i++) {
        cells[i] = i * i;
    }
}
void raise(int *one) {
    *one += 5;
}
int main(void) {
    int squares[3] = {0};
    fill(squares, 3);
    raise(&squares[1]);
    return 0;
}
"""
        trace = self.assertValid(run("c", source))
        inside = next(s for s in trace["steps"] if s["frames"][-1]["name"] == "fill" and s["event"] == "line")
        self.assertEqual(var(inside, "cells"), var(inside, "squares", 0), "the same list, not a copy")
        pointer = next(s for s in trace["steps"] if s["frames"][-1]["name"] == "raise")
        self.assertEqual(var(pointer, "one")["v"], "&squares[1]")
        self.assertEqual(items(trace["steps"][-1], var(trace["steps"][-1], "squares")), ["0", "6", "4"])

    def test_malloc_length_free_and_two_dimensions(self):
        source = """#include <stdlib.h>
int main(void) {
    int *a = calloc(3, sizeof(int));
    a = realloc(a, 5 * sizeof(int));
    a[3] = 7;
    a[4] = 9;
    int grid[2][2] = {{1, 2}, {3, 4}};
    free(a);
    return 0;
}
"""
        trace = self.assertValid(run("c", source))
        lengths = [len(items(s, var(s, "a"))) for s in trace["steps"] if (var(s, "a") or {}).get("k") == "ref"]
        self.assertEqual((lengths[0], lengths[-1]), (3, 5))
        last = trace["steps"][-1]
        self.assertEqual(var(last, "a")["k"], "other", "freed memory is an address, not an array")
        rows = last["heap"][str(var(last, "grid")["id"])]["items"]
        self.assertEqual([items(last, r) for r in rows], [["1", "2"], ["3", "4"]])

    def test_globals_text_and_input(self):
        source = """#include <stdio.h>
int count = 0;
int main(void) {
    char name[20];
    char *greeting = "hi";
    scanf("%19s", name);
    count++;
    printf("%s %s %d", greeting, name, count);
    return 0;
}
"""
        r = run("c", source, stdin="Ada\n")
        last = self.assertValid(r)["steps"][-1]
        self.assertEqual(r["stdout"], "hi Ada 1")
        self.assertEqual(var(last, "count")["v"], "1")
        self.assertEqual(var(last, "greeting")["v"], '"hi"')
        self.assertEqual(items(last, var(last, "name")), ["'A'", "'d'", "'a'", "'\\0'"])

    def test_variables_declared_before_the_first_statement_are_shown(self):
        """`int x;` at the top of a function was never shown, however often it was assigned."""
        source = "int twice(int n) {\n    int r;\n    r = n * 2;\n    return r;\n}\nint main(void) {\n    int x;\n    x = 5;\n    x = twice(x);\n    return 0;\n}\n"
        trace = self.assertValid(run("c", source))
        self.assertEqual(var(trace["steps"][-1], "x")["v"], "10")
        inside = next(s for s in trace["steps"] if s["event"] == "return")
        self.assertEqual(var(inside, "r")["v"], "10")
        entered = next(s for s in trace["steps"] if s["event"] == "call")
        self.assertIsNone(var(entered, "r"), "at the call itself only the arguments exist")

    def fields(self, step: dict, value: dict) -> dict:
        entry = step["heap"][str(value["id"])]
        return {f["name"]: f["value"].get("v") for f in entry["fields"]}

    def test_a_union_shows_every_member_as_its_memory_reads(self):
        source = """union Data {
    int i;
    float f;
    char bytes[4];
};
int main(void) {
    union Data u;
    u.i = 65;
    u.f = 2.5f;
    return 0;
}
"""
        trace = self.assertValid(run("c", source))
        after_int = next(s for s in trace["steps"] if s["line"] == 9)
        self.assertEqual(after_int["heap"][str(var(after_int, "u")["id"])]["className"], "union Data")
        self.assertEqual(self.fields(after_int, var(after_int, "u"))["i"], "65")
        text = next(f for f in after_int["heap"][str(var(after_int, "u")["id"])]["fields"] if f["name"] == "bytes")
        self.assertEqual(items(after_int, text["value"])[0], "'A'")
        last = trace["steps"][-1]
        self.assertEqual(self.fields(last, var(last, "u"))["f"], "2.5")
        self.assertEqual(self.fields(last, var(last, "u"))["i"], "1075838976", "the same four bytes, read as an int")

    def test_types_without_a_name(self):
        source = """typedef struct {
    int x;
} Point;
struct Shape {
    int kind;
    union {
        int side;
        float radius;
    };
};
int main(void) {
    int before = 0;
    Point p = {4};
    struct Shape s = {1, {7}};
    union { int a; char c; } u = {66};
    s.radius = 1.5f;
    return 0;
}
"""
        last = self.assertValid(run("c", source))["steps"][-1]
        self.assertEqual(last["heap"][str(var(last, "p")["id"])]["className"], "Point")
        self.assertEqual(self.fields(last, var(last, "p")), {"x": "4"})
        shape = self.fields(last, var(last, "s"))
        self.assertEqual((shape["kind"], shape["radius"]), ("1", "1.5"))
        self.assertIn("side", shape)
        self.assertEqual(last["heap"][str(var(last, "u")["id"])]["className"], "union")
        self.assertEqual(self.fields(last, var(last, "u")), {"a": "66", "c": "'B'"})

    def test_a_pointer_in_a_union_is_not_followed(self):
        source = """struct Node {
    int kind;
    union {
        int number;
        char *text;
        struct Node *next;
    } as;
};
int main(void) {
    struct Node a = {0};
    a.as.number = 5;
    struct Node b = {1};
    b.as.text = "hi";
    return 0;
}
"""
        last = self.assertValid(run("c", source))["steps"][-1]
        def inner(name):
            entry = last["heap"][str(var(last, name)["id"])]
            return self.fields(last, next(f for f in entry["fields"] if f["name"] == "as")["value"])
        self.assertEqual(inner("a"), {"number": "5", "text": "0x5", "next": "0x5"})
        self.assertEqual(inner("b")["text"], '"hi"')
        self.assertTrue(inner("b")["next"].startswith("0x"))

    def test_a_loop_variable_is_gone_between_passes(self):
        source = """int main(void) {
    int sum = 0;
    for (int i = 0; i < 2; i++) {
        for (int j = 0; j < 2; j++) {
            sum += j;
        }
    }
    return sum;
}
"""
        trace = self.assertValid(run("c", source))
        for before, step in zip(trace["steps"], trace["steps"][1:]):
            if step["line"] == 4 and before["line"] == 3:
                self.assertIsNone(var(step, "j"), "j has no value of this pass yet")

    def test_large_arrays_keep_what_was_recorded(self):
        r = run("c", "int main(void) {\n    int a[1000] = {0};\n    for (int i = 0; i < 5000; i++) {\n        a[i % 1000] = i;\n    }\n}\n",
                maxTraceBytes=400_000)
        self.assertEqual(r["result"], "truncated")
        self.assertGreater(len(self.assertValid(r)["steps"]), 20)

    def test_link_errors_read_plainly(self):
        self.assertIn("int main()", run("c", "int f(void) {\n    return 1;\n}\n")["error"]["message"])
        self.assertIn("missing", run("c", "void missing(void);\nint main(void) {\n    missing();\n}\n")["error"]["message"])


class ProgramMatrixTest(unittest.TestCase):
    """The ten programs of backend/tests/language_programs.py, per language."""

    def check(self, language: str) -> None:
        for program in PROGRAMS[language]:
            with self.subTest(program=program.name):
                self.assertEqual(problems(program, run(language, program.source, **program.limits)), [])


for _language in ("javascript", "java", "c", "cpp"):
    setattr(ProgramMatrixTest, f"test_{_language}", unittest.skipUnless(HAS[_language], f"no {_language} toolchain")(
        lambda self, language=_language: self.check(language)))


class StructureTest(unittest.TestCase):
    def test_c_family_loops_and_branches(self):
        s = clike_structure.analyze("for (int i = 0; i < n; i++) {\n  if (a[i] > a[i + 1]) {\n    x();\n  } else if (y) {\n    z();\n  } else {\n    w();\n  }\n}\n")
        self.assertEqual(s["loops"], [{"kind": "for", "line": 1, "bodyStart": 2, "endLine": 8, "header": "for (int i = 0; i < n; i++)"}])
        first = s["branches"][0]
        self.assertEqual((first["test"], first["bodyStart"], first["bodyEnd"], first["orelseStart"], first["orelseKind"]),
                         ("a[i] > a[i + 1]", 3, 3, 4, "elif"))
        self.assertIn({"line": 2, "array": "a", "name": "i", "offset": 1}, s["subscripts"])

    def test_strings_and_comments_are_not_code(self):
        s = clike_structure.analyze('// for (;;) {}\nconst s = "while (x) {";\n/* if (y) { } */\n')
        self.assertEqual((s["loops"], s["branches"]), ([], []))

    def test_java_main_class(self):
        src = "package app;\npublic class Outer {\n  static class Node { }\n  public static void main(String[] a) { }\n}\n"
        self.assertEqual(lang_runner.java_main_class(src, ["app.Outer", "app.Outer$Node"]), "app.Outer")
        self.assertEqual(lang_runner.java_class_name(src), "Outer")


if __name__ == "__main__":
    unittest.main()
