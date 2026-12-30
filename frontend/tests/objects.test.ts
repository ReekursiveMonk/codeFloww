/** Stage 6.0: class instances and the additive trace contract, from real recordings only. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Trace } from '../../shared/trace';
import { arrayViews } from '../src/core/arrays';
import { changesAt, fieldChanges } from '../src/core/diff';
import { explain } from '../src/core/explain';
import { formatValue, typeOf } from '../src/core/format';
import { scopeAt } from '../src/core/scope';
import { assertTrace } from '../src/core/validate';

const fixtures = new URL('./fixtures/', import.meta.url);
const raw = (id: string): Trace => JSON.parse(readFileSync(new URL(`${id}.json`, fixtures), 'utf8')) as Trace;
const load = (id: string): Trace => assertTrace(raw(id));
const list = load('objects-linked-list');
const ring = load('objects-cycle');
const tree = load('objects-tree');

const valueAt = (trace: Trace, index: number, name: string) =>
  trace.steps[index].frames[0].locals.find((v) => v.name === name)?.value;

test('instances are formatted like Python reprs, and cycles stop', () => {
  const last = ring.steps.length - 1;
  assert.equal(formatValue(valueAt(ring, last, 'ring')!, ring.steps[last].heap), 'Node(value=1, next=Node(value=2, next=Node(…)))');
  assert.equal(typeOf(valueAt(ring, last, 'ring')!, ring.steps[last].heap), 'Node');
});

test('a changed field is explained by name, the same way the backend does', () => {
  const details = list.steps.flatMap((_, i) => explain(list, i).details);
  assert.ok(details.includes('`head.value` changed from `3` to `4`.'), details.join('\n'));
  assert.ok(details.some((d) => d.startsWith('`head.next` changed from `None` to `Node(value=5')));
});

test('a field still pointing at the same object is not reported as changed', () => {
  for (let i = 1; i < list.steps.length; i++) {
    for (const change of changesAt(list, i)) {
      if (change.kind !== 'mutate' || !change.fields) continue;
      for (const f of change.fields) assert.notEqual(f.before, f.after, `step ${i} ${change.name}.${f.field}`);
    }
  }
  // Setting head.next.next changes the second node, not head's own `next` field.
  const step = list.steps.findIndex((_, i) => i > 0 && list.source.split('\n')[list.steps[i - 1].line - 1].includes('head.next.next ='));
  const head = valueAt(list, step, 'head');
  assert.ok(head && head.k === 'ref');
  assert.deepEqual(fieldChanges(head.id, list.steps[step - 1], list.steps[step]), []);
});

test('the Variables panel lists fields and marks the ones that just changed', () => {
  const step = list.steps.findIndex((_, i) => explain(list, i).details.includes('`head.value` changed from `3` to `4`.'));
  const head = scopeAt(list, step).frames[0].variables.find((v) => v.name === 'head')!;
  assert.deepEqual(head.fields?.map((f) => [f.name, f.changed]), [['value', true], ['next', false]]);
  assert.equal(head.type, 'Node');
});

test('recursion builds a real tree of instances', () => {
  const last = tree.steps.length - 1;
  const root = valueAt(tree, last, 'root')!;
  assert.equal(formatValue(root, tree.steps[last].heap),
    'TreeNode(key=5, left=TreeNode(key=2, left=None, right=None), right=TreeNode(key=8, left=None, right=None))');
  assert.equal(tree.steps[last].stdout, '2 5 8\n');
});

test('list and sort views ignore instances', () => {
  for (const trace of [list, ring, tree]) {
    trace.steps.forEach((_, i) => {
      for (const view of arrayViews(trace, i)) assert.ok(view.type === 'list' || view.type === 'tuple');
    });
  }
});

test('the validator accepts the additions and rejects malformed objects', () => {
  for (const language of ['javascript', 'java', 'cpp']) assertTrace({ ...raw('objects-cycle'), language });
  assert.throws(() => assertTrace({ ...raw('objects-cycle'), language: 'rust' }), /unsupported language/);
  const broken = raw('objects-cycle');
  const object = Object.values(broken.steps.at(-1)!.heap).find((o) => o.type === 'object')!;
  delete (object as { className?: string }).className;
  assert.throws(() => assertTrace(broken), /malformed object/);
  const unknown = raw('objects-cycle');
  (Object.values(unknown.steps.at(-1)!.heap)[0] as { type: string }).type = 'struct';
  assert.throws(() => assertTrace(unknown), /unknown type/);
});

test('a type label from another language is shown instead of the Python name', () => {
  assert.equal(typeOf({ k: 'prim', t: 'float', v: '1.5', label: 'double' }, {}), 'double');
  assert.equal(typeOf({ k: 'ref', id: 1 }, { 1: { type: 'list', items: [], label: 'int[]' } }), 'int[]');
  assert.equal(typeOf({ k: 'prim', t: 'NoneType', v: 'None' }, {}), 'None');
});
