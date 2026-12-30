import { useEffect, useRef, useState } from 'react';
import type { Trace } from '../../../../shared/trace';
import { aiAsk, aiExplainCode, aiExplainError, aiExplainStep, aiStatus, aiSuggestView, type AIAnswer, type AIView, type ViewDefinition } from '../../data/ai';
import { AIAnswerView } from './AIAnswerView';
import { AskForm } from './AskForm';

interface Props {
  trace: Trace | null;
  index: number;
  language: string;
  code: string;
  /** A compile or syntax error the sandbox reported, when there is no recording to explain. */
  compileError: { type: string; message: string; line?: number | null } | null;
  onView(definition: ViewDefinition | null): void;
}

/**
 * Ask AI, inside the workspace. Every answer about a step is built from the
 * recording up to that step and checked against it on the backend; if the AI
 * is unavailable, or its answer mentions something the recording does not
 * contain, the recording's own explanation is shown instead.
 */
export function AIPanel({ trace, index, language, code, compileError, onView }: Props) {
  const [ready, setReady] = useState<boolean | null>(null);
  const [detail, setDetail] = useState('');
  const [answer, setAnswer] = useState<{ question?: string; value: AIAnswer } | null>(null);
  const [view, setView] = useState<AIView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    void aiStatus().then((r) => {
      setReady(r.ok && r.value.available);
      setDetail(r.ok ? r.value.detail : 'The backend is not reachable.');
    });
  }, []);
  useEffect(() => { setAnswer(null); }, [index, trace]);
  // An answer belongs to the step it was asked at. If the playhead has moved on, it is dropped.
  const at = useRef({ trace, index });
  at.current = { trace, index };
  const shown = useRef<HTMLDivElement>(null);
  useEffect(() => { if (answer) shown.current?.scrollIntoView({ block: 'nearest' }); }, [answer]);

  const step = trace?.steps[index];
  const hasError = Boolean(trace?.steps.some((s) => s.error)) || compileError !== null;

  async function ask(kind: string, request: () => Promise<{ ok: true; value: AIAnswer } | { ok: false; failure: { message: string } }>, question?: string) {
    const asked = at.current;
    setBusy(kind);
    const r = await request();
    setBusy(null);
    if (at.current.trace !== asked.trace || at.current.index !== asked.index) return;
    setAnswer({ question, value: r.ok ? r.value : { source: 'none', text: '', note: r.failure.message } });
  }

  if (ready === false) {
    return <p className="muted">AI is not available here: {detail} Every view in CodeFlow works without it.</p>;
  }
  return (
    <div className="aipanel">
      <div className="algo-actions">
        {trace && step && (
          <button type="button" className="button" disabled={!ready || busy !== null}
            onClick={() => void ask('step', () => aiExplainStep(trace, index))}>Explain step {index + 1}</button>
        )}
        {hasError && (
          <button type="button" className="button" disabled={!ready || busy !== null}
            onClick={() => void ask('error', () => trace && trace.steps.some((s) => s.error)
              ? aiExplainError({ trace }) : aiExplainError({ language, source: code, error: compileError ?? undefined }))}>
            Explain the error
          </button>
        )}
        <button type="button" className="button button-quiet" disabled={!ready || busy !== null || !code.trim()}
          onClick={() => void ask('code', () => aiExplainCode(language, code))}>What is this code doing?</button>
        {trace && (
          <button type="button" className="button button-quiet" disabled={!ready || busy !== null}
            onClick={async () => {
              setBusy('view');
              const r = await aiSuggestView(trace);
              setBusy(null);
              const v = r.ok ? r.value : { source: 'none', definition: null, problems: [], note: r.failure.message };
              setView(v);
              onView(v.definition);
            }}>Suggest a view</button>
        )}
      </div>
      {trace && step && (
        <AskForm id="ask-run" placeholder={`Ask about the run up to step ${index + 1}`} disabled={!ready} busy={busy !== null}
          onAsk={(q) => ask('question', () => aiAsk(trace, index, q), q)} />
      )}
      {busy && <p className="muted" aria-live="polite">Asking…</p>}
      {answer && (
        <div ref={shown}>
          {answer.question && <p className="learn-q">{answer.question}</p>}
          <AIAnswerView answer={answer.value} fallbackTitle={`From the recording, step ${index + 1}`} />
        </div>
      )}
      {view && (
        <div className="ai-answer" aria-live="polite">
          {view.definition
            ? <p className="ai-source">AI suggested a view of <code>{view.definition.variable}</code>, checked against the recording and drawn in the lists view{view.definition.pointers.length ? ` with ${view.definition.pointers.join(', ')} as positions` : ''}.</p>
            : <p className="ai-source">{view.note || 'No view was suggested.'}</p>}
          {view.problems.length > 0 && <ul>{view.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
          {view.definition && <button type="button" className="button-link" onClick={() => { setView(null); onView(null); }}>Remove this view</button>}
        </div>
      )}
    </div>
  );
}
