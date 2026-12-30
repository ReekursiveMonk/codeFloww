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
      if (seen.includes(value.id)) return object.type === 'object' ? `${object.className}(…)` : '[…]';
      const next = [...seen, value.id];
      const more = object.truncated ? ', …' : '';
      if (object.type === 'object') {
        const body = object.fields.map((f) => `${f.name}=${formatValue(f.value, heap, next)}`).join(', ');
        return `${object.className}(${body}${object.fields.length ? more : object.truncated ? '…' : ''})`;
      }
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

/**
 * The type name a beginner would see, without evaluating anything: the source
 * language's own name when the trace recorded one, else Python's.
 */
export function typeOf(value: Value, heap: Step['heap']): string {
  if (value.k === 'ref') {
    const object = heap[String(value.id)];
    if (!object) return 'object';
    if (object.type === 'object') return object.className;
    return object.label ?? object.type;
  }
  if (value.k === 'func') return 'function';
  if (value.k === 'prim') return value.label ?? (value.t === 'NoneType' ? 'None' : value.t);
  return value.t;
}

/** How the trace's own language writes a boolean: `True` in Python, `true` elsewhere. */
export function boolText(language: string, value: boolean): string {
  if (language === 'python') return value ? 'True' : 'False';
  return value ? 'true' : 'false';
}
