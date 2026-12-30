/**
 * Patterns, numbers and factors, on programs recorded in the real sandboxes.
 *
 * The programs named "<problem>.<language>" solve the same problem in all five
 * languages. Values are checked against the recording or worked out again here,
 * not taken from the code under test.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import type { Trace } from '../../shared/trace';
import { factsOf } from '../src/core/facts';
import { formatValue } from '../src/core/format';
import type { MathView } from '../src/core/visualizers/maths';
import type { NumberView } from '../src/core/visualizers/numbers';
import type { PatternFound, PatternView } from '../src/core/visualizers/pattern';
import { patternVisualizer } from '../src/core/visualizers/pattern';
import { detectVisualizers, GENERAL_VIEWS, PRIMARY_ORDER, VISUALIZERS } from '../src/core/visualizers/registry';
import { assertTrace } from '../src/core/validate';

const dir = new URL('./fixtures/views/', import.meta.url);
const all = new Map(readdirSync(dir).map((f) => [f.replace('.json', ''),
  assertTrace(JSON.parse(readFileSync(new URL(f, dir), 'utf8'))) as Trace]));
const load = (id: string) => all.get(id)!;
const LANGUAGES = ['python', 'c', 'cpp', 'java', 'javascript'];
const ids = (t: Trace) => detectVisualizers(t).map((d) => d.id);
const views = <V>(t: Trace, id: string): V[] => {
  const found = detectVisualizers(t).find((d) => d.id === id)!;
  return t.steps.map((_, i) => found.viewAt(i) as V);
};

const EVERY_LANGUAGE: Record<string, string> = {
  floyd: 'pattern', pascal: 'pattern', 'star-pyramid': 'pattern', 'hollow-square': 'pattern', alphabet: 'pattern',
  fibonacci: 'fibonacci', factorial: 'numbers', 'digit-sum': 'numbers', reverse: 'numbers', armstrong: 'numbers',
  strong: 'numbers', 'to-binary': 'numbers', prime: 'maths', 'prime-factors': 'maths', smith: 'maths',
  'gcd-lcm': 'maths', 'gcd-recursive': 'maths', perfect: 'maths', leap: 'maths',
};
const SINGLE: Record<string, string[]> = {
  'py-diamond': ['pattern'], 'py-inverted': ['pattern'], 'py-numbers': ['pattern'], 'py-pascal-list': ['pattern'],
  'js-row-string': ['pattern'], 'c-prompt': ['pattern'], 'c-pascal-array': ['table', 'pattern'],
  'py-digit-freq': ['numbers'], 'c-digit-freq': ['table', 'numbers'], 'java-palindrome': ['numbers'], 'py-binary-string': ['numbers'],
  'py-to-decimal': ['numbers'], 'c-do-while': ['numbers'], 'py-collatz': ['numbers'], 'py-power': ['numbers'], 'py-swap-sum': ['numbers'],
  'cpp-prime-oneline': ['maths'], 'js-harshad': ['maths'], 'py-divisors': ['maths'], 'py-even-odd': ['maths'], 'py-gcd-tuple': ['maths'],
};

test('the same problem gets the same view in all five languages', () => {
  for (const [problem, view] of Object.entries(EVERY_LANGUAGE)) {
    for (const language of LANGUAGES) assert.deepEqual(ids(load(`${problem}.${language}`)), [view], `${problem} in ${language}`);
  }
  for (const [name, expected] of Object.entries(SINGLE)) assert.deepEqual(ids(load(name)), expected, name);
});

test('programs these views cannot tell truthfully keep the view they had', () => {
  const others = [...all.keys()].filter((k) => k.startsWith('no-'));
  assert.ok(others.length >= 9);
  for (const name of others) assert.deepEqual(ids(load(name)), [], name);
});

test('general views never compete with a dedicated one, and all have a place in the order', () => {
  assert.deepEqual(GENERAL_VIEWS.map((v) => v.id), ['pattern', 'maths', 'numbers']);
  for (const v of [...VISUALIZERS.filter((x) => x.id !== 'sorting'), ...GENERAL_VIEWS]) assert.ok(PRIMARY_ORDER.includes(v.id), v.id);
  const general = GENERAL_VIEWS.map((v) => v.id);
  for (const t of all.values()) {
    const found = ids(t);
    if (found.some((id) => !general.includes(id) && id !== 'table')) assert.ok(!found.some((id) => general.includes(id)));
  }
});

test('no view shows a step that has not happened, and stepping back gives the same picture', () => {
  for (const [name, t] of all) {
    for (const visualizer of GENERAL_VIEWS) {
      const evidence = visualizer.detect(t, {});
      if (evidence === null) continue;
      const forward = t.steps.map((_, i) => visualizer.view(t, i, evidence));
      for (let i = t.steps.length - 1; i >= 0; i -= Math.max(1, Math.floor(t.steps.length / 25))) {
        const cut: Trace = { ...t, steps: t.steps.slice(0, i + 1) };
        assert.deepEqual(visualizer.view(cut, i, evidence), forward[i], `${name}: ${visualizer.id} at step ${i + 1}`);
      }
    }
  }
});

// -------------------------------------------------------------- patterns

test('the grid is exactly what the program had printed at every step', () => {
  for (const [name, t] of all) {
    const found = patternVisualizer.detect(t, {}) as PatternFound | null;
    if (!found) continue;
    t.steps.forEach((step, i) => {
      const view = patternVisualizer.view(t, i, found);
      const rows: string[] = [];
      for (const c of view.cells) rows[c.row] = (rows[c.row] ?? '') + c.text;
      const printed = step.stdout.slice(found.skip, found.until).replace(/\n+$/, '');
      assert.equal(Array.from({ length: rows.length }, (_, r) => rows[r] ?? '').join('\n'), printed, `${name} step ${i + 1}`);
      const fresh = view.cells.filter((c) => c.fresh).map((c) => c.text).join('');
      const was = i ? t.steps[i - 1].stdout.length : 0;
      assert.equal(fresh, step.stdout.slice(Math.max(was, found.skip), Math.max(was, found.until)).replace(/\n/g, ''), `${name} new at step ${i + 1}`);
      // Cells never overlap.
      const taken = new Set<string>();
      for (const c of view.cells) for (let k = 0; k < c.width; k++) {
        assert.ok(!taken.has(`${c.row}:${c.col + k}`), name);
        taken.add(`${c.row}:${c.col + k}`);
      }
    });
  }
});

test('finished patterns are the same in every language', () => {
  for (const problem of ['floyd', 'pascal', 'star-pyramid', 'hollow-square', 'alphabet']) {
    const text = (l: string) => load(`${problem}.${l}`).steps.at(-1)!.stdout.split('\n').map((r) => r.trimEnd()).join('\n');
    for (const l of LANGUAGES) assert.equal(text(l), text('python'), `${problem} in ${l}`);
  }
});

test('a row printed at once is said to be, and one built character by character is shown so', () => {
  const how = (id: string) => new Set(views<PatternView>(load(id), 'pattern').flatMap((v) => (v.printed ? [v.printed.how] : [])));
  assert.deepEqual([...how('star-pyramid.python')], ['row']);
  for (const l of ['c', 'cpp', 'java', 'javascript']) assert.deepEqual([...how(`star-pyramid.${l}`)].sort(), ['end-row', 'one'], l);
  const python = views<PatternView>(load('star-pyramid.python'), 'pattern').filter((v) => v.printed);
  assert.deepEqual(python.map((v) => v.printed!.characters), [4, 5, 6, 7]);
});

test('row, column and loop passes follow the program', () => {
  for (const l of LANGUAGES) {
    const vs = views<PatternView>(load(`floyd.${l}`), 'pattern');
    // Floyd's third row starts with 4 and is printed in pass 3 of the outer loop.
    const at = vs.find((v) => v.cells.some((c) => c.fresh && c.text === '4'))!;
    assert.deepEqual(at.cells.find((c) => c.text === '4')!.row, 2, l);
    assert.deepEqual(at.next, { row: 2, col: 2 }, l);
    assert.deepEqual(at.loops.map((x) => [x.name, x.value, x.pass]), [['i', '3', 3], ['j', '1', 1]], l);
    // 10 is one number in one place, two characters wide.
    assert.equal(vs.at(-1)!.cells.find((c) => c.text === '10')?.width, 2, l);
    assert.equal(vs.at(-1)!.next, null, l);
  }
});

test('a question printed first is kept apart, tabs keep columns, and a row held in a variable is shown', () => {
  const prompt = views<PatternView>(load('c-prompt'), 'pattern').at(-1)!;
  assert.equal(prompt.preface, 'Enter the number of rows: ');
  assert.equal(prompt.rows, 3);
  const columns = prompt.cells.filter((c) => c.kind === 'mark').map((c) => c.col);
  assert.deepEqual([...new Set(columns)], [0, 4, 8]);
  const building = views<PatternView>(load('js-row-string'), 'pattern').flatMap((v) => (v.building ? [v.building.text] : []));
  assert.ok(building.includes('***') && building.every((b) => /^\**$/.test(b)));
});

test('output too large to draw as a grid falls back', () => {
  const t = structuredClone(load('star-pyramid.python'));
  t.steps.forEach((s) => { s.stdout = s.stdout.replace(/\*/g, '*'.repeat(30)); });
  assert.equal(patternVisualizer.detect(t, {}), null);
});

// --------------------------------------------------- numbers and factors

/** Works a line like "12 * 10 + 3" out again, without the code being tested. */
function again(shown: string): bigint | null {
  if (!/^[\d\s+\-*/%()]+$/.test(shown)) return null;
  const js = shown.replace(/\/\//g, '/').replace(/\d+/g, '$&n');
  return Function(`return ${js}`)() as bigint;
}

test('every calculation shown gives the recorded value when worked out again', () => {
  let count = 0;
  for (const [name, t] of all) {
    for (const op of factsOf(t).operations) {
      const step = t.steps[op.index];
      if (op.kind === 'set' && /^\w+$/.test(op.target!)) {
        const held = step.frames.find((f) => f.id === op.frameId)!.locals.find((v) => v.name === op.target)!;
        assert.equal(op.value, formatValue(held.value, step.heap), `${name}: ${op.target}`);
      }
      const value = /^-?\d+$/.test(op.value) ? again(op.shown) : null;
      if (value === null) continue;
      assert.equal(value.toString(), op.value, `${name}: ${op.shown}`);
      count++;
    }
  }
  assert.ok(count > 500, `only ${count} calculations were checked`);
});

test('digits are taken off the end, and what is left is what the variable holds', () => {
  for (const l of LANGUAGES) {
    const t = load(`reverse.${l}`);
    const states = new Set<string>();
    views<NumberView>(t, 'numbers').forEach((v, i) => {
      if (!v.strip) return;
      const held = t.steps[i].frames[0].locals.find((x) => x.name === 'n')!.value;
      assert.equal(v.strip.now, held.k === 'prim' ? held.v : '', l);
      const left = v.strip.digits!.filter((d) => d.state !== 'taken').map((d) => d.text).join('');
      assert.equal(left || '0', v.strip.now, l);
      states.add(v.strip.digits!.map((d) => d.state[0]).join(''));
    });
    assert.deepEqual([...states], ['llll', 'lllc', 'lllt', 'llct', 'lltt', 'lctt', 'lttt', 'cttt', 'tttt'], l);
  }
});

test('totals, reversed numbers and conversions are the same in every language', () => {
  const trail = (id: string, name: string) => views<NumberView>(load(id), 'numbers').flatMap((v) => v.trails.filter((x) => x.name === name)).at(-1)!.values;
  for (const l of LANGUAGES) {
    assert.deepEqual(trail(`reverse.${l}`, 'rev'), ['0', '4', '43', '432', '4321'], l);
    assert.deepEqual(trail(`armstrong.${l}`, 's'), ['0', '27', '152', '153'], l);
    assert.deepEqual(trail(`factorial.${l}`, 'f'), ['1', '2', '6', '24', '120', '720'], l);
    const binary = views<NumberView>(load(`to-binary.${l}`), 'numbers').findLast((v) => v.strip)!.strip!;
    assert.equal(binary.digits, null, 'base 2 is shown as divisions');
    assert.deepEqual(binary.divisions.map((d) => d.digit).reverse().join(''), (13).toString(2), l);
  }
  const tally = views<NumberView>(load('py-digit-freq'), 'numbers').at(-1)!.tally!;
  assert.deepEqual(tally.entries.map((e) => [e.key, e.count]), [['3', '3'], ['2', '2'], ['1', '1']]);
});

test('final comparisons are shown with their values', () => {
  const conditions = (id: string, view: string) => views<NumberView>(load(id), view).flatMap((v) => (v.condition ? [`${v.condition.shown} ${v.condition.result}`] : []));
  for (const l of LANGUAGES) {
    assert.ok(conditions(`armstrong.${l}`, 'numbers').includes('153 == 153 true'), l);
    assert.ok(conditions(`smith.${l}`, 'maths').includes('13 == 13 true'), l);
    assert.ok(conditions(`perfect.${l}`, 'maths').includes('28 == 28 true'), l);
  }
});

test('factors multiply back to the number at every step', () => {
  for (const problem of ['prime-factors', 'smith']) for (const l of LANGUAGES) {
    const vs = views<MathView>(load(`${problem}.${l}`), 'maths');
    for (const v of vs) {
      if (!v.factoring) continue;
      const product = v.factoring.factors.reduce((p, f) => p * BigInt(f.value), 1n) * BigInt(v.factoring.rest);
      assert.equal(product.toString(), v.factoring.start, `${problem} in ${l}`);
    }
    const last = vs.findLast((v) => v.factoring)!.factoring!;
    assert.deepEqual([last.factors.map((f) => f.value), last.rest], [problem === 'smith' ? ['5', '17'] : ['2', '2', '3', '7'], '1'], l);
  }
});

test('divisibility checks are the ones the program made, in order', () => {
  for (const l of LANGUAGES) {
    const last = views<MathView>(load(`prime.${l}`), 'maths').at(-1)!;
    assert.deepEqual(last.checks.map((c) => [c.dividend, c.divisor, c.remainder, c.yes]), [2, 3, 4, 5].map((d) => ['29', String(d), String(29 % d), false]), l);
    assert.equal(last.divisors, null, 'a prime has no divisor to list');
    assert.equal(last.printed, 'Prime', l);
    const perfect = views<MathView>(load(`perfect.${l}`), 'maths').at(-1)!;
    assert.deepEqual(perfect.divisors, { of: '28', values: ['1', '2', '4', '7', '14'] }, l);
    assert.equal(perfect.hiddenChecks + perfect.checks.length, 27, l);
  }
});

test('Euclid: each row follows from the one before, in a loop and by recursion', () => {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  for (const id of [...LANGUAGES.flatMap((l) => [`gcd-lcm.${l}`, `gcd-recursive.${l}`]), 'py-gcd-tuple']) {
    const vs = views<MathView>(load(id), 'maths');
    const last = vs.at(-1)!.euclid!;
    assert.deepEqual(last.rows.map((r) => [r.a, r.b, r.remainder]), [['48', '18', '12'], ['18', '12', '6'], ['12', '6', '0']], id);
    assert.equal(last.result, String(gcd(48, 18)), id);
    assert.ok(vs.filter((v) => v.euclid && v.euclid.result === null).length > 0, 'the answer is not given away early');
  }
  for (const l of LANGUAGES) {
    assert.ok(factsOf(load(`gcd-lcm.${l}`)).operations.some((o) => o.target === 'lcm' && o.value === '144'), l);
  }
});

test('halving in the Collatz sequence is not taken for factoring', () => {
  assert.ok(!ids(load('py-collatz')).includes('maths'));
});

test('recordings that stop early or end in an error still draw what happened', () => {
  for (const [id, view] of [['floyd.python', 'pattern'], ['reverse.c', 'numbers'], ['prime-factors.java', 'maths']]) {
    const t = load(id);
    const cut: Trace = { ...t, status: 'truncated', steps: t.steps.slice(0, Math.floor(t.steps.length * 0.8)) };
    assert.deepEqual(ids(cut), [view], id);
    detectVisualizers(cut)[0].viewAt(cut.steps.length - 1);
  }
});
