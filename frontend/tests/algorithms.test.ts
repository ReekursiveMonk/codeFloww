/**
 * Phase 5: selection, insertion and merge sort, linear and binary search.
 * Every view is checked against the raw recorded trace, never against
 * expectations about how the algorithm "should" behave.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Trace } from '../../shared/trace';
import { allDecisions } from '../src/core/controlFlow';
import { sortHistory, sortView } from '../src/core/sorting';
import { assertTrace } from '../src/core/validate';
import { findSample } from '../src/data/catalog';

const samples = new URL('../src/data/traces/', import.meta.url);
const fixtures = new URL('./fixtures/', import.meta.url);
const read = (dir: URL, id: string): Trace => assertTrace(JSON.parse(readFileSync(new URL(`${id}.json`, dir), 'utf8')));
const sample = (id: string) => read(samples, id);
const fixture = (id: string) => read(fixtures, id);

const ALGORITHMS = ['selection-sort', 'insertion-sort', 'merge-sort', 'linear-search', 'binary-search'] as const;
const hints = (id: string) => findSample(id).hints ?? {};
/** Every recorded trace of each algorithm: the sample plus its edge-case fixtures. */
const runs: [string, string, Trace][] = ALGORITHMS.flatMap((id) => {
  const prefix = id.split('-')[0];
  return [
    [id, id, sample(id)] as [string, string, Trace],
    ...readdirSync(fixtures).filter((f) => f.startsWith(`${prefix}-`))
      .map((f) => [id, f, fixture(f.replace('.json', ''))] as [string, string, Trace]),
  ];
});
const LIST = 1;

const items = (trace: Trace, i: number, id = LIST) => {
  const o = trace.steps[i]?.heap[String(id)];
  return o && o.type !== 'dict' ? o.items.map((v) => (v.k === 'prim' ? v.v : '?')) : null;
};
const local = (trace: Trace, i: number, name: string) => {
  const v = trace.steps[i].frames.at(-1)!.locals.find((x) => x.name === name)?.value;
  return v?.k === 'prim' ? v.v : undefined;
};
const views = (algorithm: string, trace: Trace) =>
  trace.steps.map((_, i) => sortView(trace, i, LIST, hints(algorithm)));

// ---------------------------------------------------------------- every algorithm

test('every comparison shows the values in that snapshot and the result Python recorded', () => {
  for (const [, name, trace] of runs) {
    const history = sortHistory(trace, LIST);
    if (!history) continue;
    const decisions = allDecisions(trace);
    for (const c of history.comparisons) {
      const d = decisions.find((x) => x.checkedAt === c.checkedAt)!;
      assert.equal(c.result, d.result, name);
      assert.equal(c.index, d.index, name);
      assert.deepEqual(c.values, c.positions.map((p) => items(trace, c.checkedAt)![p]), name);
    }
  }
});

test('every swap, shift and write is exactly what changed in the heap', () => {
  for (const [, name, trace] of runs) {
    for (const m of sortHistory(trace, LIST)?.moves ?? []) {
      const before = items(trace, m.index - 1)!;
      const after = items(trace, m.index)!;
      const changed = after.map((_, k) => k).filter((k) => after[k] !== before[k]);
      if (m.kind === 'swap') {
        assert.deepEqual(changed, [...m.positions].sort((a, b) => a - b), name);
        assert.equal(after[m.positions[0]], before[m.positions[1]], name);
      } else if (m.kind === 'shift') {
        assert.deepEqual(changed, [m.to], name);
        assert.equal(Math.abs(m.from - m.to), 1, name);
        assert.equal(after[m.to], before[m.from], name);
      } else {
        assert.deepEqual(changed, m.positions, name);
        assert.deepEqual(m.before, m.positions.map((p) => before[p]), name);
        assert.deepEqual(m.after, m.positions.map((p) => after[p]), name);
      }
    }
  }
});

test('nothing is shown ahead of playback: counts only include results already revealed', () => {
  for (const [algorithm, name, trace] of runs) {
    const history = sortHistory(trace, LIST);
    views(algorithm, trace).forEach((v, i) => {
      if (!v || !history) return;
      assert.equal(v.comparisons, history.comparisons.filter((c) => c.index <= i).length, `${name} ${i}`);
      const moves = history.moves.filter((m) => m.index <= i);
      assert.equal(v.swaps + v.shifts + v.writes, moves.length, `${name} ${i}`);
      if (v.search?.found) {
        const hit = history.comparisons.find((c) => c.equality && c.result)!;
        assert.ok(hit.index <= i, `${name} ${i} found before Python said so`);
      }
    });
  }
});

test('a sorted mark is permanent: the position never changes or is compared again', () => {
  for (const [algorithm, name, trace] of runs.filter(([a]) => a.endsWith('sort'))) {
    const all = views(algorithm, trace);
    all.forEach((v, i) => {
      for (const at of v?.sorted ?? []) {
        for (let later = i; later < trace.steps.length; later++) {
          assert.equal(items(trace, later)?.[at], items(trace, i)![at], `${name} ${i}->${later}`);
          assert.ok(!all[later]?.comparing?.positions.includes(at), `${name} position ${at} compared at ${later}`);
        }
      }
    });
  }
});

test('edge cases: empty lists, duplicates, sorted input and errors', () => {
  for (const id of ['selection-empty', 'insertion-empty', 'merge-empty']) {
    const trace = fixture(id);
    // Nothing was ever compared, so there is no sorting view to show and nothing is invented.
    trace.steps.forEach((_, i) => assert.equal(sortView(trace, i, LIST, hints(id.replace('-empty', '-sort'))), null, id));
    assert.deepEqual(items(trace, trace.steps.length - 1), []);
  }
  for (const [id, algorithm] of [['selection-dupes', 'selection-sort'], ['insertion-dupes', 'insertion-sort'], ['merge-dupes', 'merge-sort']]) {
    const trace = fixture(id);
    const end = sortView(trace, trace.steps.length - 1, LIST, hints(algorithm))!;
    const final = items(trace, trace.steps.length - 1)!;
    assert.deepEqual(final, [...final].sort((a, b) => Number(a) - Number(b)), id);
    assert.deepEqual(end.sorted, final.map((_, k) => k), id);
  }
  // Already sorted: the recording shows no value ever changed, and nothing claims otherwise.
  for (const [id, algorithm] of [['selection-sorted', 'selection-sort'], ['insertion-sorted', 'insertion-sort'], ['merge-sorted', 'merge-sort']]) {
    const trace = fixture(id);
    const end = sortView(trace, trace.steps.length - 1, LIST, hints(algorithm))!;
    assert.equal(end.swaps + end.shifts + end.writes, 0, id);
    assert.ok(end.comparisons > 0, id);
    assert.deepEqual(end.sorted, [0, 1, 2, 3], id);
  }
  for (const [id, algorithm] of [['selection-error', 'selection-sort'], ['insertion-error', 'insertion-sort'], ['merge-error', 'merge-sort']]) {
    const trace = fixture(id);
    assert.equal(trace.status, 'error');
    trace.steps.forEach((_, i) => {
      const v = sortView(trace, i, LIST, hints(algorithm));
      if (!v) return;
      assert.deepEqual(v.sorted, [], `${id} ${i}`);
      assert.match(v.sortedNote ?? '', /stopped with an error/);
    });
    // The comparison that raised is shown as running, but has no invented result.
    const raised = trace.steps.findIndex((s) => s.event === 'exception');
    assert.ok(!sortHistory(trace, LIST)!.comparisons.some((c) => c.checkedAt === raised - 1), id);
  }
});

// ---------------------------------------------------------------- selection sort

test('selection sort: the selected cell is the real `smallest`, and moves only after a True comparison', () => {
  const trace = sample('selection-sort');
  const history = sortHistory(trace, LIST)!;
  views('selection-sort', trace).forEach((v, i) => {
    if (!v?.selected) return;
    assert.equal(String(v.selected.position), local(trace, i, 'smallest'));
    assert.equal(v.selected.value, items(trace, i)![v.selected.position]);
    // "Moved" is exactly the variable changing between two snapshots.
    const before = local(trace, i - 1, 'smallest');
    assert.equal(v.selected.moved, before !== undefined && before !== local(trace, i, 'smallest'), `step ${i}`);
  });
  // A True comparison is followed by `smallest` moving to the position it compared.
  const all = views('selection-sort', trace);
  for (const c of history.comparisons.filter((x) => x.result)) {
    const next = all.findIndex((v, i) => i > c.index && v?.selected?.moved);
    assert.equal(all[next]!.selected!.position, c.positions[0], `comparison at ${c.checkedAt}`);
  }
  assert.equal(history.swaps.length, 3);
  // The sorted part grows from the front, one pass at a time.
  const firsts: number[] = [];
  let previous: number[] = [];
  views('selection-sort', trace).forEach((v) => {
    const now = v?.sorted ?? [];
    now.filter((p) => !previous.includes(p)).forEach((p) => firsts.push(p));
    previous = now;
  });
  assert.deepEqual(firsts.slice(0, 3), [0, 1, 2]);
  assert.deepEqual(items(trace, trace.steps.length - 1), ['10', '13', '14', '29', '37']);
});

// ---------------------------------------------------------------- insertion sort

test('insertion sort: the held value is the real `current`, and shifts move one place right', () => {
  const trace = sample('insertion-sort');
  const history = sortHistory(trace, LIST)!;
  views('insertion-sort', trace).forEach((v, i) => {
    if (v?.holding) assert.equal(v.holding.value, local(trace, i, 'current'), `step ${i}`);
    if (v?.shifted) assert.equal(v.shifted.to, v.shifted.from + 1, `step ${i}`);
  });
  const shifts = history.moves.filter((m) => m.kind === 'shift');
  const writes = history.moves.filter((m) => m.kind === 'write');
  assert.equal(shifts.length, 5);
  // Each write puts the held value into the hole the shifts left.
  for (const w of writes) {
    assert.equal(w.kind === 'write' && w.after[0], local(trace, w.index - 1, 'current'));
  }
  assert.deepEqual(items(trace, trace.steps.length - 1), ['1', '2', '5', '6', '9']);
  // Comparisons read one position against the held value.
  assert.ok(history.comparisons.every((c) => c.positions.length === 1));
});

// ---------------------------------------------------------------- merge sort

test('merge sort: each call works on its own low..high, and compares and writes only inside it', () => {
  const trace = sample('merge-sort');
  const history = sortHistory(trace, LIST)!;
  const range = (i: number) => {
    const low = local(trace, i, 'low');
    const high = local(trace, i, 'high');
    return low === undefined || high === undefined ? null : { low: Number(low), high: Number(high) };
  };
  views('merge-sort', trace).forEach((v, i) => {
    if (!v) return;
    assert.deepEqual(v.range, range(i), `step ${i}`);
  });
  for (const c of history.comparisons) {
    const r = range(c.checkedAt)!;
    assert.ok(c.positions.every((p) => p >= r.low && p <= r.high), `comparison at ${c.checkedAt}`);
  }
  for (const m of history.moves) {
    const r = range(m.index - 1)!;
    assert.ok(m.kind === 'write' && m.positions.every((p) => p >= r.low && p <= r.high), `write at ${m.index}`);
  }
  // Every take is a value that really arrived at the end of `merged`.
  assert.ok(history.takes.length > 0);
  for (const t of history.takes) {
    const merged = trace.steps[t.index].frames.at(-1)!.locals.find((v) => v.name === 'merged')!.value;
    assert.equal(merged.k, 'ref');
    const list = merged.k === 'ref' ? items(trace, t.index, merged.id)! : [];
    assert.equal(list.at(-1), t.value);
    assert.equal(items(trace, t.index - 1)![t.position], t.value);
  }
  assert.deepEqual(items(trace, trace.steps.length - 1), ['3', '9', '27', '38', '43', '82']);
  // The buffers are never treated as the list being sorted.
  const buffers = new Set(trace.steps.flatMap((s) => Object.keys(s.heap)).map(Number).filter((id) => id !== LIST));
  for (const id of buffers) assert.equal(sortHistory(trace, id), null);
});

// ---------------------------------------------------------------- searches

const searchRuns = runs.filter(([a]) => a.endsWith('search'));

test('searches: the target is the real variable, and found means `==` came out True at that position', () => {
  for (const [algorithm, name, trace] of searchRuns) {
    views(algorithm, trace).forEach((v, i) => {
      if (!v?.search) return;
      const target = trace.steps[i].frames[0].locals.find((x) => x.name === 'target');
      assert.equal(v.search.target?.value ?? null, target && target.value.k === 'prim' ? target.value.v : null, `${name} ${i}`);
      if (v.search.found) {
        assert.equal(v.search.found.value, items(trace, i)![v.search.found.position], name);
        assert.equal(v.search.found.value, v.search.target!.value.replace(/^'|'$/g, ''), name);
      }
      assert.ok(!(v.search.found && v.search.ended), name);
    });
  }
});

test('linear search: checks positions in order and stops at the first match', () => {
  const found = sample('linear-search');
  const end = sortView(found, found.steps.length - 1, LIST, hints('linear-search'))!;
  assert.deepEqual(end.search!.found, { position: 3, value: '9' });
  assert.deepEqual(end.search!.checked, [0, 1, 2, 3]);

  const dupes = fixture('linear-dupes');
  assert.deepEqual(sortView(dupes, dupes.steps.length - 1, LIST, hints('linear-search'))!.search!.found, { position: 1, value: '5' });

  const missing = fixture('linear-missing');
  const views_ = views('linear-search', missing);
  const last = views_.at(-1)!;
  assert.equal(last.search!.found, null);
  assert.equal(last.search!.ended, true);
  assert.deepEqual(last.search!.checked, [0, 1, 2]);
  // "Ended" appears only once the final check's result is visible.
  const finalCheck = sortHistory(missing, LIST)!.comparisons.at(-1)!.index;
  views_.forEach((v, i) => assert.equal(v?.search?.ended ?? false, i >= finalCheck, `step ${i}`));

  const empty = fixture('linear-empty');
  const e = sortView(empty, empty.steps.length - 1, LIST, hints('linear-search'))!;
  assert.equal(e.comparisons, 0);
  assert.equal(e.search!.ended, true);

  const error = fixture('linear-error');
  const x = sortView(error, error.steps.length - 1, LIST, hints('linear-search'))!;
  assert.equal(x.search!.found, null);
  assert.equal(x.search!.ended, false);
  assert.match(x.search!.note ?? '', /error/);
});

test('binary search: every check is inside low..high, and the range only shrinks', () => {
  for (const name of ['binary-search', 'binary-missing', 'binary-dupes']) {
    const trace = name === 'binary-search' ? sample(name) : fixture(name);
    let width = Infinity;
    views('binary-search', trace).forEach((v, i) => {
      if (!v?.range) return;
      const w = v.range.high - v.range.low;
      assert.ok(w <= width, `${name} ${i}: range grew`);
      width = w;
      if (v.comparing) assert.ok(v.comparing.positions.every((p) => p >= v.range!.low && p <= v.range!.high), `${name} ${i}`);
    });
  }
  const found = sample('binary-search');
  assert.deepEqual(sortView(found, found.steps.length - 1, LIST, hints('binary-search'))!.search!.found, { position: 6, value: '44' });
  const missing = fixture('binary-missing');
  const end = sortView(missing, missing.steps.length - 1, LIST, hints('binary-search'))!;
  assert.equal(end.search!.ended, true);
  assert.ok(end.range!.low > end.range!.high, 'the range closed');
  const empty = fixture('binary-empty');
  assert.equal(sortView(empty, empty.steps.length - 1, LIST, hints('binary-search'))!.search!.ended, true);
  const error = fixture('binary-error');
  assert.match(sortView(error, error.steps.length - 1, LIST, hints('binary-search'))!.search!.note ?? '', /error/);
});

test('searches never mark anything as sorted', () => {
  for (const [algorithm, name, trace] of searchRuns) {
    views(algorithm, trace).forEach((v, i) => {
      if (!v) return;
      assert.deepEqual(v.sorted, [], `${name} ${i}`);
      assert.equal(v.sortedNote, null);
    });
  }
});
