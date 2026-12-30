import type { ReactNode } from 'react';
import type { ExecutionStatus } from '../../data/api';
import type { RunState } from '../../hooks/useExecution';

const HEADINGS: Partial<Record<ExecutionStatus, string>> = {
  timeout: 'The program ran out of time',
  resource_limit: 'The program used more than it is allowed',
  invalid_trace: 'The recording could not be read',
  environment_unavailable: 'The sandbox is not ready',
  internal_error: 'Something went wrong while running',
  unsupported_language: 'This language cannot run here',
  invalid_request: 'The program could not be sent',
};

const COMPILES: Record<string, string> = { java: 'javac', c: 'gcc', cpp: 'g++' };

/**
 * What the picture area says while there is no picture: how to begin, that a
 * run is in progress, or what stopped it and where. One place, one message.
 */
export function CanvasMessage({ state, edited, languageName, language, code, onGoToLine, children }: {
  state: RunState;
  /** An example or algorithm whose code was changed. */
  edited: boolean;
  languageName: string;
  language: string;
  code: string;
  onGoToLine(line: number): void;
  children?: ReactNode;
}) {
  if (state.phase === 'running') {
    return (
      <div className="canvas-message" role="status">
        <div className="run-progress" aria-hidden="true"><span /></div>
        <h2>Running your {languageName} program</h2>
        <p>{COMPILES[language] ? `Compiling with ${COMPILES[language]}, then recording every step.` : 'Recording every step.'}</p>
      </div>
    );
  }
  if (state.phase === 'failed') {
    return <div className="canvas-message is-error" role="alert"><h2>CodeFlow could not run this</h2><p>{state.failure.message}</p></div>;
  }
  if (state.phase === 'result' && !state.result.trace) {
    const { status, error, message, stdout } = state.result;
    const line = error?.line ?? null;
    const source = line ? code.split('\n')[line - 1] : undefined;
    return (
      <div className="canvas-message is-error" role="alert">
        <h2>{status === 'syntax_error'
          ? `${COMPILES[language] ? 'It does not compile yet' : `${languageName} cannot read this yet`}`
          : HEADINGS[status] ?? 'The program did not run'}</h2>
        {status === 'syntax_error' && error ? (
          <>
            {source !== undefined && (
              <pre className="error-line"><span aria-hidden="true">{line}</span><code>{source.trimEnd() || ' '}</code></pre>
            )}
            <p>{error.message}</p>
            {line && <button type="button" className="button" onClick={() => onGoToLine(line)}>Go to line {line}</button>}
          </>
        ) : <p>{message}</p>}
        {stdout && <pre className="error-line"><code>{stdout}</code></pre>}
        {children}
      </div>
    );
  }
  return (
    <div className="canvas-message">
      <h2>{edited ? 'You changed the code' : 'See your program run'}</h2>
      {edited ? <p>Press <strong>Visualize</strong> to record this version.</p> : (
        <ol className="canvas-steps">
          <li>Write or paste a program on the left.</li>
          <li>If it reads input, an Input box appears here. Fill it in.</li>
          <li>Press <strong>Visualize</strong>, or <kbd>Ctrl</kbd> <kbd>Enter</kbd>.</li>
          <li>Step through it with the bar below.</li>
        </ol>
      )}
    </div>
  );
}
