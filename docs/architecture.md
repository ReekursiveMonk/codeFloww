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

No AI is involved in `/api/explain`. `ExplainResponse.source` is `"rules"`, and
a test asserts nothing may claim an AI source unless an AI engine actually
produced it.

### AI answers

`/api/ai/*` is separate from execution and from `/api/explain`.
`app/ai_providers.py` talks to the provider (Groq, through its official async
SDK) and turns every failure into one sentence for the learner. `app/ai.py`
builds the prompt from the program and its recording up to the current step,
never later, and checks the answer: a number that is not in those facts, or a
value a variable never held, withholds it and the rules' explanation is shown
instead. `POST /api/ai/ask` takes `{trace, stepIndex, question}`; the trace is
validated first, like any other. The key is read from `backend/.env` without
being put in the process environment, so no child process inherits it.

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

## 5f. Stage 6.0: groundwork for more languages and for objects

### The trace contract grew, and stayed at version 1

Every change is optional or a new member of a union, so each trace recorded
before Stage 6.0 is still valid and means exactly what it meant. The 13 sample
recordings and the 31 earlier test fixtures were re-recorded with the new
recorder and came out byte-identical.

| Addition | Why |
| --- | --- |
| `language` may be `javascript`, `java` or `cpp` | Adapters for them come in 6.2 to 6.4. (`c` was added later the same way.) |
| `label` on a primitive value or a list | Keeps the source language's own type name (`double`, `int[]`, `std::vector<int>`). Python never sets it. |
| Heap type `object` (`className`, `fields`, `truncated?`) | Instances of classes the program defined, so linked lists, trees and graphs built from classes can be seen. |
| Outermost frame named by the language | Python's is always `<module>` and the validator still insists on it; the other languages start in a named entry function such as `main`. |

A version bump was not needed: nothing old changes meaning, and the backend and
frontend ship together, so no reader ever meets a newer trace than it knows.

### Reading an instance without running its code

The recorder opens an instance only when every class in its method resolution
order (apart from `object`) was defined by the recorded program, has plain
`type` as its metaclass, and defines none of `__getattribute__`, `__getattr__`
or a replacement `__dict__`. Fields are then read through the C-level
descriptors CPython itself uses: the instance-dict getset descriptor and slot
member descriptors. No property, getter, `__repr__`, `__eq__` or `__hash__` ever
runs. Anything else is shown as `<ClassName>`, as before. Fields are capped at
100 (`truncated`), nesting at the existing depth of 6, and cycles end at the
first repeat. The type objects and descriptor types used for these checks are
captured when the recorder is imported, so a program that reassigns
`builtins.type` or the `types` module cannot change them.

Exceptions are described the same way. An exception's message is produced by
CPython's own `__str__` only when every class in its chain is built into
CPython (none defined in Python code) and its arguments and stored fields are
plain builtin values; the message is then exactly Python's. Otherwise it is
built from the arguments as `BaseException.__str__` would build it, with any
value that is not plain shown as `<TypeName>`. A program's own `__str__` or
`__repr__`, on the exception or on anything passed to it, is never called. This
covers the recorder, the sandbox runner's report for exceptions derived directly
from `BaseException` (which escape the recorder), and the runner's last-resort
handler, which logs only the exception's name and frames instead of
`traceback.format_exc()`. The trade-off: when a program overrides `__str__`,
CodeFlow shows the message built from the exception's arguments, not the custom
text.

Two older paths that could run a program's code while it was being recorded
were closed at the same time: the function check used `isinstance` (which reads
`__class__` through a custom `__getattribute__`), and sets were sorted by
`repr` of every element. Neither changed any existing recording.

### One image and one set of limits per language

`backend/app/config.py` names an image per language and the limits a language
needs beyond the defaults. Python's limits are exactly the defaults, and its
image moved to `codeflow-sandbox:2` because the recorder inside it changed. The
other entries are placeholders and are never used until their language passes
its tests in Docker; their limits are provisional until benchmarked.

| Language | Planned base image | Published compressed size (linux/amd64) |
| --- | --- | --- |
| JavaScript | `node:22-slim` | about 76 to 80 MB |
| Java | `eclipse-temurin:21-jdk` | about 200 MB |
| C++ | `debian:bookworm-slim` + `g++`, `gdb`, `clang` from apt | not published as one image; to be measured in 6.4. For scale, the official `gcc` image alone is about 475 to 525 MB |

These are download sizes from Docker Hub's listings; unpacked images are larger.
Nothing has been downloaded yet.

### Java feasibility (measured outside Docker, JDK 21)

A small tracer using the JDK's own debugging interface (`com.sun.jdi`, no
extra packages) launched a program compiled with `javac -g`, stepped it line by
line and read real values: `int` and `String` locals, an `int[]`'s elements, and
each recursive call of a factorial as its own frame. 22 line steps took 572 ms
end to end. Peak memory was about 51 MB for the tracer JVM and 38 MB for the
traced JVM (`-Xmx64m`), and about 69 to 86 MB for `javac`. A 512 MB container
limit is therefore comfortable; the real benchmark inside Docker belongs to
6.3.

## 5g. Stage 6.1: Write your own code

`#/playground` opens the same workspace with no example: the learner's own
program, a language picker, Visualize, and then the usual playback, panels and
Explore/Challenge modes. It reuses `pages/Workspace.tsx` rather than copying it;
`Workspace` now takes `sample: Sample | null`, and `null` means "your own code".
Examples behave exactly as before.

Until the program has been run, nothing about a run is shown: no step counter,
step card, lists, decisions, variables or flow map. Internally the component
keeps a one-step placeholder trace only so its hooks run in the same order;
it is never displayed, because without a recording the workspace is "stale" and
stale hides every view of a trace. Every step shown afterwards is the backend's
recording of that exact program.

What is kept between visits, in this browser only (`localStorage`,
`codeflow-playground`): the code for each language, the selected language and
the program's input. Never a recording: after a reload the program has to be
run again. Damaged or oversized stored drafts are ignored
(`core/playground.ts`).

JavaScript, Java and C++ can be selected and edited, each with its own draft,
and are clearly marked as not runnable until their adapters pass their tests.
On narrow screens the playground opens on the Code tab and moves to the visual
tab after a run.

## 5h. Stage 6.2: dedicated algorithm views (plug-ins), starting with Fibonacci

`frontend/src/core/visualizers/` holds one plug-in per algorithm. A plug-in is
two pure functions over a recorded trace:

- `detect(trace, { hints })` looks at the whole recording once and returns its
  evidence (which list, variable or function the algorithm lives in), or null.
  It recognises an algorithm from what the values did, checked at every
  relevant step, so it works on code typed into "Write your own code".
- `view(trace, index, evidence)` gives the picture at one step, from the
  recording up to that step only. Previous, Next, Play and Pause change only the
  index; stepping back shows exactly what was true then.

Drawing lives in `components/algo/`. `registry.ts` lists the plug-ins in the
order they are tried; adding an algorithm means adding a plug-in and a panel.
Sorting and searching are registered there too, still switched on by their
examples' hints and drawn exactly as before.

**Fibonacci** recognises three ways programs build the sequence, each checked
against every relevant step, with one counterexample ruling it out (numbers
are compared exactly, as BigInt):

| Mode | Recognised when | Sequence cards | The addition |
| --- | --- | --- | --- |
| list | a list's appended (or written) items each equal the sum of the two items before them | the list's recorded items | the two items before the new one |
| variable | a variable's successive values each equal the sum of its two previous values | the values it held, in order | the two previous values, named after the variables that held them |
| recursion | a function of one whole number whose recorded results satisfy f(n) = f(n-1) + f(n-2), and which calls itself | f(k) the first time a call returns it; unknown ones are `?` | the results the call received from its own two calls |

On the step before an addition, the two inputs are highlighted and the result
is shown as `?`: it does not exist yet. On the addition's step the result
appears and the new card animates in (no animation with reduced motion).
When recursion computes a number it already had, it is labelled as repeated,
not shown as new. Beside the cards: the line that ran and the whole-number
variables at that step.

When a dedicated view applies it becomes the main visual; the lists, stack
frames, decisions and loops it replaces stay under "More details".

A 14th example, "Fibonacci sequence (loop)", was added; the recursive
"Fibonacci" example is unchanged. Detection was checked against every recording:
only the Fibonacci programs match, and a list that follows the rule and then
breaks it once does not.

### General views: patterns, numbers, factors

`registry.ts` keeps a second list, `GENERAL_VIEWS`, for views that draw a *kind*
of program. They are asked only when no dedicated view matched, first match
wins (`pattern`, `maths`, `numbers`), and they use the same two functions,
`detect` and `view`. A filled table may have a pattern or digit counts beside it.

`core/arithmetic.ts` reads one-line calculations and knows each language's
division and remainder. `core/facts.ts` runs it over a recording and keeps a
calculation only if its result is the recorded new value, return value or
outcome of the condition; values from calls are the recorded return values. A
line it cannot read, or that does not match, produces nothing. Views are built
from these facts, so they can omit a calculation but not show a wrong one.

What `detect` returns names the parts (which variable is taken apart, which
steps belong to the pattern), and `view(trace, index, evidence)` can be called
with evidence from elsewhere, which is what a planner would supply.

## 5i. Five languages

`tools/tracers/lang_runner.py` runs inside every non-Python image and speaks the
Python runner's protocol: one JSON job in, one JSON result out. It compiles,
starts the language's tracer in its own process group with its own limits, reads
the program's loops and branches from its syntax (`clike_structure.py`), and
assembles the trace.

- **C and C++** (`cpp/gdb_tracer.py`): breakpoints on every statement address of the program's own file; values are read from memory, no program code is called. `cpp/blocks.c` is linked in with `--wrap` and notes the address and size of every block from `malloc` or `new`, the only way to know a dynamic array's length. The program gets five eighths of the memory limit, so asking for too much fails as it does on a real machine (`malloc` returns NULL, `new` throws) instead of taking the recorder down with it. A program the kernel kills is reported as out of memory, never as finished.
- **Java** (`java/Tracer.java`): JDI breakpoints on every line location; collections are read from their fields, no method is invoked.
- **JavaScript** (`javascript/tracer.mjs`): the inspector over loopback inside the container. While an answer is due, a tiny request goes out each millisecond; without it, TCP's delayed acknowledgement costs 40 ms per step and long programs ran out of time.

`backend/tests/language_programs.py` holds ten programs per language with the
output, values, errors and return values each must show. They run through the
tracers directly (`tools/tracers/tests`) and inside the real containers
(`backend/tests/test_docker_languages_live.py`), which also probes each
container for network, file system and execution rights.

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

## 8. Performance items for later review

Recorded so they are not lost; none blocks correctness.

| Item | Seen | Detail | Likely remedies |
| --- | --- | --- | --- |
| Production bundle over Vite's 500 KB warning | Stage 6.2 Windows build: about 755 KB (one JavaScript chunk) | Every example recording (14 JSON traces) is bundled into the main chunk, together with the landing page, the workspace and the background effects. The page works, but first load downloads all of it. | Load each example's recording only when it is opened (dynamic import); split the landing page and the workspace into separate chunks; load the particle background separately. Then set a size budget so growth is noticed. |
| Frame time on slow CPUs | Stage 2 (landing) and Stage 3 (workspace), measured at 4x CPU slowdown | At normal speed scrolling and stepping hold 60 fps. At 4x slowdown some views took 30 to 36 ms per frame, above the 33 ms target. | Covered by the planned performance stage: fewer re-renders per step, lighter background effects on slow devices. |
