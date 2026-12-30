import type { Step, Trace, Value } from '../../../../shared/trace';
import { formatValue } from '../format';
import { lookup } from '../arrays';
import { whole } from './common';
import type { Visualizer } from './types';

/**
 * A table being filled in: dynamic programming tables, boards and grids.
 *
 * - 2D: a list of equal-length lists of plain values (numbers, true/false,
 *   short text), with cells written on at least three separate steps;
 * - 1D: a list of numbers or true/false, all one value when it first appears
 *   ([0] * n, [inf] * n), then written on at least three steps, and never by
 *   exchanging two cells (that would be sorting).
 *
 * Each cell shows its recorded value at the step; the cells written at this
 * step and the row or cell the line about to run reads are marked.
 */

export interface TableView {
  name: string;
  rows: string[][];
  /** True for a 1D table, drawn as one row. */
  flat: boolean;
  written: [number, number][];
  /** The row (2D) or cell (1D) read on the line about to run, from its subscripts. */
  reading: { row: number; col: number | null }[];
  /** Columns beyond this many are cut, with the count shown. */
  cut: { rows: number; cols: number };
}

interface Found { objectId: number; flat: boolean }

const MAX_ROWS = 24;
const MAX_COLS = 24;

function plain(v: Value): boolean {
  return v.k === 'prim' && (v.t === 'int' || v.t === 'float' || v.t === 'bool' || (v.t === 'str' && v.v.length <= 5));
}

function grid(step: Step, id: number): Value[][] | null {
  const outer = step.heap[String(id)];
  if (!outer || outer.type !== 'list' || outer.items.length < 2) return null;
  const rows: Value[][] = [];
  for (const item of outer.items) {
    if (item.k !== 'ref') return null;
    const row = step.heap[String(item.id)];
    if (!row || row.type !== 'list' || !row.items.every(plain)) return null;
    rows.push(row.items);
  }
  const width = rows[0].length;
  return width >= 1 && rows.every((r) => r.length === width) ? rows : null;
}

function line(step: Step, id: number): Value[] | null {
  const o = step.heap[String(id)];
  if (!o || o.type !== 'list' || o.items.length < 3) return null;
  const numeric = o.items.every((v) => v.k === 'prim' && (v.t === 'int' || v.t === 'float' || v.t === 'bool'));
  return numeric ? o.items : null;
}

function shown(step: Step, rows: Value[][]): string[][] {
  return rows.map((r) => r.map((v) => formatValue(v, step.heap)));
}

function detect(trace: Trace, exclude: Set<number>): Found | null {
  let best: { found: Found; writes: number } | null = null;
  const ids = new Set<number>();
  trace.steps.forEach((s) => Object.keys(s.heap).forEach((k) => ids.add(Number(k))));
  for (const id of ids) {
    if (exclude.has(id)) continue;
    for (const flat of [false, true]) {
      let previous: string[][] | null = null;
      let writes = 0;
      let valid = true;
      let firstSeen = true;
      for (const step of trace.steps) {
        if (!step.heap[String(id)]) continue;
        const rows = flat ? (line(step, id) ? [line(step, id)!] : null) : grid(step, id);
        if (!rows) { valid = false; break; }
        const now = shown(step, rows);
        if (firstSeen && flat && new Set(now[0]).size !== 1) { valid = false; break; }
        firstSeen = false;
        if (previous) {
          if (previous.length !== now.length || previous[0].length !== now[0].length) { valid = false; break; }
          const changed: [number, number][] = [];
          now.forEach((r, i) => r.forEach((c, j) => { if (c !== previous![i][j]) changed.push([i, j]); }));
          if (changed.length) {
            // Two cells trading values is a swap, which belongs to sorting.
            if (flat && changed.length === 2 && now[0][changed[0][1]] === previous[0][changed[1][1]]
                && now[0][changed[1][1]] === previous[0][changed[0][1]]) { valid = false; break; }
            writes += 1;
          }
        }
        previous = now;
      }
      if (!valid || writes < 3) continue;
      if (!best || writes > best.writes) best = { found: { objectId: id, flat }, writes };
    }
  }
  return best?.found ?? null;
}

function view(trace: Trace, index: number, found: Found): TableView {
  const step = trace.steps[index];
  const rowsNow = found.flat ? (line(step, found.objectId) ? [line(step, found.objectId)!] : []) : grid(step, found.objectId) ?? [];
  const now = shown(step, rowsNow);
  const before = index > 0 && trace.steps[index - 1].heap[String(found.objectId)]
    ? (found.flat ? [line(trace.steps[index - 1], found.objectId) ?? []] : grid(trace.steps[index - 1], found.objectId) ?? [])
    : null;
  const was = before ? shown(trace.steps[index - 1], before) : null;
  const written: [number, number][] = [];
  if (was && was.length === now.length) {
    now.forEach((r, i) => r.forEach((c, j) => { if (was[i]?.[j] !== c) written.push([i, j]); }));
  } else if (!was) {
    // Appeared at this step: nothing was written yet, it was created.
  }
  let name = 'table';
  for (let f = step.frames.length - 1; f >= 0 && name === 'table'; f--) {
    const hit = step.frames[f].locals.find((v) => v.value.k === 'ref' && v.value.id === found.objectId);
    if (hit) name = hit.name;
  }
  const reading: TableView['reading'] = [];
  if (step.event === 'line') {
    for (const s of trace.structure.subscripts.filter((x) => x.line === step.line && x.array === name)) {
      const base = s.name === null ? 0 : whole(lookup(step.frames, s.name));
      if (base === null) continue;
      const at = base + s.offset;
      if (at >= 0 && at < (found.flat ? (now[0]?.length ?? 0) : now.length)) {
        reading.push(found.flat ? { row: 0, col: at } : { row: at, col: null });
      }
    }
  }
  const rows = now.length;
  const cols = now[0]?.length ?? 0;
  return {
    name,
    rows: now.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLS)),
    flat: found.flat,
    written: written.filter(([i, j]) => i < MAX_ROWS && j < MAX_COLS),
    reading,
    cut: { rows: Math.max(0, rows - MAX_ROWS), cols: Math.max(0, cols - MAX_COLS) },
  };
}

/** Lists another view already draws are left to it (a list being sorted, a Fibonacci list). */
export function tableVisualizer(exclude: (trace: Trace) => Set<number>): Visualizer<Found, TableView> {
  return {
    id: 'table',
    name: 'Table being filled',
    detect: (trace) => detect(trace, exclude(trace)),
    view,
  };
}
