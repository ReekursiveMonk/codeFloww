import type { LoopInfo, Trace } from '../../../shared/trace';
import { topFrame } from './diff';
import { formatValue } from './format';

export interface LoopState {
  loop: LoopInfo;
  frameId: number;
  /** Passes through the body started so far in this run of the loop. */
  passes: number;
  /** For `for` loops with a single target: its value in each pass. */
  values: string[];
}

/**
 * The variable a `for` loop steps through, read from its header: `x` in
 * Python's `for x in xs`, JS `for (const x of xs)`, Java `for (int x : xs)` and
 * C-style `for (int i = 0; ...)`. Empty when the header has no single target.
 */
export function loopTarget(loop: LoopInfo, language: string): string {
  if (loop.kind !== 'for') return '';
  if (language === 'python') return loop.header.slice(4).split(' in ')[0];
  const inner = loop.header.replace(/^for\s*\(/, '').replace(/\)\s*$/, '');
  const each = /^(?:[\w$<>,\s:&*]+?\s)?\s*&?([A-Za-z_$][\w$]*)\s+(?:of|in|:)\s/.exec(inner);
  if (each && !inner.includes(';')) return each[1];
  const init = /^(?:[\w$<>:,\s&*]+?\s)?\s*([A-Za-z_$][\w$]*)\s*=/.exec(inner.split(';')[0] ?? '');
  return init ? init[1] : '';
}

/** Loops that execution is currently inside, outermost first. */
export function activeLoops(trace: Trace, index: number): LoopState[] {
  const lastLine = new Map<number, number>();
  const states = new Map<string, LoopState>();

  for (let i = 0; i <= index && i < trace.steps.length; i++) {
    const step = trace.steps[i];
    if (step.event !== 'line') continue;
    const frame = topFrame(step);
    const previous = lastLine.get(frame.id);

    for (const loop of trace.structure.loops) {
      if (loop.bodyStart === loop.line) continue;
      const key = `${frame.id}:${loop.line}`;
      const cameFromOutside = previous === undefined || previous < loop.line || previous > loop.endLine;
      if (step.line === loop.line && cameFromOutside) {
        states.set(key, { loop, frameId: frame.id, passes: 0, values: [] });
      }
      const state = states.get(key);
      if (state && previous === loop.line && step.line >= loop.bodyStart && step.line <= loop.endLine) {
        state.passes += 1;
        const target = loopTarget(loop, trace.language);
        const variable = frame.locals.find((v) => v.name === target);
        if (variable) state.values.push(formatValue(variable.value, step.heap));
      }
    }
    lastLine.set(frame.id, step.line);
  }

  const current = trace.steps[index];
  if (!current || current.event === 'end') return [];
  return [...states.values()]
    .filter((s) => {
      const frame = current.frames.find((f) => f.id === s.frameId);
      return frame !== undefined && frame.line >= s.loop.line && frame.line <= s.loop.endLine;
    })
    .sort((a, b) => a.frameId - b.frameId || a.loop.line - b.loop.line);
}
