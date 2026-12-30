/** Landing story: its helpers read real recordings, and its language samples stay honest. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeSection, findStep, groupInOrder, lineRuns, runPath, stepPath } from '../src/core/story';
import { SAMPLES } from '../src/data/catalog';
import { LANGUAGES } from '../src/data/languages';
import { LANGUAGE_SAMPLES } from '../src/data/languageSamples';
import { recordedTrace } from '../src/data/traces';

const bubble = recordedTrace('bubble-sort');

test('lineRuns counts only lines that have already run', () => {
  assert.equal(lineRuns(bubble, 0).size, 0);
  const one = lineRuns(bubble, 1);
  assert.deepEqual([...one], [[bubble.steps[0].line, 1]]);
  const all = lineRuns(bubble, bubble.steps.length - 1);
  const total = [...all.values()].reduce((a, b) => a + b, 0);
  const lineSteps = bubble.steps.slice(0, -1).filter((s) => s.event !== 'end').length;
  assert.equal(total, lineSteps);
  // The comparison line runs once per comparison: 4 + 3 + 2 + 1 for five values.
  assert.equal(all.get(6), 10);
});

test('runPath has one point per step, spanning 0..1 on real lines', () => {
  const points = runPath(bubble);
  assert.equal(points.length, bubble.steps.length);
  assert.equal(points[0].x, 0);
  assert.equal(points.at(-1)!.x, 1);
  const lines = bubble.source.trimEnd().split('\n').length;
  for (const p of points) assert.ok(p.y >= 1 && p.y <= lines);
  // The finishing step stays on the last line that ran.
  assert.equal(points.at(-1)!.y, points.at(-2)!.y);
});

test('stepPath draws across then jumps, never diagonally', () => {
  const d = stepPath([{ x: 0, y: 1 }, { x: 0.5, y: 3 }, { x: 1, y: 2 }], 100, (l) => l * 10);
  assert.equal(d, 'M0.0,10.0H50.0V30.0H100.0V20.0');
  assert.equal(stepPath([], 100, (l) => l), '');
});

test('all 14 examples are grouped by topic in catalog order', () => {
  const groups = groupInOrder(SAMPLES, (s) => s.concept);
  assert.equal(SAMPLES.length, 14);
  assert.deepEqual(groups.map((g) => g.key), ['Loops', 'Searching', 'Sorting', 'Recursion', 'Memory', 'Errors']);
  assert.equal(groups.reduce((n, g) => n + g.items.length, 0), 14);
  for (const sample of SAMPLES) assert.ok(recordedTrace(sample.id).steps.length > 1, `${sample.id} has a recording`);
});

test('activeSection follows the reading line', () => {
  const tops = [0, 1000, 2500];
  assert.deepEqual(activeSection(tops, 0), { index: 0, within: 0 });
  assert.deepEqual(activeSection(tops, 500), { index: 0, within: 0.5 });
  assert.deepEqual(activeSection(tops, 1750), { index: 1, within: 0.5 });
  assert.equal(activeSection(tops, 9000).index, 2);
  assert.deepEqual(activeSection([], 10), { index: 0, within: 0 });
});

test('findStep finds real events or reports none', () => {
  assert.equal(findStep(bubble, (k) => bubble.steps[k].event === 'end'), bubble.steps.length - 1);
  assert.equal(findStep(bubble, () => false), -1);
});

test('the Python sample is exactly the recorded program, and only Python claims a bundled recording', () => {
  const python = LANGUAGE_SAMPLES.find((s) => s.id === 'python')!;
  assert.equal(python.code, bubble.source.trimEnd());
  assert.equal(python.prints + '\n', bubble.steps.at(-1)!.stdout);
  assert.deepEqual(LANGUAGE_SAMPLES.filter((s) => s.bundled).map((s) => s.id), ['python']);
  assert.deepEqual(LANGUAGE_SAMPLES.map((s) => s.id), LANGUAGES.map((l) => l.id));
});

test('every language marks the same parts of the same program', () => {
  for (const sample of LANGUAGE_SAMPLES) {
    const lines = sample.code.split('\n');
    const at = (n: number) => lines[n - 1] ?? '';
    assert.match(sample.code, /5, 2, 9, 1, 6/, `${sample.name} sorts the same values`);
    assert.match(at(sample.lines.outer), /for/, `${sample.name} outer loop`);
    assert.match(at(sample.lines.inner), /for/, `${sample.name} inner loop`);
    assert.match(at(sample.lines.compare), /if.*numbers\[i\] > numbers\[i \+ 1\]/, `${sample.name} comparison`);
    for (const n of sample.lines.swap) assert.match(at(n), /numbers\[i|temp|swap/, `${sample.name} swap line ${n}`);
    assert.ok(sample.notes.length >= 2);
  }
});
