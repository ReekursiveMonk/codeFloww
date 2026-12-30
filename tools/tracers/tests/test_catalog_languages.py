"""The catalog's JavaScript, Java, C and C++ implementations, run for real.

Each one goes through lang_runner.py with the real toolchain (outside any
container, these are programs from this repository), must print exactly the
output its catalog entry states, and must be recognised as exactly the views
the entry lists. The Python implementations are checked the same way by
backend/tests/test_catalog.py. A language whose toolchain is missing is
skipped and reported as such.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor

from test_tracers import HAS, ROOT, run

sys.path.insert(0, os.path.join(ROOT, "backend"))
from app.catalog import Catalog  # noqa: E402

CATALOG = Catalog.load()
TSX = shutil.which("tsx")
NODE = shutil.which("node")
LOCAL_TSX = os.path.join(ROOT, "frontend", "node_modules", "tsx", "dist", "cli.mjs")


def tsx_command() -> list[str] | None:
    if NODE and os.path.isfile(LOCAL_TSX):
        return [NODE, LOCAL_TSX]
    return [TSX] if TSX else None


class CatalogLanguagesTest(unittest.TestCase):
    def check(self, language: str) -> None:
        jobs = [(e, e["implementations"][language]) for e in CATALOG.entries if language in e["implementations"]]
        self.assertTrue(jobs, f"the catalog has no {language} implementations")
        folder = tempfile.mkdtemp(prefix=f"cf-catalog-{language}-")
        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(pool.map(lambda j: (j[0], j[1], run(language, j[1]["code"])), jobs))
        files = {}
        for entry, impl, result in results:
            with self.subTest(algorithm=entry["id"]):
                self.assertEqual(result["result"], "ok", f"{result.get('error')}")
                self.assertEqual(result["stdout"], impl["expectedOutput"])
                path = os.path.join(folder, f"{entry['id']}.json")
                with open(path, "w", encoding="utf-8") as handle:
                    json.dump(result["trace"], handle)
                files[entry["id"]] = path
        command = tsx_command()
        if command is None:
            self.skipTest("tsx is not available, so the listed views were not checked")
        done = subprocess.run([*command, os.path.join(ROOT, "backend", "tests", "contract", "detect.mts"),
                               *files.values()], capture_output=True, text=True, cwd=ROOT, timeout=300)
        detected = json.loads(done.stdout)
        for entry, impl, _ in results:
            with self.subTest(algorithm=entry["id"], check="views"):
                self.assertEqual(detected[files[entry["id"]]], impl.get("views", []))

    @unittest.skipUnless(HAS["javascript"], "Node.js is not installed")
    def test_javascript(self):
        self.check("javascript")

    @unittest.skipUnless(HAS["java"], "a JDK is not installed")
    def test_java(self):
        self.check("java")

    @unittest.skipUnless(HAS["c"], "gcc and gdb are not installed")
    def test_c(self):
        self.check("c")

    @unittest.skipUnless(HAS["cpp"], "g++ and gdb are not installed")
    def test_cpp(self):
        self.check("cpp")


if __name__ == "__main__":
    unittest.main()
