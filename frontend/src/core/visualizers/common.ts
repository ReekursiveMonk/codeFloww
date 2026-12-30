import type { HeapObject, Step, Trace, Value } from '../../../../shared/trace';
import { formatValue } from '../format';

/**
 * Small readers shared by the behaviour-detected visualizers. They only read
 * the recording; none of them can add a value that was not recorded.
 */

/** A recorded number, or null for anything that is not one. */
export function num(value: Value | undefined): number | null {
  if (!value || value.k !== 'prim' || (value.t !== 'int' && value.t !== 'float')) return null;
  const n = Number(value.v);
  return Number.isFinite(n) || value.v === 'inf' || value.v === 'Infinity' ? n : null;
}

/** A recorded whole number. */
export function whole(value: Value | undefined): number | null {
  if (!value || value.k !== 'prim' || value.t !== 'int') return null;
  const n = Number(value.v);
  return Number.isSafeInteger(n) ? n : null;
}

/** A value usable as a graph node or a key: a number or a short text, as printed. */
export function key(value: Value | undefined, heap: Step['heap']): string | null {
  if (!value || value.k !== 'prim' || value.t === 'NoneType' || value.t === 'bool') return null;
  return formatValue(value, heap);
}

export function object(step: Step, id: number): HeapObject | undefined {
  return step.heap[String(id)];
}

export function listItems(step: Step, id: number): Value[] | null {
  const o = object(step, id);
  return o && (o.type === 'list' || o.type === 'tuple') ? o.items : null;
}

/** Every heap id a step's variables can reach, with the names that hold it directly. */
export function namesByObject(step: Step): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const frame of step.frames) {
    for (const v of frame.locals) {
      if (v.value.k !== 'ref') continue;
      const names = out.get(v.value.id) ?? [];
      if (!names.includes(v.name)) names.push(v.name);
      out.set(v.value.id, names);
    }
  }
  return out;
}

/** The name the running code uses for an object, else the outermost one that holds it. */
export function nameOf(step: Step, id: number): string | null {
  for (let f = step.frames.length - 1; f >= 0; f--) {
    const hit = step.frames[f].locals.find((v) => v.value.k === 'ref' && v.value.id === id);
    if (hit) return hit.name;
  }
  return null;
}

/** Item texts of a list at a step, as printed. */
export function texts(step: Step, items: Value[]): string[] {
  return items.map((v) => formatValue(v, step.heap));
}

/** Each heap object's recorded states, in step order, for the steps it exists in. */
export function histories(trace: Trace): Map<number, { index: number; object: HeapObject }[]> {
  const out = new Map<number, { index: number; object: HeapObject }[]>();
  trace.steps.forEach((step, index) => {
    for (const [k, o] of Object.entries(step.heap)) {
      const list = out.get(Number(k)) ?? [];
      list.push({ index, object: o });
      out.set(Number(k), list);
    }
  });
  return out;
}

export function sameTexts(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
