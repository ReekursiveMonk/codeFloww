import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import type { Trace } from '../../shared/trace';
import { detectVisualizers, GENERAL_VIEWS, VISUALIZERS } from '../src/core/visualizers/registry';
import { detectBinarySearch, detectSorting } from '../src/core/visualizers/behaviour';
import { assertTrace as validateTrace } from '../src/core/validate';

const load = (path: string): Trace => validateTrace(JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')));
const ids = (trace: Trace) => detectVisualizers(trace).map((d) => d.id).sort();

// Programs written for these tests, recorded by the real recorders. Each must
// be recognised as exactly what it is, and nothing else.
const EXPECTED: Record<string, string[]> = {
  'fixtures/plugins/bfs.json': ['graph'],
  'fixtures/plugins/dfs.json': ['graph'],
  'fixtures/plugins/dijkstra.json': ['graph'],
  'fixtures/plugins/bst.json': ['binary-tree'],
  'fixtures/plugins/linked.json': ['linked-list'],
  'fixtures/plugins/knapsack.json': ['table'],
  'fixtures/plugins/coins.json': ['table'],
  'fixtures/plugins/hanoi.json': ['hanoi'],
  'fixtures/plugins/my_sort.json': ['sorting'],
  'fixtures/plugins/my_search.json': ['sorting'],
  'fixtures/lang/cpp-hanoi.json': ['hanoi'],
  'fixtures/lang/cpp-insertion.json': ['sorting'],
  'fixtures/lang/c-selection.json': ['sorting'],
  'fixtures/lang/c-bst.json': ['binary-tree'],
  'fixtures/lang/java-binary-search.json': ['sorting'],
  'fixtures/lang/js-bubble.json': ['sorting'],
  'fixtures/lang/js-fib.json': ['fibonacci'],
};

// Programs that look a little like an algorithm but are not one.
const NEGATIVE = [
  'fixtures/plugins/neg_groups.json',      // a dict of lists nobody walks
  'fixtures/plugins/neg_shuffle.json',     // a list changed twice, not sorted
  'fixtures/plugins/neg_counter.json',     // low/high/middle that are not a binary search
  'fixtures/plugins/neg_matrix_read.json', // a 2D list only read
  'fixtures/plugins/neg_one_node.json',    // one node, never linked
  'fixtures/lang/js-error.json',
];

test('each algorithm is recognised from its behaviour, in every language', () => {
  for (const [path, expected] of Object.entries(EXPECTED)) {
    assert.deepEqual(ids(load(path)), expected, path);
  }
});

test('look-alikes are not recognised as algorithms', () => {
  const general = GENERAL_VIEWS.map((v) => v.id);
  for (const path of NEGATIVE) {
    // One of them keeps a running total. That is no algorithm, and is shown as the numbers it is.
    const expected = path.includes('neg_counter') ? ['numbers'] : [];
    assert.deepEqual(ids(load(path)), expected, path);
    assert.ok(ids(load(path)).every((id) => general.includes(id)), path);
  }
});

test('the bundled examples keep their views, and gain none by accident', () => {
  const dir = new URL('../src/data/traces/', import.meta.url);
  const allowed: Record<string, string[]> = {
    'fibonacci.json': ['fibonacci'], 'fibonacci-loop.json': ['fibonacci'],
    'bubble-sort.json': ['sorting'], 'selection-sort.json': ['sorting'], 'insertion-sort.json': ['sorting'],
    'merge-sort.json': ['sorting'], 'binary-search.json': ['sorting'],
  };
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const trace = validateTrace(JSON.parse(readFileSync(new URL(file, dir), 'utf8')));
    assert.deepEqual(ids(trace), allowed[file] ?? [], file);
  }
});

test('a view never shows a step that has not happened yet', () => {
  for (const path of Object.keys(EXPECTED)) {
    const trace = load(path);
    for (const visualizer of VISUALIZERS) {
      const evidence = visualizer.detect(trace, {});
      if (evidence === null) continue;
      for (let i = 0; i < trace.steps.length; i++) {
        // The same view from a recording that stops at this step.
        const cut: Trace = { ...trace, steps: trace.steps.slice(0, i + 1) };
        const full = visualizer.view(trace, i, evidence);
        const past = visualizer.view(cut, i, evidence);
        if (typeof full === 'function') continue; // sorting views are per list; covered by sorting tests
        assert.deepEqual(full, past, `${path} ${visualizer.id} step ${i}`);
      }
    }
  }
});

test('stepping backwards gives exactly the earlier pictures', () => {
  for (const path of Object.keys(EXPECTED)) {
    const trace = load(path);
    for (const d of detectVisualizers(trace)) {
      const forward = trace.steps.map((_, i) => JSON.stringify(typeof d.viewAt(i) === 'function' ? null : d.viewAt(i)));
      for (let i = trace.steps.length - 1; i >= 0; i--) {
        assert.equal(JSON.stringify(typeof d.viewAt(i) === 'function' ? null : d.viewAt(i)), forward[i]);
      }
    }
  }
});

test('graph view: visit order and distances are the recorded ones', () => {
  const trace = load('fixtures/plugins/bfs.json');
  const graph = detectVisualizers(trace).find((d) => d.id === 'graph')!;
  const end = graph.viewAt(trace.steps.length - 1) as { order: string[]; nodes: { key: string; visited: boolean }[] };
  assert.deepEqual(end.order, ["'A'", "'B'", "'C'", "'D'", "'E'"]);
  assert.ok(end.nodes.every((n) => n.visited));
  const first = graph.viewAt(0) as { nodes: unknown[] };
  assert.equal(first.nodes.length, 0, 'the graph is not drawn before the program creates it');

  const dj = load('fixtures/plugins/dijkstra.json');
  const view = detectVisualizers(dj).find((d) => d.id === 'graph')!.viewAt(dj.steps.length - 1) as { nodes: { key: string; label: string }[]; directed: boolean };
  assert.deepEqual(view.nodes.map((n) => [n.key, n.label]), [["'a'", '0'], ["'b'", '3'], ["'c'", '1'], ["'d'", '4']]);
  assert.equal(view.directed, true);
});

test('tree and list views follow the links at each step', () => {
  const bst = load('fixtures/plugins/bst.json');
  const tree = detectVisualizers(bst).find((d) => d.id === 'binary-tree')!.viewAt(bst.steps.length - 1) as { nodes: { value: string; x: number; y: number }[] };
  assert.deepEqual(tree.nodes.map((n) => n.value), ['1', '3', '4', '5', '8'], 'in-order across the page');
  assert.equal(tree.nodes.find((n) => n.value === '5')!.y, 0);
  assert.equal(tree.nodes.find((n) => n.value === '4')!.y, 2);

  const ll = load('fixtures/plugins/linked.json');
  const list = detectVisualizers(ll).find((d) => d.id === 'linked-list')!;
  const end = list.viewAt(ll.steps.length - 1) as { nodes: { value: string }[] };
  assert.deepEqual(end.nodes.map((n) => n.value), ['3', '2', '1'], 'reversed');
});

test('hanoi moves are legal and complete, in Python and C++', () => {
  for (const [path, disks] of [['fixtures/plugins/hanoi.json', 3], ['fixtures/lang/cpp-hanoi.json', 2]] as const) {
    const trace = load(path);
    const h = detectVisualizers(trace).find((d) => d.id === 'hanoi')!;
    const end = h.viewAt(trace.steps.length - 1) as { pegs: { disks: number[] }[]; moves: number; totalMoves: number };
    assert.equal(end.moves, 2 ** disks - 1);
    assert.equal(end.totalMoves, 2 ** disks - 1);
    assert.deepEqual(end.pegs[2].disks, Array.from({ length: disks }, (_, i) => disks - i));
    let previous = 0;
    for (let i = 0; i < trace.steps.length; i++) {
      const v = h.viewAt(i) as { pegs: { disks: number[] }[]; moves: number };
      for (const peg of v.pegs) for (let k = 1; k < peg.disks.length; k++) assert.ok(peg.disks[k] < peg.disks[k - 1], 'never a larger disk on a smaller one');
      assert.ok(v.moves >= previous);
      previous = v.moves;
    }
  }
});

test('table view marks exactly the cells written', () => {
  const trace = load('fixtures/plugins/coins.json');
  const t = detectVisualizers(trace).find((d) => d.id === 'table')!;
  let writes = 0;
  for (let i = 0; i < trace.steps.length; i++) writes += (t.viewAt(i) as { written: unknown[] }).written.length;
  const end = t.viewAt(trace.steps.length - 1) as { rows: string[][] };
  assert.deepEqual(end.rows[0], ['0', '1', '2', '1', '1', '2', '2']);
  assert.ok(writes >= 6);
});

test('behaviour detectors explain what they found', () => {
  const search = detectBinarySearch(load('fixtures/plugins/my_search.json'))!;
  assert.deepEqual(search.pointers, ['lo', 'middle', 'hi']);
  assert.deepEqual(search.search, { target: 'wanted', list: 'values' });
  assert.ok(detectSorting(load('fixtures/plugins/my_sort.json')));
  assert.equal(detectSorting(load('fixtures/plugins/neg_shuffle.json')), null);
});
