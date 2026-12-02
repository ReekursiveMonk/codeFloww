import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { Trace } from '../../../shared/trace';
import { CodeEditor } from '../components/editor/CodeEditor';
import { ParticleField } from '../components/fx/ParticleField';
import { Logo } from '../components/Icons';
import { ChallengePanel } from '../components/panels/ChallengePanel';
import { HowToRead } from '../components/panels/HowToRead';
import { Section } from '../components/panels/Section';
import { StepCard } from '../components/panels/StepCard';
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

  // While the learner is stepping or playing, the background rests, so the
  // code gets the whole frame budget. It drifts again once they stop to read.
  const [stepping, setStepping] = useState(false);
  useEffect(() => {
    setStepping(true);
    const id = window.setTimeout(() => setStepping(false), 1500);
    return () => window.clearTimeout(id);
  }, [index]);
  const busy = playing || stepping;
  useEffect(() => { document.title = `${sample.title} · CodeFlow`; }, [sample.title]);

  useEffect(() => { if (stale && playing) toggle(); }, [stale, playing, toggle]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (stale || event.altKey || event.ctrlKey || event.metaKey) return;
      // Leave keys alone wherever they already mean something.
      if (target.closest('textarea, input, select, summary, [role="slider"], .array-scroll')) return;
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

  // Derived views, recomputed only when the step or trace changes.
  const hints = sample.hints;
  const arrays = useMemo(() => arrayViews(trace, index, hints), [trace, index, hints]);
  const sorts = useMemo(
    () => (hints?.sorting || hints?.search ? arrays.map((v) => sortView(trace, index, v.objectId, hints)) : arrays.map(() => null)),
    [trace, index, arrays, hints],
  );
  const loops = useMemo(() => activeLoops(trace, index), [trace, index]);
  const calls = useMemo(() => callTree(trace, index), [trace, index]);
  const stack = useMemo(() => stackAt(trace, index), [trace, index]);
  const decisions = useMemo(() => decisionsUpTo(trace, index), [trace, index]);
  const pending = useMemo(() => pendingCheck(trace, index), [trace, index]);
  const branches = useMemo(() => activeBranches(trace, index), [trace, index]);
  const explanation = useMemo(() => explain(trace, index), [trace, index]);
  const hasCalls = useMemo(() => trace.steps.some((s) => s.event === 'call'), [trace]);
  const hasLists = useMemo(() => trace.steps.some((s) => Object.values(s.heap).some((o) => o.type === 'list' || o.type === 'tuple')), [trace]);
  const hasLoops = trace.structure.loops.some((l) => l.bodyStart !== l.line);

  // The one picture that matters most for this program; everything else is detail.
  const primary: 'lists' | 'frames' | 'flow' =
    hints?.sorting || hints?.search || (hasLists && !hasCalls) ? 'lists' : hasCalls ? 'frames' : hasLists ? 'lists' : 'flow';

  // What changed at this step, so a closed section can say so without opening.
  const changed = useMemo(() => {
    const before = index > 0 ? index - 1 : null;
    const passes = (i: number) => activeLoops(trace, i).map((l) => `${l.frameId}:${l.loop.line}:${l.passes}`).join('|');
    const step = trace.steps[index];
    return {
      decisions: before !== null && decisionsUpTo(trace, index).length !== decisionsUpTo(trace, before).length,
      loops: before !== null && passes(index) !== passes(before),
      calls: step.event === 'call' || step.event === 'return' || (before !== null && trace.steps[before].frames.length !== step.frames.length),
      lists: arrays.some((v) => v.changed.length > 0 || (v.previousLength !== null && v.previousLength !== v.cells.length)),
    };
  }, [trace, index, arrays]);

  const lastDecision = decisions[decisions.length - 1];
  const innerLoop = loops[loops.length - 1];
  const callCount = useMemo(() => trace.steps.slice(0, index + 1).filter((s) => s.event === 'call').length, [trace, index]);
  // Glides take a fraction of the playback interval, so they finish before the next step.
  const stepDuration = `${Math.min(300, Math.round(player.speed * 0.3))}ms`;

  // The question stays on screen until the learner moves past its step.
  const question = mode === 'challenge' ? questions.find((q) => q.index === index) ?? null : null;
  const answeredCount = Object.keys(answers).length;
  const correctCount = questions.filter((q) => answers[q.index] === q.answer).length;
  const upcoming = questions.find((q) => q.index > index);

  return (
    <div className="workspace" data-tab={tab} style={{ '--step-dur': stepDuration } as CSSProperties}>
      {/* A quiet backdrop. It never pulses with steps; the workspace's motion belongs to the code. */}
      <ParticleField mode="ambient" className="fx-fixed" seed={11} paused={busy} />
      <header className="topbar">
        <Logo />
        <label className="field">
          <span>Example</span>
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

      <HowToRead />

      <main className="workspace-grid">
        <h1 className="sr-only">{sample.title}</h1>
        <section className="pane pane-code" aria-label="Code">
          <h2 className="pane-label">Code</h2>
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
          <h2 className="pane-label">What's happening</h2>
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
              <StepCard index={index} count={trace.steps.length} explanation={explanation} playing={playing}
                isError={step.event === 'exception'} hideNext={mode === 'challenge'} />

              {primary === 'lists' && (
                <section className="stage stage-primary" aria-labelledby="lists-title">
                  <h2 id="lists-title">{arrays.length > 1 ? 'Lists in memory' : 'List'}</h2>
                  {arrays.length ? arrays.map((view, k) => (
                    <ArrayViz key={view.objectId} view={view} style={sample.arrayStyle} stepKey={index} sort={sorts[k]} />
                  )) : <p className="muted">The list appears here once the program creates it.</p>}
                </section>
              )}
              {primary === 'frames' && (
                <section className="stage stage-primary" aria-labelledby="frames-title">
                  <h2 id="frames-title">Stack frames</h2>
                  <StackViz view={stack} />
                </section>
              )}

              <div className="details" role="group" aria-label="More details">
                <p className="details-label">More details</p>
                {primary !== 'lists' && hasLists && (
                  <Section id="lists" title="Lists" defaultOpen={false} changed={changed.lists}
                    summary={arrays.length ? arrays.map((v) => v.names.join(' / ')).join(', ') : 'None yet'}>
                    {arrays.length
                      ? arrays.map((view, k) => <ArrayViz key={view.objectId} view={view} style={sample.arrayStyle} stepKey={index} sort={sorts[k]} />)
                      : <p className="muted">No list exists at this step.</p>}
                  </Section>
                )}
                {hasDecisionPoints && (
                  <Section id="decisions" title="Decisions" defaultOpen={primary === 'flow'} changed={changed.decisions}
                    summary={pending ? <>Checks <code>{pending.code}</code> next</>
                      : lastDecision ? <>Last: <code>{lastDecision.code}</code> was {lastDecision.kind === 'for'
                        ? (lastDecision.result ? 'given another item' : 'out of items') : (lastDecision.result ? 'True' : 'False')}</>
                      : 'None yet'}>
                    <ControlFlowViz pending={pending} active={branches} decisions={decisions} onSeek={seek} />
                  </Section>
                )}
                {hasLoops && (
                  <Section id="loops" title="Loops" defaultOpen={primary === 'flow'} changed={changed.loops}
                    summary={innerLoop ? <><code>{innerLoop.loop.header}</code>, pass {innerLoop.passes}</> : 'No loop running'}>
                    {loops.length ? <LoopViz loops={loops} frames={step.frames} /> : <p className="muted">No loop is running at this step.</p>}
                  </Section>
                )}
                {hasCalls && primary !== 'frames' && (
                  <Section id="frames" title="Stack frames" defaultOpen={false} changed={changed.calls}
                    summary={`${stack.frames.length} on the stack, deepest so far ${stack.deepest}`}>
                    <StackViz view={stack} />
                  </Section>
                )}
                {hasCalls && (
                  <Section id="calls" title="Function calls" defaultOpen={false} changed={changed.calls}
                    summary={callCount === 1 ? '1 call so far' : `${callCount} calls so far`}>
                    {calls.length ? <CallTreeViz roots={calls} /> : <p className="muted">No function has been called yet.</p>}
                  </Section>
                )}
              </div>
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
