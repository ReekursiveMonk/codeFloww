import type { Frame, Step, Trace, Value } from '../../../shared/trace';
import { fieldChanges, topFrame } from './diff';
import { formatValue, frameLabel, sameValue, typeOf } from './format';

export type VariableStatus = 'new' | 'modified' | 'unchanged';

export interface VariableView {
  name: string;
  value: Value;
  display: string;
  type: string;
  status: VariableStatus;
  /** What it held at the previous step, for modified variables. */
  previous?: string;
  /** Set when more than one name currently refers to this object. */
  sharedObjectId?: number;
  /** For an instance of a class: its fields, one level deep, and which just changed. */
  fields?: FieldView[];
}

export interface FieldView {
  name: string;
  display: string;
  type: string;
  changed: boolean;
}

/** The fields of the instance `value` refers to, or undefined for anything else. */
export function fieldsOf(value: Value, step: Step, previous: Step | undefined): FieldView[] | undefined {
  if (value.k !== 'ref') return undefined;
  const object = step.heap[String(value.id)];
  if (object?.type !== 'object') return undefined;
  const changed = new Set(previous ? (fieldChanges(value.id, previous, step) ?? []).map((c) => c.field) : []);
  return object.fields.map((f) => ({
    name: f.name, display: formatValue(f.value, step.heap), type: typeOf(f.value, step.heap), changed: changed.has(f.name),
  }));
}

export interface FrameView {
  id: number;
  name: string;
  label: string;
  line: number;
  active: boolean;
  /** The call began at this step, so its parameters are new. */
  entered: boolean;
  variables: VariableView[];
  /** Names this frame had at the previous step and no longer has (e.g. `del`). */
  removed: { name: string; previous: string }[];
}

export interface EndedFrame {
  id: number;
  name: string;
  label: string;
  /** The value it returned, when the previous step recorded the return. */
  returned?: string;
}

export interface ScopeView {
  /** Innermost (running) first. */
  frames: FrameView[];
  /** Calls that were on the stack at the previous step and have now finished. */
  ended: EndedFrame[];
}

// Function objects are names a beginner did not think of as variables.
const shown = (frame: Frame) => frame.locals.filter((v) => v.value.k !== 'func');

/** Variables at step `index`, each compared with the step before it. */
export function scopeAt(trace: Trace, index: number): ScopeView {
  const step = trace.steps[index];
  const previous: Step | undefined = trace.steps[index - 1];
  const activeId = topFrame(step).id;

  const uses = new Map<number, number>();
  for (const frame of step.frames) {
    for (const { value } of frame.locals) {
      if (value.k === 'ref') uses.set(value.id, (uses.get(value.id) ?? 0) + 1);
    }
  }

  const frames: FrameView[] = [...step.frames].reverse().map((frame) => {
    const before = previous?.frames.find((f) => f.id === frame.id);
    // At step 0 nothing existed before, but nothing was "created" by a line
    // either; only a real earlier snapshot can make something new.
    const entered = previous !== undefined && before === undefined;

    const variables = shown(frame).map(({ name, value }): VariableView => {
      const display = formatValue(value, step.heap);
      const view: VariableView = {
        name, value, display, type: typeOf(value, step.heap), status: 'unchanged',
      };
      if (value.k === 'ref' && (uses.get(value.id) ?? 0) > 1) view.sharedObjectId = value.id;
      const fields = fieldsOf(value, step, previous);
      if (fields) view.fields = fields;
      if (!previous) return view;
      if (entered) return { ...view, status: 'new' };
      const was = before?.locals.find((v) => v.name === name)?.value;
      if (!was) return { ...view, status: 'new' };
      const wasDisplay = formatValue(was, previous.heap);
      // A list can change without its variable being reassigned, so the
      // rendered value is compared as well as the reference.
      if (!sameValue(was, value) || wasDisplay !== display) {
        return { ...view, status: 'modified', previous: wasDisplay };
      }
      return view;
    });

    const removed = before && previous
      ? shown(before)
        .filter((v) => !frame.locals.some((now) => now.name === v.name))
        .map((v) => ({ name: v.name, previous: formatValue(v.value, previous.heap) }))
      : [];

    return {
      id: frame.id, name: frame.name, label: frameLabel(frame.name), line: frame.line,
      active: frame.id === activeId, entered, variables, removed,
    };
  });

  const ended: EndedFrame[] = previous
    ? [...previous.frames].reverse()
      .filter((f) => !step.frames.some((now) => now.id === f.id))
      .map((f) => {
        const item: EndedFrame = { id: f.id, name: f.name, label: frameLabel(f.name) };
        if (previous.event === 'return' && topFrame(previous).id === f.id && previous.returnValue) {
          item.returned = formatValue(previous.returnValue, previous.heap);
        }
        return item;
      })
    : [];

  return { frames, ended };
}
