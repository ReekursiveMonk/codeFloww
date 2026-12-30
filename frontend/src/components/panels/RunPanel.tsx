import type { ExecutionStatus } from '../../data/api';
import type { RunState } from '../../hooks/useExecution';

type Tone = 'good' | 'warn' | 'error';

const STDIN_HOW: Record<string, string> = {
  python: 'input()', javascript: "require('fs').readFileSync(0)", java: 'Scanner(System.in)', c: 'scanf()', cpp: 'std::cin',
};

// A crash is not a failure of the tool: the trace is still there and stepping
// through it is the point, so it is a warning rather than an error.
const TONES: Record<ExecutionStatus, Tone> = {
  ok: 'good',
  runtime_error: 'warn',
  truncated: 'warn',
  timeout: 'warn',
  resource_limit: 'warn',
  syntax_error: 'error',
  unsupported_language: 'error',
  invalid_request: 'error',
  invalid_trace: 'error',
  environment_unavailable: 'error',
  internal_error: 'error',
};

interface Props {
  /** The editor's code differs from the trace on screen. */
  stale: boolean;
  languageName: string;
  languageExecutable: boolean;
  backendReachable: boolean | null;
  sandboxDetail: string | null;
  state: RunState;
  stdin: string;
  showRestore: boolean;
  restoreLabel?: string;
  /** The program's input is edited elsewhere (the Input panel). */
  hideStdin?: boolean;
  /** The run button is elsewhere (the editor's toolbar). */
  hideRun?: boolean;
  language?: string;
  onStdin(value: string): void;
  onRun(): void;
  onRestore(): void;
  onRetryBackend(): void;
}

export function RunPanel(props: Props) {
  const { state, backendReachable, languageExecutable } = props;
  const running = state.phase === 'running';
  const canRun = languageExecutable && backendReachable === true && !running;

  return (
    <div className="runpanel" data-backend={String(backendReachable)} data-run={state.phase}>
      <div className="runpanel-controls">
        {props.stale && !running && state.phase === 'idle' && (
          <span className="runpanel-hint">You changed the code. Run it to see this version.</span>
        )}
        {!props.hideRun && <button
          type="button"
          className="button button-primary"
          onClick={props.onRun}
          disabled={!canRun}
          aria-busy={running}
        >
          {running ? 'Running…' : 'Visualize'}
        </button>}
        {props.showRestore && (
          <button type="button" className="button" onClick={props.onRestore}>
            {props.restoreLabel ?? 'Back to the example'}
          </button>
        )}
      </div>

      {languageExecutable && !props.hideStdin && (
        <details className="stdin">
          <summary>
            Input for the program{props.stdin ? ' · set' : ''}
          </summary>
          <label>
            <span>Anything the program reads with <code>{STDIN_HOW[props.language ?? 'python'] ?? 'standard input'}</code>, one value per line.</span>
            <textarea
              value={props.stdin}
              onChange={(event) => props.onStdin(event.target.value)}
              rows={3}
              spellCheck={false}
              placeholder={'Ada\n35'}
            />
          </label>
        </details>
      )}

      <div role="status" aria-live="polite" className="runpanel-status">
        {!languageExecutable && (
          <p className="banner banner-warn">
            {props.languageName} cannot be run yet, so there is nothing real to show.
            Pick a Python example to step through one.
          </p>
        )}

        {languageExecutable && backendReachable === false && (
          <div className="banner banner-error">
            <p>
              Running your own code needs the CodeFlow backend, and it is not answering.
              The bundled examples still work without it.
            </p>
            <button type="button" className="button" onClick={props.onRetryBackend}>
              Check again
            </button>
          </div>
        )}

        {languageExecutable && backendReachable === true && props.sandboxDetail && (
          <p className="banner banner-error">{props.sandboxDetail}</p>
        )}

        {running && <p className="banner">Running your code in the sandbox…</p>}

        {state.phase === 'failed' && (
          <p className="banner banner-error">{state.failure.message}</p>
        )}

        {state.phase === 'result' && (
          <div className={`banner banner-${TONES[state.result.status] ?? 'error'}`}>
            <p>{state.result.message}</p>
            {state.result.stdout && state.result.status !== 'ok' && (
              <pre className="banner-output">{state.result.stdout}</pre>
            )}
            {state.result.runtime && (
              <p className="banner-meta">
                {state.result.runtime} · {state.result.durationMs} ms
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
