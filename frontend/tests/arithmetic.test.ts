/** The one-line calculation reader, and the facts that must match a recording to be shown. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Trace, TraceLanguage } from '../../shared/trace';
import { evaluate, parseExpression, parseStatement, type Environment, type Val } from '../src/core/arithmetic';
import { factsOf } from '../src/core/facts';
import { assertTrace } from '../src/core/validate';

const load = (id: string): Trace => assertTrace(JSON.parse(readFileSync(new URL(`./fixtures/views/${id}.json`, import.meta.url), 'utf8')));
const env = (language: TraceLanguage, values: Record<string, Val> = {}): Environment => ({
  language, name: (n) => values[n], index: () => undefined, call: () => undefined,
});
const run = (text: string, language: TraceLanguage, values: Record<string, Val> = {}) => {
  const node = parseExpression(text, language);
  return node && evaluate(node, env(language, values));
};

test('each language keeps its own division and remainder', () => {
  const cases: [string, TraceLanguage, Val][] = [
    ['7 / 2', 'python', 3.5], ['7 // 2', 'python', 3n], ['-7 // 2', 'python', -4n], ['-7 % 3', 'python', 2n],
    ['7 / 2', 'c', 3n], ['-7 / 2', 'java', -3n], ['-7 % 3', 'cpp', -1n], ['-7 % 3', 'javascript', -1n],
    ['7 / 2', 'javascript', 3.5], ['8 / 2', 'javascript', 4n], ['Math.floor(7 / 2)', 'javascript', 3n],
    ['2 ** 3 ** 2', 'python', 512n], ['-2 ** 2', 'python', -4n], ['2 + 3 * 4 - 1', 'c', 13n], ['(2 + 3) * 4', 'java', 20n],
    ['10 - 4 - 3', 'c', 3n], ['100000000000000000000 + 1', 'python', 100000000000000000001n],
  ];
  for (const [text, language, value] of cases) assert.equal(run(text, language)?.value, value, `${language}: ${text}`);
});

test('recorded values are filled in where the names were', () => {
  assert.equal(run('rev * 10 + d', 'c', { rev: 12n, d: 3n })?.shown, '12 * 10 + 3');
  assert.equal(run('i * i <= n', 'c', { i: 5n, n: 29n })?.shown, '5 * 5 <= 29');
});

test('a name without a recorded value makes the whole calculation unknown', () => {
  assert.equal(run('a + b', 'python', { a: 1n })?.value, undefined);
  assert.equal(run('unknown(3) + 1', 'python')?.value, undefined);
});

test('what cannot be read is left alone, never guessed', () => {
  for (const [text, language] of [
    ['a & 1 == 0', 'c'],            // means a & (1 == 0), which is not what it looks like
    ['a < b < c', 'python'], ['x ? 1 : 2', 'java'], ['f"{n}"', 'python'], ['a.b(c)[0]', 'javascript'],
    ['[i for i in x]', 'python'], ['lambda x: x', 'python'], ['a = b', 'c'], ['n++ + 1', 'c'], ['', 'c'],
  ] as [string, TraceLanguage][]) assert.equal(parseExpression(text, language), null, text);
  for (const line of ['a = 1; b = a;', 'if (x) return 1;', 'int a = 1, b = 2;', 'foo();', '}']) {
    assert.equal(parseStatement(line, 'c'), null, line);
  }
});

test('the part of a condition the program never reached yields no remainder', () => {
  const r = run('n % 2 == 0 && n % 3 == 0', 'c', { n: 9n })!;
  assert.equal(r.value, false);
  assert.deepEqual(r.remainders.map((x) => x.divisor), ['2']);
  assert.equal(run('b != 0 and a % b == 0', 'python', { a: 4n, b: 0n })?.value, false);
});

test('two variables set together use the values from before the line', () => {
  const s = parseStatement('a, b = b, a % b', 'python');
  assert.ok(s?.kind === 'set' && s.targets.length === 2);
  const first = factsOf(load('py-gcd-tuple')).operations.filter((o) => o.remainders.length)[0];
  assert.deepEqual([first.shown, first.value], ['48 % 18', '12']);
});

test('a calculation that does not match the recording is not a fact', () => {
  const good = load('reverse.python');
  const step = good.steps.findIndex((_, i) => factsOf(good).operations.some((o) => o.index === i && o.target === 'rev' && o.value === '43'));
  // The same program, with one recorded value altered: rev is 44 where 4 * 10 + 3 would give 43.
  const bad = structuredClone(good);
  for (const s of bad.steps.slice(step, step + 1)) {
    for (const v of s.frames[0].locals) if (v.name === 'rev' && v.value.k === 'prim') v.value.v = '44';
  }
  assert.ok(factsOf(good).operations.some((o) => o.index === step && o.target === 'rev'));
  assert.ok(!factsOf(bad).operations.some((o) => o.index === step && o.target === 'rev'));
});

test("a function's result is the one it returned, matched by its arguments", () => {
  for (const language of ['python', 'c', 'cpp', 'java', 'javascript']) {
    const shown = factsOf(load(`strong.${language}`)).operations.filter((o) => o.target === 's' && o.before !== null).map((o) => `${o.shown} = ${o.value}`);
    assert.deepEqual(shown, ['0 + fact(145 % 10) = 120', '120 + fact(14 % 10) = 144', '144 + fact(1 % 10) = 145'], language);
  }
});

test('a condition and its return on one line are read from what happened next', () => {
  const checks = factsOf(load('cpp-prime-oneline')).checks.filter((c) => c.divides.length);
  assert.deepEqual(checks.map((c) => [c.shown, c.result]), [
    ['35 % 2 == 0', false], ['35 % 3 == 0', false], ['35 % 4 == 0', false], ['35 % 5 == 0', true]]);
});
