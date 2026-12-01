import type { Step, SubscriptInfo, Trace, Value } from '../../../shared/trace';
import { lookup } from './arrays';
import { allDecisions } from './controlFlow';
import { changesAt } from './diff';
import { formatValue, intValue } from './format';

/**
 * What a sorting program is doing to one list, read from the recorded trace.
 *
 * Nothing here knows how any sorting algorithm works. A comparison is a
 * condition, found in the syntax tree, that reads two positions of this list;
 * the positions come from the variables in the snapshot, and the result comes
 * from where execution actually went next. A swap is two positions that
 * exchanged values between two snapshots. A position is marked sorted only
 * when the recording shows it is never compared or changed again and the list
 * finished in order.
 */

export interface Comparison {
  /** Snapshot where the condition was about to run. */
  checkedAt: number;
  /** Snapshot where its result became visible. */
  index: number;
  line: number;
  code: string;
  positions: [number, number];
  values: [string, string];
  result: boolean;
}

export interface SortView {
  objectId: number;
  /** The two positions the condition about to run reads, with their current values. */
  comparing: { positions: [number, number]; values: [string, string]; code: string } | null;
  /** The newest comparison whose result is already visible at this step. */
  lastComparison: Comparison | null;
  /** The comparison whose result became visible at exactly this step. */
  justCompared: Comparison | null;
  /** Two positions that exchanged values in the line that just ran. */
  swapped: { positions: [number, number]; values: [string, string] } | null;
  comparisons: number;
  swaps: number;
  /** Positions that hold their final value and are never compared or changed again. */
  sorted: number[];
  order: 'ascending' | 'descending' | null;
  /** Why no position can be marked sorted, when that is the case. */
  sortedNote: string | null;
}

interface Analysis {
  comparisons: Comparison[];
  swaps: { index: number; positions: [number, number] }[];
  /** Last snapshot at which each position was read by a subscript or changed. */
  lastTouch: number[];
  order: 'ascending' | 'descending' | null;
  sortedNote: string | null;
}

function itemsOf(step: Step | undefined, objectId: number): Value[] | null {
  const object = step?.heap[String(objectId)];
  return object && object.type !== 'dict' ? object.items : null;
}

/** Positions of this list that the subscripts on `step.line` read. */
function positionsAt(step: Step, objectId: number, subscripts: SubscriptInfo[]): number[] {
  const items = itemsOf(step, objectId);
  if (!items) return [];
  const found: number[] = [];
  for (const s of subscripts) {
    if (s.line !== step.line) continue;
    const owner = lookup(step.frames, s.array);
    if (owner?.k !== 'ref' || owner.id !== objectId) continue;
    const base = s.name === null ? 0 : intValue(lookup(step.frames, s.name));
    if (base === null) continue;
    const raw = base + s.offset;
    const at = raw < 0 ? raw + items.length : raw;
    if (at >= 0 && at < items.length) found.push(at);
  }
  return found;
}

/** The condition on this line, if it reads two different positions of the list. */
function comparedPair(trace: Trace, step: Step, objectId: number): { positions: [number, number]; code: string } | null {
  if (step.event !== 'line') return null;
  const branch = trace.structure.branches.find((b) => b.line === step.line && b.bodyStart !== b.line);
  if (!branch) return null;
  const read = [...new Set(positionsAt(step, objectId, trace.structure.subscripts))];
  if (read.length !== 2) return null;
  return { positions: [read[0], read[1]], code: branch.test };
}

function orderOf(items: Value[]): 'ascending' | 'descending' | 'mixed' | 'unknown' {
  const numeric = items.every((v) => v.k === 'prim' && (v.t === 'int' || v.t === 'float'));
  const text = items.every((v) => v.k === 'prim' && v.t === 'str');
  if (!numeric && !text) return 'unknown';
  const keys = items.map((v) => (v.k === 'prim' ? v.v : ''));
  const compare = (a: string, b: string) => (numeric ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0);
  let up = true;
  let down = true;
  for (let i = 1; i < keys.length; i++) {
    const c = compare(keys[i - 1], keys[i]);
    if (c > 0) up = false;
    if (c < 0) down = false;
  }
  return up ? 'ascending' : down ? 'descending' : 'mixed';
}

const cache = new WeakMap<Trace, Map<number, Analysis | null>>();

function analyse(trace: Trace, objectId: number): Analysis | null {
  let perTrace = cache.get(trace);
  if (!perTrace) cache.set(trace, (perTrace = new Map()));
  if (perTrace.has(objectId)) return perTrace.get(objectId)!;

  const decisions = allDecisions(trace);
  const comparisons: Comparison[] = [];
  const swaps: Analysis['swaps'] = [];
  const lastTouch: number[] = [];
  const touch = (at: number, index: number) => { lastTouch[at] = Math.max(lastTouch[at] ?? -1, index); };

  trace.steps.forEach((step, index) => {
    const items = itemsOf(step, objectId);
    if (!items) return;

    if (step.event === 'line' || step.event === 'exception') {
      positionsAt(step, objectId, trace.structure.subscripts).forEach((at) => touch(at, index));
    }
    const before = itemsOf(trace.steps[index - 1], objectId);
    if (before) {
      const previous = trace.steps[index - 1];
      items.forEach((value, at) => {
        if (!before[at] || formatValue(before[at], previous.heap) !== formatValue(value, step.heap)) touch(at, index);
      });
    }
    for (let at = before?.length ?? 0; at < items.length; at++) touch(at, index);

    const swap = changesAt(trace, index).find((c) => c.kind === 'mutate' && c.objectId === objectId);
    if (swap?.kind === 'mutate' && swap.swapped) swaps.push({ index, positions: swap.swapped });

    const pair = comparedPair(trace, step, objectId);
    const decision = pair && decisions.find((d) => d.checkedAt === index);
    if (pair && decision) {
      comparisons.push({
        checkedAt: index, index: decision.index, line: step.line, code: pair.code, positions: pair.positions,
        values: [formatValue(items[pair.positions[0]], step.heap), formatValue(items[pair.positions[1]], step.heap)],
        result: decision.result,
      });
    }
  });

  if (!comparisons.length && !trace.steps.some((s) => comparedPair(trace, s, objectId))) {
    perTrace.set(objectId, null);
    return null;
  }

  let order: Analysis['order'] = null;
  let sortedNote: string | null = null;
  const final = itemsOf(trace.steps[trace.steps.length - 1], objectId);
  if (trace.status !== 'completed') {
    sortedNote = trace.status === 'error'
      ? 'The program stopped with an error, so no position is marked as sorted.'
      : 'The recording stopped early, so no position is marked as sorted.';
  } else if (!final) {
    sortedNote = 'This list no longer exists when the program ends, so no position is marked as sorted.';
  } else {
    const found = orderOf(final);
    if (found === 'ascending' || found === 'descending') order = found;
    else sortedNote = found === 'mixed'
      ? 'This list did not end up in order, so no position is marked as sorted.'
      : 'This list holds values that cannot be put in order, so no position is marked as sorted.';
  }

  const result = { comparisons, swaps, lastTouch, order, sortedNote };
  perTrace.set(objectId, result);
  return result;
}

/** The sorting view of one list at one step, or null if no condition ever compares two of its positions. */
export function sortView(trace: Trace, index: number, objectId: number): SortView | null {
  const analysis = analyse(trace, objectId);
  const step = trace.steps[index];
  const items = itemsOf(step, objectId);
  if (!analysis || !step || !items) return null;

  const pair = comparedPair(trace, step, objectId);
  const visible = analysis.comparisons.filter((c) => c.index <= index);
  const swap = analysis.swaps.find((s) => s.index === index);

  const sorted = analysis.order === null ? [] : items.map((_, at) => at)
    .filter((at) => index > (analysis.lastTouch[at] ?? -1));

  return {
    objectId,
    comparing: pair && {
      positions: pair.positions,
      values: [formatValue(items[pair.positions[0]], step.heap), formatValue(items[pair.positions[1]], step.heap)],
      code: pair.code,
    },
    lastComparison: visible[visible.length - 1] ?? null,
    justCompared: visible.find((c) => c.index === index) ?? null,
    swapped: swap ? {
      positions: swap.positions,
      values: [formatValue(items[swap.positions[0]], step.heap), formatValue(items[swap.positions[1]], step.heap)],
    } : null,
    comparisons: visible.length,
    swaps: analysis.swaps.filter((s) => s.index <= index).length,
    sorted,
    order: analysis.order,
    sortedNote: analysis.sortedNote,
  };
}

/** Every comparison and swap the trace records for this list, oldest first. For tests and summaries. */
export function sortHistory(trace: Trace, objectId: number) {
  const analysis = analyse(trace, objectId);
  return analysis ? { comparisons: analysis.comparisons, swaps: analysis.swaps } : null;
}
