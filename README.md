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

AI is optional and off until you add a key (see **AI answers with Groq**). It
only describes a finished recording and never produces one. The explanation of
each step and the questions in Challenge mode are derived from the recorded
trace by fixed rules, with or without AI.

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
| Five languages | **Python, C, C++, Java and JavaScript** each run in their own Docker sandbox and are recorded by a real debugger. A language is selectable only while its image exists; otherwise it stays disabled and says why |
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


## Interactive workspace

The workspace (`#/workspace/<example>`, `#/algorithm/<id>/<language>`, `#/playground`) is one screen, with panes that meet at a single line and nothing to scroll past on a desktop:

- **Left, about 45%:** the editor. The line that runs next is amber, the line that just ran is teal, and a dot marks lines that ran earlier. A language that cannot run here is disabled and says why. Copy, reset, and a full-width editor (Esc returns).
- **Right:** an **Input** row (only for programs that take a list or read input), the **picture**, one line saying what the step did, and the detail tabs. Sorting presets are written into the code and the program is run again.
- **Bottom:** play/pause, previous, next, the step slider, speed, and a full-screen picture.
- Drag the line between the panes to resize them (or focus it and use the arrow keys; double-click resets). **Ctrl+Enter** runs the code.
- The **?** button explains the colours and keys.

On a phone the screen becomes three tabs (Code, Visualization, Details). Everything on screen is read from the trace, whose format is unchanged.

## Languages

| Language | Runs with | Recorded by | Image |
| --- | --- | --- | --- |
| Python | CPython 3.13 | the interpreter's own trace hook | `codeflow-sandbox:2` |
| C | gcc, C17 | gdb, stopping at every statement | `codeflow-sandbox-c:3` |
| C++ | g++, C++17 | gdb, with the libstdc++ printers | `codeflow-sandbox-cpp:4` |
| Java | JDK 21 | the JVM's debugger interface (JDI) | `codeflow-sandbox-java:1` |
| JavaScript | Node 22 | the V8 inspector | `codeflow-sandbox-javascript:1` |

All five produce the same trace (version 1), so every view works for every
language, and a view is chosen by what the values did, not by names. Programs
run with no network, no host folders, a read-only file system, an unprivileged
user, and limits on time, memory, processes, files and output. Only C and C++
get a small executable folder, because their programs are native files.

Good to know:

- **C:** an array passed to a function is shown as the caller's own array, and memory from `malloc`, `calloc` or `realloc` as an array of the length asked for. A pointer into an array reads `&numbers[2]`; any other pointer is its address. Values a program never set are shown as they are in memory, which can be any number.
- **Unions (C and C++):** every member is shown as the shared memory reads at that step, because which member is meant is not recorded. A pointer in a union is shown as its text or address and is not followed.
- **C++:** a pointer or reference to a base class shows the whole object by its real class, if the class has a virtual function. Without one, only the base part is known.
- **C and C++:** one source file. Program variables outside functions are listed with `main`. Bit fields and threads are shown only as far as gdb can read them.
- **Java:** one file; the class with `main` is found for you. Threads the program starts are not followed.
- **JavaScript:** one script (CommonJS). Code after an `await` or inside timers is recorded as its own calls. Getters are never run.
- An adjacency *matrix* is drawn as a table, not as a graph.
- A recording stops at 1,000 steps, or at 4 MB, which programs with large arrays can reach first. What was recorded is kept.

## AI answers with Groq

**Learn with AI** answers questions about an algorithm, and under **My code**
runs your program in the sandbox, explains that run and answers questions about
it. The workspace has the same under **Ask AI**, for the step you are on.
Without a key all of it says so, and everything else works as before.

Set it up once, in PowerShell, from the `backend` folder:

```powershell
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
notepad .env
```

Create a key at <https://console.groq.com/keys>, paste it after `GROQ_API_KEY=`,
save, and restart the backend. `http://localhost:8000/api/ai/status` then says
`"available": true`.

| Setting in `backend/.env` | Meaning |
| --- | --- |
| `GROQ_API_KEY` | Your key. Without it, AI is off |
| `GROQ_MODEL` | The model; `openai/gpt-oss-120b` if unset |
| `CODEFLOW_AI_TIMEOUT` | Seconds to wait for an answer, 3 to 28; 20 if unset |
| `CODEFLOW_AI_PROVIDER` | `none` switches AI off |

- The key stays in the backend. `backend/.env` is ignored by Git, and the key is never sent to the browser, logged, or passed to the sandbox. Never put it in `frontend/` or a `VITE_` variable.
- Asking a question sends your code, its input and output, and the recorded values to Groq. Nothing is sent until you ask.
- The AI is given the recording up to the step you are on. An answer with a number the recording does not contain, or a value a variable never had, is not shown; the recording's own explanation is shown instead. Wording and reasoning cannot be checked this way, so an answer can still be wrong about *why*.
- Groq limits requests per minute and per day. When a limit is reached you are told how long to wait.

## Manim animations

Twelve programs are animated with [Manim](https://www.manim.community/): BFS, DFS, Dijkstra, Prim, topological sort and cycle detection as graphs; bubble, selection, insertion and merge sort, linear and binary search as bars.

- `scripts/manim/render.py` takes the recorded trace, asks the app's own code what every step looks like (`frontend/src/core/movie.ts`), and animates the change from each step to the next. The result, in a dark and a light version, is in `frontend/public/manim/<id>/`.
- The playback bar drives the film: one step forward plays that step, and previous or the slider jump to it.
- A film is used only while the run on screen has exactly the states it was drawn from. Edit the code or change the input and the same picture is drawn live in the browser instead, because Manim takes many seconds to render and cannot follow an edit.
- The graph algorithms also ship their recording, so they open ready to play without the backend.

Running CodeFlow does not need Manim. To render again after changing one of these programs, the recorder or the drawing:

```
pip install manim          # also needs ffmpeg and the JetBrains Mono font
python scripts/manim/render.py            # all twelve, a few minutes
python scripts/manim/render.py bfs        # or only some
```

`npm test` fails if a film no longer matches its recording.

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

### 1. Build the sandbox images (once)

Docker Desktop must be running. From the project root:

```
docker build -f backend/Dockerfile.sandbox            -t codeflow-sandbox:2 .
docker build -f backend/Dockerfile.sandbox-c          -t codeflow-sandbox-c:3 .
docker build -f backend/Dockerfile.sandbox-cpp        -t codeflow-sandbox-cpp:4 .
docker build -f backend/Dockerfile.sandbox-java       -t codeflow-sandbox-java:1 .
docker build -f backend/Dockerfile.sandbox-javascript -t codeflow-sandbox-javascript:1 .
```

Python needs only the first. Each other language is available as soon as its
image exists. `scripts\verify-phase2.cmd` builds all five and tests them.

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
| `CODEFLOW_SANDBOX_IMAGE` | `codeflow-sandbox:2` | Image used for execution |
| `CODEFLOW_DOCKER_BINARY` | `docker` | Path to the Docker client |
| `CODEFLOW_CORS_ORIGINS` | Local dev servers: `localhost`, `127.0.0.1` and `[::1]` on ports 5173-5179 and 4173 | Comma-separated exact origins (`https://codeflow.example.org`). Replaces the defaults entirely; a trailing `/` is ignored and `*` is refused |
| `VITE_CODEFLOW_API` | `http://localhost:8000` | Where the frontend looks for the API |

Never commit real secrets. Nothing in this project needs an API key.

---

## API

### `GET /api/health`

```json
{ "status": "ok", "version": "0.2.0", "traceVersion": 1,
  "sandbox": { "available": true, "kind": "docker", "detail": "Docker 27.0.1, image codeflow-sandbox:2." },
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
docker build -f backend/Dockerfile.sandbox -t codeflow-sandbox:2 .

# Backend: 247 tests, 85 of them live tests inside the five sandbox containers
cd D:\Codefloww\backend
.\.venv\Scripts\python.exe -m pytest -v -rs

# Recorder: 7 tests
cd D:\Codefloww
.\backend\.venv\Scripts\python.exe -m unittest discover -s tools\trace-recorder\tests

# Frontend: 135 tests, type check, build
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

## Stage 6.0 notes

- The trace format gained optional, backward-compatible additions (other
  language names, type labels, class instances) and stays at version 1. See
  docs/architecture.md section 5f.
- Class instances defined by your program now appear field by field in the
  Variables panel and in step explanations (`` `head.next` changed from ... ``).
  Their properties, getters and `__repr__` are never run to show them.
- The sandbox image tag is now `codeflow-sandbox:2`. Rebuild it once:
  `docker build -f backend/Dockerfile.sandbox -t codeflow-sandbox:2 .`
- (Then) JavaScript, Java and C++ were not runnable yet; see [Languages](#languages).

## Graphical algorithm views (Stage 6.2)

Some algorithms get their own picture, drawn step by step from the real run.
The first is Fibonacci: the sequence as cards, the two numbers being added, the
sum, and the new number joining the sequence. It appears for both Fibonacci
examples and for your own code whenever the recording shows the Fibonacci rule
(a list, two variables, or a recursive function). See docs/architecture.md 5h.

## Patterns, numbers and factors

Programs that no algorithm view recognises can still get a picture of their own.
It is chosen by what the recording shows, in all five languages, never by names:

- **Pattern being printed:** output that forms triangles, pyramids, diamonds, hollow shapes or grids of numbers and letters, one cell per character. A loop that prints one star per pass adds one star per step; Python's `"*" * n` prints a whole row in one step and is shown that way.
- **Numbers step by step:** digits taken off a number, totals, reversed numbers, factorials, conversions to another base, how often each digit occurs.
- **Factors and divisibility:** the divisibility checks a program makes, divisors, prime factors, greatest common divisors.

Every calculation is shown with the values the variables had, and only if its
result matches the recording. If nothing fits, you see the same view as before.

## If the frontend says the backend is not answering

When `/api/health` works in the browser address bar but the page reports that
the backend is not answering, the browser refused the reply because of the
page's origin. Look at the address the frontend is open on: Vite moves to
5174 or later when 5173 is busy, and `npm run preview` uses 4173. All of these
are allowed on `localhost`, `127.0.0.1` and `[::1]`. Any other origin is
refused, and the backend log says which one, once:
`Refused a browser request from origin ...`. To allow another address, list it
in `CODEFLOW_CORS_ORIGINS`.

## Write your own code (Stage 6.1)

Open `#/playground` (or "Write your own code" on the landing page and in the
workspace header). Type or paste a program, press **Visualize**, and step
through what it really did. No example has to be chosen first. Your code is
kept per language in this browser; recordings are not, so a reloaded program is
run again before anything is shown. Only Python runs today.

## Limitations to know before testing

1. **Docker must be running** to execute anything. Without it you get a clear "environment unavailable" message, not a silent fallback.
2. **Only Python runs.** The other three languages are selectable and say so plainly, in the UI and in `/api/languages`.
3. **Challenge questions and step explanations are rule-based, not AI.** Every answer is verified against the next recorded step. AI answers are separate, labelled, and need your own Groq key.
4. **No accounts, saving or history.** That is Phase 3. Only your theme choice persists.
5. **Single user, no rate limiting.** Do not expose this to a network.
6. **`npm install` and `pip install` have not been run in this build environment** — it has no network access. Your install is the first time the real toolchains see this project.
7. **The 11 sample traces are pre-recorded** and play without a backend. Editing a sample switches you to live execution.
