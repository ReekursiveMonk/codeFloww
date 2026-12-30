import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Trace } from '../../shared/trace';
import { arrayViews, hasLists, launchArguments } from '../src/core/arrays';
import { callTree } from '../src/core/callTree';
import { buildQuestions } from '../src/core/challenge';
import { changesAt, findSwap, topFrame } from '../src/core/diff';
import { explain } from '../src/core/explain';
import { formatValue } from '../src/core/format';
import { tokenizeLine } from '../src/core/highlight';
import { activeLoops } from '../src/core/loops';
import { outcomeAt } from '../src/core/outcome';
import { assertTrace } from '../src/core/validate';

const directory = new URL('../src/data/traces/', import.meta.url);
const load = (id: string): Trace => assertTrace(JSON.parse(readFileSync(new URL(`${id}.json`, directory), 'utf8')));
const ids = readdirSync(directory).map((f) => f.replace('.json', ''));
const local = (trace: Trace, i: number, name: string) => {
  const variable = topFrame(trace.steps[i]).locals.find((v) => v.name === name);
  return variable && formatValue(variable.value, trace.steps[i].heap);
};

test('every committed trace is valid and every step can be analysed', () => {
  assert.ok(ids.length >= 11);
  for (const id of ids) {
    const trace = load(id);
    trace.steps.forEach((_, i) => {
      explain(trace, i); changesAt(trace, i); activeLoops(trace, i); arrayViews(trace, i); callTree(trace, i);
    });
  }
});

test('invalid data is rejected', () => {
  assert.throws(() => assertTrace({ version: 1, source: 'x = 1', steps: [], structure: { loops: [] } }), /no steps/);
});

test('sum-list loop counts five passes with the real item values', () => {
  const trace = load('sum-list');
  const states = trace.steps.flatMap((_, i) => activeLoops(trace, i));
  const last = states.at(-1)!;
  assert.equal(last.passes, 5);
  assert.deepEqual(last.values, ['4', '8', '15', '16', '23']);
  assert.equal(local(trace, trace.steps.length - 1, 'total'), '66');
});

test('nested loop pass count restarts each time the inner loop is re-entered', () => {
  const trace = load('bubble-sort');
  const inner = trace.steps.map((_, i) => activeLoops(trace, i).find((s) => s.loop.line === 5)?.passes ?? 0);
  assert.equal(Math.max(...inner), 4);
  assert.ok(inner.some((p, i) => i > 0 && inner[i - 1] > 0 && p === 0));
});

test('bubble sort reports swaps and ends sorted', () => {
  const trace = load('bubble-sort');
  const swaps = trace.steps.flatMap((_, i) => arrayViews(trace, i)[0]?.swapped ? [i] : []);
  assert.equal(swaps.length, 5); // [5,2,9,1,6] has exactly five inversions
  assert.deepEqual(arrayViews(trace, trace.steps.length - 1)[0].cells, ['1', '2', '5', '6', '9']);
});

test('findSwap only accepts a true exchange', () => {
  assert.deepEqual(findSwap(['1', '2', '3'], ['3', '2', '1']), [0, 2]);
  assert.equal(findSwap(['1', '2'], ['3', '4']), undefined);
});

test('condition outcomes follow the path execution really took', () => {
  const trace = load('find-largest');
  const results = trace.steps.flatMap((_, i) => {
    const o = outcomeAt(trace, i);
    return o?.kind === 'branch' ? [o.result] : [];
  });
  // scores: 42, 17, 68, 29, 91, 55 compared with the largest so far
  assert.deepEqual(results, [false, false, true, false, true, false]);
});

test('binary search exposes pointers, referenced cell and search range', () => {
  const trace = load('binary-search');
  const i = trace.steps.findIndex((s) => s.line === 9);
  const view = arrayViews(trace, i, { pointers: ['low', 'high'], range: ['low', 'high'] })[0];
  assert.deepEqual(view.range, [0, 8]);
  assert.deepEqual(view.referenced, [4]);
  assert.deepEqual(view.pointers.map((p) => `${p.name}:${p.index}`).sort(), ['high:8', 'low:0', 'mid:4']);
});

test('the off-by-one sample flags the missing position', () => {
  const trace = load('off-by-one');
  const view = arrayViews(trace, trace.steps.length - 1)[0];
  assert.deepEqual(view.outOfRange, [{ expression: 'colors[i]', index: 3 }]);
  assert.match(explain(trace, trace.steps.length - 1).details.join(' '), /IndexError/);
});

test('aliases are grouped onto one list; a copy is separate', () => {
  const trace = load('shared-list');
  const views = arrayViews(trace, trace.steps.length - 1);
  assert.deepEqual(views.map((v) => v.names), [['alias', 'original'], ['copy']]);
});

test('factorial call tree nests four calls with real return values', () => {
  const trace = load('factorial');
  let node = callTree(trace, trace.steps.length - 1)[0];
  const seen: string[] = [];
  while (node) { seen.push(`${node.label}=${node.returned}`); node = node.children[0]; }
  assert.deepEqual(seen, ['factorial(4)=24', 'factorial(3)=6', 'factorial(2)=2', 'factorial(1)=1']);
});

test('fibonacci call tree has the nine calls of fib(4)', () => {
  const trace = load('fibonacci');
  const count = (nodes: ReturnType<typeof callTree>): number => nodes.reduce((n, c) => n + 1 + count(c.children), 0);
  assert.equal(count(callTree(trace, trace.steps.length - 1)), 9);
});

test('a line that finishes after a function returns is credited to the caller', () => {
  const trace = load('factorial');
  const i = trace.steps.findIndex((_, n) => changesAt(trace, n).some((c) => c.kind === 'new' && c.name === 'smaller'));
  assert.equal(explain(trace, i).title, 'After line 4');
});

test('only the very first step says "Ready to start"', () => {
  for (const id of ids) {
    const trace = load(id);
    trace.steps.forEach((_, i) => assert.equal(explain(trace, i).title === 'Ready to start', i === 0, `${id} step ${i}`));
  }
});

test('every challenge question is answerable and matches the next snapshot', () => {
  for (const id of ids) {
    const trace = load(id);
    const questions = buildQuestions(trace);
    assert.ok(questions.length > 0, id);
    for (const q of questions) {
      assert.ok(q.options.includes(q.answer), `${id} step ${q.index}`);
      assert.equal(new Set(q.options).size, q.options.length);
      assert.ok(q.options.length >= 2 && q.options.length <= 4);
      const after = q.index + 1;
      if (q.kind === 'return') assert.equal(q.answer, formatValue(trace.steps[after].returnValue!, trace.steps[after].heap));
      if (q.kind === 'nextLine') assert.equal(q.answer, `Line ${trace.steps[after].line}`);
      if (q.kind === 'value') assert.ok(changesAt(trace, after).some((c) => 'after' in c && c.after === q.answer));
      if (q.kind === 'output') assert.ok(trace.steps[after].stdout.trimEnd().endsWith(q.answer));
    }
    assert.deepEqual(questions, buildQuestions(trace), 'questions are deterministic');
  }
});

test('tokenizer keeps every character', () => {
  const line = 'if numbers[mid] == target:  # "quoted" 42';
  assert.equal(tokenizeLine(line, 'python').map((t) => t.text).join(''), line);
});

// ------------------------------------------- recorded in the C, C++ and Java sandboxes

const recorded = (id: string): Trace =>
  assertTrace(JSON.parse(readFileSync(new URL(`./fixtures/lang/${id}.json`, import.meta.url), 'utf8')));

test("Java's empty launch arguments are not a list of the program's", () => {
  const stars = recorded('java-stars');
  assert.notEqual(launchArguments(stars), null);
  assert.equal(hasLists(stars), false, 'a pattern program has no list to draw');
  stars.steps.forEach((_, i) => assert.deepEqual(arrayViews(stars, i), []));
  // It is still a variable, shown as it is.
  assert.equal(local(stars, 0, 'args'), '[]');

  const sum = recorded('java-sum');
  assert.equal(hasLists(sum), true);
  const views = arrayViews(sum, sum.steps.length - 2);
  assert.deepEqual(views.map((v) => [v.names, v.cells]), [[['numbers'], ['4', '8', '15']]], 'only the real array is drawn');
});

test('only a list Java passed in is left out', () => {
  for (const id of ids) assert.equal(launchArguments(load(id)), null, id);
  assert.equal(launchArguments(recorded('c-union')), null);
  // The same list in a program that was given arguments, or that made it itself, is drawn.
  const given = structuredClone(recorded('java-stars'));
  for (const s of given.steps) for (const o of Object.values(s.heap)) {
    if (o.type === 'list') o.items = [{ k: 'prim', t: 'str', v: '"a"' }];
  }
  assert.equal(hasLists(given), true);
});

test('a C++ object behind a base pointer is one object with its real class and fields', () => {
  const shapes = recorded('cpp-shapes');
  assert.equal(hasLists(shapes), false);
  const at = shapes.steps.findIndex((s) => topFrame(s).name === 'main' && s.line === 19);
  assert.equal(local(shapes, at, 'p'), 'Square(side=5)');
});

test('a union is shown with every member', () => {
  const union = recorded('c-union');
  const at = union.steps.findIndex((s) => s.line === 12);
  assert.equal(local(union, at, 'u'), 'union Data(i=1075838976, f=2.5)');
  assert.ok(union.steps.every((_, i) => explain(union, i).title.length > 0));
});
