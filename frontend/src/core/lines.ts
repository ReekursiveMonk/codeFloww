import type { Trace } from '../../../shared/trace';
import { lineThatRan } from './diff';

export type RunState = 'running' | 'error' | 'finished' | 'stopped';

export interface EditorLines {
  /** The line about to run, or null once nothing more will run. */
  active: number | null;
  /** The line whose execution produced this step. */
  ran: number | null;
  /** The line that raised, on an exception step. */
  error: number | null;
  state: RunState;
}

/** Which source lines the editor marks at step `index`. Read from the trace only. */
export function editorLines(trace: Trace, index: number): EditorLines {
  const step = trace.steps[index];
  const ran = lineThatRan(trace, index)?.line ?? null;
  const isLast = index === trace.steps.length - 1;

  if (step.event === 'end') return { active: null, ran, error: null, state: 'finished' };
  if (step.event === 'exception') return { active: step.line, ran, error: step.line, state: 'error' };
  return {
    active: step.line,
    ran,
    error: null,
    // The recording ran out, not the program: it never reached an end step.
    state: isLast && trace.status === 'truncated' ? 'stopped' : 'running',
  };
}
