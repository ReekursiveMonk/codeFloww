import type { HeapObject, Step, Value } from '../../../shared/trace';

/** Renders a value the way Python would print it. */
export function formatValue(value: Value, heap: Step['heap'], seen: number[] = []): string {
  switch (value.k) {
    case 'prim':
    case 'other':
      return value.v;
    case 'func':
      return `function ${value.name}`;
    case 'ref': {
      const object: HeapObject | undefined = heap[String(value.id)];
      if (!object) return '…';
      if (seen.includes(value.id)) return '[…]';
      const next = [...seen, value.id];
      const more = object.truncated ? ', …' : '';
      if (object.type === 'dict') {
        const body = object.entries
          .map(([k, v]) => `${formatValue(k, heap, next)}: ${formatValue(v, heap, next)}`)
          .join(', ');
        return `{${body}${more}}`;
      }
      const body = object.items.map((item) => formatValue(item, heap, next)).join(', ');
      if (object.type === 'list') return `[${body}${more}]`;
      if (object.type === 'tuple') return object.items.length === 1 ? `(${body},)` : `(${body}${more})`;
      return object.items.length ? `{${body}${more}}` : 'set()';
    }
  }
}

export function sameValue(a: Value, b: Value): boolean {
  if (a.k === 'ref' && b.k === 'ref') return a.id === b.id;
  if (a.k === 'func' && b.k === 'func') return a.name === b.name;
  if (a.k === 'prim' && b.k === 'prim') return a.t === b.t && a.v === b.v;
  if (a.k === 'other' && b.k === 'other') return a.t === b.t && a.v === b.v;
  return false;
}

export function intValue(value: Value | undefined): number | null {
  return value && value.k === 'prim' && value.t === 'int' ? Number(value.v) : null;
}

export function frameLabel(name: string): string {
  return name === '<module>' ? 'Main program' : `${name}()`;
}

/** The Python type name a beginner would see, without evaluating anything. */
export function typeOf(value: Value, heap: Step['heap']): string {
  if (value.k === 'ref') return heap[String(value.id)]?.type ?? 'object';
  if (value.k === 'func') return 'function';
  if (value.k === 'prim') return value.t === 'NoneType' ? 'None' : value.t;
  return value.t;
}
