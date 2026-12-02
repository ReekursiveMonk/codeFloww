# CodeFlow architecture

This document records the architecture as built in Phase 1, the execution-trace
design that holds the system together, and the plan for Phases 2 to 4.

---

## 1. The governing principle

> The execution engine must be deterministic. Never use AI to invent execution
> states or pretend to simulate code. Generate real execution traces and use those
> traces to power the visualizations.

Every architectural decision below follows from this. The system is built so that
inventing execution state is not merely discouraged but structurally difficult:
there is exactly one type of object the visualizations can read from, and only a
real interpreter can produce it.

---

## 2. The central abstraction: the execution trace

`shared/trace.ts` defines the contract. It is the only thing the layers share, and
it is deliberately placed outside `frontend/` so the backend can import the same
file in Phase 2.

A `Trace` is:

```
Trace
├─ version, language, runtime, source, status
├─ structure         facts read from the syntax tree (no runtime values)
│   ├─ loops         kind, header, body range
│   ├─ branches      condition text, body range
│   └─ subscripts    which array, which index expression, on which line
└─ steps[]           one snapshot per interpreter event
    ├─ event         line | call | return | exception | end
    ├─ line          the line ABOUT to run
    ├─ frames[]      outermost first; each with a unique id and its own locals
    ├─ heap          objects by id, so aliasing is observable
    ├─ stdout        everything printed so far
    ├─ returnValue   on return events
    └─ error         on exception events
```

Three design decisions in that shape carry most of the weight:

**Frames carry a unique id per invocation.** Two recursive calls to the same
function never share an id. This is what makes the recursion tree and per-frame
variable scopes possible without guessing.

**Values are either primitives or references into a heap.** A list is not inlined
into the variable that names it; it is stored once in `heap` under an id, and
variables hold `{ k: 'ref', id }`. This is the entire reason CodeFlow can show that
`alias` and `original` are the same list while `copy` is not — which is one of the
hardest ideas for a beginner and is normally invisible.

**Static structure is separated from runtime steps.** Loop headers and condition
text come from the AST; whether a condition was true comes from where execution
actually went next. The code never evaluates a condition itself.

### How a trace is produced

`tools/trace-recorder/recorder.py` installs a `sys.settrace` hook and runs the
program. On each event it serializes the live frame stack and the objects reachable
from it. Supporting details:

- Objects get small sequential ids on first sight, and a reference to each is held
  so CPython cannot recycle an `id()` and make two different objects look like one.
- `repr()` is never called on unknown types; it can execute user code and usually
  leaks memory addresses, which would break determinism.
- Sets are sorted before serialization, because string hashing is randomized per
  process and the trace must be byte-identical across runs.
- A placeholder is written into the heap before a container's children are walked,
  so a self-referencing list terminates instead of recursing forever.
- A step limit turns an infinite loop into `status: "truncated"` rather than a hang.
- The limit is raised as a `BaseException` so that an `except Exception:` in user
  code cannot swallow it.

### How a trace is proved real

`tools/trace-recorder/tests/test_recorder.py` runs each sample **twice**: once
through the recorder, once with no tracing at all. It asserts that stdout matches
exactly and that every final variable matches the untraced interpreter's value. It
also asserts the recorder is deterministic (two runs produce identical JSON) and
that the traces committed into the frontend are current with their source files.

This is the test that makes the governing principle enforceable rather than
aspirational.

---

## 3. Layering

```
┌──────────────────────────────────────────────────────────┐
│  pages/            Landing, Workspace                     │
│  components/       editor · viz · panels                  │  React
├──────────────────────────────────────────────────────────┤
│  hooks/usePlayer   playback position, gated by mode       │
├──────────────────────────────────────────────────────────┤
│  core/             PURE. trace in → facts out.            │  No React.
│                    No React, no DOM, no AI.               │  Unit tested.
├──────────────────────────────────────────────────────────┤
│  shared/trace.ts   the contract                           │
├──────────────────────────────────────────────────────────┤
│  data/traces/      recorded runs   │  Phase 2: live API   │
└──────────────────────────────────────────────────────────┘
```

### `core/` — the analysis layer

Every module takes a trace and an index and returns facts. None of them can invent
state, because none of them has anywhere to invent it from.

| Module | Responsibility |
| --- | --- |
| `format.ts` | Renders a value the way Python would print it; follows heap references. |
| `diff.ts` | What changed between two snapshots: new, updated, mutated, printed. Detects swaps. |
| `outcome.ts` | Whether a condition was true — read from where execution went, never evaluated. |
| `loops.ts` | Which loops execution is inside, how many passes, the value each pass had. |
| `callTree.ts` | The tree of calls, each marked running / waiting / returned / failed. |
| `arrays.ts` | Cells, index markers, which positions the next line touches, out-of-range reads. |
| `explain.ts` | Turns the above into plain-language sentences. |
| `challenge.ts` | Builds questions whose answers are read from the following snapshot. |
| `validate.ts` | Rejects malformed data so the UI never renders half a result. |
| `highlight.ts` | Display-only tokenizer. Never affects execution. |

Two subtleties worth recording, because both were found by tests rather than by
reading the code:

- **Credit for a line that spans a call.** When `smaller = factorial(n - 1)`
  finishes, the step after the `return` belongs to the *caller's* line, not the
  callee's. `lineThatRan` handles this, which is why the explanation says
  "After line 4" rather than attributing the change to the returning function.
- **Pass counting in nested loops.** The inner loop's counter restarts each time
  the outer loop re-enters it. `activeLoops` detects re-entry by tracking the
  previous line per frame.

### `components/` — the presentation layer

Visualization components receive computed facts and render them. They contain no
analysis. `CodeEditor` is deliberately dependency-free: a transparent `textarea`
layered over highlighted text, with identical font metrics so the caret lines up.
Its props are its whole interface, so a heavier editor can replace it later without
touching anything else.

### Design system

`styles/tokens.css` holds the palette and type scale in both themes. The colour
semantics are fixed across the entire product and are the main way the interface
teaches:

- **amber** always means *this runs next*
- **teal** always means *this just changed*
- **blue** is structure and navigation
- **red** is an error

Both themes were checked against WCAG 2.1 AA for every text-on-background pairing,
including code tokens on highlighted rows.

---

## 4. Where traces come from

Phase 1 read traces only from `frontend/src/data/traces/*.json`. Phase 2 adds a
second source with the same shape, and because the trace contract is the only
coupling, nothing in `core/` or the components changed to accommodate it:

```
samples    sample id  ──►  bundled JSON       ──►  assertTrace ──► core ──► UI
live run   your code  ──►  POST /api/execute  ──►  assertTrace ──► core ──► UI
```

The frontend refuses to display a trace that does not match the code in the
editor, and validates every trace it receives from the network with the same
`assertTrace` the bundled samples pass. A backend that returned something
malformed would be refused at the boundary rather than drawn.

---

## 5. Backend architecture (Phase 2)

### Why Python and FastAPI

The recorder is Python and built on `sys.settrace`. A Node backend would have
needed a process boundary to reach it, and every boundary is a chance for the
trace to be reshaped in transit. FastAPI imports the recorder directly, so the
object the sandbox produces is the object the API returns. One recorder, one
trace format.

### Request path

```
Browser
  │  POST /api/execute  { language, source, stdin }
  ▼
FastAPI  (app/main.py — routing only, ~60 lines)
  ▼
ExecutionService  (app/service.py — every decision, no web framework)
  │  1. is the language genuinely executable?
  │  2. are source and input within size limits?
  │  3. is a sandbox available?           ── no ──►  503, nothing is executed
  ▼
DockerSandbox  (app/sandbox/docker_sandbox.py)
  │  one container per run, forced removal if it overruns
  ▼
┌──────────────── container ────────────────┐
│  no network · read-only · no capabilities │
│  non-root · memory, pids, cpu, ulimits    │
│                                           │
│  runner.py                                │
│    ├─ takes fd 1 away from the program    │
│    ├─ applies rlimits, arms a wall clock  │
│    └─ recorder.record_detailed(...)       │
└───────────────────────────────────────────┘
  ▼
trace_schema.validate()   ── invalid ──►  500, nothing is shown
  ▼
ExecuteResponse  ──►  assertTrace in the browser  ──►  the existing visualizations
```

### Layering, and why the service layer has no FastAPI in it

`app/service.py` is plain Python over Pydantic models. Every status decision,
every refusal, every message lives there, so the whole decision tree is testable
without starting a web server. `app/main.py` only maps results onto HTTP codes.

This was partly good design and partly necessity: FastAPI could not be installed
in the environment where Phase 2 was built, so the only way the logic could be
tested at all was to keep it out of the framework. The constraint produced a
better shape than comfort would have.

### Two limits, two purposes

The recorder's limits (steps, output size, soft time limit) exist to keep a trace
small and to end a recording gracefully with its partial data intact. **They are
not security controls.** The container is the security boundary. A program that
ignores the recorder is stopped by the kernel, not by Python.

The wall clock is enforced three times over, deliberately:

1. the recorder stops itself at 80% of the budget, so a partial trace survives;
2. a `SIGALRM` inside the container catches a single statement that never returns;
3. the host kills and removes the container if it outlives its deadline entirely.

### The result channel

The runner duplicates file descriptor 1 and redirects the real one to
`/dev/null` before any submitted code runs. The program's `print` output is
captured by the recorder; anything written straight to fd 1 is discarded. A
program cannot forge, corrupt or truncate the JSON that CodeFlow reads back.

### Limits that report themselves, and a sandbox that checks the report

The runner records which rlimits it actually managed to apply and whether its
alarm is armed, on every outcome including failures. `DockerSandbox` refuses any
result that lacks a required limit (`cpu`, `memory`, `open_files`,
`write_bytes`, `core_dumps`) or the alarm, and tells the operator to rebuild the
image. A limit that silently failed would otherwise be a control that exists
only in the documentation.

`processes` is reported but not required: Docker's `--pids-limit` is the control
that bounds process creation, verified through the kernel's `pids.max`.

### Status: the trace describes itself, the envelope describes the run

`Trace.status` stays `completed | error | truncated` and `TRACE_VERSION` stays
`1`, so the Phase 1 sample traces remain valid. The richer outcome lives in the
API response instead:

| Where | Question it answers |
| --- | --- |
| `Trace.status` | Is this recording complete? |
| `ExecuteResponse.status` | What happened to the run? |

A syntax error produces no trace at all, so it could never have been a trace
status. Keeping them separate avoided widening the contract and avoided a second
competing format.

### Validation, twice

`app/trace_schema.py` enforces the field rules in `shared/trace.ts` and, beyond
them, the sequence invariants any real interpreter satisfies: frames in call
order with no repeats, the active frame agreeing with the step's line, return
values only on `return` steps, output that only ever grows, a completed trace
ending with `end`.

Each rule was checked against the eleven sample traces and fourteen edge-case
programs — classes, generators, comprehensions, `exit()`, deep recursion, caught
exceptions — before being enforced. A validator that rejects valid traces is
worse than no validator.

The browser then validates again with `assertTrace`. The backend protects the
browser from a broken recorder; the browser protects the user from a broken
backend.

### Explanations, and the duplication that was accepted on purpose

`backend/app/explain.py` is a port of the frontend's `format`, `diff`, `outcome`
and `explain` modules. Two implementations of the same rules would normally rot
apart. This one cannot, because `backend/tests/test_contract_parity.py` runs the
**real TypeScript** under `tsx` over freshly recorded traces and requires
byte-identical output from both. Drift is a failing test, not a surprise in
production.

The alternative — the backend shelling out to Node — would have made Node a
backend runtime dependency, which is worse.

No AI is involved. `ExplainResponse.source` is `"rules"`, and a test asserts
nothing may claim an AI source unless an AI engine actually produced it.

---

## 5c. The visualizer (Phase 3)

Every panel is a pure function of `(trace, step index)` in `frontend/src/core/`,
with no React and nothing that evaluates code:

| Module | Answers |
| --- | --- |
| `playback.ts` | Where playback is, as a state machine: first, previous, next, last, seek, play, tick. `usePlayer` only adds the timer |
| `lines.ts` | Which line runs next, which just ran, which raised; whether the run finished, failed or was cut short |
| `scope.ts` | Each variable compared with the previous step: new, changed (with its old value), unchanged; names that disappeared; calls that finished and what they returned |
| `controlFlow.ts` | Every if/elif/while/for decision, read from where the same function went next; which side of an if is running now |
| `arrays.ts` | List cells, indexes, and the length at the previous step |

Two rules keep these honest. A decision is only shown when the trace shows where
execution went next in the same function; if the condition itself raised, there
is no decision. And a branch is only called "running" when its line range *and*
a recorded decision agree: the syntax tree says where an `else` is, only the
trace can say it ran. In the `binary-search` sample the `else` exists but never
runs, and nothing ever claims it did.

The recorder adds optional `orelseStart`, `orelseEnd` and `orelseKind` to `if`
entries in `structure.branches`. They are static facts from the syntax tree,
optional, and ignored by the explanation logic, so `TRACE_VERSION` stays 1 and
every earlier trace remains valid.

Tests use only recorded traces: the bundled samples, and fixture programs in
`tools/trace-recorder/fixtures/` recorded into `frontend/tests/fixtures/` by the
same recorder. A fixture may cap its own recording (`# record: max_steps=20`) to
produce a genuinely truncated trace.

## 5d. Stack frames (Phase 4)

`frontend/src/core/stack.ts` turns a step into the call stack, newest call on
top. It needs nothing new from the trace:

* every call has its own frame id, so recursive calls never merge;
* a frame's **parameters** are exactly the names it held at its own `call` step,
  and every other name is a local;
* a `return` step carries the real return value, shown on the frame as it
  returns and again on the removed frame at the next step;
* a frame that disappears without a `return` step was ended by an error, and is
  shown that way rather than given a return value.

`StackViz` draws it; the existing call tree and inspector are unchanged.

## 5e. Sorting and searching (Phase 5)

`frontend/src/core/sorting.ts` describes what a program does to one list. It
knows nothing about any sorting algorithm and needs nothing new from the trace:

* a **comparison** is a condition (an `if` or `while` in `structure.branches`)
  whose subscripts read two different positions of this list. The positions are
  worked out from the index variables in that snapshot; the result is the
  recorded decision from `controlFlow.ts`, shown only from the step where Python
  revealed it. A condition that raised has no result, and none is shown;
* a **swap** is the existing heap diff seeing two positions exchange values;
* a position is **sorted** from the step after the recording last reads it with
  a subscript or changes it, so it is never compared or moved again. This is
  only claimed when the run completed and the list ended in order (ascending or
  descending, read from the final snapshot). An error, a truncated recording or
  a list that ended out of order marks nothing and says why.

`ArrayViz` takes the result as an optional `sort` prop: amber outline for the
pair being compared, teal for the pair just swapped, violet (a new token used
for nothing else) for sorted positions, with `SortViz` putting the same facts
into words.

The same module covers the other sorts and the searches, still without knowing
any algorithm:

* a comparison may read **one** position (`numbers[i] == target`,
  `numbers[j - 1] <= current`) as well as two. A negative index is not treated
  as read, because a short-circuited condition never evaluates it;
* a **shift** is one position receiving the value of a neighbour that the line
  read; any other change is a **write** with its before and after values;
* a **take** is the line copying one of the list's values into another list that
  grew by exactly that value (merge sort's `merged`);
* a search is **found** when a condition with `==` came out True, and **ended
  without finding** once the recording has no further comparisons and none was
  True. An error or truncated recording says the result cannot be stated.

Catalog hints only name variables and choose what to count: `select`
(`smallest`), `hold` (`current`), `search` (`target` in `numbers`), `counts`, and
`rangeList`, which limits `range` dimming to one list so merge sort's buffers
are not dimmed. Bubble sort's hint is unchanged apart from carrying its
"they stay where they are" wording, which is shown only when the recording
confirms neither value moved before the next comparison.

Every algorithm has edge-case fixtures (empty list, duplicates, sorted input,
an error, and for searches a missing target) recorded by the real recorder.

## 6. Phase plan

### Phase 1 — Frontend (complete)

Landing page, editor, workspace, visualizations, the trace contract, the recorder
and eleven sample programs.

### Phase 2 — Backend (complete, pending review)

`/api/health`, `/api/languages`, `/api/execute`, `/api/explain`; Docker sandbox;
trace validation on both sides; frontend integration with loading, error and
empty states.

What was *not* done, and why: no AI (optional in this phase, and a dependency
plus key handling is risk without benefit while rule-based explanations are
required anyway); no additional language runtimes (advertising one before it is
tested would be the dishonesty the product exists to avoid).

**The container boundary is verified from the inside.**
`backend/tests/test_docker_sandbox_live.py` runs programs in the real container
and has them report their own uid, capabilities, network interfaces, mounts,
filesystem flags and the cgroup limits the kernel holds for them. It passed in
full on Docker Desktop 29.9.3 (WSL2, cgroup v2). What it cannot show is that
Docker or the kernel are free of escape bugs.

### Phase 3 — Database (not started)

MongoDB models for users, saved snippets, execution history and learning progress.

### Phase 4 — Integration (not started)

Rate limiting and concurrency caps, authentication, end-to-end testing, security
hardening, refinement.

Each phase is reviewed and approved before the next begins.

---

## 7. Decisions worth remembering

| Decision | Why |
| --- | --- |
| Trace contract in `shared/`, not `frontend/` | Phase 2 imports the same file; the contract cannot fork. |
| `core/` is React-free | It can be unit tested directly, and the analysis cannot hide in a component. |
| Conditions are never evaluated, only observed | An evaluator would be a second, possibly disagreeing, interpreter. |
| Objects live in a heap keyed by id | Aliasing becomes visible; this is the point of the memory lessons. |
| Editing code stops playback | A trace describes exactly one program. Showing it against different code would be a lie. |
| No editor or charting library | Fewer dependencies to audit, and full control over the execution highlighting. |
| Questions are checked against the next snapshot | A question whose answer is not in the trace cannot be generated. |
| FastAPI, not Node | The recorder is Python; a second runtime would mean a second boundary the trace has to cross. |
| The service layer has no web framework | The decision tree can be tested without a server, which is how it was tested at all. |
| Docker is the only execution path | A fallback that ran user code in the API process would be the whole vulnerability. |
| Run outcome lives in the envelope, not the trace | A syntax error produces no trace, so it cannot be a trace status; the contract stayed at version 1. |
| Explanations are duplicated in Python | Accepted only because a cross-language parity test turns drift into a failing build. |
| The browser re-validates traces from the network | The backend protects the browser from a broken recorder; the browser protects the user from a broken backend. |
| A run missing a required limit is discarded | The runner's report is only worth something if a result depends on it. |
| Host-runner limit tests skip on Windows, loudly | The runner never runs on a Windows host in production; the same properties are verified inside the container instead. |
