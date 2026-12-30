import type { Frame, Trace } from '../../../shared/trace';
import { changesAt, topFrame } from './diff';
import { formatValue, intValue } from './format';

export interface ViewHints {
  /** Variables to draw as position markers even if never used inside `[]`. */
  pointers?: string[];
  /** Two variables bounding the part of the list still being searched. */
  range?: [string, string];
  /** Only the list bound to this name is dimmed outside `range` (other lists keep every position). */
  rangeList?: string;
  /** Show comparisons, swaps and sorted positions for lists a condition compares. */
  sorting?: boolean;
  /** Said after a False comparison, only when the recording confirms nothing moved. */
  afterFalse?: string;
  /** An index variable to highlight, such as `smallest`, and what it means in this program. */
  select?: { name: string; label: string };
  /** A variable holding a value lifted out of the list, such as `current`. */
  hold?: { name: string; label: string };
  /** Which kinds of change to count under the list. Defaults to swaps. */
  counts?: ('swaps' | 'shifts' | 'writes')[];
  /** A search: the variable holding what is looked for, and the list searched. */
  search?: { target: string; list: string };
}

export interface ArrayView {
  objectId: number;
  type: 'list' | 'tuple';
  names: string[];
  cells: string[];
  numeric: number[] | null;
  truncated: boolean;
  pointers: { name: string; index: number }[];
  /** Positions the line about to run refers to, such as numbers[i + 1]. */
  referenced: number[];
  /** Referenced positions that do not exist. */
  outOfRange: { expression: string; index: number }[];
  changed: number[];
  /** Item count at the previous step, or null if this list did not exist yet. */
  previousLength: number | null;
  swapped?: [number, number];
  range: [number, number] | null;
}

/** A name as the running code sees it: the active frame first, then module globals. */
export function lookup(frames: Frame[], name: string) {
  const top = frames[frames.length - 1];
  return (top.locals.find((v) => v.name === name) ?? frames[0].locals.find((v) => v.name === name))?.value;
}

/**
 * The list Java hands to `main(String[] args)`. CodeFlow starts every program
 * without arguments, so it is empty and says nothing about the program: it stays
 * among the variables but is not drawn, and does not make a program one about lists.
 * Null for every other language, and for a list the program made itself.
 */
export function launchArguments(trace: Trace): number | null {
  const first = trace.steps[0];
  if (trace.language !== 'java' || first?.frames[0]?.name !== 'main') return null;
  for (const { value } of first.frames[0].locals) {
    if (value.k !== 'ref') continue;
    const list = first.heap[String(value.id)];
    if (list?.type === 'list' && list.label === 'String[]' && list.items.length === 0) return value.id;
  }
  return null;
}

/** Whether the program ever had a list to draw. */
export function hasLists(trace: Trace): boolean {
  const args = launchArguments(trace);
  return trace.steps.some((s) => Object.entries(s.heap).some(([id, o]) =>
    (o.type === 'list' || o.type === 'tuple') && Number(id) !== args));
}

export function arrayViews(trace: Trace, index: number, hints: ViewHints = {}): ArrayView[] {
  const step = trace.steps[index];
  if (!step) return [];
  const names = new Map<number, string[]>();
  for (const frame of [...step.frames].reverse()) {
    for (const { name, value } of frame.locals) {
      if (value.k !== 'ref') continue;
      const list = names.get(value.id) ?? [];
      if (!list.includes(name)) list.push(name);
      names.set(value.id, list);
    }
  }

  const args = launchArguments(trace);
  const changes = changesAt(trace, index);
  const previous = trace.steps[index - 1];
  const views: ArrayView[] = [];

  for (const [objectId, aliases] of [...names].sort((a, b) => a[0] - b[0])) {
    const object = step.heap[String(objectId)];
    if (!object || (object.type !== 'list' && object.type !== 'tuple') || objectId === args) continue;
    const cells = object.items.map((i) => formatValue(i, step.heap));
    const numbers = object.items.map((i) =>
      i.k === 'prim' && (i.t === 'int' || i.t === 'float') ? Number(i.v) : NaN);

    const top = topFrame(step);
    // Only names that resolve to THIS object in the running frame may mark it.
    const visible = aliases.filter((name) => {
      const value = lookup(step.frames, name);
      return value?.k === 'ref' && value.id === objectId;
    });
    const subscripts = trace.structure.subscripts.filter((s) => visible.includes(s.array));

    const pointerNames = new Set<string>();
    if (visible.length) {
      subscripts.forEach((s) => s.name && pointerNames.add(s.name));
      hints.pointers?.forEach((p) => pointerNames.add(p));
    }
    const pointers = [...pointerNames].flatMap((name) => {
      const at = intValue(top.locals.find((v) => v.name === name)?.value);
      return at !== null && at >= 0 && at < cells.length ? [{ name, index: at }] : [];
    });

    const referenced = new Set<number>();
    const outOfRange: ArrayView['outOfRange'] = [];
    if (step.event === 'line' || step.event === 'exception') {
      for (const s of subscripts.filter((x) => x.line === step.line)) {
        const base = s.name === null ? 0 : intValue(lookup(step.frames, s.name));
        if (base === null) continue;
        const raw = base + s.offset;
        const at = raw < 0 ? raw + cells.length : raw;
        if (at >= 0 && at < cells.length) referenced.add(at);
        else if (!object.truncated) {
          const suffix = s.offset ? ` ${s.offset > 0 ? '+' : '-'} ${Math.abs(s.offset)}` : '';
          outOfRange.push({ expression: `${s.array}[${s.name ?? ''}${s.name ? suffix : s.offset}]`, index: raw });
        }
      }
    }

    const before = previous?.heap[String(objectId)];
    const previousLength = before && 'items' in before ? before.items.length : null;
    const changed = before && 'items' in before
      ? cells.map((_, i) => i).filter((i) => !before.items[i] || formatValue(before.items[i], previous.heap) !== cells[i])
      : [];
    const mutation = changes.find((c) => c.kind === 'mutate' && c.objectId === objectId);

    let range: ArrayView['range'] = null;
    if (hints.range && visible.length && (!hints.rangeList || visible.includes(hints.rangeList))) {
      const low = intValue(lookup(step.frames, hints.range[0]));
      const high = intValue(lookup(step.frames, hints.range[1]));
      if (low !== null && high !== null) range = [low, high];
    }

    views.push({
      objectId, type: object.type, names: [...aliases].sort(), cells,
      numeric: cells.length && numbers.every(Number.isFinite) ? numbers : null,
      truncated: object.truncated === true, pointers, referenced: [...referenced], outOfRange, changed,
      previousLength,
      swapped: mutation?.kind === 'mutate' ? mutation.swapped : undefined,
      range,
    });
  }
  return views;
}
