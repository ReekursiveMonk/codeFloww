/** The browser's side of the AI endpoints: what is sent, what is shown, and that no key is involved. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import type { Trace } from '../../shared/trace';
import { aiAsk, aiStatus, aiTutor } from '../src/data/ai';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const trace = JSON.parse(readFileSync(new URL('../src/data/traces/sum-list.json', import.meta.url), 'utf8')) as Trace;

function answerWith(body: unknown, status = 200) {
  const sent: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return sent;
}

test('a question goes to the CodeFlow backend with the recording, the step and nothing secret', async () => {
  const sent = answerWith({ source: 'ai', text: 'It adds each number.', provider: 'groq', model: 'm' });
  const r = await aiAsk(trace, 4, 'Why?');
  assert.ok(r.ok && r.value.text === 'It adds each number.');
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /^http:\/\/localhost:8000\/api\/ai\/ask$/);
  const body = JSON.parse(String(sent[0].init.body));
  assert.deepEqual(Object.keys(body).sort(), ['question', 'stepIndex', 'trace']);
  assert.deepEqual(body.trace, trace);
  assert.deepEqual(Object.keys(sent[0].init.headers as object), ['Content-Type']);
});

test('a fallback keeps its note, so the reason is shown', async () => {
  answerWith({ source: 'rules', text: '', note: "The AI's request limit is reached. Try again in 7 seconds.", rules: { index: 4, title: 'After line 5', details: [], next: '' } });
  const r = await aiAsk(trace, 4, 'Why?');
  assert.ok(r.ok && r.value.source === 'rules' && r.value.note?.includes('7 seconds'));
});

test('a refused request is a failure with a reason, never a blank answer', async () => {
  answerWith({ detail: 'That step is not in this recording.' }, 400);
  const refused = await aiAsk(trace, 999, 'Why?');
  assert.ok(!refused.ok && refused.failure.message === 'That step is not in this recording.');
  answerWith({ detail: [{ loc: ['body', 'question'], msg: 'too long' }] }, 422);
  const invalid = await aiTutor('bfs', 'x'.repeat(700));
  assert.ok(!invalid.ok && invalid.failure.message.includes('too long'));
});

test('an unreachable backend is reported, not thrown', async () => {
  globalThis.fetch = (async () => { throw new TypeError('failed to fetch'); }) as typeof fetch;
  const r = await aiStatus();
  assert.ok(!r.ok && r.failure.kind === 'offline');
});

test('the frontend source names no AI key and no AI host', () => {
  const root = new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  for (const file of readdirSync(decodeURIComponent(root), { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file)) continue;
    assert.doesNotMatch(readFileSync(join(decodeURIComponent(root), file), 'utf8'), /API_KEY|gsk_|api\.groq\.com/, file);
  }
});
