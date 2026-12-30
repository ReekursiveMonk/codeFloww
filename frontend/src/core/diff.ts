import type { Frame, Step, Trace, Value } from '../../../shared/trace';
import { formatValue, sameValue } from './format';

export type Change =
  | { kind: 'new'; frameId: number; name: string; after: string }
  | { kind: 'update'; frameId: number; name: string; before: string; after: string }
  | {
    kind: 'mutate'; frameId: number; name: string; objectId: number; before: string; after: string;
    swapped?: [number, number];
    /** For an instance of a class: the fields that now hold something else. */
    fields?: FieldChange[];
  }
  | { kind: 'removed'; frameId: number; name: string; before: string }
  | { kind: 'output'; text: string };

/** A field that was set, removed or given a different value; null means "not there". */
export interface FieldChange { field: string; before: string | null; after: string | null }

/**
 * Which fields of one instance differ between two snapshots. A field that still
 * points at the same object is not listed even if that object changed inside:
 * that change belongs to the inner object, not to this field.
 */
export function fieldChanges(objectId: number, previous: Step, step: Step): FieldChange[] | undefined {
  const before = previous.heap[String(objectId)];
  const after = step.heap[String(objectId)];
  if (before?.type !== 'object' || after?.type !== 'object') return undefined;
  const changes: FieldChange[] = [];
  const old = new Map<string, Value>(before.fields.map((f) => [f.name, f.value]));
  for (const { name, value } of after.fields) {
    const was = old.get(name);
    if (!was) changes.push({ field: name, before: null, after: formatValue(value, step.heap) });
    else if (!sameValue(was, value)) {
      changes.push({ field: name, before: formatValue(was, previous.heap), after: formatValue(value, step.heap) });
    }
  }
  const now = new Set(after.fields.map((f) => f.name));
  for (const { name, value } of before.fields) {
    if (!now.has(name)) changes.push({ field: name, before: formatValue(value, previous.heap), after: null });
  }
  return changes;
}

export function topFrame(step: Step): Frame {
  return step.frames[step.frames.length - 1];
}

/** Two positions that exchanged values, if that is the only difference. */
export function findSwap(before: string[], after: string[]): [number, number] | undefined {
  if (before.length !== after.length) return undefined;
  const moved = before.map((_, i) => i).filter((i) => before[i] !== after[i]);
  if (moved.length !== 2) return undefined;
  const [a, b] = moved;
  return before[a] === after[b] && before[b] === after[a] ? [a, b] : undefined;
}

/** Everything observably different between snapshot `index - 1` and `index`. */
export function changesAt(trace: Trace, index: number): Change[] {
  const step = trace.steps[index];
  const previous = trace.steps[index - 1];
  if (!step || !previous) return [];
  const changes: Change[] = [];
  const reportedObjects = new Set<number>();

  for (const frame of step.frames) {
    const old = previous.frames.find((f) => f.id === frame.id);
    if (!old) continue; // a new call: its parameters are not "changes"
    for (const { name, value } of frame.locals) {
      const was = old.locals.find((v) => v.name === name)?.value;
      const after = formatValue(value, step.heap);
      if (!was) {
        changes.push({ kind: 'new', frameId: frame.id, name, after });
      } else if (!sameValue(was, value)) {
        changes.push({ kind: 'update', frameId: frame.id, name, before: formatValue(was, previous.heap), after });
      } else if (value.k === 'ref' && !reportedObjects.has(value.id)) {
        const before = formatValue(was, previous.heap);
        if (before !== after) {
          reportedObjects.add(value.id);
          const items = (s: Step) => {
            const object = s.heap[String(value.id)];
            return object && 'items' in object ? object.items.map((i) => formatValue(i, s.heap)) : [];
          };
          const fields = fieldChanges(value.id, previous, step);
          changes.push({
            kind: 'mutate', frameId: frame.id, name, objectId: value.id, before, after,
            swapped: findSwap(items(previous), items(step)),
            ...(fields ? { fields } : {}),
          });
        }
      }
    }
    // A name can leave a scope (`del`, the end of an `except ... as` block).
    for (const { name, value } of old.locals) {
      if (!frame.locals.some((v) => v.name === name)) {
        changes.push({ kind: 'removed', frameId: frame.id, name, before: formatValue(value, previous.heap) });
      }
    }
  }

  if (step.stdout.length > previous.stdout.length) {
    changes.push({ kind: 'output', text: step.stdout.slice(previous.stdout.length) });
  }
  return changes;
}

/**
 * The line whose execution led to snapshot `index`, or null when no line of
 * code finished (program start, or a function was only just entered).
 */
export function lineThatRan(trace: Trace, index: number): { line: number; frameId: number } | null {
  const previous = trace.steps[index - 1];
  if (!previous) return null;
  if (previous.event === 'line') return { line: previous.line, frameId: topFrame(previous).id };
  if (previous.event === 'return') {
    // Control is back in the caller, which now finishes the line that made the call.
    const caller = previous.frames[previous.frames.length - 2];
    const current = trace.steps[index];
    if (caller && current.event !== 'call') return { line: caller.line, frameId: caller.id };
  }
  return null;
}
