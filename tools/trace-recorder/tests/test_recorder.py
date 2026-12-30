"""Run from the project root: python -m unittest discover -s tools/trace-recorder/tests"""
import contextlib
import io
import json
import platform
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from recorder import exception_message, exception_type_name, record  # noqa: E402
from record_samples import max_steps_for  # noqa: E402

FRONTEND = ROOT.parents[1] / "frontend"
# Every recorded program and where its committed trace lives.
RECORDED = [(path, FRONTEND / "src" / "data" / "traces" / f"{path.stem}.json")
            for path in sorted((ROOT / "samples").glob("*.py"))]
RECORDED += [(path, FRONTEND / "tests" / "fixtures" / f"{path.stem}.json")
             for path in sorted((ROOT / "fixtures").glob("*.py"))]
SAMPLES = [path for path, _ in RECORDED]


def run_plain(source):
    """Runs the program without any tracing, as the ground truth."""
    out, namespace, error = io.StringIO(), {"__name__": "__main__"}, None
    with contextlib.redirect_stdout(out):
        try:
            exec(source, namespace)
        except Exception as exc:
            error = exc
    return out.getvalue(), namespace, error


class RecorderTest(unittest.TestCase):
    def test_matches_untraced_execution(self):
        for path in SAMPLES:
            with self.subTest(path.stem):
                source = path.read_text(encoding="utf-8")
                stdout, namespace, error = run_plain(source)
                trace = record(source, max_steps_for(source))
                last = trace["steps"][-1]
                if max_steps_for(source) < 1000:
                    # Deliberately cut short: what it did record must still be real.
                    self.assertEqual(trace["status"], "truncated")
                    self.assertEqual(len(trace["steps"]), max_steps_for(source))
                    self.assertTrue(stdout.startswith(last["stdout"]))
                    continue
                self.assertEqual(last["stdout"], stdout)
                if error:
                    self.assertEqual(trace["status"], "error")
                    self.assertEqual(last["error"]["type"], type(error).__name__)
                    continue
                self.assertEqual(trace["status"], "completed")
                self.assertEqual(last["event"], "end")
                for variable in last["frames"][0]["locals"]:
                    value = variable["value"]
                    real = namespace[variable["name"]]
                    if value["k"] == "prim":
                        self.assertEqual(value["v"], repr(real))
                    elif value["k"] == "ref" and isinstance(real, list):
                        items = last["heap"][str(value["id"])]["items"]
                        self.assertEqual([i["v"] for i in items], [repr(r) for r in real])

    def test_is_deterministic(self):
        for path in SAMPLES:
            with self.subTest(path.stem):
                source = path.read_text(encoding="utf-8")
                self.assertEqual(record(source, max_steps_for(source)), record(source, max_steps_for(source)))

    def test_committed_traces_are_current(self):
        for path, committed in RECORDED:
            with self.subTest(path.stem):
                saved = json.loads(committed.read_text(encoding="utf-8"))
                self.assertEqual(saved["source"], path.read_text(encoding="utf-8"))
                if saved["runtime"] != f"CPython {platform.python_version()}":
                    continue  # line events can differ between Python versions
                self.assertEqual(saved, json.loads(json.dumps(record(saved["source"], max_steps_for(saved["source"])))))

    def test_aliases_share_an_id_and_copies_do_not(self):
        trace = record((ROOT / "samples" / "shared-list.py").read_text(encoding="utf-8"))
        values = {v["name"]: v["value"] for v in trace["steps"][-1]["frames"][0]["locals"]}
        self.assertEqual(values["original"]["id"], values["alias"]["id"])
        self.assertNotEqual(values["original"]["id"], values["copy"]["id"])

    def test_infinite_loop_is_truncated(self):
        trace = record("while True:\n    try:\n        pass\n    except Exception:\n        pass\n", max_steps=50)
        self.assertEqual(trace["status"], "truncated")
        self.assertEqual(len(trace["steps"]), 50)

    def test_caught_exception_still_completes(self):
        trace = record("def f():\n    return 1 / 0\ntry:\n    f()\nexcept ZeroDivisionError:\n    x = 2\n")
        self.assertEqual(trace["status"], "completed")
        self.assertEqual(sum(s["event"] == "exception" for s in trace["steps"]), 1)

    def test_else_ranges_come_from_the_syntax_tree(self):
        branches = record((ROOT / "fixtures" / "grades.py").read_text(encoding="utf-8"))["structure"]["branches"]
        outer = next(b for b in branches if b["line"] == 2)
        inner = next(b for b in branches if b["line"] == 4)
        self.assertEqual((outer["orelseStart"], outer["orelseEnd"], outer["orelseKind"]), (4, 7, "elif"))
        self.assertEqual((inner["orelseStart"], inner["orelseEnd"], inner["orelseKind"]), (7, 7, "else"))

    def test_else_containing_an_if_is_not_called_elif(self):
        branches = record("a = 0\nb = 1\nif a:\n    x = 1\nelse:\n    if b:\n        x = 2\n")["structure"]["branches"]
        self.assertEqual(next(b for b in branches if b["line"] == 3)["orelseKind"], "else")

    def test_if_without_else_has_no_else_range(self):
        branch = record("x = 1\nif x:\n    y = 2\n")["structure"]["branches"][0]
        self.assertNotIn("orelseStart", branch)

    def test_self_referencing_list_terminates(self):
        self.assertEqual(record("a = []\na.append(a)\n")["status"], "completed")


def final_value(trace, name):
    """The last step's value for a top-level name, and that step's heap."""
    last = trace["steps"][-1]
    value = next(v["value"] for v in last["frames"][0]["locals"] if v["name"] == name)
    return value, last["heap"]


def fields_of(trace, name):
    value, heap = final_value(trace, name)
    obj = heap[str(value["id"])]
    return obj, {f["name"]: f["value"] for f in obj["fields"]}


class ClassInstanceTest(unittest.TestCase):
    """Stage 6.0: instances are read field by field without running their code."""

    def test_linked_list_fields_and_identity(self):
        trace = record("class Node:\n    def __init__(self, v):\n        self.v = v\n        self.next = None\n"
                       "a = Node(1)\nb = Node(2)\na.next = b\nsame = b\n")
        obj, fields = fields_of(trace, "a")
        self.assertEqual(obj["className"], "Node")
        self.assertEqual(fields["v"], {"k": "prim", "t": "int", "v": "1"})
        b, _ = final_value(trace, "b")
        same, _ = final_value(trace, "same")
        self.assertEqual(fields["next"], b)   # a.next is the very object b names
        self.assertEqual(same, b)

    def test_ids_stay_the_same_across_steps(self):
        trace = record("class C:\n    pass\nc = C()\nc.x = 1\nc.x = 2\nend = 0\n")
        ids = {v["value"]["id"] for s in trace["steps"] for v in s["frames"][0]["locals"] if v["name"] == "c"}
        self.assertEqual(len(ids), 1)

    def test_cycles_terminate(self):
        trace = record("class N:\n    pass\nn = N()\nn.me = n\n")
        obj, fields = fields_of(trace, "n")
        value, _ = final_value(trace, "n")
        self.assertEqual(fields["me"], value)

    def test_properties_repr_and_eq_never_run(self):
        source = ("calls = []\n"
                  "class Sneaky:\n"
                  "    def __init__(self):\n        self.x = 1\n"
                  "    @property\n    def boom(self):\n        calls.append('property')\n        return 0\n"
                  "    def __repr__(self):\n        calls.append('repr')\n        return 'R'\n"
                  "    def __eq__(self, other):\n        calls.append('eq')\n        return True\n"
                  "    def __hash__(self):\n        calls.append('hash')\n        return 1\n"
                  "s = Sneaky()\nprint(len(calls))\n")
        trace = record(source)
        self.assertEqual(trace["steps"][-1]["stdout"], "0\n")
        calls, heap = final_value(trace, "calls")
        self.assertEqual(heap[str(calls["id"])]["items"], [])
        _, fields = fields_of(trace, "s")
        self.assertEqual(list(fields), ["x"])

    def test_custom_attribute_lookup_is_shown_by_name_only(self):
        for body in ("    def __getattr__(self, name):\n        raise SystemExit('ran')\n",
                     "    def __getattribute__(self, name):\n        raise SystemExit('ran')\n",
                     "    @property\n    def __dict__(self):\n        raise SystemExit('ran')\n"):
            with self.subTest(body.split()[1]):
                trace = record(f"class C:\n{body}o = C()\nend = 1\n")
                self.assertEqual(trace["status"], "completed")
                value, _ = final_value(trace, "o")
                self.assertEqual(value, {"k": "other", "t": "C", "v": "<C>"})

    def test_metaclasses_and_builtin_bases_are_shown_by_name_only(self):
        cases = {
            "meta": "class M(type):\n    pass\nclass C(metaclass=M):\n    pass\no = C()\n",
            "list subclass": "class C(list):\n    pass\no = C([1])\n",
            "exception": "class C(Exception):\n    pass\no = C('x')\n",
        }
        for name, source in cases.items():
            with self.subTest(name):
                value, _ = final_value(record(source), "o")
                self.assertEqual(value["k"], "other")
                self.assertEqual(value["v"], "<C>")

    def test_slots_and_dataclasses(self):
        trace = record("class S:\n    __slots__ = ('a', 'b')\n    def __init__(self):\n        self.a = 1\ns = S()\n")
        _, fields = fields_of(trace, "s")
        self.assertEqual(list(fields), ["a"])  # b was never assigned
        trace = record("from dataclasses import dataclass\n@dataclass\nclass P:\n    x: int\n    y: int\np = P(1, 2)\n")
        obj, fields = fields_of(trace, "p")
        self.assertEqual(obj["className"], "P")
        self.assertEqual([fields["x"]["v"], fields["y"]["v"]], ["1", "2"])

    def test_inherited_fields_are_read(self):
        trace = record("class A:\n    def __init__(self):\n        self.a = 1\n"
                       "class B(A):\n    def __init__(self):\n        super().__init__()\n        self.b = 2\no = B()\n")
        obj, fields = fields_of(trace, "o")
        self.assertEqual((obj["className"], list(fields)), ("B", ["a", "b"]))

    def test_fields_are_capped(self):
        trace = record("class C:\n    pass\no = C()\nfor i in range(150):\n    setattr(o, f'f{i}', i)\n")
        obj, fields = fields_of(trace, "o")
        self.assertEqual(len(fields), 100)
        self.assertTrue(obj["truncated"])

    def test_nesting_is_bounded(self):
        source = ("class N:\n    def __init__(self, inner):\n        self.inner = inner\n"
                  "x = None\nfor _ in range(20):\n    x = N(x)\n")
        value, heap = final_value(record(source), "x")
        depth = 0
        while value["k"] == "ref":
            depth += 1
            value = heap[str(value["id"])]["fields"][0]["value"]
        self.assertLessEqual(depth, 6)
        self.assertEqual(value, {"k": "other", "t": "N", "v": "<N>"})

    def test_reassigning_builtins_does_not_change_what_is_read(self):
        source = ("import builtins, types\n"
                  "class C:\n    def __init__(self):\n        self.x = 1\n"
                  "    @property\n    def p(self):\n        raise SystemExit('ran')\n"
                  "types.GetSetDescriptorType = property\n"
                  "types.MemberDescriptorType = property\n"
                  "o = C()\nend = 1\n")
        import types as real_types
        saved = (real_types.GetSetDescriptorType, real_types.MemberDescriptorType)
        try:
            trace = record(source)
        finally:
            real_types.GetSetDescriptorType, real_types.MemberDescriptorType = saved
        self.assertEqual(trace["status"], "completed")
        _, fields = fields_of(trace, "o")
        self.assertEqual(list(fields), ["x"])

    def test_sets_of_instances_are_ordered_without_repr(self):
        source = ("calls = []\nclass C:\n    def __repr__(self):\n        calls.append(1)\n        return 'c'\n"
                  "s = {C(), 3, 'a', (1, 2)}\nprint(len(calls))\n")
        self.assertEqual(record(source)["steps"][-1]["stdout"], "0\n")

    def test_object_programs_match_untraced_execution(self):
        for path in sorted((ROOT / "fixtures").glob("objects-*.py")):
            with self.subTest(path.stem):
                source = path.read_text(encoding="utf-8")
                stdout, namespace, error = run_plain(source)
                trace = record(source)
                self.assertIsNone(error)
                self.assertEqual(trace["steps"][-1]["stdout"], stdout)
                heap = trace["steps"][-1]["heap"]
                for variable in trace["steps"][-1]["frames"][0]["locals"]:
                    value, real = variable["value"], namespace[variable["name"]]
                    if value["k"] != "ref" or heap[str(value["id"])]["type"] != "object":
                        continue
                    fields = {f["name"]: f["value"] for f in heap[str(value["id"])]["fields"]}
                    self.assertEqual(sorted(fields), sorted(vars(real)))
                    for name, field in fields.items():
                        if field["k"] == "prim":
                            self.assertEqual(field["v"], repr(vars(real)[name]))


# Every hook a program could use to see its exception being described. Each one
# records that it ran, so a recording that invoked any of them is caught by
# comparing what the program printed with and without tracing.
SPY = (
    "calls = []\n"
    "class Spy:\n"
    "    def __str__(self):\n        calls.append('arg str')\n        return 'S'\n"
    "    def __repr__(self):\n        calls.append('arg repr')\n        return 'R'\n"
    "    def __format__(self, spec):\n        calls.append('arg format')\n        return 'F'\n"
    "class Loud(Exception):\n"
    "    def __str__(self):\n        calls.append('exc str')\n        return 'custom'\n"
    "    def __repr__(self):\n        calls.append('exc repr')\n        return 'Loud()'\n"
)


class ExceptionMessageTest(unittest.TestCase):
    """Describing an exception must never run the program's own code."""

    def assert_untouched(self, body, expected_message=None, expected_type=None):
        source = SPY + body + "print(calls)\n"
        plain_stdout, _, _ = run_plain(source)
        trace = record(source)
        self.assertEqual(trace["steps"][-1]["stdout"], plain_stdout, "recording ran the program's code")
        errors = [s["error"] for s in trace["steps"] if s.get("error")]
        self.assertTrue(errors, "the exception was not recorded")
        if expected_message is not None:
            self.assertEqual(errors[0]["message"], expected_message)
        if expected_type is not None:
            self.assertEqual(errors[0]["type"], expected_type)
        return plain_stdout

    def test_custom_str_and_repr_are_never_called(self):
        printed = self.assert_untouched("try:\n    raise Loud('from args')\nexcept Loud:\n    pass\n",
                                        "from args", "Loud")
        self.assertEqual(printed, "[]\n")

    def test_arguments_are_never_formatted_by_their_own_code(self):
        self.assert_untouched("try:\n    raise ValueError(Spy())\nexcept ValueError:\n    pass\n", "<Spy>")
        self.assert_untouched("try:\n    raise ValueError(1, Spy(), 'x')\nexcept ValueError:\n    pass\n",
                              "(1, <Spy>, 'x')")
        self.assert_untouched("try:\n    raise Loud([1, Spy()])\nexcept Loud:\n    pass\n", "<list>")

    def test_a_key_error_with_an_object_key(self):
        body = "d = {}\ntry:\n    d[Spy()]\nexcept KeyError:\n    pass\n"
        self.assert_untouched(body, "<Spy>", "KeyError")

    def test_an_attribute_error_that_holds_the_object(self):
        # AttributeError keeps the object in a field; it must not be formatted either.
        self.assert_untouched("try:\n    Spy().missing\nexcept AttributeError:\n    pass\n",
                              "'Spy' object has no attribute 'missing'")

    def test_an_uncaught_custom_exception_ends_the_trace_safely(self):
        source = SPY + "raise Loud('stop')\n"
        trace = record(source)
        self.assertEqual(trace["status"], "error")
        self.assertEqual(trace["steps"][-1]["error"], {"type": "Loud", "message": "stop"})
        calls, heap = final_value(trace, "calls")
        self.assertEqual(heap[str(calls["id"])]["items"], [])

    def test_an_exception_class_with_a_metaclass_is_named_without_running_it(self):
        body = ("class Meta(type):\n"
                "    def __getattribute__(cls, name):\n        calls.append('meta ' + name)\n"
                "        return type.__getattribute__(cls, name)\n"
                "class Odd(Exception, metaclass=Meta):\n    pass\n"
                "try:\n    raise Odd('m')\nexcept Exception:\n    pass\n")
        self.assert_untouched(body, "m", "Odd")

    def test_builtin_messages_are_exactly_pythons(self):
        cases = [IndexError("list index out of range"), ZeroDivisionError("division by zero"),
                 KeyError("k"), KeyError(3), ValueError("a", 2), TypeError(),
                 OSError(2, "No such file or directory", "data.txt"), StopIteration(7),
                 NameError("name 'x' is not defined"), RecursionError("maximum recursion depth exceeded"),
                 UnicodeDecodeError("utf-8", b"\xff", 0, 1, "invalid start byte")]
        for exc in cases:
            with self.subTest(repr(exc)):
                self.assertEqual(exception_message(exc), str(exc))
                self.assertEqual(exception_type_name(exc), type(exc).__name__)

    def test_existing_error_recordings_are_unchanged(self):
        # The fixtures cover IndexError, NameError, ZeroDivisionError, TypeError,
        # RecursionError and others; test_committed_traces_are_current re-records
        # all of them. This checks that the set really contains error traces.
        errors = [p for p, saved in RECORDED
                  if json.loads(saved.read_text(encoding="utf-8"))["status"] == "error"]
        self.assertGreaterEqual(len(errors), 5)


if __name__ == "__main__":
    unittest.main()
