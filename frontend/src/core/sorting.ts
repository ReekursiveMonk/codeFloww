import type { Step, SubscriptInfo, Trace, Value } from '../../../shared/trace';
import { lookup, type ViewHints } from './arrays';
import { allDecisions } from './controlFlow';
import { changesAt, lineThatRan } from './diff';
import { boolText, formatValue, intValue } from './format';
import { activeLoops } from './loops';

/**
 * What a sorting or searching program is doing to one list, read from the
 * recorded trace.
 *
 * Nothing here knows how any algorithm works:
 * - a comparison is a condition, found in the syntax tree, that reads one or
 *   two positions of this list. The positions come from the variables in that
 *   snapshot; the result comes from where execution actually went next;
 * - a move is what changed in the list between two snapshots: two positions
 *   exchanging values (a swap), one position receiving a neighbour's value that
 *   the line read (a shift), or any other change (a write);
 * - a take is the line copying one of this list's values into another list;
 * - a position is marked sorted only when the recording shows it is never
 *   compared or changed again and the list finished in order;
 * - a search is found when an `==` condition on this list came out True, and
 *   ended without finding when the recording has no further comparisons.
 *
 * Catalog hints only name variables (`smallest`, `current`, `target`) and say
 * which counts to show. Every value comes from the trace.
 */

export interface Comparison {
  /** Snapshot where the condition was about to run. */
  checkedAt: number;
  /** Snapshot where its result became visible. */
  index: number;
  line: number;
  code: string;
  /** One position (`numbers[i] == target`) or two (`numbers[i] > numbers[i + 1]`). */
  positions: number[];
  values: string[];
  result: boolean;
  /** The condition is an equality test, so True means the value was found. */
  equality: boolean;
}

export type Move =
  | { kind: 'swap'; index: number; positions: [number, number] }
  | { kind: 'shift'; index: number; from: number; to: number; value: string }
  | { kind: 'write'; index: number; positions: number[]; before: string[]; after: string[] };

export interface Take { index: number; position: number; value: string; into: string }

export interface SortView {
  objectId: number;
  /** The positions the condition about to run reads, with their current values. */
  comparing: { positions: number[]; values: string[]; code: string } | null;
  /** The newest comparison whose result is already visible at this step. */
  lastComparison: Comparison | null;
  /** The comparison whose result became visible at exactly this step. */
  justCompared: Comparison | null;
  /** Shown after a False result, only when the recording confirms it. */
  afterFalse: string | null;
  /** How the program's language writes true and false. */
  bools: [string, string];
  /** Two positions that exchanged values in the line that just ran. */
  swapped: { positions: [number, number]; values: [string, string] } | null;
  /** A value copied one place along by the line that just ran. */
  shifted: { from: number; to: number; value: string } | null;
  /** Any other change the line that just ran made to the list. */
  written: { positions: number[]; before: string[]; after: string[] } | null;
  /** A value the line that just ran copied from this list into another one. */
  taken: Take | null;
  comparisons: number;
  swaps: number;
  shifts: number;
  writes: number;
  /** Which counts the sentence under the list mentions. */
  counts: ('swaps' | 'shifts' | 'writes')[];
  /** The position a hinted index variable points at (`smallest`). */
  selected: { name: string; label: string; position: number; value: string; moved: boolean } | null;
  /** A hinted variable holding a value taken out of the list (`current`). */
  holding: { name: string; label: string; value: string } | null;
  /** Whole-run facts, so the colour key does not change from step to step. */
  usesSelect: boolean;
  usesTakes: boolean;
  /** The part of the list the running call works on, when hinted. */
  range: { low: number; high: number } | null;
  /** Positions that hold their final value and are never compared or changed again. */
  sorted: number[];
  order: 'ascending' | 'descending' | null;
  /** Why no position can be marked sorted, when that is the case. */
  sortedNote: string | null;
  search: SearchState | null;
}

export interface SearchState {
  target: { name: string; value: string } | null;
  /** Positions already checked, oldest first. */
  checked: number[];
  found: { position: number; value: string } | null;
  /** The recording shows no more checks and nothing was found. */
  ended: boolean;
  /** Why the search result cannot be stated. */
  note: string | null;
}

interface Analysis {
  comparisons: Comparison[];
  moves: Move[];
  takes: Take[];
  swaps: { index: number; positions: [number, number] }[];
  /** Last snapshot at which each position was read by a subscript or changed. */
  lastTouch: number[];
  order: 'ascending' | 'descending' | null;
  sortedNote: string | null;
}

function itemsOf(step: Step | undefined, objectId: number): Value[] | null {
  const object = step?.heap[String(objectId)];
  return object && 'items' in object ? object.items : null;
}

/**
 * Positions of this list that the subscripts on `step.line` read. With
 * `literal`, a negative index is skipped rather than counted from the end:
 * conditions such as `j >= 0 and numbers[j] > x` never evaluate it.
 */
function positionsAt(step: Step, objectId: number, subscripts: SubscriptInfo[], literal = false): number[] {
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
    if (literal && raw < 0) continue;
    const at = raw < 0 ? raw + items.length : raw;
    if (at >= 0 && at < items.length) found.push(at);
  }
  return found;
}

const EQUALITY = /^[^=!<>]*[^=!<>]==[^=][^=!<>]*$/;

/** The condition on this line, if it reads one or two positions of the list. */
function comparedAt(trace: Trace, step: Step, objectId: number): { positions: number[]; code: string } | null {
  if (step.event !== 'line') return null;
  const branch = trace.structure.branches.find((b) => b.line === step.line && b.bodyStart !== b.line);
  if (!branch) return null;
  const read = [...new Set(positionsAt(step, objectId, trace.structure.subscripts, true))];
  if (read.length < 1 || read.length > 2) return null;
  return { positions: read, code: branch.test };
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

/** What changed in the list between snapshot `index - 1` and `index`. */
function moveAt(trace: Trace, index: number, objectId: number): Move | null {
  const step = trace.steps[index];
  const previous = trace.steps[index - 1];
  const after = itemsOf(step, objectId);
  const before = itemsOf(previous, objectId);
  if (!after || !before) return null;
  const a = after.map((v) => formatValue(v, step.heap));
  const b = before.map((v) => formatValue(v, previous.heap));
  const changed = a.map((_, k) => k).filter((k) => k < b.length && a[k] !== b[k]);
  if (!changed.length) return null;

  const swap = changesAt(trace, index).find((c) => c.kind === 'mutate' && c.objectId === objectId);
  if (swap?.kind === 'mutate' && swap.swapped) return { kind: 'swap', index, positions: swap.swapped };

  if (changed.length === 1) {
    const to = changed[0];
    const ran = lineThatRan(trace, index);
    // The line that ran read a neighbour holding exactly the value that arrived.
    if (ran && previous.event === 'line' && previous.line === ran.line) {
      const read = positionsAt(previous, objectId, trace.structure.subscripts, true);
      const from = read.find((p) => p !== to && Math.abs(p - to) === 1 && b[p] === a[to]);
      if (from !== undefined) return { kind: 'shift', index, from, to, value: a[to] };
    }
  }
  return { kind: 'write', index, positions: changed, before: changed.map((k) => b[k]), after: changed.map((k) => a[k]) };
}

/** A value this list gave to another list that grew by one, in the line that just ran. */
function takeAt(trace: Trace, index: number, objectId: number): Take | null {
  const step = trace.steps[index];
  const previous = trace.steps[index - 1];
  if (!step || !previous || previous.event !== 'line') return null;
  const source = itemsOf(previous, objectId);
  if (!source) return null;
  const read = positionsAt(previous, objectId, trace.structure.subscripts, true);
  if (read.length !== 1) return null;
  const value = formatValue(source[read[0]], previous.heap);

  for (const frame of [...step.frames].reverse()) {
    for (const v of frame.locals) {
      if (v.value.k !== 'ref' || v.value.id === objectId) continue;
      const now = itemsOf(step, v.value.id);
      const was = itemsOf(previous, v.value.id);
      if (!now || !was || now.length !== was.length + 1) continue;
      if (formatValue(now[now.length - 1], step.heap) === value) return { index, position: read[0], value, into: v.name };
    }
  }
  return null;
}

const cache = new WeakMap<Trace, Map<string, Analysis | null>>();

/** `always`: analyse even if nothing ever compares it (a search over an empty list). */
function analyse(trace: Trace, objectId: number, always = false): Analysis | null {
  let perTrace = cache.get(trace);
  if (!perTrace) cache.set(trace, (perTrace = new Map()));
  const key = `${objectId}:${always}`;
  if (perTrace.has(key)) return perTrace.get(key)!;

  const decisions = allDecisions(trace);
  const comparisons: Comparison[] = [];
  const moves: Move[] = [];
  const takes: Take[] = [];
  const lastTouch: number[] = [];
  let compared = false;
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

    const move = moveAt(trace, index, objectId);
    if (move) moves.push(move);
    const take = takeAt(trace, index, objectId);
    if (take) takes.push(take);

    const pair = comparedAt(trace, step, objectId);
    if (pair) compared = true;
    const decision = pair && decisions.find((d) => d.checkedAt === index);
    if (pair && decision) {
      comparisons.push({
        checkedAt: index, index: decision.index, line: step.line, code: pair.code, positions: pair.positions,
        values: pair.positions.map((p) => formatValue(items[p], step.heap)),
        result: decision.result,
        equality: EQUALITY.test(pair.code),
      });
    }
  });

  if (!compared && !always) {
    perTrace.set(key, null);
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

  const swaps = moves.flatMap((m) => (m.kind === 'swap' ? [{ index: m.index, positions: m.positions }] : []));
  const result = { comparisons, moves, takes, swaps, lastTouch, order, sortedNote };
  perTrace.set(key, result);
  return result;
}

function variable(step: Step, name: string): Value | undefined {
  return step.frames[step.frames.length - 1].locals.find((v) => v.name === name)?.value;
}

function searchState(trace: Trace, index: number, analysis: Analysis, name: string): SearchState {
  const step = trace.steps[index];
  const targetValue = lookup(step.frames, name);
  const visible = analysis.comparisons.filter((c) => c.index <= index);
  const hit = visible.find((c) => c.equality && c.result && c.positions.length === 1);
  const last = analysis.comparisons[analysis.comparisons.length - 1];
  const finished = trace.status === 'completed';
  const ended = !hit && finished && !analysis.comparisons.some((c) => c.equality && c.result)
    && (last ? index >= last.index : index === trace.steps.length - 1);
  return {
    target: targetValue ? { name, value: formatValue(targetValue, step.heap) } : null,
    checked: [...new Set(visible.flatMap((c) => c.positions))],
    found: hit ? { position: hit.positions[0], value: hit.values[0] } : null,
    ended,
    note: hit || finished ? null : trace.status === 'error'
      ? 'The program stopped with an error before the search finished.'
      : 'The recording stopped before the search finished.',
  };
}

/**
 * The view of one list at one step, or null if no condition ever compares
 * its positions. `hints` only names variables and chooses what to show.
 */
export function sortView(trace: Trace, index: number, objectId: number, hints: ViewHints = {}): SortView | null {
  const step = trace.steps[index];
  const named = hints.search && step ? lookup(step.frames, hints.search.list) : undefined;
  const searched = named?.k === 'ref' && named.id === objectId;
  const analysis = analyse(trace, objectId, searched);
  const items = itemsOf(step, objectId);
  if (!analysis || !step || !items) return null;

  const pair = comparedAt(trace, step, objectId);
  const visible = analysis.comparisons.filter((c) => c.index <= index);
  const done = analysis.moves.filter((m) => m.index <= index);
  const move = analysis.moves.find((m) => m.index === index);
  const justCompared = visible.find((c) => c.index === index) ?? null;

  // "They stay where they are" is said only if no move touched them before the next comparison.
  let afterFalse: string | null = null;
  if (hints.afterFalse && justCompared && !justCompared.result) {
    const next = analysis.comparisons.find((c) => c.checkedAt > justCompared.checkedAt);
    const until = next ? next.checkedAt : Infinity;
    const touched = analysis.moves.some((m) => m.index > justCompared.index && m.index <= until
      && (m.kind === 'swap' ? m.positions : m.kind === 'shift' ? [m.to] : m.positions)
        .some((p) => justCompared.positions.includes(p)));
    if (!touched) afterFalse = hints.afterFalse;
  }

  // A selected index or held value only means something while the loop using it runs.
  const looping = (hints.select || hints.hold) ? activeLoops(trace, index).length > 0 : false;
  let selected: SortView['selected'] = null;
  if (hints.select && looping) {
    const at = intValue(variable(step, hints.select.name));
    if (at !== null && at >= 0 && at < items.length) {
      const before = trace.steps[index - 1] ? intValue(variable(trace.steps[index - 1], hints.select.name)) : null;
      selected = {
        name: hints.select.name, label: hints.select.label, position: at,
        value: formatValue(items[at], step.heap), moved: before !== null && before !== at,
      };
    }
  }
  let holding: SortView['holding'] = null;
  if (hints.hold && looping) {
    const value = variable(step, hints.hold.name);
    if (value) holding = { name: hints.hold.name, label: hints.hold.label, value: formatValue(value, step.heap) };
  }
  let range: SortView['range'] = null;
  if (hints.range) {
    const low = intValue(variable(step, hints.range[0]));
    const high = intValue(variable(step, hints.range[1]));
    if (low !== null && high !== null) range = { low, high };
  }

  const searching = hints.search !== undefined;
  const sorted = searching || analysis.order === null ? [] : items.map((_, at) => at)
    .filter((at) => index > (analysis.lastTouch[at] ?? -1));

  return {
    objectId,
    comparing: pair && {
      positions: pair.positions,
      values: pair.positions.map((p) => formatValue(items[p], step.heap)),
      code: pair.code,
    },
    lastComparison: visible[visible.length - 1] ?? null,
    justCompared,
    afterFalse,
    bools: [boolText(trace.language, true), boolText(trace.language, false)],
    swapped: move?.kind === 'swap' ? {
      positions: move.positions,
      values: [formatValue(items[move.positions[0]], step.heap), formatValue(items[move.positions[1]], step.heap)],
    } : null,
    shifted: move?.kind === 'shift' ? { from: move.from, to: move.to, value: move.value } : null,
    written: move?.kind === 'write' ? { positions: move.positions, before: move.before, after: move.after } : null,
    taken: analysis.takes.find((t) => t.index === index) ?? null,
    comparisons: visible.length,
    swaps: done.filter((m) => m.kind === 'swap').length,
    shifts: done.filter((m) => m.kind === 'shift').length,
    writes: done.filter((m) => m.kind === 'write').length,
    counts: hints.counts ?? (searching ? [] : ['swaps']),
    selected,
    holding,
    usesSelect: hints.select !== undefined,
    usesTakes: analysis.takes.length > 0,
    range,
    sorted,
    order: searching ? null : analysis.order,
    sortedNote: searching ? null : analysis.sortedNote,
    search: searching ? searchState(trace, index, analysis, hints.search!.target) : null,
  };
}

/** Everything the trace records happening to this list, oldest first. For tests and summaries. */
export function sortHistory(trace: Trace, objectId: number) {
  const analysis = analyse(trace, objectId);
  return analysis
    ? { comparisons: analysis.comparisons, swaps: analysis.swaps, moves: analysis.moves, takes: analysis.takes }
    : null;
}
