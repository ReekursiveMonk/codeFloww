/** Phase 5: the bubble sort view, checked against recorded Python traces only. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Trace } from '../../shared/trace';
import { arrayViews } from '../src/core/arrays';
import { allDecisions } from '../src/core/controlFlow';
import { sortHistory, sortView } from '../src/core/sorting';
import { assertTrace } from '../src/core/validate';

const samples = new URL('../src/data/traces/', import.meta.url);
const fixtures = new URL('./fixtures/', import.meta.url);
const read = (dir: URL, id: string): Trace => assertTrace(JSON.parse(readFileSync(new URL(`${id}.json`, dir), 'utf8')));
const bubble = read(samples, 'bubble-sort');
const bubbleFixtures = readdirSync(fixtures).filter((f) => f.startsWith('bubble-')).map((f) => read(fixtures, f.replace('.json', '')));

/** The list's values straight from a snapshot's heap. */
const items = (trace: Trace, i: number, id: number) => {
  const o = trace.steps[i].heap[String(id)];
  return o && o.type !== 'dict' ? o.items.map((v) => (v.k === 'prim' ? v.v : '?')) : [];
};
const local = (trace: Trace, i: number, name: string) => {
  const v = trace.steps[i].frames.at(-1)!.locals.find((x) => x.name === name)?.value;
  return v?.k === 'prim' ? Number(v.v) : NaN;
};
const LIST = 1;
const COMPARE_LINE = 6;

test('each comparison reads positions i and i + 1, with the values in that snapshot and the recorded result', () => {
  const { comparisons } = sortHistory(bubble, LIST)!;
  const recorded = allDecisions(bubble).filter((d) => d.line === COMPARE_LINE);
  assert.equal(comparisons.length, 10);
  assert.deepEqual(comparisons.map((c) => [c.checkedAt, c.index, c.result]), recorded.map((d) => [d.checkedAt, d.index, d.result]));
  for (const c of comparisons) {
    const i = local(bubble, c.checkedAt, 'i');
    const values = items(bubble, c.checkedAt, LIST);
    assert.deepEqual(c.positions, [i, i + 1]);
    assert.deepEqual(c.values, [values[i], values[i + 1]]);
    // What Python decided agrees with the values it compared.
    assert.equal(c.result, Number(values[i]) > Number(values[i + 1]));
  }
});

test('the compared pair is highlighted exactly while the condition is about to run, and matches the list view', () => {
  bubble.steps.forEach((step, i) => {
    const view = sortView(bubble, i, LIST);
    if (!view) return;
    if (step.event === 'line' && step.line === COMPARE_LINE) {
      assert.ok(view.comparing, `step ${i}`);
      const referenced = arrayViews(bubble, i).find((a) => a.objectId === LIST)!.referenced;
      assert.deepEqual([...view.comparing.positions].sort(), [...referenced].sort(), `step ${i}`);
    } else {
      assert.equal(view.comparing, null, `step ${i}`);
    }
  });
});

test('a result is shown only from the step where Python revealed it', () => {
  const { comparisons } = sortHistory(bubble, LIST)!;
  bubble.steps.forEach((_, i) => {
    const view = sortView(bubble, i, LIST);
    if (!view) return;
    assert.equal(view.comparisons, comparisons.filter((c) => c.index <= i).length);
    assert.equal(view.justCompared?.index ?? null, comparisons.find((c) => c.index === i)?.index ?? null);
  });
});

test('every swap is a real exchange in the heap, after a true comparison of the same two positions', () => {
  const { comparisons, swaps } = sortHistory(bubble, LIST)!;
  assert.equal(swaps.length, 5);
  for (const s of swaps) {
    const [a, b] = s.positions;
    const before = items(bubble, s.index - 1, LIST);
    const after = items(bubble, s.index, LIST);
    assert.equal(after[a], before[b]);
    assert.equal(after[b], before[a]);
    assert.deepEqual(after.filter((_, k) => k !== a && k !== b), before.filter((_, k) => k !== a && k !== b));
    const decided = comparisons.filter((c) => c.index < s.index).at(-1)!;
    assert.equal(decided.result, true);
    assert.deepEqual(decided.positions, s.positions);
    assert.deepEqual(sortView(bubble, s.index, LIST)!.swapped!.positions, s.positions);
  }
  assert.equal(bubble.steps.filter((_, i) => sortView(bubble, i, LIST)?.swapped).length, 5);
});

test('a position marked sorted is never compared or changed again in the recording', () => {
  for (const trace of [bubble, ...bubbleFixtures]) {
    trace.steps.forEach((_, i) => {
      const view = sortView(trace, i, LIST);
      if (!view) return;
      for (const at of view.sorted) {
        for (let later = i; later < trace.steps.length; later++) {
          assert.equal(items(trace, later, LIST)[at], items(trace, i, LIST)[at]);
          const v = sortView(trace, later, LIST)!;
          assert.ok(!v.comparing?.positions.includes(at), `position ${at} compared again at ${later}`);
        }
      }
    });
  }
});

test('the sorted region grows from the end, one pass at a time, and covers the list when the program ends', () => {
  let previous: number[] = [];
  const firsts: number[] = [];
  bubble.steps.forEach((_, i) => {
    const sorted = sortView(bubble, i, LIST)?.sorted ?? [];
    assert.ok(previous.every((p) => sorted.includes(p)), `step ${i} un-sorted a position`);
    sorted.filter((p) => !previous.includes(p)).forEach((p) => firsts.push(p));
    previous = sorted;
  });
  assert.deepEqual(firsts.slice(0, 3), [4, 3, 2]);
  assert.deepEqual(sortView(bubble, bubble.steps.length - 1, LIST)!.sorted, [0, 1, 2, 3, 4]);
  assert.deepEqual(items(bubble, bubble.steps.length - 1, LIST), ['1', '2', '5', '6', '9']);
});

test('nothing is marked sorted when the trace cannot support it', () => {
  const byName = (n: string) => read(fixtures, n);
  const cases: [string, RegExp][] = [
    ['bubble-one-pass', /did not end up in order/],
    ['bubble-error', /stopped with an error/],
    ['bubble-stopped', /stopped early/],
  ];
  for (const [name, note] of cases) {
    const trace = byName(name);
    trace.steps.forEach((_, i) => {
      const view = sortView(trace, i, LIST);
      if (!view) return;
      assert.deepEqual(view.sorted, [], `${name} ${i}`);
      assert.match(view.sortedNote ?? '', note);
    });
  }
  // The error happened while comparing: the pair is shown as being compared,
  // but no result is invented for a condition that never finished.
  const error = byName('bubble-error');
  assert.ok(error.steps.some((_, i) => sortView(error, i, LIST)?.comparing));
  assert.equal(sortHistory(error, LIST)!.comparisons.length, 0);
});

test('order comes from how the list actually ended, and a sorted input needs no swaps', () => {
  const down = read(fixtures, 'bubble-descending');
  assert.equal(sortView(down, down.steps.length - 1, LIST)!.order, 'descending');
  assert.deepEqual(items(down, down.steps.length - 1, LIST), ['8', '8', '3', '1']);
  const already = read(fixtures, 'bubble-sorted-input');
  const end = sortView(already, already.steps.length - 1, LIST)!;
  assert.equal(end.swaps, 0);
  assert.equal(end.comparisons, 3);
});

test('lists that no condition compares get no sorting view', () => {
  // Searches compare one position at a time and get a view since the search
  // algorithms were added; these programs never compare a list position at all.
  for (const id of ['sum-list', 'find-largest', 'countdown', 'shared-list']) {
    const trace = read(samples, id);
    trace.steps.forEach((step, i) => {
      for (const key of Object.keys(step.heap)) assert.equal(sortView(trace, i, Number(key)), null, `${id} ${i}`);
    });
  }
});
