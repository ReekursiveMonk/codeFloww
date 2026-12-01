import type { Trace } from '../../../shared/trace';
import { formatValue, frameLabel } from './format';
import { scopeAt, type VariableView } from './scope';

export interface StackFrameView {
  id: number;
  name: string;
  /** How this call was made, with the arguments it received: `factorial(n=3)`. */
  call: string;
  line: number;
  /** The frame running now (top of the stack). */
  active: boolean;
  /** Added to the stack at this step. */
  pushed: boolean;
  /** 1 for the first call of this function on the stack, 2 for the one it made, ... */
  depth: number;
  params: VariableView[];
  locals: VariableView[];
  /** On a return step: the value this call is handing back. */
  returning?: string;
}

export interface PoppedFrameView {
  id: number;
  call: string;
  /** The real return value; absent when the call was ended by an error instead. */
  returned?: string;
}

export interface StackView {
  /** Top of the stack (running) first, the main program last. */
  frames: StackFrameView[];
  /** Calls removed from the stack at this step. */
  popped: PoppedFrameView[];
  /** The most frames on the stack at any step so far. */
  deepest: number;
}

interface CallInfo {
  params: string[];
  call: string;
}

const cache = new WeakMap<Trace, Map<number, CallInfo>>();

/**
 * Parameters are exactly the names a frame held at its own `call` step, before
 * its first line ran. Read from the trace, never from the source.
 */
function callInfo(trace: Trace): Map<number, CallInfo> {
  const known = cache.get(trace);
  if (known) return known;
  const info = new Map<number, CallInfo>();
  for (const step of trace.steps) {
    if (step.event !== 'call') continue;
    const frame = step.frames[step.frames.length - 1];
    const args = frame.locals.map((v) => `${v.name}=${formatValue(v.value, step.heap)}`);
    info.set(frame.id, { params: frame.locals.map((v) => v.name), call: `${frame.name}(${args.join(', ')})` });
  }
  cache.set(trace, info);
  return info;
}

/** The call stack at step `index`, frame by frame, from the trace alone. */
export function stackAt(trace: Trace, index: number): StackView {
  const step = trace.steps[index];
  const calls = callInfo(trace);
  const scope = scopeAt(trace, index);

  // Count same-name frames from the bottom, so recursion depth reads 1, 2, 3...
  const depthOf = new Map<number, number>();
  const seen = new Map<string, number>();
  for (const frame of step.frames) {
    const n = (seen.get(frame.name) ?? 0) + 1;
    seen.set(frame.name, n);
    depthOf.set(frame.id, n);
  }

  const topId = step.frames[step.frames.length - 1].id;
  const frames = scope.frames.map((frame): StackFrameView => {
    const info = calls.get(frame.id);
    const params = info?.params ?? [];
    const view: StackFrameView = {
      id: frame.id,
      name: frame.name,
      call: info?.call ?? frameLabel(frame.name),
      line: frame.line,
      active: frame.active,
      pushed: frame.entered,
      depth: depthOf.get(frame.id) ?? 1,
      params: frame.variables.filter((v) => params.includes(v.name)),
      locals: frame.variables.filter((v) => !params.includes(v.name)),
    };
    if (step.event === 'return' && frame.id === topId && step.returnValue) {
      view.returning = formatValue(step.returnValue, step.heap);
    }
    return view;
  });

  const popped = scope.ended.map((ended): PoppedFrameView => ({
    id: ended.id,
    call: calls.get(ended.id)?.call ?? ended.label,
    returned: ended.returned,
  }));

  let deepest = 0;
  for (let i = 0; i <= index; i++) deepest = Math.max(deepest, trace.steps[i].frames.length);

  return { frames, popped, deepest };
}
