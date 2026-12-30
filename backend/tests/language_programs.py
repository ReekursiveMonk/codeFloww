"""The same ten small programs in every language, with what each must do.

Used twice: tools/tracers/tests run them through the tracers directly, and
test_docker_languages_live.py runs them inside the real sandbox containers.
`check` names what is verified about the recording beyond the result.
"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Program:
    name: str
    source: str
    result: str = "ok"
    stdout: str | None = None
    #: variable -> value it must hold at the last step that shows it
    final: dict = field(default_factory=dict)
    #: a list some variable must hold at the end
    list_values: tuple[str, ...] | None = None
    error: str | None = None
    error_line: int | None = None
    #: values the program's own functions must return, in order
    returns: tuple[str, ...] | None = None
    view: str | None = None  # the picture the app must choose
    limits: dict = field(default_factory=dict)


def _java(body: str, before: str = "") -> str:
    return "public class Main {\n" + before + "    public static void main(String[] args) {\n" + body + "    }\n}\n"


SORTED = ("1", "2", "5", "9")

PROGRAMS: dict[str, list[Program]] = {
    "python": [
        Program("hello", "print('Hello, World!')\n", stdout="Hello, World!\n"),
        Program("arithmetic", "a = 7\nb = 3\nc = a * b + a % b\nd = a / 2\nprint(c, d)\n", stdout="22 3.5\n", final={"c": "22", "d": "3.5"}),
        Program("conditions", "n = 15\nif n % 2 == 0:\n    kind = 'even'\nelif n > 10:\n    kind = 'big odd'\nelse:\n    kind = 'odd'\nprint(kind)\n", stdout="big odd\n"),
        Program("loops", "total = 0\nfor i in range(1, 6):\n    total += i\nwhile total > 10:\n    total -= 3\nprint(total)\n", stdout="9\n", final={"total": "9"}),
        Program("arrays", "a = [3, 1, 2]\na[1] = 8\na.append(4)\nprint(a[1])\n", stdout="8\n", list_values=("3", "8", "2", "4")),
        Program("sorting", "v = [5, 2, 9, 1]\nn = len(v)\nfor i in range(n - 1):\n    for j in range(n - 1 - i):\n        if v[j] > v[j + 1]:\n            v[j], v[j + 1] = v[j + 1], v[j]\nprint(v)\n", stdout="[1, 2, 5, 9]\n", list_values=SORTED, view="sorting"),
        Program("functions", "def fact(n):\n    if n <= 1:\n        return 1\n    return n * fact(n - 1)\n\nprint(fact(4))\n", stdout="24\n", returns=("1", "2", "6", "24")),
        Program("runtime error", "a = [1, 2]\nb = a[5]\n", "runtime_error", error="IndexError", error_line=2),
        Program("compile error", "x = 1\ny = = 2\n", "syntax_error", error_line=2),
        Program("endless loop", "i = 0\nwhile True:\n    i += 1\n", "truncated", limits={"maxSteps": 60}),
    ],
    "c": [
        Program("hello", '#include <stdio.h>\n\nint main(void) {\n    printf("Hello, World!\\n");\n    return 0;\n}\n', stdout="Hello, World!\n"),
        Program("arithmetic", '#include <stdio.h>\nint main(void) {\n    int a = 7;\n    int b = 3;\n    int c = a * b + a % b;\n    double d = a / 2.0;\n    printf("%d %.1f\\n", c, d);\n    return 0;\n}\n', stdout="22 3.5\n", final={"c": "22", "d": "3.5"}),
        Program("conditions", '#include <stdio.h>\nint main(void) {\n    int n = 15;\n    const char *kind;\n    if (n % 2 == 0) {\n        kind = "even";\n    } else if (n > 10) {\n        kind = "big odd";\n    } else {\n        kind = "odd";\n    }\n    printf("%s\\n", kind);\n    return 0;\n}\n', stdout="big odd\n", final={"kind": '"big odd"'}),
        Program("loops", '#include <stdio.h>\nint main(void) {\n    int total = 0;\n    for (int i = 1; i <= 5; i++) {\n        total += i;\n    }\n    while (total > 10) {\n        total -= 3;\n    }\n    printf("%d\\n", total);\n    return 0;\n}\n', stdout="9\n", final={"total": "9"}),
        Program("arrays", '#include <stdio.h>\n#include <stdlib.h>\nint main(void) {\n    int *a = malloc(4 * sizeof(int));\n    int start[] = {3, 1, 2, 4};\n    for (int i = 0; i < 4; i++) {\n        a[i] = start[i];\n    }\n    a[1] = 8;\n    printf("%d\\n", a[1]);\n    return 0;\n}\n', stdout="8\n", list_values=("3", "8", "2", "4")),
        Program("sorting", '#include <stdio.h>\n\nvoid sort(int v[], int n) {\n    for (int i = 0; i < n - 1; i++) {\n        for (int j = 0; j < n - 1 - i; j++) {\n            if (v[j] > v[j + 1]) {\n                int t = v[j];\n                v[j] = v[j + 1];\n                v[j + 1] = t;\n            }\n        }\n    }\n}\n\nint main(void) {\n    int values[] = {5, 2, 9, 1};\n    sort(values, 4);\n    printf("%d %d %d %d\\n", values[0], values[1], values[2], values[3]);\n    return 0;\n}\n', stdout="1 2 5 9\n", list_values=SORTED, view="sorting"),
        Program("functions", '#include <stdio.h>\nint fact(int n) {\n    if (n <= 1) {\n        return 1;\n    }\n    return n * fact(n - 1);\n}\nint main(void) {\n    printf("%d\\n", fact(4));\n    return 0;\n}\n', stdout="24\n", returns=("1", "2", "6", "24")),
        Program("runtime error", "int main(void) {\n    int *p = 0;\n    *p = 5;\n    return 0;\n}\n", "runtime_error", error="SegmentationFault", error_line=3),
        Program("compile error", "int main(void) {\n    int x = ;\n    return x;\n}\n", "syntax_error", error_line=2),
        Program("endless loop", "int main(void) {\n    int i = 0;\n    while (1) {\n        i++;\n    }\n}\n", "truncated", limits={"maxSteps": 60}),
    ],
    "cpp": [
        Program("hello", '#include <iostream>\n\nint main() {\n    std::cout << "Hello, World!" << std::endl;\n    return 0;\n}\n', stdout="Hello, World!\n"),
        Program("arithmetic", '#include <iostream>\nint main() {\n    int a = 7;\n    int b = 3;\n    int c = a * b + a % b;\n    double d = a / 2.0;\n    std::cout << c << " " << d << "\\n";\n    return 0;\n}\n', stdout="22 3.5\n", final={"c": "22", "d": "3.5"}),
        Program("conditions", '#include <iostream>\n#include <string>\nint main() {\n    int n = 15;\n    std::string kind;\n    if (n % 2 == 0) {\n        kind = "even";\n    } else if (n > 10) {\n        kind = "big odd";\n    } else {\n        kind = "odd";\n    }\n    std::cout << kind << "\\n";\n    return 0;\n}\n', stdout="big odd\n", final={"kind": '"big odd"'}),
        Program("loops", '#include <iostream>\nint main() {\n    int total = 0;\n    for (int i = 1; i <= 5; i++) {\n        total += i;\n    }\n    while (total > 10) {\n        total -= 3;\n    }\n    std::cout << total << "\\n";\n    return 0;\n}\n', stdout="9\n", final={"total": "9"}),
        Program("arrays", '#include <iostream>\n#include <vector>\nint main() {\n    std::vector<int> a = {3, 1, 2};\n    a[1] = 8;\n    a.push_back(4);\n    std::cout << a[1] << "\\n";\n    return 0;\n}\n', stdout="8\n", list_values=("3", "8", "2", "4")),
        Program("sorting", '#include <iostream>\n#include <utility>\n#include <vector>\n\nvoid sortValues(std::vector<int>& v) {\n    int n = v.size();\n    for (int i = 0; i < n - 1; i++) {\n        for (int j = 0; j < n - 1 - i; j++) {\n            if (v[j] > v[j + 1]) {\n                std::swap(v[j], v[j + 1]);\n            }\n        }\n    }\n}\n\nint main() {\n    std::vector<int> values = {5, 2, 9, 1};\n    sortValues(values);\n    for (int x : values) {\n        std::cout << x << " ";\n    }\n    return 0;\n}\n', stdout="1 2 5 9 ", list_values=SORTED, view="sorting"),
        Program("functions", '#include <iostream>\nint fact(int n) {\n    if (n <= 1) {\n        return 1;\n    }\n    return n * fact(n - 1);\n}\nint main() {\n    std::cout << fact(4) << "\\n";\n    return 0;\n}\n', stdout="24\n", returns=("1", "2", "6", "24")),
        Program("runtime error", "#include <vector>\nint main() {\n    std::vector<int> a = {1, 2};\n    int b = a.at(5);\n    return b;\n}\n", "runtime_error", error="std::out_of_range"),
        Program("compile error", "int main() {\n    int x = \"text\";\n    return x;\n}\n", "syntax_error", error_line=2),
        Program("endless loop", "int main() {\n    int i = 0;\n    while (true) {\n        i++;\n    }\n}\n", "truncated", limits={"maxSteps": 60}),
    ],
    "java": [
        Program("hello", _java('        System.out.println("Hello, World!");\n'), stdout="Hello, World!\n"),
        Program("arithmetic", _java('        int a = 7;\n        int b = 3;\n        int c = a * b + a % b;\n        double d = a / 2.0;\n        System.out.println(c + " " + d);\n'), stdout="22 3.5\n", final={"c": "22", "d": "3.5"}),
        Program("conditions", _java('        int n = 15;\n        String kind;\n        if (n % 2 == 0) {\n            kind = "even";\n        } else if (n > 10) {\n            kind = "big odd";\n        } else {\n            kind = "odd";\n        }\n        System.out.println(kind);\n'), stdout="big odd\n", final={"kind": '"big odd"'}),
        Program("loops", _java('        int total = 0;\n        for (int i = 1; i <= 5; i++) {\n            total += i;\n        }\n        while (total > 10) {\n            total -= 3;\n        }\n        System.out.println(total);\n'), stdout="9\n", final={"total": "9"}),
        Program("arrays", _java('        int[] a = {3, 1, 2, 4};\n        a[1] = 8;\n        System.out.println(a[1]);\n'), stdout="8\n", list_values=("3", "8", "2", "4")),
        Program("sorting", _java('        int[] values = {5, 2, 9, 1};\n        sort(values);\n        System.out.println(java.util.Arrays.toString(values));\n', "    static void sort(int[] v) {\n        for (int i = 0; i < v.length - 1; i++) {\n            for (int j = 0; j < v.length - 1 - i; j++) {\n                if (v[j] > v[j + 1]) {\n                    int t = v[j];\n                    v[j] = v[j + 1];\n                    v[j + 1] = t;\n                }\n            }\n        }\n    }\n\n"), stdout="[1, 2, 5, 9]\n", list_values=SORTED, view="sorting"),
        Program("functions", _java("        System.out.println(fact(4));\n", "    static int fact(int n) {\n        if (n <= 1) {\n            return 1;\n        }\n        return n * fact(n - 1);\n    }\n\n"), stdout="24\n", returns=("1", "2", "6", "24")),
        Program("runtime error", _java("        int[] a = {1, 2};\n        int b = a[5];\n"), "runtime_error", error="ArrayIndexOutOfBoundsException", error_line=4),
        Program("compile error", _java('        int x = "text";\n'), "syntax_error", error_line=3),
        Program("endless loop", _java("        int i = 0;\n        while (true) {\n            i++;\n        }\n"), "truncated", limits={"maxSteps": 60}),
    ],
    "javascript": [
        Program("hello", "console.log('Hello, World!');\n", stdout="Hello, World!\n"),
        Program("arithmetic", "const a = 7;\nconst b = 3;\nconst c = a * b + a % b;\nconst d = a / 2;\nconsole.log(c, d);\n", stdout="22 3.5\n", final={"c": "22", "d": "3.5"}),
        Program("conditions", "const n = 15;\nlet kind;\nif (n % 2 === 0) {\n  kind = 'even';\n} else if (n > 10) {\n  kind = 'big odd';\n} else {\n  kind = 'odd';\n}\nconsole.log(kind);\n", stdout="big odd\n"),
        Program("loops", "let total = 0;\nfor (let i = 1; i <= 5; i++) {\n  total += i;\n}\nwhile (total > 10) {\n  total -= 3;\n}\nconsole.log(total);\n", stdout="9\n", final={"total": "9"}),
        Program("arrays", "const a = [3, 1, 2];\na[1] = 8;\na.push(4);\nconsole.log(a[1]);\n", stdout="8\n", list_values=("3", "8", "2", "4")),
        Program("sorting", "function sort(v) {\n  for (let i = 0; i < v.length - 1; i++) {\n    for (let j = 0; j < v.length - 1 - i; j++) {\n      if (v[j] > v[j + 1]) {\n        [v[j], v[j + 1]] = [v[j + 1], v[j]];\n      }\n    }\n  }\n}\n\nconst values = [5, 2, 9, 1];\nsort(values);\nconsole.log(values.join(' '));\n", stdout="1 2 5 9\n", list_values=SORTED, view="sorting"),
        Program("functions", "function fact(n) {\n  if (n <= 1) {\n    return 1;\n  }\n  return n * fact(n - 1);\n}\nconsole.log(fact(4));\n", stdout="24\n", returns=("1", "2", "6", "24")),
        Program("runtime error", "const user = null;\nconsole.log(user.name);\n", "runtime_error", error="TypeError", error_line=2),
        Program("compile error", "const x = 1;\nconst y = = 2;\n", "syntax_error", error_line=2),
        Program("endless loop", "let i = 0;\nwhile (true) {\n  i++;\n}\n", "truncated", limits={"maxSteps": 60}),
    ],
}


def problems(program: Program, body: dict) -> list[str]:
    """What is wrong with one program's result; empty when everything is right."""
    out = []
    if body["result"] != program.result:
        return [f"result {body['result']}, expected {program.result}: {body.get('error')}"]
    if program.stdout is not None and body["stdout"] != program.stdout:
        out.append(f"printed {body['stdout']!r}")
    error = body.get("error") or {}
    if program.error and error.get("type") != program.error:
        out.append(f"error {error.get('type')}")
    if program.error_line and error.get("line") != program.error_line:
        out.append(f"error on line {error.get('line')}")
    if program.result == "syntax_error":
        return out + ([] if body["trace"] is None else ["a trace for a program that never ran"])
    steps = body["trace"]["steps"]
    if program.limits.get("maxSteps") and len(steps) != program.limits["maxSteps"]:
        out.append(f"{len(steps)} steps")
    last_value: dict[str, str] = {}
    lists: list[tuple[str, ...]] = []
    for step in steps:
        for frame in step["frames"]:
            for v in frame["locals"]:
                if v["value"]["k"] == "prim":
                    last_value[v["name"]] = v["value"]["v"]
                elif v["value"]["k"] == "ref":
                    held = step["heap"][str(v["value"]["id"])]
                    if held["type"] == "list":
                        lists.append(tuple(i.get("v", "") for i in held["items"]))
    for name, value in program.final.items():
        if last_value.get(name) != value:
            out.append(f"{name} ended as {last_value.get(name)}")
    if program.list_values and program.list_values not in lists:
        out.append(f"never held {program.list_values}")
    if program.returns:
        seen = tuple(s["returnValue"].get("v") for s in steps if s["event"] == "return" and s["frames"][-1]["name"].endswith("fact"))
        if seen != program.returns:
            out.append(f"returned {seen}")
    return out
