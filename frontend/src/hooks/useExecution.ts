import { useCallback, useState } from 'react';
import type { Trace } from '../../../shared/trace';
import { executeCode, type ExecuteResult, type Failure } from '../data/api';

export type RunState =
  | { phase: 'idle' }
  | { phase: 'running' }
  | { phase: 'result'; result: ExecuteResult }
  | { phase: 'failed'; failure: Failure };

/**
 * Runs the editor's code on the backend.
 *
 * A returned trace replaces what the workspace shows only when the run actually
 * produced one; a syntax error leaves the previous visualization alone rather
 * than clearing the screen, so the learner keeps their place.
 */
export function useExecution(onTrace: (trace: Trace) => void) {
  const [state, setState] = useState<RunState>({ phase: 'idle' });

  const run = useCallback(
    async (language: string, source: string, stdin: string) => {
      setState({ phase: 'running' });
      const outcome = await executeCode(language, source, stdin);
      if (!outcome.ok) {
        setState({ phase: 'failed', failure: outcome.failure });
        return;
      }
      setState({ phase: 'result', result: outcome.value });
      if (outcome.value.trace) onTrace(outcome.value.trace);
    },
    [onTrace],
  );

  const reset = useCallback(() => setState({ phase: 'idle' }), []);
  return { state, run, reset };
}
