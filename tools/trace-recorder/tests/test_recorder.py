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

from recorder import record  # noqa: E402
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


if __name__ == "__main__":
    unittest.main()
