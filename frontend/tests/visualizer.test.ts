/**
 * Phase 3: the visualizer's logic, tested against REAL recorded traces only.
 *
 * Every trace here came from tools/trace-recorder: the bundled samples in
 * src/data/traces, and fixture programs in tests/fixtures recorded by the same
 * recorder. None is written by hand, so these tests cannot pass by agreeing
 * with an invented execution.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import type { Trace } from '../../shared/trace';
import { arrayViews } from '../src/core/arrays';
import { activeBranches, allDecisions, decisionsUpTo, pendingCheck } from '../src/core/controlFlow';
import { lineThatRan, topFrame } from '../src/core/diff';
import { explain } from '../src/core/explain';
import { editorLines } from '../src/core/lines';
import { activeLoops } from '../src/core/loops';
import { INITIAL_PLAYBACK, playbackStep, stepCounter, type PlaybackAction, type PlaybackState } from '../src/core/playback';
import { scopeAt } from '../src/core/scope';
import { assertTrace } from '../src/core/validate';

const samples = new URL('../src/data/traces/', import.meta.url);
const fixtures = new URL('./fixtures/', import.meta.url);
const read = (dir: URL, id: string): Trace => assertTrace(JSON.parse(readFileSync(new URL(`${id}.json`, dir), 'utf8')));
const sample = (id: string) => read(samples, id);
const fixture = (id: string) => read(fixtures, id);
const every: [string, Trace][] = [
  ...readdirSync(samples).map((f) => [f, read(samples, f.replace('.json', ''))] as [string, Trace]),
  ...readdirSync(fixtures).filter((f) => f.endsWith('.json')).map((f) => [f, read(fixtures, f.replace('.json', ''))] as [string, Trace]),
];
const stepOn = (trace: Trace, line: number, from = 0) => trace.steps.findIndex((s, i) => i >= from && s.line === line && s.event === 'line');

// ---------------------------------------------------------------- playback

describe('playback', () => {
  const run = (actions: PlaybackAction[], limit: number, start: PlaybackState = INITIAL_PLAYBACK) =>
    actions.reduce((state, action) => playbackStep(state, action, limit), start);

  test('next and previous move one step and stop at the ends', () => {
    assert.deepEqual(run([{ type: 'next' }, { type: 'next' }], 17), { index: 2, playing: false });
    assert.deepEqual(run([{ type: 'previous' }], 17), { index: 0, playing: false });
    assert.deepEqual(run(Array(40).fill({ type: 'next' }), 17), { index: 17, playing: false });
  });

  test('first and last jump to the ends', () => {
    assert.equal(run([{ type: 'last' }], 17).index, 17);
    assert.equal(run([{ type: 'last' }, { type: 'first' }], 17).index, 0);
  });

  test('seek clamps out-of-range and non-numeric targets', () => {
    assert.equal(run([{ type: 'seek', index: 99 }], 17).index, 17);
    assert.equal(run([{ type: 'seek', index: -4 }], 17).index, 0);
    assert.equal(run([{ type: 'seek', index: 5.7 }], 17).index, 5);
    assert.equal(run([{ type: 'seek', index: Number.NaN }], 17, { index: 3, playing: false }).index, 3);
  });

  test('play advances on each tick and stops itself at the last step', () => {
    let state = run([{ type: 'play' }], 3);
    assert.equal(state.playing, true);
    state = run([{ type: 'tick' }, { type: 'tick' }], 3, state);
    assert.deepEqual(state, { index: 2, playing: true });
    state = run([{ type: 'tick' }], 3, state);
    assert.deepEqual(state, { index: 3, playing: false }, 'arriving at the end stops playback');
    assert.deepEqual(run([{ type: 'tick' }], 3, state), { index: 3, playing: false });
  });

  test('play at the end does nothing; ticks while paused do nothing', () => {
    assert.deepEqual(run([{ type: 'play' }], 4, { index: 4, playing: false }), { index: 4, playing: false });
    assert.deepEqual(run([{ type: 'tick' }], 4, { index: 1, playing: false }), { index: 1, playing: false });
  });

  test('toggle starts and pauses; any navigation pauses', () => {
    const playing = run([{ type: 'toggle' }], 10);
    assert.equal(playing.playing, true);
    assert.equal(run([{ type: 'toggle' }], 10, playing).playing, false);
    for (const action of ['first', 'previous', 'next', 'last'] as const) {
      assert.equal(run([{ type: action }], 10, { index: 5, playing: true }).playing, false, action);
    }
  });

  test('a lower limit (Challenge gate) holds the position back', () => {
    assert.equal(run([{ type: 'next' }], 3, { index: 9, playing: false }).index, 3);
    assert.equal(run([{ type: 'last' }], 3).index, 3);
    assert.deepEqual(run([{ type: 'play' }], 3, { index: 3, playing: false }), { index: 3, playing: false });
  });

  test('a single-step trace cannot move or play', () => {
    for (const action of ['next', 'last', 'play', 'tick', 'previous'] as const) {
      assert.deepEqual(run([{ type: action }], 0), { index: 0, playing: false }, action);
    }
  });

  test('the counter reads like "Step 4 of 18"', () => {
    assert.equal(stepCounter(3, 18), 'Step 4 of 18');
    assert.equal(stepCounter(40, 18), 'Step 18 of 18');
    assert.equal(stepCounter(0, 0), 'No steps');
  });
});

// ---------------------------------------------------------- empty traces

describe('traces that cannot be shown', () => {
  test('a trace with no steps is rejected before anything renders', () => {
    const empty = { ...sample('sum-list'), steps: [] };
    assert.throws(() => assertTrace(empty), /no steps/);
  });

  test('a step pointing outside the source is rejected', () => {
    const t = sample('sum-list');
    assert.throws(() => assertTrace({ ...t, steps: [{ ...t.steps[0], line: 999 }] }), /outside the source/);
  });
});

// ----------------------------------------------------------- source lines

describe('source line synchronisation', () => {
  test('on every step of every trace, the editor marks exactly what the trace says', () => {
    for (const [name, trace] of every) {
      trace.steps.forEach((step, i) => {
        const lines = editorLines(trace, i);
        assert.equal(lines.ran, lineThatRan(trace, i)?.line ?? null, `${name} ${i} ran`);
        if (step.event === 'end') {
          assert.deepEqual([lines.active, lines.error, lines.state], [null, null, 'finished'], `${name} ${i}`);
        } else {
          assert.equal(lines.active, step.line, `${name} ${i} active`);
          assert.equal(lines.error, step.event === 'exception' ? step.line : null, `${name} ${i} error`);
        }
      });
    }
  });

  test('a completed run ends with nothing left to run', () => {
    const t = sample('sum-list');
    assert.deepEqual(editorLines(t, t.steps.length - 1), { active: null, ran: 7, error: null, state: 'finished' });
    assert.deepEqual(editorLines(t, 0), { active: 1, ran: null, error: null, state: 'running' });
  });

  test('an error marks the failing line', () => {
    const t = sample('off-by-one');
    assert.deepEqual(editorLines(t, t.steps.length - 1), { active: 5, ran: 5, error: 5, state: 'error' });
  });

  test('a truncated recording says it stopped, not that the program finished', () => {
    const t = fixture('stopped-early');
    assert.equal(t.status, 'truncated');
    assert.equal(editorLines(t, t.steps.length - 1).state, 'stopped');
    assert.equal(editorLines(t, t.steps.length - 2).state, 'running');
  });

  test('a function call highlights the function, a return credits the calling line', () => {
    const t = sample('factorial');
    const call = t.steps.findIndex((s) => s.event === 'call');
    assert.equal(editorLines(t, call).active, 1, 'entering factorial points at its def line');
    const back = t.steps.findIndex((s, i) => i > 0 && t.steps[i - 1].event === 'return' && s.event === 'line');
    assert.equal(editorLines(t, back).ran, 4, 'the caller finishes line 4 after the return');
  });
});

// -------------------------------------------------------------- variables

describe('variable inspector', () => {
  const t = fixture('scopes');
  const status = (i: number, frame: string, name: string) => {
    const f = scopeAt(t, i).frames.find((x) => x.label === frame);
    return f?.variables.find((v) => v.name === name);
  };

  test('nothing is new or changed before the program starts', () => {
    const view = scopeAt(t, 0);
    assert.ok(view.frames.every((f) => f.variables.every((v) => v.status === 'unchanged')));
    assert.deepEqual(view.ended, []);
  });

  test('a first assignment is new; a reassignment is modified with its old value', () => {
    assert.equal(status(2, 'Main program', 'total')?.status, 'new');
    assert.equal(status(3, 'Main program', 'total')?.status, 'unchanged');
    const updated = status(8, 'Main program', 'total');
    assert.deepEqual([updated?.status, updated?.display, updated?.previous], ['modified', '1', '0']);
  });

  test('parameters are new when a call begins, and the caller is shown waiting', () => {
    const view = scopeAt(t, 4);
    assert.equal(view.frames[0].label, 'square()');
    assert.equal(view.frames[0].entered, true);
    assert.equal(view.frames[0].variables[0].status, 'new');
    assert.equal(view.frames[1].active, false);
  });

  test('a finished call is reported with its real return value, and its variables are gone', () => {
    const view = scopeAt(t, 8);
    assert.deepEqual(view.ended.map((e) => [e.label, e.returned]), [['square()', '1']]);
    assert.ok(!view.frames.some((f) => f.label === 'square()'));
  });

  test('a deleted variable is shown as removed, with what it held', () => {
    const view = scopeAt(t, 17);
    assert.deepEqual(view.frames[0].removed, [{ name: 'temp', previous: '10' }]);
    assert.ok(!view.frames[0].variables.some((v) => v.name === 'temp'));
  });

  test('the explanation and the inspector agree when a variable is removed', () => {
    const detail = explain(t, 17).details.join(' ');
    assert.match(detail, /`temp` no longer exists/);
    assert.doesNotMatch(detail, /No variables changed/);
  });

  test('mutating a shared list marks every name for it as modified', () => {
    const shared = sample('shared-list');
    const i = shared.steps.findIndex((_, n) => n > 0 && shared.steps[n - 1].line === 5);
    const names = scopeAt(shared, i).frames[0].variables;
    const original = names.find((v) => v.name === 'original')!;
    const alias = names.find((v) => v.name === 'alias')!;
    const copy = names.find((v) => v.name === 'copy')!;
    assert.deepEqual([original.status, alias.status, copy.status], ['modified', 'modified', 'unchanged']);
    assert.equal(original.previous, '[1, 2, 3]');
    assert.equal(original.sharedObjectId, alias.sharedObjectId);
    assert.equal(copy.sharedObjectId, undefined);
  });

  test('values always equal the snapshot at that step, in both directions', () => {
    const shared = sample('bubble-sort');
    for (let i = 1; i < shared.steps.length; i++) {
      for (const frame of scopeAt(shared, i).frames) {
        for (const v of frame.variables) {
          const real = shared.steps[i].frames.find((f) => f.id === frame.id)!.locals.find((l) => l.name === v.name)!;
          assert.deepEqual(v.value, real.value, `step ${i} ${v.name}`);
        }
      }
    }
  });

  test('the error step still shows the variables that existed', () => {
    const err = sample('off-by-one');
    const names = scopeAt(err, err.steps.length - 1).frames[0].variables.map((v) => `${v.name}=${v.display}`);
    assert.deepEqual(names, ["colors=['red', 'green', 'blue']", 'i=3']);
  });
});

// ------------------------------------------------------------ control flow

describe('if / elif / else decisions', () => {
  const g = fixture('grades');

  test('every decision matches where execution really went', () => {
    const seen = allDecisions(g)
      .filter((d) => d.kind !== 'for')
      .map((d) => `${d.kind} ${d.code} ${d.result} -> ${'line' in d.next ? d.next.line : 'other'}`);
    assert.deepEqual(seen, [
      'if score >= 90 true -> 3',
      'if score >= 90 false -> 4',
      'elif score >= 75 true -> 5',
      'if score >= 90 false -> 4',
      'elif score >= 75 false -> 7',
    ]);
  });

  test('the side currently running is named, including else and the elif chain', () => {
    const sides = (line: number, from = 0) =>
      activeBranches(g, stepOn(g, line, from)).map((b) => `${b.kind}@${b.line}:${b.side}`);
    assert.deepEqual(sides(3), ['if@2:then']);
    assert.deepEqual(sides(5), ['if@2:else', 'elif@4:then']);
    assert.deepEqual(sides(7), ['if@2:else', 'elif@4:else']);
  });

  test('an else that exists in the code but never ran is never reported', () => {
    // binary-search finds 44 on its second check, so `high = mid - 1` (line 15)
    // never executes. The structure knows where that else is; the trace knows
    // it never ran. Only the trace decides what is shown.
    const b = sample('binary-search');
    const branch = b.structure.branches.find((x) => x.line === 12)!;
    assert.deepEqual([branch.orelseStart, branch.orelseKind], [15, 'else']);
    assert.equal(stepOn(b, 15), -1, 'line 15 never runs');
    b.steps.forEach((_, i) => {
      assert.ok(!activeBranches(b, i).some((x) => x.line === 12 && x.side === 'else'), `step ${i}`);
    });
  });

  test('a decision is found even when the condition calls a function', () => {
    const c = fixture('condition-call');
    const seen = allDecisions(c).map((d) => `${d.code} ${d.result} -> ${'line' in d.next ? d.next.line : 'other'}`);
    assert.deepEqual(seen, ['is_even(n) false -> 7', 'is_even(n) true -> 6']);
  });

  test('the condition about to be checked is shown without its result', () => {
    const i = stepOn(g, 2);
    assert.deepEqual(pendingCheck(g, i), { line: 2, kind: 'if', code: 'score >= 90' });
    assert.ok(!decisionsUpTo(g, i).some((d) => d.checkedAt === i), 'its outcome is not revealed yet');
  });

  test('no future decision is ever shown, on any trace', () => {
    for (const [name, trace] of every) {
      trace.steps.forEach((_, i) => {
        assert.ok(decisionsUpTo(trace, i).every((d) => d.index <= i), `${name} step ${i}`);
      });
    }
  });

  test('every decision agrees with the body range it was checked against', () => {
    for (const [name, trace] of every) {
      for (const d of allDecisions(trace)) {
        const next = trace.steps[d.index];
        assert.equal(topFrame(next).id, d.frameId, `${name} ${d.index}`);
        const branch = trace.structure.branches.find((b) => b.line === d.line);
        const loop = trace.structure.loops.find((l) => l.line === d.line && l.kind === 'for');
        const [start, end] = branch ? [branch.bodyStart, branch.bodyEnd] : [loop!.bodyStart, loop!.endLine];
        const inside = next.event === 'line' && next.line >= start && next.line <= end;
        assert.equal(d.result, inside, `${name} decision at step ${d.index}`);
      }
    }
  });

  test('a branch is reported active only when a recorded decision led there', () => {
    for (const [name, trace] of every) {
      trace.steps.forEach((_, i) => {
        for (const b of activeBranches(trace, i)) {
          assert.ok(b.decision, `${name} ${i}`);
          assert.equal(b.decision!.result, b.side === 'then', `${name} ${i}`);
          assert.ok(b.decision!.index <= i);
        }
      });
    }
  });

  test('older traces without else ranges still work, and never claim an else side', () => {
    const b = sample('binary-search');
    const legacy: Trace = {
      ...b,
      structure: {
        ...b.structure,
        branches: b.structure.branches.map(({ orelseStart, orelseEnd, orelseKind, ...rest }) => rest),
      },
    };
    legacy.steps.forEach((_, i) => {
      assert.ok(activeBranches(legacy, i).every((x) => x.side === 'then'));
    });
  });
});

describe('loops', () => {
  test('while: each check of the condition is a decision, and the last one exits', () => {
    const c = sample('countdown');
    const checks = allDecisions(c).filter((d) => d.kind === 'while').map((d) => d.result);
    assert.deepEqual(checks, [true, true, true, true, true, false]);
  });

  test('for: each pass is a decision, the last one finds no items left', () => {
    const g = fixture('grades');
    const passes = allDecisions(g).filter((d) => d.kind === 'for').map((d) => d.result);
    assert.deepEqual(passes, [true, true, true, false]);
  });

  test('the loop panel counts the pass that is running now', () => {
    const g = fixture('grades');
    const i = stepOn(g, 12, stepOn(g, 12) + 1); // second time on line 12
    const state = activeLoops(g, i).find((l) => l.loop.line === 11)!;
    assert.equal(state.passes, 2);
    assert.deepEqual(state.values, ['95', '80']);
  });

  test('a truncated loop is never shown as finished', () => {
    const t = fixture('stopped-early');
    const forChecks = allDecisions(t).filter((d) => d.kind === 'for');
    assert.ok(forChecks.length > 0);
    assert.ok(forChecks.every((d) => d.result), 'no "no items left" decision was recorded');
  });
});

// ----------------------------------------------------------------- arrays

describe('arrays', () => {
  const t = fixture('growing-list');
  const at = (i: number) => arrayViews(t, i)[0];

  test('an empty list is shown as empty, with no cells', () => {
    assert.deepEqual(at(1).cells, []);
    assert.equal(at(1).previousLength, null, 'it did not exist before this step');
  });

  test('growth and shrinking are reported with the real lengths', () => {
    assert.deepEqual([at(2).cells, at(2).previousLength, at(2).changed], [['3'], 0, [0]]);
    assert.deepEqual([at(3).cells, at(3).previousLength], [['3', '4'], 1]);
    assert.deepEqual([at(4).cells, at(4).changed], [['1', '3', '4'], [0, 1, 2]], 'insert(0) shifts every item');
    assert.deepEqual([at(5).cells, at(5).previousLength], [['1', '3'], 3], 'pop removed the last item');
    assert.deepEqual([at(6).cells, at(6).previousLength], [[], 2], 'clear empties it');
  });

  test('cells always equal the heap at that step', () => {
    for (const [name, trace] of every) {
      trace.steps.forEach((step, i) => {
        for (const view of arrayViews(trace, i)) {
          const obj = step.heap[String(view.objectId)];
          assert.ok(obj && obj.type !== 'dict');
          assert.equal(view.cells.length, obj.items.length, `${name} ${i}`);
        }
      });
    }
  });
});
