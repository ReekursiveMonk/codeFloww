"""JavaScript, Java, C and C++ sandboxes, verified from the inside.

Like test_docker_sandbox_live.py for Python: real Docker, the real images, and
programs that report what they can and cannot do from inside the container.

Requirements: a running Docker daemon and the four images, built from the
project root with

    docker build -f backend/Dockerfile.sandbox-javascript -t codeflow-sandbox-javascript:1 .
    docker build -f backend/Dockerfile.sandbox-java       -t codeflow-sandbox-java:1 .
    docker build -f backend/Dockerfile.sandbox-c          -t codeflow-sandbox-c:3 .
    docker build -f backend/Dockerfile.sandbox-cpp        -t codeflow-sandbox-cpp:4 .

(scripts/verify-phase2.cmd builds all five images). A language whose image is
missing has every test here SKIPPED and listed under "SECURITY CHECKS NOT
VERIFIED". An image built from older tracer code FAILS its tests and says how
to rebuild it.
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from app.config import Limits, Settings
from app.models import ExecuteRequest, ExecutionStatus
from app.sandbox.base import Job
from app.sandbox.docker_sandbox import DockerSandbox, missing_limits
from app.service import ExecutionService
from app.trace_schema import validate
from tests.language_programs import PROGRAMS, problems

ROOT = Path(__file__).resolve().parents[2]
SETTINGS = Settings.from_env()
SANDBOX = DockerSandbox(SETTINGS, probe_ttl_seconds=0)
TEXT = {"text": True, "encoding": "utf-8", "errors": "replace"}
LANGUAGES = ("javascript", "java", "c", "cpp")
PYTHON_READY = SANDBOX.language_availability("python")
READY = {language: SANDBOX.language_availability(language) for language in LANGUAGES}

FILES = {
    "javascript": [("/sandbox/lang_runner.py", "tools/tracers/lang_runner.py"),
                   ("/sandbox/clike_structure.py", "tools/tracers/clike_structure.py"),
                   ("/sandbox/javascript/tracer.mjs", "tools/tracers/javascript/tracer.mjs")],
    "java": [("/sandbox/lang_runner.py", "tools/tracers/lang_runner.py"),
             ("/sandbox/clike_structure.py", "tools/tracers/clike_structure.py")],
    "cpp": [("/sandbox/lang_runner.py", "tools/tracers/lang_runner.py"),
            ("/sandbox/clike_structure.py", "tools/tracers/clike_structure.py"),
            ("/sandbox/cpp/gdb_tracer.py", "tools/tracers/cpp/gdb_tracer.py"),
            ("/sandbox/cpp/blocks.c", "tools/tracers/cpp/blocks.c")],
}
FILES["c"] = FILES["cpp"]
FILES["python"] = [("/sandbox/runner.py", "backend/app/sandbox/runner.py"),
                   ("/sandbox/recorder.py", "tools/trace-recorder/recorder.py")]

pytestmark = [pytest.mark.security, pytest.mark.docker]


def needs(language: str):
    ready = READY[language]
    return pytest.mark.skipif(
        not ready.available,
        reason=f"no usable {language} sandbox, so its container isolation is unverified: {ready.detail}",
    )


def docker(*args: str, timeout: int = 60) -> subprocess.CompletedProcess:
    return subprocess.run([SETTINGS.docker_binary, *args], capture_output=True, timeout=timeout, **TEXT)


_checked: set[str] = set()


def current(language: str) -> None:
    """Fails if the image was built from different tracer code than this checkout."""
    if language in _checked:
        return
    image = SETTINGS.image_for(language)
    for inside, here in FILES[language]:
        shown = docker("run", "--rm", "--network", "none", "--entrypoint", "cat", image, inside)
        assert shown.returncode == 0, f"could not read {inside} from {image}: {shown.stderr}"
        if shown.stdout.replace("\r\n", "\n") != (ROOT / here).read_text(encoding="utf-8").replace("\r\n", "\n"):
            pytest.fail(f"{image} contains an older {inside} than this checkout. Rebuild it: "
                        f"{SETTINGS.build_command(language)}", pytrace=False)
    _checked.add(language)


def _job(language: str, source: str, stdin: str = "", **overrides) -> Job:
    limits = SETTINGS.limits_for(language)
    fields = dict(language=language, source=source, stdin=stdin, max_steps=limits.max_steps,
                  max_output_bytes=limits.max_output_bytes, wall_clock_seconds=limits.wall_clock_seconds,
                  cpu_seconds=limits.cpu_seconds, memory_mb=limits.memory_mb, open_files=limits.open_files,
                  processes=limits.processes, write_bytes=limits.write_bytes,
                  max_trace_bytes=limits.max_trace_bytes)
    fields.update(overrides)
    return Job(**fields)


def run(language: str, source: str, stdin: str = "", **overrides) -> dict:
    current(language)
    outcome = SANDBOX.run(_job(language, source, stdin, **overrides))
    assert outcome.kind == "completed", f"{outcome.kind}: {outcome.detail} {outcome.stderr[-800:]}"
    assert missing_limits(outcome.payload) == []
    return outcome.payload


def probe(language: str, source: str) -> dict:
    """Runs a program that prints one JSON object as its last line."""
    body = run(language, source)
    assert body["result"] == "ok", f"probe did not finish: {body['result']} {body.get('error')}"
    return json.loads(body["stdout"].strip().splitlines()[-1])


# ------------------------------------------------------------ it records

@needs("javascript")
def test_javascript_runs_and_records_real_values():
    body = run("javascript", "let total = 0;\nfor (const n of [1, 2, 3]) {\n  total += n;\n}\nconsole.log(total);\n")
    assert body["result"] == "ok" and body["stdout"] == "6\n"
    validate(body["trace"])
    assert body["trace"]["language"] == "javascript"


@needs("java")
def test_java_compiles_runs_and_records_real_values():
    body = run("java", "public class Main {\n    public static void main(String[] args) {\n"
                       "        int total = 0;\n        for (int n : new int[] {1, 2, 3}) {\n"
                       "            total += n;\n        }\n        System.out.println(total);\n    }\n}\n")
    assert body["result"] == "ok", body.get("error")
    assert body["stdout"] == "6\n"
    validate(body["trace"])


@needs("cpp")
def test_cpp_compiles_runs_and_records_real_values():
    body = run("cpp", "#include <iostream>\n#include <vector>\nint main() {\n    std::vector<int> v = {1, 2, 3};\n"
                      "    int total = 0;\n    for (int n : v) {\n        total += n;\n    }\n"
                      "    std::cout << total << std::endl;\n}\n")
    assert body["result"] == "ok", body.get("error")
    assert body["stdout"] == "6\n"
    validate(body["trace"])


@needs("cpp")
def test_cpp_base_pointer_is_one_object_of_its_real_class():
    body = run("cpp", "struct Shape {\n    virtual int area() { return 0; }\n    virtual ~Shape() {}\n};\n"
                      "struct Square : Shape {\n    int side;\n    Square(int s) : side(s) {}\n"
                      "    int area() override { return side * side; }\n};\n"
                      "int main() {\n    Shape *p = new Square(5);\n    int a = p->area();\n    return a - 25;\n}\n")
    assert body["result"] == "ok", body.get("error")
    last = validate(body["trace"])["steps"][-1]
    assert all(entry["type"] == "object" for entry in last["heap"].values())
    p = next(v for v in last["frames"][0]["locals"] if v["name"] == "p")["value"]
    shown = last["heap"][str(p["id"])]
    assert shown["className"] == "Square"
    assert [(f["name"], f["value"]["v"]) for f in shown["fields"]] == [("side", "5")]


@needs("c")
def test_c_union_and_variables_declared_first_are_recorded():
    body = run("c", "union Data {\n    int i;\n    float f;\n};\nint main(void) {\n    int x;\n    union Data u;\n"
                    "    x = 5;\n    u.i = x;\n    u.f = 2.5f;\n    return 0;\n}\n")
    assert body["result"] == "ok", body.get("error")
    last = validate(body["trace"])["steps"][-1]
    values = {v["name"]: v["value"] for v in last["frames"][0]["locals"]}
    assert values["x"]["v"] == "5"
    shown = last["heap"][str(values["u"]["id"])]
    assert shown["className"] == "union Data"
    assert {f["name"]: f["value"]["v"] for f in shown["fields"]} == {"i": "1075838976", "f": "2.5"}


def _matrix():
    for language, programs in PROGRAMS.items():
        for program in programs:
            marks = [] if language == "python" else [needs(language)]
            yield pytest.param(language, program, id=f"{language}-{program.name.replace(' ', '-')}", marks=marks)


@pytest.mark.parametrize("language, program", list(_matrix()))
def test_ten_programs_in_every_language(language, program):
    """Hello World to endless loops, inside each language's own container."""
    if language == "python" and not PYTHON_READY.available:
        pytest.skip(f"no usable python sandbox: {PYTHON_READY.detail}")
    limits = {{"maxSteps": "max_steps"}[k]: v for k, v in program.limits.items()}
    body = run(language, program.source, **limits)
    assert problems(program, body) == []
    if body["trace"]:
        validate(body["trace"])
        assert body["trace"]["language"] == language


@needs("java")
def test_the_full_service_path_accepts_each_language():
    service = ExecutionService(SANDBOX, SETTINGS)
    for language, source in [
        ("javascript", "console.log(2 + 2);\n"),
        ("java", "public class Main {\n    public static void main(String[] a) {\n        System.out.println(4);\n    }\n}\n"),
        ("c", "#include <stdio.h>\nint main(void) {\n    printf(\"4\\n\");\n}\n"),
        ("cpp", "#include <cstdio>\nint main() {\n    std::printf(\"4\\n\");\n}\n"),
    ]:
        if not READY[language].available:
            continue
        result = service.execute(ExecuteRequest(language=language, source=source))
        assert result.status is ExecutionStatus.OK, f"{language}: {result.message}"
        assert result.stdout == "4\n" and result.trace is not None


# --------------------------------------------------------------- isolation

JS_PROBE = r"""
const fs = require('fs');
const out = {};
out.uid = process.getuid();
try { fs.writeFileSync('/sandbox/x', 'x'); out.rootWritable = true; } catch (e) { out.rootWritable = false; }
try { fs.writeFileSync('/etc/x', 'x'); out.etcWritable = true; } catch (e) { out.etcWritable = false; }
try {
  fs.copyFileSync(process.execPath, '/tmp/run/n'); fs.chmodSync('/tmp/run/n', 0o755);
  require('child_process').execFileSync('/tmp/run/n', ['-e', '1']); out.tmpExec = true;
} catch (e) { out.tmpExec = false; }
const mounts = fs.readFileSync('/proc/mounts', 'utf8');
out.scratch = mounts.includes(' /scratch ');
const net = require('net');
const s = net.connect({ host: '1.1.1.1', port: 80, timeout: 2000 });
s.on('connect', () => { out.network = true; console.log(JSON.stringify(out)); process.exit(0); });
s.on('error', () => { out.network = false; console.log(JSON.stringify(out)); });
s.on('timeout', () => { out.network = false; console.log(JSON.stringify(out)); s.destroy(); });
"""


@needs("javascript")
def test_javascript_container_is_locked_down():
    seen = probe("javascript", JS_PROBE)
    assert seen["uid"] == 65534
    assert seen["rootWritable"] is False and seen["etcWritable"] is False
    assert seen["tmpExec"] is False, "a file written to /tmp must not be executable"
    assert seen["network"] is False
    assert seen["scratch"] is False, "only the C++ container has an executable scratch area"


JAVA_PROBE = """import java.io.*;
import java.net.*;
import java.nio.file.*;

public class Main {
    public static void main(String[] args) throws Exception {
        StringBuilder out = new StringBuilder("{");
        String status = new String(Files.readAllBytes(Paths.get("/proc/self/status")));
        boolean nobody = status.contains("Uid:\\t65534");
        out.append("\\"nobody\\":").append(nobody);
        boolean root;
        try { Files.writeString(Paths.get("/sandbox/x"), "x"); root = true; } catch (Exception e) { root = false; }
        out.append(",\\"rootWritable\\":").append(root);
        boolean net;
        try (Socket s = new Socket()) { s.connect(new InetSocketAddress("1.1.1.1", 80), 2000); net = true; } catch (Exception e) { net = false; }
        out.append(",\\"network\\":").append(net);
        boolean exec;
        try {
            Files.copy(Paths.get("/bin/true"), Paths.get("/tmp/run/t"));
            new File("/tmp/run/t").setExecutable(true);
            exec = new ProcessBuilder("/tmp/run/t").start().waitFor() == 0;
        } catch (Exception e) { exec = false; }
        out.append(",\\"tmpExec\\":").append(exec).append("}");
        System.out.println(out);
    }
}
"""


@needs("java")
def test_java_container_is_locked_down():
    seen = probe("java", JAVA_PROBE)
    assert seen == {"nobody": True, "rootWritable": False, "network": False, "tmpExec": False}


CPP_PROBE = r"""#include <cstdio>
#include <cstring>
#include <cerrno>
#include <unistd.h>
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <sys/stat.h>
#include <netinet/in.h>
#include <arpa/inet.h>

static bool copy(const char* from, const char* to) {
    int in = open(from, O_RDONLY), out = open(to, O_WRONLY | O_CREAT | O_TRUNC, 0755);
    if (in < 0 || out < 0) return false;
    char buf[65536];
    ssize_t n;
    while ((n = read(in, buf, sizeof buf)) > 0) {
        if (write(out, buf, n) != n) return false;
    }
    close(in);
    close(out);
    return chmod(to, 0755) == 0;
}

static int runs(const char* path) {
    pid_t pid = fork();
    if (pid == 0) {
        execl(path, path, (char*)0);
        _exit(errno == EACCES ? 126 : 127);
    }
    int status = 0;
    waitpid(pid, &status, 0);
    return WIFEXITED(status) ? WEXITSTATUS(status) : -1;
}

int main() {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(80);
    inet_pton(AF_INET, "1.1.1.1", &addr.sin_addr);
    bool network = fd >= 0 && connect(fd, (sockaddr*)&addr, sizeof addr) == 0;
    bool rootWritable = open("/sandbox/x", O_WRONLY | O_CREAT, 0644) >= 0;
    bool copiedTmp = copy("/bin/true", "/tmp/run/t");
    int tmpRun = copiedTmp ? runs("/tmp/run/t") : -2;
    bool copiedScratch = copy("/bin/true", "/scratch/t");
    int scratchRun = copiedScratch ? runs("/scratch/t") : -2;
    std::printf("{\"uid\":%d,\"network\":%s,\"rootWritable\":%s,\"tmpRun\":%d,\"scratchRun\":%d}\n",
                (int)getuid(), network ? "true" : "false", rootWritable ? "true" : "false", tmpRun, scratchRun);
    return 0;
}
"""


@needs("c")
def test_c_container_is_locked_down_and_only_scratch_is_executable():
    source = CPP_PROBE.replace("<cstdio>", "<stdio.h>").replace("<cerrno>", "<errno.h>").replace("<cstdlib>", "<stdlib.h>").replace("<cstring>", "<string.h>") \
        .replace("sockaddr_in addr{};", "struct sockaddr_in addr = {0};").replace("(sockaddr*)", "(struct sockaddr *)") \
        .replace("std::", "").replace("#include <stdio.h>", "#include <stdio.h>\n#include <stdbool.h>", 1)
    seen = probe("c", source)
    assert seen["uid"] == 65534 and seen["network"] is False and seen["rootWritable"] is False
    assert seen["tmpRun"] == 126, "executing a file in /tmp must be refused (noexec)"
    assert seen["scratchRun"] == 0


@needs("cpp")
def test_cpp_container_is_locked_down_and_only_scratch_is_executable():
    seen = probe("cpp", CPP_PROBE)
    assert seen["uid"] == 65534
    assert seen["network"] is False
    assert seen["rootWritable"] is False
    assert seen["tmpRun"] == 126, "executing a file in /tmp must be refused (noexec)"
    assert seen["scratchRun"] == 0, "the compiled program's scratch area is the one executable place"


# ------------------------------------------------------------------ limits

@needs("javascript")
def test_javascript_endless_loop_is_cut_and_output_is_capped():
    assert run("javascript", "let i = 0;\nwhile (true) {\n  i++;\n}\n", max_steps=50)["result"] == "truncated"
    flood = run("javascript", "while (true) {\n  console.log('x'.repeat(100));\n}\n", max_output_bytes=500)
    assert flood["result"] == "output_limit"


@needs("java")
def test_java_memory_hog_is_stopped():
    body = run("java", "public class Main {\n    public static void main(String[] a) {\n"
                       "        long[][] keep = new long[1000][];\n        for (int i = 0; i < 1000; i++) {\n"
                       "            keep[i] = new long[10_000_000];\n        }\n    }\n}\n", max_steps=5000)
    assert body["result"] in ("memory_limit", "runtime_error")
    if body["result"] == "runtime_error":
        assert body["error"]["type"] == "OutOfMemoryError"


@needs("cpp")
def test_cpp_does_not_fail_at_random():
    """gdb once started a thread per processor core and ran out of memory at random."""
    results = [run("cpp", "#include <iostream>\nint main() {\n    double d = 7 / 2.0;\n    std::cout << d;\n}\n") for _ in range(6)]
    assert [body["result"] for body in results] == ["ok"] * 6, [body.get("error") for body in results]


@needs("cpp")
def test_cpp_endless_loop_is_cut_and_crash_is_reported():
    assert run("cpp", "int main() {\n    long i = 0;\n    while (true) {\n        i++;\n    }\n}\n", max_steps=40)["result"] == "truncated"
    crash = run("cpp", "int main() {\n    int* p = nullptr;\n    *p = 1;\n}\n")
    assert crash["result"] == "runtime_error" and crash["error"]["type"] == "SegmentationFault"


@needs("c")
def test_c_memory_output_and_endless_waits_are_stopped():
    hog = run("c", "#include <stdlib.h>\n#include <string.h>\nint main(void) {\n    for (int i = 0; i < 400; i++) {\n"
                   "        char *p = malloc(16 * 1024 * 1024);\n        memset(p, 1, 16 * 1024 * 1024);\n    }\n    return 0;\n}\n",
              max_steps=5000)
    assert hog["result"] in ("runtime_error", "memory_limit"), hog["result"]
    flood = run("c", "#include <stdio.h>\nint main(void) {\n    while (1) {\n        puts(\"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\");\n    }\n}\n",
                max_output_bytes=500)
    assert flood["result"] == "output_limit"
    # No new line ever starts, so only the clock can stop it.
    stuck = SANDBOX.run(Job(**{**_job("c", "int main(void) {\n    for (;;);\n}\n").__dict__, "wall_clock_seconds": 5}))
    assert stuck.kind in ("completed", "timeout")
    if stuck.kind == "completed":
        assert stuck.payload["result"] in ("time_limit", "truncated")


@needs("java")
def test_java_peak_process_count_fits_the_limit():
    """The JVMs' threads count against --pids-limit. A run must succeed at the limit used."""
    body = run("java", "public class Main {\n    public static void main(String[] a) {\n"
                       "        System.out.println(Thread.activeCount());\n    }\n}\n")
    assert body["result"] == "ok", body.get("error")


def test_no_language_containers_are_left_behind():
    if not any(r.available for r in READY.values()):
        pytest.skip("no language sandbox image is available, so container cleanup is unverified")
    listed = docker("ps", "--all", "--quiet", "--filter", "name=codeflow-")
    assert listed.stdout.split() == []
