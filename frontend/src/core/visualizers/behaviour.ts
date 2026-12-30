import type { Trace, Value } from '../../../../shared/trace';
import type { ViewHints } from '../arrays';
import { findSwap } from '../diff';
import { formatValue } from '../format';
import { histories, num, whole } from './common';

/**
 * Sorting and binary search, recognised from what the values did, so code a
 * learner wrote gets the same views the bundled examples get from their hints.
 *
 * Both return view hints, nothing else: the views are still drawn by
 * core/sorting.ts from the recording, step by step.
 */

function ordered(values: number[], direction: 1 | -1): boolean {
  for (let i = 1; i < values.length; i++) if ((values[i] - values[i - 1]) * direction < 0) return false;
  return true;
}

function multiset(values: string[]): string {
  return [...values].sort().join('\u0000');
}

/**
 * A list sorted in place: same length throughout, changed on at least two
 * steps, not in order when first recorded, in order (either direction) at the
 * end of a finished run, holding the same values it started with.
 */
export function detectSorting(trace: Trace): { objectId: number; hints: ViewHints } | null {
  if (trace.status !== 'completed') return null;
  let best: { objectId: number; hints: ViewHints; changes: number } | null = null;
  for (const [objectId, states] of histories(trace)) {
    if (states.length < 3) continue;
    const items: Value[][] = [];
    for (const s of states) {
      if (s.object.type !== 'list') break;
      items.push(s.object.items);
    }
    if (items.length !== states.length) continue;
    const shown = items.map((list, k) => list.map((v) => formatValue(v, trace.steps[states[k].index].heap)));
    const first = shown[0];
    const last = shown[shown.length - 1];
    if (first.length < 3 || shown.some((s) => s.length !== first.length)) continue;
    const start = items[0].map(num);
    const end = items[items.length - 1].map(num);
    if (start.some((n) => n === null) || end.some((n) => n === null)) continue;
    let changes = 0;
    let swaps = 0;
    for (let i = 1; i < shown.length; i++) {
      if (shown[i].some((t, k) => t !== shown[i - 1][k])) {
        changes += 1;
        if (findSwap(shown[i - 1], shown[i])) swaps += 1;
      }
    }
    if (changes < 2 || multiset(first) !== multiset(last)) continue;
    if (ordered(start as number[], 1) || ordered(start as number[], -1)) continue;
    if (!ordered(end as number[], 1) && !ordered(end as number[], -1)) continue;
    const hints: ViewHints = { sorting: true };
    if (!swaps) hints.counts = ['writes'];
    if (!best || changes > best.changes) best = { objectId, hints, changes };
  }
  return best && { objectId: best.objectId, hints: best.hints };
}

/**
 * Binary search: in one function, a variable that is always set to the middle
 * of two others ((low + high) / 2, rounded down), at least twice, where each
 * later move of a bound goes to that middle or one past it, and a list is read
 * at the middle. The list's name, the bounds and the middle become the hints.
 */
export function detectBinarySearch(trace: Trace): ViewHints | null {
  // Per frame: the int variables of each step, in order.
  const frames = new Map<number, { index: number; ints: Map<string, number> }[]>();
  trace.steps.forEach((step, index) => {
    for (const frame of step.frames) {
      const ints = new Map<string, number>();
      for (const v of frame.locals) {
        const n = whole(v.value);
        if (n !== null) ints.set(v.name, n);
      }
      const list = frames.get(frame.id) ?? [];
      list.push({ index, ints });
      frames.set(frame.id, list);
    }
  });

  for (const [, series] of frames) {
    const names = new Set<string>();
    series.forEach((s) => s.ints.forEach((_, n) => names.add(n)));
    for (const mid of names) {
      for (const low of names) {
        for (const high of names) {
          if (low === high || low === mid || high === mid) continue;
          let computed = 0;
          let fine = true;
          let lastMid: number | undefined;
          for (let i = 0; i < series.length && fine; i++) {
            const now = series[i].ints;
            const m = now.get(mid);
            if (m === undefined || m === lastMid) { lastMid = m ?? lastMid; continue; }
            const lo = now.get(low);
            const hi = now.get(high);
            if (lo === undefined || hi === undefined || m !== Math.floor((lo + hi) / 2)) { fine = false; break; }
            computed += 1;
            lastMid = m;
          }
          if (!fine || computed < 2) continue;
          // Bounds only ever move to the middle, or one past it.
          for (let i = 1; i < series.length && fine; i++) {
            const was = series[i - 1].ints;
            const now = series[i].ints;
            for (const bound of [low, high]) {
              const before = was.get(bound);
              const after = now.get(bound);
              if (before === undefined || after === undefined || before === after) continue;
              const m = was.get(mid);
              if (m === undefined || Math.abs(after - m) > 1) fine = false;
            }
          }
          if (!fine) continue;
          const read = trace.structure.subscripts.find((s) => s.name === mid && s.offset === 0);
          if (!read) continue;
          const hints: ViewHints = { pointers: [low, mid, high], range: [low, high], rangeList: read.array };
          const pattern = new RegExp(`\\b${read.array}\\s*\\[\\s*${mid}\\s*\\]`);
          for (const branch of trace.structure.branches) {
            if (!pattern.test(branch.test)) continue;
            const other = branch.test.replace(pattern, ' ').match(/[A-Za-z_$][\w$]*/g)
              ?.find((n) => n !== low && n !== high && n !== mid && names.has(n));
            if (other) { hints.search = { target: other, list: read.array }; break; }
          }
          return hints;
        }
      }
    }
  }
  return null;
}

/** The hints a recording earns by its behaviour, or null when it shows neither. */
export function behaviourHints(trace: Trace): ViewHints | null {
  const search = detectBinarySearch(trace);
  if (search) return search;
  return detectSorting(trace)?.hints ?? null;
}
