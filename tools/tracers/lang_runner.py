#!/usr/bin/env python3
"""Runs ONE JavaScript, Java, C or C++ program and reports a trace as JSON.

This file executes INSIDE a language's sandbox container (never in the API
process). It speaks exactly the protocol of backend/app/sandbox/runner.py, the
Python runner, so the API treats every language the same way:

    stdin   one JSON job (app/sandbox/base.py Job.to_payload)
    stdout  one JSON result, and nothing else
    exit 0  a result was written, whatever the program did

Steps, each a separate process with its own limits:

    1. compile (C, C++, Java) or syntax-check (JavaScript) with the real toolchain;
    2. record, with the language's tracer driving the real runtime:
         JavaScript  tracers/javascript/tracer.mjs  (Node + V8 inspector)
         Java        tracers/java/Tracer.java       (JVM + JDI)
         C, C++      tracers/cpp/gdb_tracer.py      (gdb)
    3. assemble the trace, with the program's structure read from its syntax
       (clike_structure.py), and measure it.

The container is the security boundary. The limits below are a second layer
and they are reported, never assumed: the sandbox discards any result that did
not run with them.
"""
from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import sys
import time

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)

import clike_structure  # noqa: E402

LANGUAGE = os.environ.get("CODEFLOW_LANGUAGE", "")
WORK = os.environ.get("CODEFLOW_WORKDIR", "/tmp/run")
SCRATCH = os.environ.get("CODEFLOW_SCRATCH", "/scratch")  # executable, C and C++ only
TRACERS = os.environ.get("CODEFLOW_TRACERS", _HERE)

# How much address space or data each process may map, per language. Python's
# runner uses RLIMIT_AS. The JVM and V8 reserve gigabytes of address space they
# never touch, so for them the limit is RLIMIT_DATA, which counts the writable
# memory a process actually commits. Docker's --memory caps the container as a
# whole either way.
MEMORY_RLIMIT = {"javascript": "data", "java": "data", "c": "as", "cpp": "as"}

# Files the compiler writes can be larger than the program may write.
COMPILE_WRITE_BYTES = 12 * 1024 * 1024


class _WallClock(BaseException):
    """The hard deadline fired. Not an Exception, so nothing catches it by accident."""


# ------------------------------------------------------------------ limits

def _rlimits(job: dict) -> list[tuple[str, int, tuple[int, int]]]:
    import resource
    memory = int(job.get("memoryMb", 256)) * 1024 * 1024
    cpu = int(job.get("cpuSeconds", 5))
    which = resource.RLIMIT_DATA if MEMORY_RLIMIT.get(LANGUAGE) == "data" else resource.RLIMIT_AS
    return [
        ("cpu", resource.RLIMIT_CPU, (cpu, cpu + 1)),
        ("memory", which, (memory, memory)),
        ("open_files", resource.RLIMIT_NOFILE, (int(job.get("openFiles", 64)),) * 2),
        ("processes", resource.RLIMIT_NPROC, (int(job.get("processes", 64)),) * 2),
        ("core_dumps", resource.RLIMIT_CORE, (0, 0)),
    ]


def _apply_os_limits(job: dict) -> list[str]:
    """Limits on this process, inherited by every process it starts."""
    applied: list[str] = []
    try:
        import resource
    except ImportError:
        return applied
    for name, which, values in _rlimits(job):
        try:
            resource.setrlimit(which, values)
            applied.append(name)
        except (ValueError, OSError):
            pass
    # Until the program runs, files may be as large as the compiler needs.
    try:
        resource.setrlimit(resource.RLIMIT_FSIZE, (COMPILE_WRITE_BYTES, COMPILE_WRITE_BYTES))
    except (ValueError, OSError):
        pass
    return applied


def _program_limits(write_bytes: int):
    """For the recording process: files no larger than the job allows."""
    def apply() -> None:
        import resource
        os.setsid()
        resource.setrlimit(resource.RLIMIT_FSIZE, (write_bytes, write_bytes))
    return apply


def _arm_wall_clock(seconds: float) -> bool:
    def fire(_signum, _frame):
        raise _WallClock()
    try:
        signal.signal(signal.SIGALRM, fire)
        signal.setitimer(signal.ITIMER_REAL, seconds)
        return True
    except (AttributeError, ValueError, OSError):
        return False


def _disarm_wall_clock() -> None:
    try:
        signal.setitimer(signal.ITIMER_REAL, 0)
    except Exception:
        pass


_children: list[subprocess.Popen] = []


def _kill_children() -> None:
    for child in _children:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except (OSError, ProcessLookupError):
            pass


def _run(args: list[str], *, timeout: float, preexec=None, env=None, pass_fds=(), cwd=None) -> tuple[int, str, str]:
    """Runs one helper process in its own process group; kills the group on timeout."""
    child = subprocess.Popen(
        args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        preexec_fn=preexec or os.setsid, env=env, pass_fds=pass_fds, cwd=cwd or WORK,
    )
    _children.append(child)
    try:
        out, err = child.communicate(timeout=max(0.5, timeout))
    except subprocess.TimeoutExpired:
        _kill_children()
        child.communicate()
        raise _WallClock()
    finally:
        try:
            os.killpg(child.pid, signal.SIGKILL)  # anything it left behind
        except (OSError, ProcessLookupError):
            pass
    return child.returncode, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")


# ---------------------------------------------------------------- results

def _result(result: str, applied: list[str], armed: bool, runtime: str, **extra) -> dict:
    body = {"result": result, "trace": None, "error": None, "runtime": runtime, "stdout": "",
            "steps": 0, "limitsApplied": applied, "wallClockArmed": armed}
    body.update(extra)
    return body


def _measured_size(value: object, cap: int) -> int | None:
    total = 0
    for chunk in json.JSONEncoder(ensure_ascii=False).iterencode(value):
        total += len(chunk.encode("utf-8"))
        if total > cap:
            return None
    return total


def _first_error(output: str, pattern: str) -> tuple[int | None, str]:
    """The first compiler error's line and message."""
    for line in output.splitlines():
        match = re.match(pattern, line)
        if match:
            return int(match.group(1)), match.group(2).strip()
    lines = [l for l in output.strip().splitlines() if l.strip()]
    return None, (lines[0] if lines else "The program could not be compiled.")


def _env(extra: dict | None = None) -> dict:
    env = {"PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"), "HOME": WORK,
           "LANG": "C.UTF-8", "TMPDIR": WORK}
    for key in ("JAVA_HOME",):
        if key in os.environ:
            env[key] = os.environ[key]
    env.update(extra or {})
    return env


# --------------------------------------------------------------- languages

# C and C++ share everything but the compiler: file name, command, libraries.
NATIVE = {
    "c": ("main.c", ["gcc", "-std=gnu17"], ["-lm"]),
    "cpp": ("main.cpp", ["g++", "-std=c++17"], []),
}

# Calls that reserve memory go through tracers/cpp/blocks.c, which notes each
# block's address and size and then calls the real function. That is the only
# way to know how long an array made with malloc or new[] is.
WRAPPED = {"c": ["malloc", "calloc", "realloc", "free"]}
WRAPPED["cpp"] = WRAPPED["c"] + ["_Znam", "_Znwm", "_ZdaPv", "_ZdaPvm", "_ZdlPv", "_ZdlPvm"]


def _blocks_object(left) -> str:
    """The compiled blocks.c: made when the image is built, or here when run outside it."""
    ready = os.path.join(TRACERS, "cpp", f"blocks-{LANGUAGE}.o")
    if os.path.isfile(ready):
        return ready
    made = os.path.join(WORK, "blocks.o")
    _run(["gcc", "-O1", "-fPIC", *(["-DCODEFLOW_CPP"] if LANGUAGE == "cpp" else []), "-c", "-o", made, os.path.join(TRACERS, "cpp", "blocks.c")],
         timeout=min(10, left()), env=_env())
    return made

JAVA_FLAGS = ["-XX:+UseSerialGC", "-XX:TieredStopAtLevel=1", "-XX:CICompilerCount=1",
              "-XX:ReservedCodeCacheSize=32m", "-XX:CompressedClassSpaceSize=64m",
              "-XX:MaxMetaspaceSize=128m", "-XX:-UsePerfData", "-Xshare:auto"]


def java_class_name(source: str) -> str:
    """The file name javac requires: the public top-level class, else Main."""
    clean = re.sub(r"//[^\n]*|/\*.*?\*/", "", source, flags=re.S)
    match = re.search(r"^\s*public\s+(?:(?:final|abstract|sealed|strictfp)\s+)*(?:class|record|enum|interface)\s+(\w+)", clean, re.M)
    return match.group(1) if match else "Main"


def java_main_class(source: str, classes: list[str]) -> str | None:
    """The class whose body declares `static void main(String...)`.

    Read from the syntax: each class declaration's body is matched by braces,
    and the innermost class whose body contains `main` owns it.
    """
    toks = clike_structure._tokens(source)
    walker = clike_structure._Walker(source, toks)
    package = ""
    bodies: list[tuple[str, int, int]] = []  # (name, first token, last token)
    main_at = None
    for i, tok in enumerate(toks):
        if tok.kind != "id":
            continue
        if tok.text == "package" and not bodies:
            j, parts = i + 1, []
            while j < len(toks) and toks[j].text != ";":
                parts.append(toks[j].text)
                j += 1
            package = "".join(parts) + "."
        elif tok.text in ("class", "record", "enum", "interface") and i + 1 < len(toks) and toks[i + 1].kind == "id":
            j = i + 2
            while j < len(toks) and toks[j].text != "{":
                j += 1
            if j < len(toks):
                try:
                    bodies.append((toks[i + 1].text, j, walker.match(j)))
                except clike_structure._Unknown:
                    pass
        elif tok.text == "main" and main_at is None and i + 2 < len(toks) and toks[i + 1].text == "(" \
                and i >= 1 and toks[i - 1].text == "void":
            main_at = i
    if main_at is None:
        return None
    owners = [b for b in bodies if b[1] < main_at < b[2]]
    if not owners:
        return None
    chain = sorted(owners, key=lambda b: b[1])
    binary = package + "$".join(name for name, _, _ in chain)
    return binary if not classes or binary in classes else binary


def compile_and_trace(job: dict, deadline: float) -> tuple[str, dict | None, dict | None, str]:
    """Returns (reason, tracer output, compile error, runtime)."""
    source = job.get("source", "")
    max_steps = int(job.get("maxSteps", 1000))
    max_output = int(job.get("maxOutputBytes", 10_000))
    write_bytes = int(job.get("writeBytes", 1_000_000))
    memory_mb = int(job.get("memoryMb", 256))
    left = lambda: max(0.5, deadline - time.monotonic())

    os.makedirs(WORK, exist_ok=True)
    with open(os.path.join(WORK, "stdin.txt"), "w", encoding="utf-8") as handle:
        handle.write(job.get("stdin", ""))
    for name in ("stdout.txt", "stderr.txt"):
        open(os.path.join(WORK, name), "w").close()

    if LANGUAGE == "javascript":
        program = os.path.join(WORK, "main.js")
        with open(program, "w", encoding="utf-8") as handle:
            handle.write(source)
        runtime = "Node.js"
        code, _, err = _run(["node", "--check", program], timeout=min(10, left()), env=_env())
        if code != 0:
            line, message = None, ""
            m = re.search(r"main\.js:(\d+)", err)
            if m:
                line = int(m.group(1))
            s = re.search(r"^(\w*Error): (.*)$", err, re.M)
            message = s.group(2) if s else err.strip().splitlines()[-1] if err.strip() else "Invalid JavaScript."
            return "compile", None, {"type": s.group(1) if s else "SyntaxError", "message": message, "line": line}, runtime
        heap = max(32, min(memory_mb // 2, 256))
        code, out, err = _run(
            ["node", os.path.join(TRACERS, "javascript", "tracer.mjs"), program,
             os.path.join(WORK, "stdin.txt"), WORK, str(max_steps), str(max_output),
             str(max(1, int(left() * 0.85))), str(heap)],
            timeout=left(), preexec=_program_limits(write_bytes), env=_env())
        return "traced", _parse(out, err), None, runtime

    if LANGUAGE == "java":
        name = java_class_name(source)
        src = os.path.join(WORK, name + ".java")
        classes = os.path.join(WORK, "classes")
        os.makedirs(classes, exist_ok=True)
        with open(src, "w", encoding="utf-8") as handle:
            handle.write(source)
        javac = ["javac", "-J-Xmx160m", *("-J" + f for f in JAVA_FLAGS), "-g", "-encoding", "UTF-8",
                 "-Xmaxerrs", "5", "-d", classes, src]
        code, out, err = _run(javac, timeout=min(30, left()), env=_env())
        if code != 0:
            line, message = _first_error(out + err, r"^.*\.java:(\d+): error: (.*)$")
            return "compile", None, {"type": "CompileError", "message": message, "line": line}, "Java"
        found = []
        for root, _, files in os.walk(classes):
            for f in files:
                if f.endswith(".class"):
                    rel = os.path.relpath(os.path.join(root, f), classes)[:-6]
                    found.append(rel.replace(os.sep, "."))
        main = java_main_class(source, found)
        if main is None:
            return "compile", None, {"type": "NoMain", "message": "Add `public static void main(String[] args)` so the program has somewhere to start.", "line": None}, "Java"
        declarations = os.path.join(WORK, "declarations.txt")
        with open(declarations, "w", encoding="utf-8") as handle:
            for fn, line in clike_structure.declarations(source):
                handle.write(f"{fn} {line}\n")
        # The tracer's classes are compiled when the image is built.
        tracer_dir = os.environ.get("CODEFLOW_JAVA_TRACER_CLASSES", os.path.join(TRACERS, "java"))
        heap = max(32, min(memory_mb // 4, 128))
        code, out, err = _run(
            ["java", "-Xmx96m", *JAVA_FLAGS, "-cp", tracer_dir, "Tracer",
             classes + os.pathsep + tracer_dir, main, WORK, str(max_steps), str(max_output),
             str(max(1, int(left() * 0.85))), str(heap), ",".join(found), declarations, src],
            timeout=left(), preexec=_program_limits(write_bytes), env=_env())
        return "traced", _parse(out, err), None, "Java"

    if LANGUAGE in NATIVE:
        file_name, compiler, libraries = NATIVE[LANGUAGE]
        src = os.path.join(WORK, file_name)
        with open(src, "w", encoding="utf-8") as handle:
            handle.write(source)
        binary = os.path.join(SCRATCH, "program")
        code, out, err = _run([*compiler, "-g", "-O0", "-fno-omit-frame-pointer", "-fmax-errors=5",
                               *(f"-Wl,--wrap={name}" for name in WRAPPED[LANGUAGE]), "-o", binary, src,
                               _blocks_object(left), *libraries],
                              timeout=min(30, left()), env=_env())
        if code != 0:
            line, message = _first_error(err, r"^.*main\.c(?:pp)?:(\d+):\d+: (?:fatal )?error: (.*)$")
            if line is None and "undefined reference to `main'" in err:
                message = "Add `int main()` so the program has somewhere to start."
            elif line is None:
                missing = re.search(r"undefined reference to `([^']+)'", err)
                if missing:
                    message = f"`{missing.group(1)}` is used but never defined."
            return "compile", None, {"type": "CompileError", "message": message, "line": line}, compiler[0]
        _, version, _ = _run([compiler[0], "-dumpfullversion"], timeout=5, env=_env())
        read_end, write_end = os.pipe()
        env = _env({
            "CODEFLOW_PROGRAM": binary, "CODEFLOW_SOURCE": src, "CODEFLOW_WORKDIR": WORK,
            "CODEFLOW_MAX_STEPS": str(max_steps), "CODEFLOW_MAX_OUTPUT": str(max_output),
            "CODEFLOW_SECONDS": str(max(1, int(left() * 0.85))),
            "CODEFLOW_RESULT": f"/dev/fd/{write_end}", "CODEFLOW_COMPILER_VERSION": version.strip(),
            "CODEFLOW_COMPILER": compiler[0], "CODEFLOW_LANGUAGE": LANGUAGE,
            "CODEFLOW_PROGRAM_BYTES": str(memory_mb * 1024 * 1024 * 5 // 8),
            "CODEFLOW_MAX_TRACE": str(int(job.get("maxTraceBytes", 4_000_000))),
        })
        child = subprocess.Popen(
            # One thread: gdb otherwise starts one per processor core, and on a
            # machine with many cores they do not fit in the memory limit, so
            # gdb failed or hung at random.
            ["gdb", "-iex", "maint set worker-threads 0", "-nx", "-batch", "-q", "-x", os.path.join(TRACERS, "cpp", "gdb_tracer.py")],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
            preexec_fn=_program_limits(write_bytes), env=env, pass_fds=(write_end,), cwd=WORK)
        _children.append(child)
        os.close(write_end)
        chunks = []
        with os.fdopen(read_end, "rb") as reader:
            while True:
                if time.monotonic() > deadline:
                    _kill_children()
                    raise _WallClock()
                chunk = reader.read(65536)
                if not chunk:
                    break
                chunks.append(chunk)
        try:
            child.wait(timeout=left())
        except subprocess.TimeoutExpired:
            _kill_children()
            raise _WallClock()
        err = child.stderr.read().decode("utf-8", "replace") if child.stderr else ""
        return "traced", _parse(b"".join(chunks).decode("utf-8", "replace"), err), None, compiler[0]

    return "unknown", None, {"type": "RunnerError", "message": f"No runner for {LANGUAGE!r}.", "line": None}, ""


def _parse(out: str, err: str) -> dict:
    try:
        data = json.loads(out)
        if isinstance(data, dict):
            return data
    except (json.JSONDecodeError, TypeError):
        pass
    return {"reason": "runner", "steps": [], "error": {"type": "TracerError",
            "message": (err.strip().splitlines() or ["The tracer did not return a result."])[-1][:300], "line": None}}


REASON_RESULT = {
    "completed": ("ok", "completed"),
    "error": ("runtime_error", "error"),
    "steps": ("truncated", "truncated"),
    "time": ("time_limit", "truncated"),
    "output": ("output_limit", "truncated"),
    "memory": ("memory_limit", None),
}


def execute(job: dict) -> dict:
    wall = float(job.get("wallClockSeconds", 20))
    applied = _apply_os_limits(job)
    armed = _arm_wall_clock(wall)
    deadline = time.monotonic() + max(1.0, wall * 0.9)
    source = job.get("source", "")
    runtime = LANGUAGE

    def answer(result: str, **extra) -> dict:
        return _result(result, applied + extra.pop("_more", []), armed, extra.pop("_runtime", runtime), **extra)

    # Every process that runs the program gets the job's file-size limit (preexec),
    # so it is in force for everything the program did, however the run ended.
    more = ["write_bytes"]
    try:
        stage, data, compile_error, runtime = compile_and_trace(job, deadline)
    except _WallClock:
        _kill_children()
        return answer("time_limit", error={"type": "Timeout", "message": "The program did not finish in time.", "line": None}, _more=more)
    except MemoryError:
        return answer("memory_limit", error={"type": "MemoryError", "message": "Out of memory.", "line": None}, _more=more)
    except BaseException as exc:  # the runner must always answer
        _kill_children()
        return answer("runner_error", error={"type": type(exc).__name__, "message": str(exc)[:300], "line": None}, _more=more)
    finally:
        _disarm_wall_clock()

    if stage == "compile":
        return answer("syntax_error", error=compile_error, _more=more, _runtime=runtime)
    if stage != "traced" or data is None:
        return answer("runner_error", error=compile_error, _more=more, _runtime=runtime)

    runtime = data.get("runtime") or runtime
    reason = data.get("reason", "runner")
    steps = data.get("steps") or []
    error = data.get("error")
    if reason not in REASON_RESULT:
        return answer("runner_error", error=error or {"type": "TracerError", "message": reason, "line": None},
                      _more=more, _runtime=runtime)
    result, status = REASON_RESULT[reason]
    if status is None or not steps:
        if reason == "memory":
            error = {"type": "MemoryError", "message": "The program ran out of memory.", "line": None}
        if not steps and result in ("ok", "runtime_error", "truncated"):
            return answer("runner_error", error=error or {"type": "TracerError", "message": "No steps were recorded.", "line": None},
                          _more=more, _runtime=runtime)
        return answer(result, error=error, steps=len(steps), _more=more, _runtime=runtime)

    trace = {
        "version": 1, "language": LANGUAGE, "runtime": runtime, "source": source,
        "status": status, "structure": clike_structure.analyze(source), "steps": steps,
    }
    stdout = steps[-1].get("stdout", "")
    max_trace = int(job.get("maxTraceBytes", 4_000_000))
    try:
        size = _measured_size(trace, max_trace)
    except (TypeError, ValueError):
        return answer("runner_error", error={"type": "TraceError", "message": "The trace could not be serialised.", "line": None},
                      _more=more, _runtime=runtime)
    if size is None:
        return answer("trace_too_large", steps=len(steps), _more=more, _runtime=runtime,
                      error={"type": "TraceTooLarge", "message": f"over {max_trace} bytes", "line": None})
    return answer(result, trace=trace, error=error, stdout=stdout, steps=len(steps), _more=more, _runtime=runtime)


def main() -> int:
    result_fd = os.dup(1)
    try:
        devnull = os.open(os.devnull, os.O_WRONLY)
        os.dup2(devnull, 1)
        os.close(devnull)
    except OSError:
        pass
    try:
        job = json.loads(sys.stdin.read() or "{}")
        if not isinstance(job, dict):
            raise ValueError("job is not an object")
        if job.get("language", LANGUAGE) != LANGUAGE:
            raise ValueError("this sandbox runs " + LANGUAGE)
        payload = execute(job)
    except BaseException as exc:
        payload = _result("runner_error", [], False, LANGUAGE,
                          error={"type": type(exc).__name__, "message": str(exc)[:300], "line": None})
    try:
        os.write(result_fd, json.dumps(payload).encode("utf-8"))
    except OSError:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
