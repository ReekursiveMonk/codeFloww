/** Phase 4: the stack frames view, tested against recorded traces only. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Trace } from '../../shared/trace';
import { callTree } from '../src/core/callTree';
import { stackAt } from '../src/core/stack';
import { assertTrace } from '../src/core/validate';

const samples = new URL('../src/data/traces/', import.meta.url);
const fixtures = new URL('./fixtures/', import.meta.url);
const read = (dir: URL, id: string): Trace => assertTrace(JSON.parse(readFileSync(new URL(`${id}.json`, dir), 'utf8')));
const every: [string, Trace][] = [
  ...readdirSync(samples).map((f) => [f, read(samples, f.replace('.json', ''))] as [string, Trace]),
  ...readdirSync(fixtures).filter((f) => f.endsWith('.json')).map((f) => [f, read(fixtures, f.replace('.json', ''))] as [string, Trace]),
];
const factorial = read(samples, 'factorial');

test('each recursive call is its own frame, with the argument it received', () => {
  const deepest = factorial.steps.findIndex((s) => s.frames.length === 5);
  const view = stackAt(factorial, deepest);
  assert.deepEqual(view.frames.map((f) => f.call),
    ['factorial(n=1)', 'factorial(n=2)', 'factorial(n=3)', 'factorial(n=4)', 'Main program']);
  assert.deepEqual(view.frames.map((f) => f.depth), [4, 3, 2, 1, 1]);
  assert.deepEqual(view.frames.map((f) => f.active), [true, false, false, false, false]);
});

test('a frame is added at its call step, and only then', () => {
  for (const [name, trace] of every) {
    trace.steps.forEach((step, i) => {
      const pushed = stackAt(trace, i).frames.filter((f) => f.pushed);
      if (step.event === 'call') assert.deepEqual(pushed.map((f) => f.id), [step.frames.at(-1)!.id], `${name} ${i}`);
      else assert.equal(pushed.length, 0, `${name} ${i}`);
    });
  }
});

test('parameters and local variables are told apart', () => {
  const i = factorial.steps.findIndex((s, n) => n > 0 && s.frames.at(-1)!.locals.some((v) => v.name === 'smaller'));
  const top = stackAt(factorial, i).frames[0];
  assert.deepEqual(top.params.map((v) => v.name), ['n']);
  assert.deepEqual(top.locals.map((v) => v.name), ['smaller']);
});

test('a returning frame shows its real return value, then is removed with it', () => {
  const returns = factorial.steps.flatMap((s, i) => (s.event === 'return' ? [i] : []));
  const seen = returns.map((i) => {
    const returning = stackAt(factorial, i).frames[0];
    const after = stackAt(factorial, i + 1);
    assert.equal(after.popped.length, 1);
    assert.equal(after.popped[0].id, returning.id);
    assert.equal(after.popped[0].returned, returning.returning);
    assert.ok(!after.frames.some((f) => f.id === returning.id), 'the frame is gone');
    return `${returning.call}=${returning.returning}`;
  });
  assert.deepEqual(seen, ['factorial(n=1)=1', 'factorial(n=2)=2', 'factorial(n=3)=6', 'factorial(n=4)=24']);
});

test('every popped return value agrees with the call tree', () => {
  const fib = read(samples, 'fibonacci');
  const returnedByTree = new Map<number, string>();
  const walk = (nodes: ReturnType<typeof callTree>) => nodes.forEach((n) => {
    if (n.returned !== undefined) returnedByTree.set(n.frameId, n.returned);
    walk(n.children);
  });
  walk(callTree(fib, fib.steps.length - 1));
  let pops = 0;
  fib.steps.forEach((_, i) => stackAt(fib, i).popped.forEach((p) => {
    pops += 1;
    assert.equal(p.returned, returnedByTree.get(p.id));
  }));
  assert.equal(pops, 9, 'fib(4) makes nine calls and every one is seen leaving');
});

test('an error unwinding the recursion removes every frame, with no invented return value', () => {
  const t = read(fixtures, 'recursion-error');
  const raised = t.steps.findIndex((s) => s.event === 'exception');
  assert.equal(stackAt(t, raised).frames.length, 4);
  const after = stackAt(t, raised + 1);
  assert.deepEqual(after.popped.map((p) => p.call), ['countdown(n=0)', 'countdown(n=1)', 'countdown(n=2)']);
  assert.ok(after.popped.every((p) => p.returned === undefined));
  assert.deepEqual(after.frames.map((f) => f.call), ['Main program']);
});

test('the stack always mirrors the snapshot exactly', () => {
  for (const [name, trace] of every) {
    let deepest = 0;
    trace.steps.forEach((step, i) => {
      const view = stackAt(trace, i);
      deepest = Math.max(deepest, step.frames.length);
      assert.deepEqual(view.frames.map((f) => f.id), [...step.frames].reverse().map((f) => f.id), `${name} ${i}`);
      assert.equal(view.deepest, deepest);
      const before = trace.steps[i - 1]?.frames.map((f) => f.id) ?? [];
      const gone = before.filter((id) => !step.frames.some((f) => f.id === id));
      assert.deepEqual(view.popped.map((p) => p.id).sort(), gone.sort(), `${name} ${i}`);
    });
  }
});

test('a program with no calls has only the main program frame', () => {
  const t = read(samples, 'sum-list');
  t.steps.forEach((_, i) => assert.deepEqual(stackAt(t, i).frames.map((f) => f.call), ['Main program']));
});
