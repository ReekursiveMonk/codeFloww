/** Stage 6.2: the Fibonacci view is derived from recorded runs only, step by step. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Trace } from '../../shared/trace';
import { assertTrace } from '../src/core/validate';
import { fibonacciVisualizer, type FibFound, type FibView } from '../src/core/visualizers/fibonacci';
import { detectVisualizers, VISUALIZERS } from '../src/core/visualizers/registry';
import { SAMPLES } from '../src/data/catalog';

const samples = new URL('../src/data/traces/', import.meta.url);
const fixtures = new URL('./fixtures/', import.meta.url);
const read = (dir: URL, id: string): Trace => assertTrace(JSON.parse(readFileSync(new URL(`${id}.json`, dir), 'utf8')));
const all: [string, Trace][] = [
  ...readdirSync(samples).map((f) => [f, read(samples, f.replace('.json', ''))] as [string, Trace]),
  ...readdirSync(fixtures).filter((f) => f.endsWith('.json')).map((f) => [f, read(fixtures, f.replace('.json', ''))] as [string, Trace]),
];
const FIBONACCI = new Set(['fibonacci.json', 'fibonacci-loop.json', 'fibonacci-variables.json', 'fibonacci-temp.json', 'fibonacci-filled.json']);

function views(trace: Trace): FibView[] {
  const found = fibonacciVisualizer.detect(trace, {}) as FibFound;
  return trace.steps.map((_, i) => fibonacciVisualizer.view(trace, i, found));
}
const big = (s: string) => BigInt(s);

test('only Fibonacci programs are drawn as Fibonacci, across every recording', () => {
  for (const [name, trace] of all) {
    const ids = detectVisualizers(trace).map((v) => v.id);
    assert.equal(ids.includes('fibonacci'), FIBONACCI.has(name), name);
  }
  // A list that follows the rule and then breaks it once is not Fibonacci.
  assert.equal(fibonacciVisualizer.detect(read(fixtures, 'almost-fibonacci'), {}), null);
});

test('each mode is recognised the way the program built the sequence', () => {
  const mode = (t: Trace) => (fibonacciVisualizer.detect(t, {}) as FibFound).mode;
  assert.equal(mode(read(samples, 'fibonacci')), 'recursion');
  assert.equal(mode(read(samples, 'fibonacci-loop')), 'list');
  assert.equal(mode(read(fixtures, 'fibonacci-filled')), 'list');
  assert.equal(mode(read(fixtures, 'fibonacci-variables')), 'variable');
  assert.equal(mode(read(fixtures, 'fibonacci-temp')), 'variable');
});

test('every addition is exact, and a result is never shown before the step that produced it', () => {
  for (const name of FIBONACCI) {
    const trace = all.find(([n]) => n === name)![1];
    for (const v of views(trace)) {
      if (!v.addition) continue;
      if (v.addition.state === 'pending') assert.equal(v.addition.result, null, name);
      else assert.equal(big(v.addition.left.value) + big(v.addition.right.value), big(v.addition.result!.value), name);
    }
  }
});

test('the loop example adds the real list items and each new card enters on its own step', () => {
  const trace = read(samples, 'fibonacci-loop');
  const vs = views(trace);
  const entered = vs.map((v, i) => [i, v.entered] as const).filter(([, e]) => e !== null);
  assert.deepEqual(entered.map(([, e]) => e), [2, 3, 4, 5, 6, 7]);
  for (const [i, p] of entered) {
    const heap = trace.steps[i].heap;
    const list = Object.values(heap).find((o) => o.type === 'list')!;
    assert.ok(list.type === 'list');
    const item = list.items[p!];
    assert.ok(item.k === 'prim');
    assert.equal(vs[i].cards[p!].value, item.v, `step ${i}`);
    assert.equal(vs[i].cards.length, list.items.length, 'one card per recorded item');
    assert.equal(vs[i - 1].addition?.state, 'pending', 'the step before shows what is about to be added');
  }
  assert.deepEqual(vs.at(-1)!.cards.map((c) => c.value), ['0', '1', '1', '2', '3', '5', '8', '13']);
  assert.equal(trace.steps.at(-1)!.stdout, '[0, 1, 1, 2, 3, 5, 8, 13]\n');
});

test('the recursive example shows a number only after a call has really returned it', () => {
  const trace = read(samples, 'fibonacci');
  const vs = views(trace);
  vs.forEach((v, i) => {
    const returned = new Map<string, string>();
    trace.steps.slice(0, i + 1).forEach((s) => {
      const n = s.frames.at(-1)!.locals.find((l) => l.name === 'n')?.value;
      if (s.event === 'return' && n?.k === 'prim' && s.returnValue?.k === 'prim' && !returned.has(n.v)) returned.set(n.v, s.returnValue.v);
    });
    for (const card of v.cards) assert.equal(card.value, returned.get(String(card.position)) ?? null, `step ${i} fib(${card.position})`);
  });
  const done = vs.filter((v) => v.addition?.state === 'done').map((v) => `${v.addition!.left.label}+${v.addition!.right.label}${v.addition!.repeat ? ' again' : ''}`);
  assert.deepEqual(done, ['fib(1)+fib(0)', 'fib(2)+fib(1)', 'fib(1)+fib(0) again', 'fib(3)+fib(2)']);
  assert.deepEqual(vs.at(-1)!.cards.map((c) => c.value), ['0', '1', '1', '2', '3']);
});

test('a view depends only on its step, so stepping back and forth gives the same picture', () => {
  for (const name of FIBONACCI) {
    const trace = all.find(([n]) => n === name)![1];
    const forward = views(trace);
    const found = fibonacciVisualizer.detect(trace, {}) as FibFound;
    for (let i = trace.steps.length - 1; i >= 0; i--) assert.deepEqual(fibonacciVisualizer.view(trace, i, found), forward[i], `${name} step ${i}`);
  }
});

test('the line that ran and the variables come from the recording at that step', () => {
  const trace = read(samples, 'fibonacci-loop');
  const vs = views(trace);
  const i = vs.findIndex((v) => v.entered === 3);
  assert.equal(vs[i].line?.code.trim(), 'sequence.append(a + b)');
  assert.deepEqual(vs[i].variables.filter((v) => v.name === 'a' || v.name === 'b'), [{ name: 'a', value: '1' }, { name: 'b', value: '1' }]);
});

test('sorting views are still switched on by the examples that asked for them, and only those', () => {
  assert.deepEqual(VISUALIZERS.map((v) => v.id), ['sorting', 'fibonacci', 'hanoi', 'graph', 'binary-tree', 'linked-list', 'table']);
  for (const sample of SAMPLES) {
    const ids = detectVisualizers(read(samples, sample.id), { hints: sample.hints }).map((v) => v.id);
    assert.equal(ids.includes('sorting'), Boolean(sample.hints?.sorting || sample.hints?.search), sample.id);
  }
});
