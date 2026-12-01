import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Trace } from '../../../shared/trace';
import { CodeEditor } from '../components/editor/CodeEditor';
import { Logo } from '../components/Icons';
import { ChallengePanel } from '../components/panels/ChallengePanel';
import { ExplanationPanel } from '../components/panels/ExplanationPanel';
import { Inspector } from '../components/panels/Inspector';
import { RunPanel } from '../components/panels/RunPanel';
import { Transport } from '../components/panels/Transport';
import { ThemeToggle } from '../components/ThemeToggle';
import { ArrayViz } from '../components/viz/ArrayViz';
import { CallTreeViz } from '../components/viz/CallTreeViz';
import { StackViz } from '../components/viz/StackViz';
import { ControlFlowViz } from '../components/viz/ControlFlowViz';
import { FlowMap } from '../components/viz/FlowMap';
import { LoopViz } from '../components/viz/LoopViz';
import { arrayViews } from '../core/arrays';
import { callTree } from '../core/callTree';
import { buildQuestions } from '../core/challenge';
import { activeBranches, decisionsUpTo, pendingCheck } from '../core/controlFlow';
import { explain } from '../core/explain';
import { editorLines } from '../core/lines';
import { activeLoops } from '../core/loops';
import { sortView } from '../core/sorting';
import { stackAt } from '../core/stack';
import { findSample, SAMPLES, type Sample } from '../data/catalog';
import { LANGUAGES, type LanguageId } from '../data/languages';
import { recordedTrace } from '../data/traces';
import { useBackend } from '../hooks/useBackend';
import { useExecution } from '../hooks/useExecution';
import { usePlayer } from '../hooks/usePlayer';

export type Mode = 'explore' | 'challenge';
type Tab = 'code' | 'visual' | 'data';

/** Mounted with `key={sample.id}`, so choosing a sample starts from a clean state. */
export function Workspace({ sample }: { sample: Sample }) {
  const sampleTrace = useMemo(() => recordedTrace(sample.id), [sample.id]);
  // A trace produced by the backend for this session's own code, if any.
  const [liveTrace, setLiveTrace] = useState<Trace | null>(null);
  const trace = liveTrace ?? sampleTrace;

  const [code, setCode] = useState(sampleTrace.source);
  const [stdin, setStdin] = useState('');
  const [language, setLanguage] = useState<LanguageId>('python');
  const [mode, setMode] = useState<Mode>('explore');
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [furthest, setFurthest] = useState(0);
  const [tab, setTab] = useState<Tab>('visual');

  const backend = useBackend();

  // A trace only describes the exact code it was recorded from. Until the code
  // on screen has actually been run, nothing is played against it.
  const stale = language !== 'python' || code.trimEnd() !== trace.source.trimEnd();

  const startOver = useCallback(() => {
    setAnswers({});
    setFurthest(0);
  }, []);

  const questions = useMemo(() => buildQuestions(trace), [trace]);
  const last = trace.steps.length - 1;
  const gate = mode === 'challenge' ? questions.find((q) => answers[q.index] === undefined) : undefined;
  const player = usePlayer(gate ? gate.index : last);
  const { index, playing, seek, reset, toggle, previous, next, last: toLast } = player;
  const step = trace.steps[Math.min(index, last)];

  const execution = useExecution(
    useCallback((fresh: Trace) => {
      setLiveTrace(fresh);
      setCode(fresh.source);
      startOver();
      reset();
    }, [startOver, reset]),
  );

  useEffect(() => { setFurthest((f) => Math.max(f, index)); }, [index]);
  useEffect(() => { document.title = `${sample.title} · CodeFlow`; }, [sample.title]);

  useEffect(() => { if (stale && playing) toggle(); }, [stale, playing, toggle]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (stale || event.altKey || event.ctrlKey || event.metaKey) return;
      // Leave keys alone wherever they already mean something.
      if (target.closest('textarea, input, select, [role="slider"], .array-scroll')) return;
      if (event.key === 'ArrowRight') next();
      else if (event.key === 'ArrowLeft') previous();
      else if (event.key === 'Home') reset();
      else if (event.key === 'End') toLast();
      else if (event.key === ' ' && !target.closest('button, a')) toggle();
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stale, next, previous, reset, toLast, toggle]);

  function changeLanguage(next: LanguageId) {
    setLanguage(next);
    setCode(next === 'python' ? trace.source : LANGUAGES.find((l) => l.id === next)!.starter);
    execution.reset();
    reset();
  }

  function restoreExample() {
    setLanguage('python');
    setLiveTrace(null);
    setCode(sampleTrace.source);
    setStdin('');
    execution.reset();
    startOver();
    reset();
  }

  function restart() {
    startOver();
    reset();
  }

  function changeMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
    restart();
  }

  const backendLanguage = backend.languages?.find((l) => l.id === language);
  const languageExecutable = backendLanguage
    ? backendLanguage.executable
    : language === 'python';
  const sandboxDetail =
    backend.health && !backend.health.sandbox.available ? backend.health.sandbox.detail : null;
  const syntaxErrorLine =
    execution.state.phase === 'result' && execution.state.result.status === 'syntax_error'
      ? execution.state.result.error?.line ?? null
      : null;

  const lines = editorLines(trace, index);
  const hasDecisionPoints = trace.structure.branches.length > 0
    || trace.structure.loops.some((l) => l.kind === 'for');

  const arrays = arrayViews(trace, index, sample.hints);
  const loops = activeLoops(trace, index);
  const calls = callTree(trace, index);
  const hasCalls = trace.steps.some((s) => s.event === 'call');
  const explanation = explain(trace, index);

  // The question stays on screen until the learner moves past its step.
  const question = mode === 'challenge' ? questions.find((q) => q.index === index) ?? null : null;
  const answeredCount = Object.keys(answers).length;
  const correctCount = questions.filter((q) => answers[q.index] === q.answer).length;
  const upcoming = questions.find((q) => q.index > index);

  return (
    <div className="workspace" data-tab={tab}>
      <header className="topbar">
        <Logo />
        <label className="field">
          <span>Program</span>
          <select value={sample.id} onChange={(e) => { window.location.hash = `#/workspace/${e.target.value}`; }}>
            {[...new Set(SAMPLES.map((s) => s.concept))].map((concept) => (
              <optgroup key={concept} label={concept}>
                {SAMPLES.filter((s) => s.concept === concept).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Language</span>
          <select value={language} onChange={(e) => changeLanguage(e.target.value as LanguageId)}>
            {LANGUAGES.map((l) => {
              const known = backend.languages?.find((b) => b.id === l.id);
              const runnable = known ? known.executable : l.id === 'python';
              return (
                <option key={l.id} value={l.id}>
                  {l.name}{runnable ? '' : ' (cannot run yet)'}
                </option>
              );
            })}
          </select>
        </label>
        <div className="segmented" role="group" aria-label="Mode">
          <button type="button" aria-pressed={mode === 'explore'} onClick={() => changeMode('explore')}>Explore</button>
          <button type="button" aria-pressed={mode === 'challenge'} onClick={() => changeMode('challenge')}>Challenge</button>
        </div>
        <ThemeToggle />
      </header>

      <nav className="tabs" aria-label="Workspace views">
        {([['code', 'Code'], ['visual', 'Visual'], ['data', 'Variables']] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>

      <main className="workspace-grid">
        <h1 className="sr-only">{sample.title}</h1>
        <section className="pane pane-code" aria-label="Code">
          <div className="pane-title">
            {liveTrace ? (
              <p><strong>Your code.</strong> Recorded with {liveTrace.runtime}.</p>
            ) : (
              <p><strong>{sample.title}.</strong> {sample.summary}</p>
            )}
          </div>
          <CodeEditor
            value={code}
            language={language}
            onChange={setCode}
            activeLine={stale ? null : lines.active}
            ranLine={stale ? null : lines.ran}
            errorLine={syntaxErrorLine ?? (stale ? null : lines.error)}
          />
          {!stale && (
            <p className="legend">
              <span className="legend-active">Runs next</span>
              <span className="legend-ran">Just ran</span>
              {lines.state === 'finished' && <span className="legend-state">Program finished</span>}
              {lines.state === 'error' && <span className="legend-state legend-state-error">Stopped by an error on line {lines.error}</span>}
              {lines.state === 'stopped' && <span className="legend-state">Recording stopped before the end</span>}
            </p>
          )}
          <RunPanel
            stale={stale}
            languageName={LANGUAGES.find((l) => l.id === language)!.name}
            languageExecutable={languageExecutable}
            backendReachable={backend.reachable}
            sandboxDetail={sandboxDetail}
            state={execution.state}
            stdin={stdin}
            showRestore={liveTrace !== null || stale}
            onStdin={setStdin}
            onRun={() => void execution.run(language, code, stdin)}
            onRestore={restoreExample}
            onRetryBackend={backend.recheck}
          />
        </section>

        <section className="pane pane-visual" aria-label="Visualization">
          {stale ? (
            <p className="empty">
              {execution.state.phase === 'running'
                ? 'Running your code…'
                : 'Press Visualize to run this code, or go back to the example.'}
            </p>
          ) : (
            <>
              {mode === 'challenge' && (
                <ChallengePanel
                  question={question}
                  chosen={question ? answers[question.index] : undefined}
                  answered={answeredCount}
                  correct={correctCount}
                  total={questions.length}
                  nextQuestionIn={upcoming ? upcoming.index - index : null}
                  atEnd={index === last}
                  onAnswer={(option) => question && setAnswers((a) => ({ ...a, [question.index]: option }))}
                  onContinue={() => seek(index + 1)}
                  onRestart={restart}
                />
              )}
              <ExplanationPanel explanation={explanation} playing={playing} isError={step.event === 'exception'}
                hideNext={mode === 'challenge'} />
              {arrays.length > 0 && (
                <section className="stage" aria-labelledby="lists-title">
                  <h2 id="lists-title">{arrays.length === 1 ? 'List' : 'Lists in memory'}</h2>
                  {arrays.map((view) => (
                    <ArrayViz key={view.objectId} view={view} style={sample.arrayStyle} stepKey={index}
                      sort={sample.hints?.sorting ? sortView(trace, index, view.objectId) : null} />
                  ))}
                </section>
              )}
              {hasDecisionPoints && (
                <section className="stage" aria-labelledby="decisions-title">
                  <h2 id="decisions-title">Decisions</h2>
                  <ControlFlowViz
                    pending={pendingCheck(trace, index)}
                    active={activeBranches(trace, index)}
                    decisions={decisionsUpTo(trace, index)}
                    onSeek={seek}
                  />
                </section>
              )}
              {loops.length > 0 && (
                <section className="stage" aria-labelledby="loops-title">
                  <h2 id="loops-title">Loops</h2>
                  <LoopViz loops={loops} frames={step.frames} />
                </section>
              )}
              {hasCalls && (
                <section className="stage" aria-labelledby="frames-title">
                  <h2 id="frames-title">Stack frames</h2>
                  <StackViz view={stackAt(trace, index)} />
                </section>
              )}
              {hasCalls && (
                <section className="stage" aria-labelledby="calls-title">
                  <h2 id="calls-title">Function calls</h2>
                  {calls.length ? <CallTreeViz roots={calls} /> : <p className="muted">No function has been called yet.</p>}
                </section>
              )}
            </>
          )}
        </section>

        <aside className="pane pane-data" aria-label="Program state">
          {stale ? (
            <p className="empty">No program state yet. Run the code to see its variables.</p>
          ) : (
            <Inspector trace={trace} index={index} />
          )}
        </aside>
      </main>

      <footer className="dock">
        <Transport
          index={index} count={trace.steps.length} limit={gate ? gate.index : last} playing={playing}
          speed={player.speed} disabled={stale}
          onFirst={reset} onPrevious={previous} onToggle={toggle} onNext={next} onLast={toLast}
          onSpeed={player.setSpeed}
        />
        {!stale && (
          <div className="dock-map">
            <FlowMap trace={trace} index={index} revealed={mode === 'challenge' ? Math.max(furthest, index) : last}
              onSeek={(to) => seek(to)} />
            <p>Flow map: time runs left to right, lines of code top to bottom. Recorded with {trace.runtime}.</p>
          </div>
        )}
      </footer>
    </div>
  );
}

export function WorkspaceRoute({ sampleId }: { sampleId: string | undefined }) {
  const sample = findSample(sampleId);
  return <Workspace key={sample.id} sample={sample} />;
}
