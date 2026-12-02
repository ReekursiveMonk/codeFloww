# CodeFlow

**Understand every step. Visualize every flow.**

CodeFlow transforms code execution into interactive visual experiences, helping
beginners and intermediate programmers understand how programming logic actually
works.

Most programming platforms teach you *what code to write*. CodeFlow is about
*what happens when code runs*:

> write code → visualize execution → understand changes → predict what happens next → develop logic

---

## The one rule that shapes everything

**The execution trace is the source of truth. CodeFlow never invents execution
state.**

Every number, variable value, branch taken and function return shown in the
interface comes from a program that really ran, recorded through CPython's own
`sys.settrace` hook. The recorder's test suite runs each sample twice — once
traced, once untraced — and asserts the output and final variables match exactly.

AI is not used anywhere in this build. Explanations and the questions in
Challenge mode are derived from the recorded trace by fixed rules. Should AI be
added later, its role is to describe a finished trace, never to produce one.

---

## Project status

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Frontend: UI, landing page, editor, workspace, visualizations | **Complete** |
| 2 | Backend: API, sandboxed execution, trace validation, integration | **Complete, pending your review** |
| 3 | Core visualizer: playback, variable inspector, line sync, control flow, arrays | **Complete, pending your review** |
| 4 | Advanced visualizer: recursion and call stack | **Complete, pending your review** |
| 5 | Algorithm visualizer: bubble, selection, insertion and merge sort; linear and binary search | **Complete, pending your review** |

---

## What works now

Write Python in the editor, press **Visualize**, and step through your own program:
line highlighting, variables as they change, loop passes, list contents with index
markers, the call stack, recursion as a tree, printed output, and a plain-language
explanation of every step. Challenge mode builds prediction questions from your
program's real run.

Thirteen worked examples ship with pre-recorded traces and play with the backend
switched off.

| Feature | State |
| --- | --- |
| Interactive code editor | Syntax highlighting, auto-indent, keyboard accessible |
| Multi-language selection | **Python runs.** JavaScript, Java and C++ are listed and clearly marked as not runnable |
| Step-by-step execution | First, previous, play/pause, next, last; "Step 4 of 18"; speed; scrubbable timeline; Home/End/arrow keys |
| Loop visualization | Pass counter, per-pass values, nested loops shown nested; every pass and the final exit listed as decisions |
| If / elif / else | Each decision with its real outcome and where execution went next; which side is running now, including `else` and `elif` chains |
| Array visualization | Indices, pointer markers, cells the next line touches, search range; empty lists; growing and shrinking called out |
| Sorting | Bubble, selection, insertion and merge sort. The values being compared and each result; swaps, shifts and writes; `smallest` (selection) and `current` (insertion) as the program holds them; the part of the list each merge-sort call works on and each value copied into `merged`; positions marked sorted once the run never touches them again |
| Searching | Linear and binary search. The target, the position being checked and each result, positions already checked, the range still searched, and the result: found at a position, or ended without finding it |
| Variable inspector | One scope per call; **new** and **changed** (with the old value) told apart; removed names and finished calls (with their return value) shown instead of vanishing |
| Memory and recursion | Call tree, shared-object identity, aliasing; **stack frames**: each call as its own frame with parameters and locals, added on call, removed on return with its real return value, or marked as ended by an error |
| Beginner explanations | Derived from the trace, rule-based |
| Contextual questions | Generated from the trace; every answer checked against the next recorded step |
| Explore / Challenge modes | Both work on samples and on your own code |
| Standard input | Supplied per run and delivered to `input()` |

---

## Requirements

| Needed for | Requirement |
| --- | --- |
| Frontend | **Node.js 20.19+** (Vite 6). Check with `node -v` |
| Backend | **Python 3.11+** |
| Running user code | **Docker** (Docker Desktop on Windows), running |

Without Docker the backend still starts, `/api/health` reports `degraded`, and
`/api/execute` returns **503 environment unavailable**. The bundled examples keep
working. There is deliberately no fallback that runs code without isolation.

---

## Setup

Three things to start, in this order.

### 1. Build the sandbox image (once)

Run from the **project root**, not from `backend/` — the build needs both the
recorder and the runner:

```powershell
cd D:\Codefloww
docker build -f backend/Dockerfile.sandbox -t codeflow-sandbox:1 .
```

### 2. Start the backend

```powershell
cd D:\Codefloww\backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Check it: open `http://localhost:8000/api/health`. Interactive API docs are at
`http://localhost:8000/docs`.

### 3. Start the frontend

```powershell
cd D:\Codefloww\frontend
npm install
npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`).

If your backend is not on `localhost:8000`, copy `frontend/.env.example` to
`frontend/.env.local` and set `VITE_CODEFLOW_API`.

---

## Environment variables

Every limit can be tightened without editing code. A value outside the allowed
range is clamped; an unreadable value falls back to the default. **No variable
can widen a limit past its hard ceiling.**

| Variable | Default | Purpose |
| --- | --- | --- |
| `CODEFLOW_MAX_SOURCE_BYTES` | 64000 | Largest program accepted |
| `CODEFLOW_MAX_STDIN_BYTES` | 64000 | Largest input accepted |
| `CODEFLOW_MAX_STEPS` | 1000 | Snapshots before a run is truncated |
| `CODEFLOW_MAX_OUTPUT_BYTES` | 10000 | Printed characters before a run is stopped |
| `CODEFLOW_CPU_SECONDS` | 5 | CPU rlimit inside the container |
| `CODEFLOW_MEMORY_MB` | 256 | Container memory cap |
| `CODEFLOW_WALL_CLOCK_SECONDS` | 10 | Real-time limit for one run |
| `CODEFLOW_MAX_TRACE_BYTES` | 4000000 | Largest trace returned |
| `CODEFLOW_SANDBOX_IMAGE` | `codeflow-sandbox:1` | Image used for execution |
| `CODEFLOW_DOCKER_BINARY` | `docker` | Path to the Docker client |
| `CODEFLOW_CORS_ORIGINS` | Vite dev server | Comma-separated allowed origins |
| `VITE_CODEFLOW_API` | `http://localhost:8000` | Where the frontend looks for the API |

Never commit real secrets. Nothing in this project needs an API key.

---

## API

### `GET /api/health`

```json
{ "status": "ok", "version": "0.2.0", "traceVersion": 1,
  "sandbox": { "available": true, "kind": "docker", "detail": "Docker 27.0.1, image codeflow-sandbox:1." },
  "limits": { "maxSteps": 1000, "wallClockSeconds": 10 } }
```

`status` is `degraded` when no execution environment is available.

### `GET /api/languages`

Reports only what can genuinely be executed:

```json
{ "languages": [
  { "id": "python", "name": "Python", "executable": true,  "note": "Executed with CPython inside a sandboxed container." },
  { "id": "java",   "name": "Java",   "executable": false, "note": "No execution engine yet. You can write code, but it cannot be run." }
] }
```

### `POST /api/execute`

```powershell
curl -X POST http://localhost:8000/api/execute `
  -H "Content-Type: application/json" `
  -d '{\"language\":\"python\",\"source\":\"t=0\nfor n in [1,2,3]:\n    t+=n\nprint(t)\n\",\"stdin\":\"\"}'
```

Returns `status`, a one-sentence `message` for the interface, the `trace`,
`stdout`, `error`, `runtime`, `durationMs` and the `limits` in force.

| `status` | Meaning | Trace | HTTP |
| --- | --- | --- | --- |
| `ok` | Ran to the end | yes | 200 |
| `runtime_error` | Raised an exception | yes, up to the failure | 200 |
| `truncated` | Hit the step limit | yes, partial | 200 |
| `timeout` | Hit the time limit | partial, if any survived | 200 |
| `resource_limit` | Memory, output or trace size | no | 200 |
| `syntax_error` | Did not compile | no | 200 |
| `unsupported_language` | Not executable | no | 400 |
| `invalid_request` | Too large, or empty | no | 413 |
| `environment_unavailable` | No sandbox | no | 503 |
| `invalid_trace` | Recording was unusable | no | 500 |

A program that crashes is a successful API call with a real answer, which is why
it is `200`. Only a bad request or a broken server is an HTTP error.

### `POST /api/explain`

Takes a validated trace, returns `{title, details[], next}` per step. Rule-based,
deterministic, and it never modifies the trace. Returns `400` for anything that
is not a CodeFlow trace.

---

## Security

### The boundary

Submitted code runs in a one-shot Docker container, never in the API process:

- `--network none` — no route anywhere
- `--read-only` root filesystem, plus a 16 MB `noexec,nosuid,nodev` tmpfs for `/tmp`
- `--cap-drop ALL` and `--security-opt no-new-privileges`
- non-root user `65534`
- `--memory` equal to `--memory-swap`, so the cap cannot be escaped into swap
- `--pids-limit`, `--cpus`, and `nofile` / `fsize` / `core` ulimits
- no volume mounts; the program is delivered on stdin
- the container is force-removed if it outlives its deadline

Inside, the runner applies its own rlimits (CPU, address space, open files, file
size, core dumps) and reports which ones actually applied, so a limit that
silently failed is visible rather than assumed.

The runner takes a private duplicate of file descriptor 1 and points the real one
at `/dev/null` before any submitted code runs, so a program writing straight to
stdout cannot forge or corrupt the result CodeFlow reads.

If Docker is unavailable, execution is refused. **There is no second, weaker
execution path in the backend.**

### What has and has not been demonstrated

`backend/tests/test_docker_sandbox_live.py` runs programs **inside the real
container** and has each one report what it can and cannot do. Verified on
Docker Desktop 29.9.3 (WSL2 kernel 6.18, cgroup v2, seccomp) on Windows:

| Property | How it was shown |
| --- | --- |
| Runs as uid/gid 65534, not root | the program reads its own ids |
| No capabilities, no new privileges | `CapPrm`, `CapEff`, `CapBnd`, `CapAmb` all 0; `NoNewPrivs` 1 |
| No network | TCP connect and DNS both fail; only the `lo` interface exists |
| Read-only root, small `noexec` `/tmp` | `statvfs` flags; writes to `/`, `/etc`, `/sandbox` refused |
| No host directory mounted | every mount point is Docker's own |
| Memory, swap, pids and CPU caps | read from the kernel's cgroup files: 256 MiB, swap 0, 64 pids, 1 CPU |
| Memory hog, fork bomb, fd exhaustion, output flood, infinite loop | each stopped |
| A blocking statement | stopped by the in-container alarm in about 3 s |
| A program that blocks the alarm | stopped by the host deadline in about 8 s, container removed |
| The result cannot be forged | a program writing fake JSON to fd 1 changes nothing |
| Required limits are enforced | a result from a run missing any required limit is discarded, not shown |
| No containers left behind | checked after the whole suite |

The image must be built from the same code the tests run: if it is stale, every
live test fails and tells you to rebuild. If Docker is unavailable, every live
test is skipped and listed as **not verified** at the end of the run, never
counted as a pass.

### Residual risks

1. **Container escape.** The tests show the container's configuration is correct; they cannot show the kernel or Docker itself is free of escape bugs. Keep Docker Desktop updated.
2. **Resource exhaustion by volume.** Limits are per execution. There is no rate limiting or concurrency cap yet, so many simultaneous requests can still exhaust the host. Phase 3/4 work.
3. **Trace size versus memory.** The step limit bounds the number of snapshots, not the size of each. A program holding very large structures can produce a trace that strains the container's memory before the size check runs; the memory limit catches it, reported as `resource_limit`.
4. **`tools/trace-recorder` is not a sandbox.** It runs code with your own privileges and exists for re-recording the bundled samples. Never point it at code you did not write.
5. **No authentication.** Anyone who can reach the API can run code. Do not expose it beyond your machine in this state.

---

## Tests

The quickest way to run everything on Windows, with logs saved to `test-results\`:

```powershell
D:\Codefloww\scripts\verify-phase2.cmd
```

It rebuilds the sandbox image, then runs the backend suite (including the live
Docker tests), the recorder tests, the frontend tests, the type check and the
production build, and prints each step's exit code. Or run them one at a time:

```powershell
# Rebuild the image whenever runner.py or recorder.py changes
cd D:\Codefloww
docker build -f backend/Dockerfile.sandbox -t codeflow-sandbox:1 .

# Backend: 126 tests, including 20 live Docker security tests
cd D:\Codefloww\backend
.\.venv\Scripts\python.exe -m pytest -v -rs

# Recorder: 7 tests
cd D:\Codefloww
.\backend\.venv\Scripts\python.exe -m unittest discover -s tools\trace-recorder\tests

# Frontend: 86 tests, type check, build
cd D:\Codefloww\frontend
npm test
npm run typecheck
npm run build
```

**Expected on Windows: 122 passed, 4 skipped.** The 4 skips are runner tests that
need POSIX rlimits and `SIGALRM` on the *host*, which Windows does not have. In
production the runner never runs on the host, and each of those four properties
is verified inside the container by a live test in the same run. On Linux or
macOS all 126 run.

Every skipped security test is listed under **SECURITY CHECKS NOT VERIFIED IN
THIS RUN** at the end of the output, so a skip cannot be mistaken for a pass.

The backend suite also runs the frontend's **actual TypeScript** validator and
explainer over backend-produced traces and requires identical output. It finds
`tsx` in `frontend\node_modules`, so run `npm install` in `frontend` first.

An optional browser test drives the real UI against a real backend. It needs
Playwright; see the instructions at the top of
`backend/tests/browser/integration_check.py`.

### Re-recording the sample traces and test fixtures

```powershell
cd D:\Codefloww
python tools\trace-recorder\record_samples.py
```

---

## Project structure

```
D:\Codefloww
├─ shared/trace.ts            The execution-trace contract. Every layer speaks it.
├─ tools/trace-recorder/      Records the bundled sample traces (dev tool, not a sandbox)
├─ backend/
│  ├─ app/
│  │  ├─ main.py              FastAPI routes. Thin on purpose.
│  │  ├─ service.py           Every decision. No web framework, so it is testable.
│  │  ├─ trace_schema.py      Python-side enforcement of shared/trace.ts
│  │  ├─ explain.py           Rule-based explanations (parity-tested against the TS)
│  │  ├─ config.py            Limits, from the environment
│  │  ├─ languages.py         What can honestly be executed
│  │  └─ sandbox/
│  │     ├─ docker_sandbox.py Starts and cleans up containers
│  │     └─ runner.py         Runs INSIDE the container
│  ├─ Dockerfile.sandbox      The execution image
│  └─ tests/
└─ frontend/
   └─ src/
      ├─ core/                Pure trace analysis. No React, fully unit tested.
      ├─ components/          Editor, visualizations, panels
      ├─ data/api.ts          Backend client; validates every trace before use
      └─ hooks/               Playback, backend status, run state
```

---

## Limitations to know before testing

1. **Docker must be running** to execute anything. Without it you get a clear "environment unavailable" message, not a silent fallback.
2. **Only Python runs.** The other three languages are selectable and say so plainly, in the UI and in `/api/languages`.
3. **Questions and explanations are rule-based, not AI.** Every answer is verified against the next recorded step.
4. **No accounts, saving or history.** That is Phase 3. Only your theme choice persists.
5. **Single user, no rate limiting.** Do not expose this to a network.
6. **`npm install` and `pip install` have not been run in this build environment** — it has no network access. Your install is the first time the real toolchains see this project.
7. **The 11 sample traces are pre-recorded** and play without a backend. Editing a sample switches you to live execution.
