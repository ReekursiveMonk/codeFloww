import type { Frame, Step, Trace, Value } from '../../../shared/trace';
import { evaluate, parseExpression, parseStatement, write as sourceOf, type Environment, type Node, type Remainder, type Val } from './arithmetic';
import { allDecisions } from './controlFlow';
import { lineThatRan, topFrame } from './diff';
import { formatValue } from './format';

/**
 * The calculations and conditions of a recording, with the values they used.
 *
 * Everything here is confirmed twice: the operands are recorded values, and
 * what they come to must be what the recording shows happened next (the
 * variable's new value, the value returned, the way a condition went). A line
 * that does not confirm produces no fact, so a view built on facts can leave
 * something out but cannot show a calculation that did not happen.
 */

export interface Operation {
  /** The step at which its result became visible. */
  index: number;
  line: number;
  frameId: number;
  /** What was set: a variable as the program writes it, or null for a returned or printed value. */
  target: string | null;
  kind: 'set' | 'return' | 'print';
  /** The right-hand side as written, and with the recorded values in it. */
  source: string;
  shown: string;
  value: string;
  /** What the target held before, or null when it is new. */
  before: string | null;
  remainders: Remainder[];
  /** The right-hand side, for views that look at its form. */
  expression: Node;
}

export interface Check {
  /** The step at which the outcome became visible, and the one before it was made. */
  index: number;
  checkedAt: number;
  line: number;
  frameId: number;
  code: string;
  shown: string;
  result: boolean;
  /** Remainders compared with zero: "does this divide that?" */
  divides: (Remainder & { yes: boolean })[];
}

export interface Facts { operations: Operation[]; checks: Check[] }

/** A recorded value as something to calculate with. */
export function readValue(value: Value | undefined): Val | undefined {
  if (!value || value.k !== 'prim') return undefined;
  if (value.t === 'int') { try { return BigInt(value.v); } catch { return undefined; } }
  if (value.t === 'float') { const n = Number(value.v); return Number.isNaN(n) ? undefined : n; }
  if (value.t === 'bool') return /^true$/i.test(value.v);
  if (value.t === 'str') {
    const m = /^(['"])([^\\]*)\1$/.exec(value.v);
    return m ? m[2] : undefined;
  }
  return undefined;
}

/** Whether a calculated value is the recorded one. C, C++ and Java cut a decimal to fit a whole-number variable. */
function agrees(calculated: Val, recorded: Value | undefined): boolean {
  const value = readValue(recorded);
  if (value === undefined) return false;
  if (typeof calculated === 'number' && typeof value === 'bigint') return BigInt(Math.trunc(calculated)) === value;
  if (typeof calculated === 'number' && typeof value === 'number') {
    return calculated === value || Math.abs(calculated - value) <= Math.abs(value) * 1e-6;
  }
  if (typeof calculated === 'boolean' && typeof value === 'bigint') return value === (calculated ? 1n : 0n);
  return calculated == value; // eslint-disable-line eqeqeq
}

const local = (frame: Frame | undefined, name: string) => frame?.locals.find((v) => v.name === name)?.value;

function find(step: Step, frame: Frame, name: string): Value | undefined {
  return local(frame, name) ?? local(step.frames[0], name);
}

function resolve(step: Step, frame: Frame, node: Node, at?: Val): Value | undefined {
  if (node.k === 'name' && at === undefined) return find(step, frame, node.name);
  if (node.k === 'index' && at === undefined) {
    const inner = node.at.k === 'lit' ? node.at.value : node.at.k === 'name' ? readValue(find(step, frame, node.at.name)) : undefined;
    return inner === undefined ? undefined : resolve(step, frame, node.list, inner);
  }
  const holder = node.k === 'name' ? find(step, frame, node.name) : resolve(step, frame, node);
  const object = holder?.k === 'ref' ? step.heap[String(holder.id)] : undefined;
  if (!object || at === undefined) return undefined;
  if (object.type === 'dict') return object.entries.find(([k]) => readValue(k) === at)?.[1];
  if ((object.type === 'list' || object.type === 'tuple') && typeof at === 'bigint') return object.items[Number(at < 0n ? BigInt(object.items.length) + at : at)];
  return undefined;
}

interface Returned { name: string; params: (Val | undefined)[]; value: Val | undefined; used: boolean }

/** The calls `frameId` made between two steps, with what each was given and gave back. */
function callsBetween(trace: Trace, frameId: number, from: number, to: number): Returned[] {
  const started = new Map<number, (Val | undefined)[]>();
  const out: Returned[] = [];
  for (let i = from + 1; i <= to; i++) {
    const step = trace.steps[i];
    const frame = topFrame(step);
    if (step.frames[step.frames.length - 2]?.id !== frameId) continue;
    if (step.event === 'call') started.set(frame.id, frame.locals.map((v) => readValue(v.value)));
    else if (step.event === 'return') {
      out.push({ name: frame.name.split('::').pop()!, params: started.get(frame.id) ?? [], value: readValue(step.returnValue), used: false });
    }
  }
  return out;
}

function environment(trace: Trace, step: Step, frame: Frame, calls: Returned[]): Environment {
  return {
    language: trace.language,
    name: (name) => readValue(find(step, frame, name)),
    index: (list, at) => readValue(resolve(step, frame, list, at)),
    call: (name, args) => {
      const short = name.split('.').pop();
      const hit = calls.find((c) => !c.used && c.name === short
        && args.every((a, i) => a === undefined || c.params[i] === undefined || a === c.params[i]));
      if (!hit) return undefined;
      hit.used = true;
      return hit.value;
    },
  };
}

/** The step at which the line that finished at `index` began: before any call it made. */
function beganAt(trace: Trace, index: number, frameId: number, line: number): number | null {
  for (let i = index - 1; i >= 0; i--) {
    const step = trace.steps[i];
    if (topFrame(step).id === frameId && step.event === 'line') return step.line === line ? i : null;
  }
  return null;
}

/** Whether a one-line `if (...) return x;` ran its body, judged by what followed; null when that does not tell. */
function sameLineOutcome(trace: Trace, at: number, line: number, test: string): { index: number; taken: boolean } | null {
  const frame = topFrame(trace.steps[at]);
  const text = trace.source.split('\n')[line - 1] ?? '';
  const body = text.slice(text.indexOf(test) + test.length).replace(/^\s*[):]\s*/, '').replace(/^\{\s*/, '');
  let next = at + 1;
  while (next < trace.steps.length && topFrame(trace.steps[next]).id !== frame.id
    && trace.steps[next].frames.some((f) => f.id === frame.id)) next++;
  const after = trace.steps[next];
  if (!after || after.event === 'exception' || topFrame(after).id !== frame.id) return null;
  if (/^return\b/.test(body)) {
    // Python and Java report the return itself; every recorder reports a different line when it did not happen.
    if (after.event === 'return') return { index: next, taken: true };
    return after.event === 'line' && after.line !== line ? { index: next, taken: false } : null;
  }
  if (after.event !== 'line') return null;
  if (/^break\b/.test(body)) {
    const loop = trace.structure.loops.filter((l) => l.line < line && l.endLine >= line).sort((a, b) => b.line - a.line)[0];
    return loop ? { index: next, taken: after.line < loop.line || after.line > loop.endLine } : null;
  }
  const set = parseStatement(body.replace(/\belse\b.*$/, ''), trace.language);
  if (set?.kind !== 'set' || set.targets[0].k !== 'name') return null;
  const [was, now] = [find(trace.steps[at], frame, set.targets[0].name), find(after, topFrame(after), set.targets[0].name)];
  return was && now ? { index: next, taken: formatValue(was, trace.steps[at].heap) !== formatValue(now, after.heap) } : null;
}

/** `n % i == 0`, `!(n % i)`, `n % 2 != 0`: remainders whose being zero is the question. */
function zeroTests(node: Node): Set<Node> {
  const out = new Set<Node>();
  const strip = (n: Node): Node => (n.k === 'group' ? strip(n.inner) : n);
  const visit = (n: Node, asked: boolean) => {
    if (n.k === 'group') visit(n.inner, asked);
    else if (n.k === 'unary' && (n.op === '!' || n.op === 'not')) visit(n.right, true);
    else if (n.k === 'binary') {
      if (['&&', '||', 'and', 'or'].includes(n.op)) { visit(n.left, true); visit(n.right, true); }
      else if (['==', '!=', '===', '!=='].includes(n.op)) {
        for (const [side, other] of [[strip(n.left), strip(n.right)], [strip(n.right), strip(n.left)]]) {
          if (side.k === 'binary' && side.op === '%' && other.k === 'lit' && other.value === 0n) out.add(side);
        }
      } else if (n.op === '%' && asked) out.add(n);
    }
  };
  visit(node, true);
  return out;
}

const cache = new WeakMap<Trace, Facts>();

/** Every confirmed calculation and condition, in the order they happened. */
export function factsOf(trace: Trace): Facts {
  const known = cache.get(trace);
  if (known) return known;
  const lines = trace.source.split('\n');
  const statements = new Map<number, ReturnType<typeof parseStatement>>();
  const statementOn = (line: number) => {
    if (!statements.has(line)) statements.set(line, parseStatement(lines[line - 1] ?? '', trace.language));
    return statements.get(line)!;
  };
  const operations: Operation[] = [];

  trace.steps.forEach((step, index) => {
    // A return statement: its value is on the return step itself.
    const top = topFrame(step);
    const ran = step.event === 'return' ? { line: step.line, frameId: top.id } : lineThatRan(trace, index);
    if (!ran) return;
    const statement = statementOn(ran.line);
    if (!statement || (statement.kind === 'return') !== (step.event === 'return')) return;
    const from = beganAt(trace, index, ran.frameId, ran.line);
    const now = step.frames.find((f) => f.id === ran.frameId);
    if (from === null || !now) return;
    const before = trace.steps[from];
    const was = topFrame(before);
    const env = environment(trace, before, was, callsBetween(trace, ran.frameId, from, index));
    const add = (kind: Operation['kind'], target: string | null, node: Node, recorded: Value | undefined, old: string | null) => {
      const done = evaluate(node, env);
      if (done.value === undefined || !agrees(done.value, recorded)) return;
      operations.push({
        index, line: ran.line, frameId: ran.frameId, target, kind, source: sourceOf(node), shown: done.shown,
        value: formatValue(recorded!, step.heap), before: old, remainders: done.remainders, expression: node,
      });
    };
    if (statement.kind === 'return') add('return', null, statement.value, step.returnValue, null);
    else if (statement.kind === 'set') {
      statement.targets.forEach((target, k) => {
        const old = resolve(before, was, target);
        add('set', sourceOf(target), statement.values[k], resolve(step, now, target), old ? formatValue(old, before.heap) : null);
      });
    } else {
      const text = step.stdout.slice(before.stdout.length).replace(/\n$/, '');
      const done = evaluate(statement.value, env);
      if (done.value === undefined || !text) return;
      const printed = typeof done.value === 'boolean' ? /^(true|false)$/i.test(text) && done.value === /^true$/i.test(text)
        : typeof done.value === 'string' ? false : text === String(done.value) || Number(text) === Number(done.value);
      if (printed) {
        operations.push({
          index, line: ran.line, frameId: ran.frameId, target: null, kind: 'print', source: sourceOf(statement.value), shown: done.shown,
          value: text, before: null, remainders: done.remainders, expression: statement.value,
        });
      }
    }
  });

  const checks: Check[] = [];
  const confirm = (test: string, line: number, frameId: number, at: number, index: number, result: boolean, read: Step) => {
    const node = parseExpression(test, trace.language);
    const frame = read.frames.find((f) => f.id === frameId);
    if (!node || !frame) return;
    const env = environment(trace, read, frame, callsBetween(trace, frameId, at, index));
    const done = evaluate(node, env);
    const value = typeof done.value === 'boolean' ? done.value : typeof done.value === 'bigint' ? done.value !== 0n : undefined;
    if (value !== result) return;
    const asked = zeroTests(node);
    const divides = [...asked].flatMap((n) => {
      const one = evaluate(n, env).remainders.at(-1);
      // Only remainders the condition really got to: `a and b` may stop after a.
      return one && done.remainders.some((r) => r.dividend === one.dividend && r.divisor === one.divisor && r.divisorName === one.divisorName)
        ? [{ ...one, yes: Number(one.remainder) === 0 }] : [];
    });
    checks.push({ index, checkedAt: at, line, frameId, code: test, shown: done.shown, result, divides });
  };
  for (const d of allDecisions(trace)) {
    if (d.kind !== 'for') confirm(d.code, d.line, d.frameId, d.checkedAt, d.index, d.result, trace.steps[d.checkedAt]);
    else {
      // `for (int i = 2; i * i <= n; i++)`: checked with the counter's new value.
      const middle = trace.language === 'python' ? undefined : d.code.replace(/^for\s*\(/, '').replace(/\)\s*$/, '').split(';')[1];
      if (middle?.trim()) confirm(middle.trim(), d.line, d.frameId, d.checkedAt, d.index, d.result, trace.steps[d.index]);
    }
  }
  const oneLine = trace.structure.branches.filter((b) => b.kind === 'if' && b.bodyStart === b.line);
  if (oneLine.length) {
    trace.steps.forEach((step, at) => {
      const branch = step.event === 'line' ? oneLine.find((b) => b.line === step.line) : undefined;
      if (!branch) return;
      const outcome = sameLineOutcome(trace, at, branch.line, branch.test);
      if (outcome) confirm(branch.test, branch.line, topFrame(step).id, at, outcome.index, outcome.taken, step);
    });
    checks.sort((a, b) => a.index - b.index || a.checkedAt - b.checkedAt);
  }

  const facts = { operations, checks };
  cache.set(trace, facts);
  return facts;
}

