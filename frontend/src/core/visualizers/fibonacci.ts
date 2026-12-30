import type { Step, Trace, Value } from '../../../../shared/trace';
import { lineThatRan, topFrame } from '../diff';
import { sourceLine } from '../explain';
import { formatValue } from '../format';
import type { Visualizer } from './types';

/**
 * Fibonacci, recognised from what the values did, in the three ways programs
 * usually build it:
 *
 * - list:      a list that grows (or is filled) with items that each equal the
 *              sum of the two items before them;
 * - variable:  a variable whose successive values each equal the sum of its
 *              two previous values (`a, b = b, a + b`, or a temporary);
 * - recursion: a function of one whole number whose recorded results satisfy
 *              f(n) = f(n - 1) + f(n - 2).
 *
 * Every rule is checked against every relevant step of the recording, and one
 * counterexample rules the pattern out, so a different algorithm is never drawn
 * as Fibonacci. Numbers are compared as BigInt, so large terms stay exact.
 */

export type FibMode = 'list' | 'variable' | 'recursion';

export interface FibCard {
  position: number;
  /** The recorded value, or null for a slot whose value is not known at this step. */
  value: string | null;
  label: string;
  role: 'current' | 'operand' | 'result' | null;
}

export interface FibOperand { label: string; value: string }

export interface FibAddition {
  left: FibOperand;
  right: FibOperand;
  /** Null while the addition is about to happen: the result is not shown before it exists. */
  result: FibOperand | null;
  state: 'pending' | 'done';
  /** The recursion computed a number it had already computed before. */
  repeat: boolean;
}

export interface FibView {
  mode: FibMode;
  /** Where the sequence lives, for the panel's caption. */
  source: string;
  cards: FibCard[];
  addition: FibAddition | null;
  /** The position that joined the sequence at exactly this step, so it can animate in. */
  entered: number | null;
  /** The line whose execution produced this step. */
  line: { number: number; code: string } | null;
  /** Whole-number variables of the running code, as recorded at this step. */
  variables: { name: string; value: string }[];
}

// --------------------------------------------------------------- helpers

function int(value: Value | undefined): bigint | null {
  if (!value || value.k !== 'prim' || value.t !== 'int') return null;
  try { return BigInt(value.v); } catch { return null; }
}

function listItems(step: Step, id: number): Value[] | null {
  const object = step.heap[String(id)];
  return object && object.type === 'list' ? object.items : null;
}

function wholeNumbers(step: Step): { name: string; value: string }[] {
  return topFrame(step).locals
    .filter((v) => int(v.value) !== null)
    .map((v) => ({ name: v.name, value: formatValue(v.value, step.heap) }));
}

function ranLine(trace: Trace, index: number): FibView['line'] {
  const ran = lineThatRan(trace, index);
  return ran ? { number: ran.line, code: sourceLine(trace, ran.line) } : null;
}

// ------------------------------------------------------------------ list

interface ListEvent { index: number; position: number }
interface ListFound { mode: 'list'; objectId: number; events: ListEvent[] }

/** A list whose new items each equal the sum of the two items before them. */
function detectList(trace: Trace): ListFound | null {
  const events = new Map<number, ListEvent[]>();
  const broken = new Set<number>();
  for (let i = 1; i < trace.steps.length; i++) {
    const before = trace.steps[i - 1];
    const after = trace.steps[i];
    for (const key of Object.keys(after.heap)) {
      const id = Number(key);
      const was = listItems(before, id);
      const now = listItems(after, id);
      if (!was || !now) continue;
      let position: number | null = null;
      if (now.length === was.length + 1 && was.every((v, k) => formatValue(v, before.heap) === formatValue(now[k], after.heap))) {
        position = was.length;                       // appended
      } else if (now.length === was.length) {
        const changed = now.map((_, k) => k).filter((k) => formatValue(was[k], before.heap) !== formatValue(now[k], after.heap));
        if (changed.length === 1) position = changed[0]; // one position written
      }
      if (position === null || position < 2) continue; // seeds and other edits are not checked
      const [a, b, c] = [int(now[position - 2]), int(now[position - 1]), int(now[position])];
      if (a === null || b === null || c === null) continue;
      if (a + b === c) {
        const list = events.get(id) ?? [];
        list.push({ index: i, position });
        events.set(id, list);
      } else broken.add(id);
    }
  }
  let best: ListFound | null = null;
  for (const [objectId, found] of events) {
    if (broken.has(objectId) || found.length < 2) continue;
    // A row of a table is part of that table, not a sequence of its own.
    const isRow = trace.steps.some((s) => Object.values(s.heap).some((o) => o.type === 'list'
      && o.items.some((v) => v.k === 'ref' && v.id === objectId)));
    if (isRow) continue;
    // The sequence must start the way Fibonacci starts: 0, 1 or 1, 1 or 1, 2.
    const seeds = listItems(trace.steps[found[0].index], objectId)?.slice(0, 2).map(int) ?? [];
    const [s0, s1] = seeds;
    const start = s0 !== undefined && s0 !== null && s1 !== undefined && s1 !== null ? `${s0},${s1}` : '';
    if (!['0,1', '1,1', '1,2'].includes(start)) continue;
    if (!best || found.length > best.events.length) best = { mode: 'list', objectId, events: found };
  }
  return best;
}

function listName(step: Step, id: number): string {
  for (let f = step.frames.length - 1; f >= 0; f--) {
    const hit = step.frames[f].locals.find((v) => v.value.k === 'ref' && v.value.id === id);
    if (hit) return hit.name;
  }
  return 'the list';
}

function listView(trace: Trace, index: number, found: ListFound): FibView {
  const step = trace.steps[index];
  const items = listItems(step, found.objectId) ?? [];
  const name = listName(step, found.objectId);
  const filled = new Set(found.events.filter((e) => e.index <= index).map((e) => e.position));
  const at = found.events.find((e) => e.index === index) ?? null;
  const next = found.events.find((e) => e.index === index + 1) ?? null;
  const shown = (p: number) => p < 2 || filled.has(p);
  const label = (p: number) => `${name}[${p}]`;
  const value = (p: number) => (p < items.length ? formatValue(items[p], step.heap) : '');

  let addition: FibAddition | null = null;
  if (at) {
    addition = {
      left: { label: label(at.position - 2), value: value(at.position - 2) },
      right: { label: label(at.position - 1), value: value(at.position - 1) },
      result: { label: label(at.position), value: value(at.position) },
      state: 'done', repeat: false,
    };
  } else if (next) {
    // The next step adds these two. Only values already recorded are shown.
    const p = next.position;
    if (p - 1 < items.length) {
      addition = {
        left: { label: label(p - 2), value: value(p - 2) },
        right: { label: label(p - 1), value: value(p - 1) },
        result: null, state: 'pending', repeat: false,
      };
    }
  }
  const operands = addition ? [addition.left.label, addition.right.label] : [];
  const latest = [...filled].reduce((m, p) => Math.max(m, p), items.length >= 2 ? 1 : items.length - 1);
  const cards: FibCard[] = items.map((_, p) => ({
    position: p,
    value: shown(p) ? value(p) : null,
    label: label(p),
    role: at && p === at.position ? 'result'
      : operands.includes(label(p)) ? 'operand'
      : !at && p === latest ? 'current' : null,
  }));
  return {
    mode: 'list', source: `the list \`${name}\``, cards, addition, entered: at ? at.position : null,
    line: ranLine(trace, index), variables: wholeNumbers(step),
  };
}

// -------------------------------------------------------------- variable

interface VariableFound { mode: 'variable'; frameId: number; name: string; changes: { index: number; value: bigint; text: string }[] }

/** A variable whose values, in the order it held them, each equal the sum of the two before. */
function detectVariable(trace: Trace): VariableFound | null {
  const histories = new Map<string, VariableFound['changes']>();
  const lastSeen = new Map<string, string>();
  trace.steps.forEach((step, index) => {
    for (const frame of step.frames) {
      for (const { name, value } of frame.locals) {
        const n = int(value);
        if (n === null || value.k !== 'prim') continue;
        const key = `${frame.id}\u0000${name}`;
        if (lastSeen.get(key) === value.v) continue;
        lastSeen.set(key, value.v);
        const list = histories.get(key) ?? [];
        list.push({ index, value: n, text: value.v });
        histories.set(key, list);
      }
    }
  });
  let best: VariableFound | null = null;
  for (const [key, changes] of histories) {
    if (changes.length < 4) continue;
    const ok = changes.every((c, k) => k < 2 || changes[k - 2].value + changes[k - 1].value === c.value);
    if (!ok) continue;
    const [frameId, name] = key.split('\u0000');
    if (!best || changes.length > best.changes.length) best = { mode: 'variable', frameId: Number(frameId), name, changes };
  }
  return best;
}

function variableView(trace: Trace, index: number, found: VariableFound): FibView {
  const step = trace.steps[index];
  const known = found.changes.filter((c) => c.index <= index);
  const atK = found.changes.findIndex((c) => c.index === index);
  const nextK = found.changes.findIndex((c) => c.index === index + 1);
  const label = (k: number) => `value ${k + 1} of \`${found.name}\``;
  // Which variable held an operand just before the addition, when one did.
  const holder = (before: Step, value: string, avoid: string): string | null => {
    const frame = before.frames.find((f) => f.id === found.frameId);
    return frame?.locals.find((v) => v.name !== avoid && v.value.k === 'prim' && v.value.v === value)?.name ?? null;
  };
  const operand = (k: number, before: Step, isRight: boolean): FibOperand => {
    const text = found.changes[k].text;
    const named = isRight ? found.name : holder(before, text, found.name);
    return { label: named ? `\`${named}\`` : label(k), value: text };
  };

  let addition: FibAddition | null = null;
  if (atK >= 2) {
    const before = trace.steps[index - 1];
    addition = {
      left: operand(atK - 2, before, false), right: operand(atK - 1, before, true),
      result: { label: `new \`${found.name}\``, value: found.changes[atK].text }, state: 'done', repeat: false,
    };
  } else if (nextK >= 2) {
    addition = {
      left: operand(nextK - 2, step, false), right: operand(nextK - 1, step, true),
      result: null, state: 'pending', repeat: false,
    };
  }
  const k = atK >= 2 ? atK : nextK >= 2 ? nextK : -1;
  const cards: FibCard[] = known.map((c, p) => ({
    position: p, value: c.text, label: `value ${p + 1}`,
    role: p === atK && atK >= 2 ? 'result' : k >= 0 && (p === k - 1 || p === k - 2) ? 'operand'
      : atK < 2 && p === known.length - 1 ? 'current' : null,
  }));
  return {
    mode: 'variable', source: `the values \`${found.name}\` has held, in order`, cards, addition,
    entered: atK >= 2 ? atK : null, line: ranLine(trace, index), variables: wholeNumbers(step),
  };
}

// ------------------------------------------------------------- recursion

interface Call { frameId: number; parentId: number | null; n: bigint; callIndex: number; returnIndex: number | null; value: bigint | null; text: string | null }
interface RecursionFound { mode: 'recursion'; name: string; calls: Call[] }

/** A function of one whole number whose recorded results satisfy f(n) = f(n-1) + f(n-2). */
function detectRecursion(trace: Trace): RecursionFound | null {
  const byName = new Map<string, Call[]>();
  const byFrame = new Map<number, Call>();
  trace.steps.forEach((step, index) => {
    const frame = topFrame(step);
    if (step.event === 'call') {
      const numbers = frame.locals.filter((v) => int(v.value) !== null);
      if (frame.locals.length !== 1 || numbers.length !== 1) return;
      const parent = step.frames.length > 1 ? step.frames[step.frames.length - 2].id : null;
      const call: Call = { frameId: frame.id, parentId: parent, n: int(numbers[0].value)!, callIndex: index, returnIndex: null, value: null, text: null };
      byFrame.set(frame.id, call);
      byName.set(frame.name, [...(byName.get(frame.name) ?? []), call]);
    } else if (step.event === 'return') {
      const call = byFrame.get(frame.id);
      const value = int(step.returnValue);
      if (call && value !== null && step.returnValue?.k === 'prim') {
        call.returnIndex = index; call.value = value; call.text = step.returnValue.v;
      }
    }
  });
  let best: RecursionFound | null = null;
  let bestChecks = 0;
  for (const [name, calls] of byName) {
    const results = new Map<string, bigint>();
    let consistent = true;
    for (const c of calls) {
      if (c.value === null) continue;
      const key = c.n.toString();
      if (results.has(key) && results.get(key) !== c.value) consistent = false;
      results.set(key, c.value);
    }
    if (!consistent) continue;
    let checks = 0;
    let broken = false;
    for (const [key, value] of results) {
      const n = BigInt(key);
      const a = results.get((n - 1n).toString());
      const b = results.get((n - 2n).toString());
      if (a === undefined || b === undefined) continue;
      if (a + b === value) checks++; else broken = true;
    }
    // Calls must also recurse into themselves, or it is a lookup, not recursion.
    const recursive = calls.some((c) => c.parentId !== null && byFrame.get(c.parentId) !== undefined && calls.includes(byFrame.get(c.parentId)!));
    if (broken || checks < 2 || !recursive) continue;
    if (checks > bestChecks) { best = { mode: 'recursion', name, calls }; bestChecks = checks; }
  }
  return best;
}

function recursionView(trace: Trace, index: number, found: RecursionFound): FibView {
  const step = trace.steps[index];
  const label = (n: bigint) => `${found.name}(${n})`;
  const started = found.calls.filter((c) => c.callIndex <= index);
  const returned = started.filter((c) => c.returnIndex !== null && c.returnIndex <= index);
  const firstReturn = new Map<string, Call>();
  for (const c of [...returned].sort((x, y) => x.returnIndex! - y.returnIndex!)) {
    if (!firstReturn.has(c.n.toString())) firstReturn.set(c.n.toString(), c);
  }
  const top = found.calls.find((c) => c.frameId === topFrame(step).id && c.callIndex <= index && (c.returnIndex === null || c.returnIndex >= index));
  const returning = found.calls.find((c) => c.returnIndex === index) ?? null;
  const nextReturn = found.calls.find((c) => c.returnIndex === index + 1) ?? null;

  // The results this call received from the calls it made, as recorded.
  const childResults = (call: Call, upTo: number) => found.calls
    .filter((c) => c.parentId === call.frameId && c.returnIndex !== null && c.returnIndex <= upTo)
    .sort((x, y) => (y.n > x.n ? 1 : y.n < x.n ? -1 : 0));
  const additionFor = (call: Call, upTo: number, state: FibAddition['state']): FibAddition | null => {
    const kids = childResults(call, upTo);
    const left = kids.find((c) => c.n === call.n - 1n);
    const right = kids.find((c) => c.n === call.n - 2n);
    if (!left || !right) return null; // a base case, or results not from two inner calls
    const first = firstReturn.get(call.n.toString());
    return {
      left: { label: label(left.n), value: left.text! },
      right: { label: label(right.n), value: right.text! },
      result: state === 'done' ? { label: label(call.n), value: call.text! } : null,
      state, repeat: state === 'done' && first !== undefined && first.frameId !== call.frameId,
    };
  };
  const addition = returning ? additionFor(returning, index, 'done')
    : nextReturn && top && nextReturn.frameId === top.frameId ? additionFor(nextReturn, index, 'pending') : null;

  const highest = started.reduce((m, c) => (c.n > m ? c.n : m), -1n);
  const cards: FibCard[] = [];
  for (let n = 0n; n <= highest; n++) {
    const known = firstReturn.get(n.toString());
    const isOperand = addition && (addition.left.label === label(n) || addition.right.label === label(n));
    cards.push({
      position: Number(n), value: known ? known.text : null, label: label(n),
      role: returning && returning.n === n ? 'result' : isOperand ? 'operand' : top && top.n === n ? 'current' : null,
    });
  }
  const entered = returning && firstReturn.get(returning.n.toString())?.frameId === returning.frameId ? Number(returning.n) : null;
  return {
    mode: 'recursion', source: `the results \`${found.name}\` returned`, cards, addition, entered,
    line: ranLine(trace, index), variables: wholeNumbers(step),
  };
}

// ----------------------------------------------------------- the plug-in

export type FibFound = ListFound | VariableFound | RecursionFound;

export const fibonacciVisualizer: Visualizer<FibFound, FibView> = {
  id: 'fibonacci',
  name: 'Fibonacci sequence',
  detect(trace) {
    return detectList(trace) ?? detectRecursion(trace) ?? detectVariable(trace);
  },
  view(trace, index, found) {
    const at = Math.max(0, Math.min(index, trace.steps.length - 1));
    if (found.mode === 'list') return listView(trace, at, found);
    if (found.mode === 'recursion') return recursionView(trace, at, found);
    return variableView(trace, at, found);
  },
};
