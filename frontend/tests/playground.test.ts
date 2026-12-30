/** Stage 6.1: what "Write your own code" keeps between visits, and what it never keeps. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyDraft, PYTHON_STARTER, readDraft, writeDraft } from '../src/core/playground';
import { LANGUAGES } from '../src/data/languages';

const starters = Object.fromEntries(LANGUAGES.filter((l) => l.starter).map((l) => [l.id, l.starter]));
const fresh = emptyDraft(starters);

test('a first visit starts in Python with a small runnable program and every language has a starter', () => {
  assert.equal(fresh.language, 'python');
  assert.equal(fresh.code.python, PYTHON_STARTER);
  for (const l of LANGUAGES) assert.ok(typeof fresh.code[l.id] === 'string', l.id);
  assert.equal(fresh.stdin, '');
});

test('a saved draft comes back exactly, per language', () => {
  const draft = { language: 'java' as const, code: { ...fresh.code, python: 'x = 1\n', java: 'class A {}\n' }, stdin: '5\n' };
  assert.deepEqual(readDraft(writeDraft(draft), fresh), draft);
});

test('only code and input are stored, never a recording', () => {
  const stored = JSON.parse(writeDraft({ ...fresh, code: { python: 'print(1)\n' } }));
  assert.deepEqual(Object.keys(stored).sort(), ['code', 'language', 'stdin']);
  const smuggled = readDraft(JSON.stringify({ language: 'python', code: { python: 'a' }, stdin: '', trace: { steps: [] } }), fresh);
  assert.ok(!('trace' in smuggled));
});

test('damaged or foreign storage falls back safely', () => {
  for (const raw of [null, '', 'not json', '[]', '42', 'null']) assert.deepEqual(readDraft(raw, fresh), fresh, String(raw));
  const odd = readDraft(JSON.stringify({ language: 'rust', code: { python: 7, cpp: 'int main() {}' }, stdin: 3 }), fresh);
  assert.equal(odd.language, 'python');
  assert.equal(odd.code.python, PYTHON_STARTER);
  assert.equal(odd.code.cpp, 'int main() {}');
  assert.equal(odd.stdin, '');
});

test('an oversized stored program is ignored rather than loaded', () => {
  const huge = 'x'.repeat(70_000);
  assert.equal(readDraft(JSON.stringify({ language: 'python', code: { python: huge }, stdin: '' }), fresh).code.python, PYTHON_STARTER);
});
