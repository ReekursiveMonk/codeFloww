import type { Step, Trace, Value } from '../../../../shared/trace';
import { parts, type Node } from '../arithmetic';
import { hasLists } from '../arrays';
import { topFrame } from '../diff';
import { factsOf, readValue, type Check, type Operation } from '../facts';
import { formatValue, frameLabel } from '../format';
import type { Visualizer } from './types';

/**
 * Numbers being worked on: a total that grows, a number taken apart digit by
 * digit, a value written in another base, any sequence a variable goes through.
 *
 * Built only from core/facts.ts, so each calculation shown is one the
 * recording confirms, and each value is one a variable really held.
 */

export interface Calculation {
  line: number;
  /** `rev`, or what became of the value when nothing was set. */
  target: string | null;
  kind: Operation['kind'];
  source: string;
  /** The same calculation with the recorded values in it. */
  shown: string;
  value: string;
  before: string | null;
  /** It happened on the line that just ran. */
  now: boolean;
}

export interface Condition { line: number; code: string; shown: string; result: boolean }

/** A number whose digits are taken off the end one at a time, by dividing by its base. */
export interface DigitStrip {
  name: string;
  base: number;
  /** The digits as written in base 10; null for another base, which is shown as divisions instead. */
  digits: { text: string; state: 'left' | 'current' | 'taken' }[] | null;
  start: string;
  now: string;
  /** One line per division done so far. */
  divisions: { from: string; to: string; digit: string }[];
}

export interface Trail { name: string; values: string[]; hidden: number; fresh: boolean }

export interface NumberView {
  frame: string;
  calculation: Calculation | null;
  condition: Condition | null;
  strip: DigitStrip | null;
  trails: Trail[];
  /** The latest calculations, oldest first, across every function. */
  log: Calculation[];
  /** Counts kept in a list or dictionary, such as how often each digit occurs. */
  tally: { name: string; entries: { key: string; count: string; fresh: boolean }[] } | null;
}

export interface Peel { frameId: number; name: string; base: number; from: number; to: number; start: string; steps: { index: number; from: string; to: string }[] }

export interface NumberFound {
  peels: Peel[];
  /** Variables worth following, by function call. */
  trails: { frameId: number; name: string }[];
  tally: { frameId: number; name: string } | null;
}

const strip = (n: Node): Node => (n.k === 'group' ? strip(n.inner) : n);
const names = (n: Node) => parts(n).flatMap((p) => (p.k === 'name' ? [p.name] : []));

/** Setting a variable to a plain number or to another variable: worth no line in the working. */
export function isPlain(op: Operation): boolean {
  const e = strip(op.expression);
  return e.k === 'lit' || e.k === 'name' || (e.k === 'unary' && e.right.k === 'lit');
}

/** `i = i + 1`: a counter moving on. */
export function isCounting(op: Operation): boolean {
  const e = strip(op.expression);
  return e.k === 'binary' && (e.op === '+' || e.op === '-') && e.left.k === 'name' && e.left.name === op.target
    && e.right.k === 'lit' && e.right.value === 1n;
}

/** Divisions of a variable by 10, 2, 8 or 16 that go with taking a remainder by the same number. */
export function peelsOf(trace: Trace): Peel[] {
  const open = new Map<string, Peel>();
  const out: Peel[] = [];
  const bases = [10, 2, 8, 16].filter((b) => new RegExp(`%\\s*${b}\\b`).test(trace.source));
  for (const op of factsOf(trace).operations) {
    if (op.kind !== 'set' || !op.target) continue;
    const key = `${op.frameId}/${op.target}`;
    const base = op.before !== null && /^\d+$/.test(op.before) && /^\d+$/.test(op.value) && !isPlain(op)
      ? bases.find((b) => BigInt(op.before!) / BigInt(b) === BigInt(op.value)
        && parts(op.expression).some((n) => n.k === 'binary' && (n.op === '/' || n.op === '//') && strip(n.right).k === 'lit'
          && (strip(n.right) as { value: unknown }).value === BigInt(b)))
      : undefined;
    const last = open.get(key);
    if (base === undefined) { if (last) last.to = op.index - 1; open.delete(key); continue; }
    if (last && last.base === base && last.steps.at(-1)!.to === op.before) last.steps.push({ index: op.index, from: op.before!, to: op.value });
    else {
      if (last) last.to = op.index - 1;
      const peel: Peel = {
        frameId: op.frameId, name: op.target, base, from: firstHeld(trace, op), to: trace.steps.length, start: op.before!,
        steps: [{ index: op.index, from: op.before!, to: op.value }],
      };
      open.set(key, peel);
      out.push(peel);
    }
  }
  return out;
}

/** The step from which the variable held the value this division starts from. */
function firstHeld(trace: Trace, op: Operation): number {
  let from = op.index;
  while (from > 0) {
    const held = trace.steps[from - 1].frames.find((f) => f.id === op.frameId)?.locals.find((v) => v.name === op.target)?.value;
    if (!held || formatValue(held, trace.steps[from - 1].heap) !== op.before) break;
    from--;
  }
  return from;
}

/** Variables whose new value is worked out from their old one and something else, at least twice. */
export function trailsOf(trace: Trace): NumberFound['trails'] {
  const seen = new Map<string, { frameId: number; name: string; times: number }>();
  for (const op of factsOf(trace).operations) {
    if (op.kind !== 'set' || !op.target || op.before === null || isPlain(op) || isCounting(op)) continue;
    const used = names(op.expression);
    if (!used.includes(op.target)) continue;
    const e = strip(op.expression);
    const multiplies = parts(e).some((n) => n.k === 'binary' && !['+', '-'].includes(n.op));
    if (!multiplies && !used.some((n) => n !== op.target) && !parts(e).some((n) => n.k === 'call')) continue;
    const key = `${op.frameId}/${op.target}`;
    const hit = seen.get(key) ?? { frameId: op.frameId, name: op.target, times: 0 };
    hit.times++;
    seen.set(key, hit);
  }
  return [...seen.values()].filter((s) => s.times >= 2).map(({ frameId, name }) => ({ frameId, name }));
}

function tallyOf(trace: Trace): NumberFound['tally'] {
  const times = new Map<string, { frameId: number; name: string; n: number }>();
  for (let i = 1; i < trace.steps.length; i++) {
    const [was, now] = [trace.steps[i - 1], trace.steps[i]];
    const [old, frame] = [topFrame(was), topFrame(now)];
    if (old.id !== frame.id) continue;
    for (const v of frame.locals) {
      const before = old.locals.find((o) => o.name === v.name)?.value;
      if (v.value.k !== 'ref' || before?.k !== 'ref' || before.id !== v.value.id) continue;
      const [a, b] = [counts(before, was), counts(v.value, now)];
      if (!a || !b) continue;
      const changed = b.filter((e) => (a.find((x) => x.key === e.key)?.count ?? 0n) !== e.count);
      if (changed.length === 1 && changed[0].count - (a.find((x) => x.key === changed[0].key)?.count ?? 0n) === 1n) {
        const key = `${frame.id}/${v.name}`;
        const hit = times.get(key) ?? { frameId: frame.id, name: v.name, n: 0 };
        hit.n++;
        times.set(key, hit);
      }
    }
  }
  const best = [...times.values()].filter((t) => t.n >= 2).sort((x, y) => y.n - x.n)[0];
  return best ? { frameId: best.frameId, name: best.name } : null;
}

function counts(value: Value, step: Step): { key: string; count: bigint }[] | null {
  const object = value.k === 'ref' ? step.heap[String(value.id)] : undefined;
  const pairs: [string, Value][] | null = object?.type === 'dict' ? object.entries.map(([k, v]) => [formatValue(k, step.heap), v])
    : object?.type === 'list' ? object.items.map((v, i) => [String(i), v])
    : object?.type === 'object' ? object.fields.map((f) => [f.name, f.value]) : null;
  if (!pairs || pairs.length > 26) return null;
  const out = pairs.map(([key, v]) => ({ key, count: readValue(v) }));
  return out.every((e): e is { key: string; count: bigint } => typeof e.count === 'bigint') ? out : null;
}

function detect(trace: Trace): NumberFound | null {
  const peels = peelsOf(trace);
  const tally = peels.length ? tallyOf(trace) : null;
  const trails = trailsOf(trace);
  // A total over a list is told better by the list, with its positions.
  if (!peels.length && (!trails.length || hasLists(trace))) return null;
  return { peels, trails, tally };
}

// ------------------------------------------------------------------ view

const TRAIL = 10;
const LOG = 5;

function calculationOf(op: Operation, index: number): Calculation {
  return {
    line: op.line, target: op.target, kind: op.kind, source: op.source, shown: op.shown, value: op.value, before: op.before,
    now: op.index === index,
  };
}

/** The condition decided by the line that just ran. */
function conditionAt(checks: Check[], index: number, frameId: number): Condition | null {
  const c = checks.filter((x) => x.index === index && x.frameId === frameId).at(-1);
  return c ? { line: c.line, code: c.code, shown: c.shown, result: c.result } : null;
}

function stripAt(trace: Trace, index: number, peels: Peel[], frameId: number): DigitStrip | null {
  const peel = peels.filter((p) => p.frameId === frameId && p.from <= index && index <= p.to).at(-1);
  if (!peel) return null;
  const done = peel.steps.filter((s) => s.index <= index);
  const now = done.length ? done.at(-1)!.to : peel.start;
  const since = done.length ? done.at(-1)!.index : peel.from;
  // Its last digit has been read once a remainder of its present value has been taken.
  const read = factsOf(trace).operations.some((o) => o.frameId === frameId && o.index > since && o.index <= index
    && o.remainders.some((r) => r.dividendName === peel.name && r.divisor === String(peel.base)));
  const left = peel.start.length - done.length;
  return {
    name: peel.name, base: peel.base, start: peel.start, now,
    digits: peel.base !== 10 ? null : [...peel.start].map((text, i) => ({
      text, state: i >= left ? 'taken' : read && i === left - 1 ? 'current' : 'left',
    })),
    divisions: done.map((s) => ({ from: s.from, to: s.to, digit: (BigInt(s.from) % BigInt(peel.base)).toString(peel.base) })),
  };
}

function trailAt(trace: Trace, index: number, frameId: number, name: string): Trail | null {
  const values: string[] = [];
  let fresh = false;
  for (let i = 0; i <= index; i++) {
    const step = trace.steps[i];
    const v = step.frames.find((f) => f.id === frameId)?.locals.find((x) => x.name === name)?.value;
    if (!v || v.k !== 'prim') continue;
    const text = formatValue(v, step.heap);
    if (values.at(-1) !== text) { values.push(text); fresh = i === index; }
  }
  return values.length ? { name, values: values.slice(-TRAIL), hidden: Math.max(0, values.length - TRAIL), fresh } : null;
}

export function numberView(trace: Trace, index: number, found: NumberFound): NumberView {
  const step = trace.steps[index];
  const frame = topFrame(step);
  const { operations, checks } = factsOf(trace);
  const upTo = operations.filter((o) => o.index <= index);
  const worked = upTo.filter((o) => !isPlain(o) && !isCounting(o));
  const here = upTo.filter((o) => o.index === index);
  const now = here.find((o) => !isPlain(o) && !isCounting(o)) ?? here[0];
  const kept = found.tally && step.frames.find((f) => f.id === found.tally!.frameId)?.locals.find((v) => v.name === found.tally!.name)?.value;
  const held = kept ? counts(kept, step) : null;
  const past = index ? trace.steps[index - 1] : null;
  const pastKept = past?.frames.find((f) => f.id === found.tally?.frameId)?.locals.find((v) => v.name === found.tally?.name)?.value;
  const pastHeld = pastKept && past ? counts(pastKept, past) : null;
  return {
    frame: frameLabel(frame.name),
    calculation: now ? calculationOf(now, index) : null,
    condition: conditionAt(checks, index, frame.id),
    strip: stripAt(trace, index, found.peels, frame.id),
    trails: found.trails.filter((t) => t.frameId === frame.id && !found.peels.some((p) => p.frameId === t.frameId && p.name === t.name))
      .slice(0, 2).flatMap((t) => trailAt(trace, index, t.frameId, t.name) ?? []),
    log: worked.slice(-LOG).map((o) => calculationOf(o, index)),
    tally: held ? {
      name: found.tally!.name,
      entries: held.map((e) => ({ key: e.key, count: e.count.toString(), fresh: pastHeld !== null && (pastHeld.find((p) => p.key === e.key)?.count ?? 0n) !== e.count })),
    } : null,
  };
}

export const numberVisualizer: Visualizer<NumberFound, NumberView> = { id: 'numbers', name: 'Numbers step by step', detect, view: numberView };
