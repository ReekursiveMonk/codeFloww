import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Trace } from '../../../shared/trace';
import { CodeEditor } from '../components/editor/CodeEditor';
import { AppNav } from '../components/AppNav';
import { Icon } from '../components/Icons';
import { ChallengePanel } from '../components/panels/ChallengePanel';
import { HowToRead } from '../components/panels/HowToRead';
import { Inspector } from '../components/panels/Inspector';
import { RunPanel } from '../components/panels/RunPanel';
import { CanvasMessage } from '../components/workspace/CanvasMessage';
import { InputPanel } from '../components/workspace/InputPanel';
import { MoviePlayer } from '../components/workspace/MoviePlayer';
import { PlaybackBar } from '../components/workspace/PlaybackBar';
import { SortBars } from '../components/workspace/SortBars';
import { Stage } from '../components/workspace/Stage';
import { Splitter, useSplit } from '../components/workspace/Splitter';
import { StepExplanation } from '../components/workspace/StepExplanation';
import { VariableStrip } from '../components/workspace/VariableStrip';
import { AlgorithmView } from '../components/algo/AlgorithmView';
import { AIPanel } from '../components/panels/AIPanel';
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
import { findListLiteral, inputKind, withList } from '../core/input';
import { editorLines } from '../core/lines';
import { activeLoops } from '../core/loops';
import { graphLabel, type GraphView } from '../core/visualizers/graph';
import { detectVisualizers, PRIMARY_ORDER } from '../core/visualizers/registry';
import type { ViewHints } from '../core/arrays';
import type { SortView } from '../core/sorting';
import { stackAt } from '../core/stack';
import { DRAFT_KEY, emptyDraft, readDraft, writeDraft, type PlaygroundDraft } from '../core/playground';
import { findSample, SAMPLES, type Sample } from '../data/catalog';
import { loadAlgorithms, type Algorithm } from '../data/algorithms';
import type { ViewDefinition } from '../data/ai';
import { LANGUAGES, type LanguageId } from '../data/languages';
import { hasMovie, loadRecording } from '../data/movies';
import { recordedTrace } from '../data/traces';
import { useBackend } from '../hooks/useBackend';
import { useMovie } from '../hooks/useMovie';
import { useExecution } from '../hooks/useExecution';
import { usePlayer } from '../hooks/usePlayer';

export type Mode = 'explore' | 'challenge';
type Tab = 'code' | 'visual' | 'data';

/**
 * Stands in while "Write your own code" has no recording yet, only so that the
 * hooks below run in the same order every time. It is never displayed: without
 * a recording the workspace is stale, and stale hides every view of a trace
 * (the step card, lists, decisions, variables, flow map and step counter).
 */
const NOT_RUN_YET: Trace = {
  version: 1, language: 'python', runtime: '', source: '', status: 'completed',
  structure: { loops: [], branches: [], subscripts: [] },
  steps: [{ event: 'end', line: 1, frames: [{ id: 0, name: '<module>', line: 1, locals: [] }], heap: {}, stdout: '' }],
};

const STARTERS = Object.fromEntries(LANGUAGES.filter((l) => l.starter).map((l) => [l.id, l.starter]));

function loadDraft(): PlaygroundDraft {
  let raw: string | null = null;
  try { raw = localStorage.getItem(DRAFT_KEY); } catch { /* storage blocked: start fresh */ }
  return readDraft(raw, emptyDraft(STARTERS));
}

/**
 * The workspace, opened either on one of the recorded examples or, with no
 * sample, as "Write your own code": a blank start where only the learner's own
 * runs are ever shown. Mounted with a key, so switching starts from a clean state.
 */
export interface Preset {
  algorithm: Algorithm;
  language: LanguageId;
  /** A recorded run of its Python implementation, when one ships with a movie. */
  recording: Trace | null;
}

export function Workspace({ sample, preset }: { sample: Sample | null; preset?: Preset }) {
  // "Write your own code" keeps drafts; an algorithm from the explorer starts from its implementation.
  const playground = sample === null && !preset;
  const presetCode = (id: LanguageId) => preset?.algorithm.implementations[id]?.code;
  const sampleTrace = useMemo(() => (sample ? recordedTrace(sample.id) : preset?.recording ?? null), [sample, preset]);
  // A trace produced by the backend for this session's own code, if any.
  const [liveTrace, setLiveTrace] = useState<Trace | null>(null);
  const hasTrace = liveTrace !== null || sampleTrace !== null;
  const trace = liveTrace ?? sampleTrace ?? NOT_RUN_YET;

  const [draft] = useState<PlaygroundDraft | null>(() => (playground ? loadDraft() : null));
  const [drafts, setDrafts] = useState<PlaygroundDraft['code']>(() => draft?.code ?? {});
  const [code, setCode] = useState(() => (sample ? sampleTrace?.source : undefined) ?? (preset ? presetCode(preset.language) ?? '' : draft!.code[draft!.language] ?? ''));
  const [stdin, setStdin] = useState(() => draft?.stdin ?? '');
  const [language, setLanguage] = useState<LanguageId>(() => preset?.language ?? draft?.language ?? 'python');
  // A view suggested by AI, already validated against the recording by the backend.
  const [aiView, setAiView] = useState<ViewDefinition | null>(null);
  const [mode, setMode] = useState<Mode>('explore');
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [furthest, setFurthest] = useState(0);
  // On narrow screens one pane shows at a time. Your own code starts where you write it.
  const [tab, setTab] = useState<Tab>(sampleTrace ? 'visual' : 'code');

  const backend = useBackend();

  // A trace only describes the exact code it was recorded from. Until the code
  // on screen has actually been run, nothing is played against it.
  const stale = !hasTrace || language !== trace.language || code.trimEnd() !== trace.source.trimEnd();

  // The playground keeps the learner's text (never a recording) in this browser.
  useEffect(() => {
    if (!playground) return;
    const saved: PlaygroundDraft = { language, code: { ...drafts, [language]: code }, stdin };
    try { localStorage.setItem(DRAFT_KEY, writeDraft(saved)); } catch { /* the draft lasts this visit only */ }
  }, [playground, language, code, drafts, stdin]);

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
      setAiView(null);
      startOver();
      reset();
      if (!sample) setTab('visual');
    }, [startOver, reset, sample]),
  );

  useEffect(() => { setFurthest((f) => Math.max(f, index)); }, [index]);

  const title = sample ? sample.title : preset ? preset.algorithm.name : 'Write your own code';
  useEffect(() => { document.title = `${title} · CodeFlow`; }, [title]);

  useEffect(() => { if (stale && playing) toggle(); }, [stale, playing, toggle]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (stale || event.altKey || event.ctrlKey || event.metaKey) return;
      // Leave keys alone wherever they already mean something.
      if (target.closest('textarea, input, select, summary, [role="slider"], [role="separator"], .array-scroll')) return;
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
    if (playground) {
      // Each language keeps its own draft, so switching never loses work.
      const kept = { ...drafts, [language]: code };
      setDrafts(kept);
      setCode(kept[next] ?? STARTERS[next] ?? '');
    } else if (preset) {
      setCode(presetCode(next) ?? STARTERS[next] ?? '');
    } else {
      setCode(next === 'python' ? sampleTrace?.source ?? '' : LANGUAGES.find((l) => l.id === next)!.starter);
    }
    setLanguage(next);
    execution.reset();
    reset();
  }


  function restoreExample() {
    if (preset) {
      setLiveTrace(null);
      setCode(presetCode(language) ?? presetCode('python') ?? '');
      execution.reset();
      startOver();
      reset();
      return;
    }
    if (!sampleTrace) return;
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
    ? backendLanguage.executable && backendLanguage.available !== false
    : language === 'python';
  const sandboxDetail = backendLanguage?.available === false ? backendLanguage.detail ?? null
    : backend.health && !backend.health.sandbox.available && language === 'python' ? backend.health.sandbox.detail : null;
  const compileError =
    execution.state.phase === 'result' && execution.state.result.status === 'syntax_error' && execution.state.result.error
      ? execution.state.result.error : null;
  const syntaxErrorLine =
    execution.state.phase === 'result' && execution.state.result.status === 'syntax_error'
      ? execution.state.result.error?.line ?? null
      : null;

  const lines = editorLines(trace, index);
  const hasDecisionPoints = trace.structure.branches.length > 0
    || trace.structure.loops.some((l) => l.kind === 'for');

  // Derived views, recomputed only when the step or trace changes.
  const hints = useMemo<ViewHints | undefined>(() => (aiView
    ? { ...sample?.hints, pointers: aiView.pointers, range: aiView.range ?? undefined, rangeList: aiView.range ? aiView.variable : undefined }
    : sample?.hints), [sample, aiView]);
  const arrayStyle = sample?.arrayStyle ?? 'boxes';
  const arrays = useMemo(() => arrayViews(trace, index, hints), [trace, index, hints]);
  // Dedicated views this recording supports, found once per recording (core/visualizers).
  const algorithms = useMemo(() => (hasTrace ? detectVisualizers(trace, { hints }) : []), [trace, hints, hasTrace]);
  const sorting = algorithms.find((a) => a.id === 'sorting');
  // The most specific dedicated view becomes the main picture.
  const featured = useMemo(() => PRIMARY_ORDER.map((id) => algorithms.find((a) => a.id === id)).find(Boolean) ?? null, [algorithms]);
  const sorts = useMemo(
    () => arrays.map((v) => (sorting ? (sorting.viewAt(index) as (id: number) => SortView | null)(v.objectId) : null)),
    [arrays, sorting, index],
  );
  const featuredView = useMemo(() => (featured ? featured.viewAt(index) : null), [featured, index]);
  const movieId = sample && hasMovie(sample.id, 'example') ? sample.id
    : preset && hasMovie(preset.algorithm.id, 'algorithm') ? preset.algorithm.id : null;
  const movie = useMovie(aiView ? null : movieId, hasTrace && !stale ? trace : null, sample?.hints);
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
  const primary: 'algorithm' | 'lists' | 'frames' | 'flow' = featuredView ? 'algorithm'
    : hints?.sorting || hints?.search || sorting || aiView || (hasLists && !hasCalls) ? 'lists' : hasCalls ? 'frames' : hasLists ? 'lists' : 'flow';

  // What changed at this step, so a closed section can say so without opening.
  const changed = useMemo(() => {
    const before = index > 0 ? index - 1 : null;
    const passes = (i: number) => activeLoops(trace, i).map((l) => `${l.frameId}:${l.loop.line}:${l.passes}`).join('|');
    const step = trace.steps[index];
    return {
      decisions: before !== null && decisionsUpTo(trace, index).length !== decisionsUpTo(trace, before).length,
      output: before !== null && trace.steps[before].stdout !== step.stdout,
      loops: before !== null && passes(index) !== passes(before),
      calls: step.event === 'call' || step.event === 'return' || (before !== null && trace.steps[before].frames.length !== step.frames.length),
      lists: arrays.some((v) => v.changed.length > 0 || (v.previousLength !== null && v.previousLength !== v.cells.length)),
    };
  }, [trace, index, arrays]);

  // Glides take a fraction of the playback interval, so they finish before the next step.
  const stepDuration = `${Math.min(300, Math.round(player.speed * 0.3))}ms`;

  // The question stays on screen until the learner moves past its step.
  const question = mode === 'challenge' ? questions.find((q) => q.index === index) ?? null : null;
  const answeredCount = Object.keys(answers).length;
  const correctCount = questions.filter((q) => answers[q.index] === q.answer).length;
  const upcoming = questions.find((q) => q.index > index);

  // --------------------------------------------------------------- layout

  const visited = useMemo(() => {
    const seen = new Set<number>();
    if (!stale) for (let i = 0; i < index; i++) seen.add(trace.steps[i].line);
    return seen;
  }, [trace, index, stale]);

  // The lines that ran just before the last one, newest first, so the gutter
  // shows the path execution took to get here.
  const recent = useMemo(() => {
    const out: number[] = [];
    if (!stale) {
      for (let i = index - 2; i >= 0 && out.length < 3; i--) {
        const line = trace.steps[i].line;
        if (line !== lines.ran && line !== lines.active && !out.includes(line)) out.push(line);
      }
    }
    return out;
  }, [trace, index, stale, lines.ran, lines.active]);

  // Input presets apply to algorithms that start from a list of numbers.
  const kind = inputKind(preset?.algorithm.id ?? sample?.id ?? null, preset?.algorithm.category ?? null,
    Boolean(sample?.hints?.sorting));
  const literal = useMemo(() => (kind ? findListLiteral(code, language) : null), [kind, code, language]);
  const readsInput = stdin !== '' || READS_INPUT.test(code);
  const canRun = languageExecutable && backend.reachable === true && execution.state.phase !== 'running';
  function applyInput(values: number[]) {
    if (!literal) return;
    const next = withList(code, literal, values);
    setCode(next);
    if (canRun) void execution.run(language, next, stdin);
  }

  const originalCode = sample ? (language === 'python' ? sampleTrace?.source ?? '' : STARTERS[language] ?? '')
    : preset ? presetCode(language) ?? '' : STARTERS[language] ?? '';
  const [copied, setCopied] = useState(false);
  async function copyCode() {
    try { await navigator.clipboard.writeText(code); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
  }
  function resetCode() {
    if (sample && language === 'python') { restoreExample(); return; }
    setCode(originalCode);
    execution.reset();
    reset();
  }

  function editCode(next: string) {
    setCode(next);
    // An error describes the text it was found in, not what is typed after it.
    const { state } = execution;
    if (state.phase === 'failed' || (state.phase === 'result' && !state.result.trace)) execution.reset();
  }
  function run() {
    if (canRun) void execution.run(language, code, stdin);
  }
  // Ctrl+Enter runs from anywhere, the editor included.
  const runNow = useRef(run);
  runNow.current = run;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); runNow.current(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const editor = useRef<HTMLElement>(null);
  function goToLine(line: number) {
    setTab('code');
    const area = editor.current?.querySelector('textarea');
    if (!area) return;
    const start = code.split('\n').slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    window.setTimeout(() => { area.focus(); area.setSelectionRange(start, start + (code.split('\n')[line - 1]?.length ?? 0)); }, 0);
  }

  const [split, setSplit] = useSplit();
  const [editorWide, setEditorWide] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const [vizFull, setVizFull] = useState(false);
  useEffect(() => {
    const update = () => setVizFull(document.fullscreenElement === canvas.current && canvas.current !== null);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  function toggleVizFull() {
    const box = canvas.current;
    if (!box) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (box.requestFullscreen) void box.requestFullscreen().catch(() => setVizFull((v) => !v));
    else setVizFull((v) => !v);
  }
  useEffect(() => {
    if (!editorWide) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setEditorWide(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editorWide]);

  // The list a sort or search works on is drawn as bars.
  const sortedIndex = sorts.findIndex((v) => v !== null);
  const barsList = sortedIndex >= 0 && arrays[sortedIndex].numeric !== null ? sortedIndex : -1;

  type DetailTab = 'variables' | 'output' | 'lists' | 'decisions' | 'loops' | 'stack' | 'calls' | 'timeline' | 'ai' | `view-${string}`;
  const [detailTab, setDetailTab] = useState<DetailTab>('variables');
  const extraViews = algorithms.filter((a) => a !== featured && a.id !== 'sorting');
  // With no list, call, decision or loop to draw, the variables are the picture.
  const inspectorOnly = primary === 'flow' && !hasDecisionPoints && !hasLoops;
  const detailTabs: [DetailTab, string][] = [
    ...(inspectorOnly ? [] : [['variables', 'Variables'] as [DetailTab, string]]),
    ...(inspectorOnly ? [] : [['output', 'Output'] as [DetailTab, string]]),
    ...(hasLists && (primary !== 'lists' || barsList >= 0) ? [['lists', 'Lists'] as [DetailTab, string]] : []),
    ...(hasDecisionPoints ? [['decisions', 'Decisions'] as [DetailTab, string]] : []),
    ...(hasLoops ? [['loops', 'Loops'] as [DetailTab, string]] : []),
    ...(hasCalls && primary !== 'frames' ? [['stack', 'Stack'] as [DetailTab, string]] : []),
    ...(hasCalls ? [['calls', 'Calls'] as [DetailTab, string]] : []),
    ...extraViews.map((a) => [`view-${a.id}`, a.name] as [DetailTab, string]),
    ['timeline', 'Timeline'],
    ['ai', 'Ask AI'],
  ];
  const activeDetail = detailTabs.some(([id]) => id === detailTab) ? detailTab : detailTabs[0][0];
  const languageName = LANGUAGES.find((l) => l.id === language)!.name;

  // The live picture: always available, and what shows whenever no movie matches this run.
  // Graphs, linked nodes and bars draw themselves to the size of the canvas; every
  // other drawing is scaled and centred in it by Stage.
  // The question needs room, so in Challenge mode the picture is always drawn live.
  const film = mode === 'challenge' ? null : movie;
  const drawsToSize = barsList >= 0 && primary !== 'algorithm'
    || primary === 'algorithm' && ['graph', 'binary-tree', 'linked-list'].includes(featured?.id ?? '');
  const picture = (
    <>
      {primary === 'algorithm' && featured && featuredView !== null ? (
        <AlgorithmView id={featured.id} view={featuredView} stepKey={index} language={trace.language} fit={!film} />
      ) : barsList >= 0 ? (
        <SortBars view={arrays[barsList]} sort={sorts[barsList]} stepKey={index} />
      ) : primary === 'lists' ? (
        arrays.length ? arrays.map((view, k) => (
          <ArrayViz key={view.objectId} view={view} style={arrayStyle} stepKey={index} sort={sorts[k]} />
        )) : <p className="muted">The list appears here once the program creates it.</p>
      ) : primary === 'frames' ? (
        <StackViz view={stack} />
      ) : (
        <>
          {hasDecisionPoints && <ControlFlowViz pending={pending} active={branches} decisions={decisions} onSeek={seek} />}
          {loops.length > 0 && <LoopViz loops={loops} frames={step.frames} />}
          {inspectorOnly && <Inspector trace={trace} index={index} />}
        </>
      )}
    </>
  );
  const drawing = drawsToSize ? picture : (
    <Stage fitKey={`${trace.source.length}/${trace.steps.length}/${primary}`}
      max={vizFull ? 3 : primary === 'frames' || primary === 'flow' ? 1.25 : 1.8} min={primary === 'frames' ? 0.9 : undefined}>{picture}</Stage>
  );
  const pictureLabel = featured?.id === 'graph' && featuredView !== null ? graphLabel(featuredView as GraphView)
    : barsList >= 0 ? `List ${arrays[barsList].names.join(' and ')}: ${arrays[barsList].cells.join(', ')}` : 'The list has not been created yet';

  const playback = (
    <PlaybackBar
      index={index} count={hasTrace && !stale ? trace.steps.length : 0} limit={gate ? gate.index : last} playing={playing}
      speed={player.speed} disabled={stale} fullscreen={vizFull}
      onToggle={toggle} onPrevious={previous} onNext={next} onSeek={seek} onSpeed={player.setSpeed}
      onFullscreen={toggleVizFull}
    />
  );

  return (
    <div className={`ws${editorWide ? ' is-editor-wide' : ''}`} data-tab={tab} style={{ '--step-dur': stepDuration } as CSSProperties}>
      <AppNav current={playground ? 'playground' : sample ? 'examples' : 'explore'}>
        <div className="segmented ws-mode" role="group" aria-label="Mode">
          <button type="button" aria-pressed={mode === 'explore'} onClick={() => changeMode('explore')}>Watch</button>
          <button type="button" aria-pressed={mode === 'challenge'} onClick={() => changeMode('challenge')}>Challenge</button>
        </div>
      </AppNav>

      <div className="ws-head">
        <h1>{title}</h1>
        <p>
          {playground ? 'Your own program. Every step shown comes from running it.'
            : preset ? preset.algorithm.description : sample?.summary}
        </p>
        {sample && (
          <label className="field ws-example">
            <span>Example</span>
            <select className="select" value={sample.id} onChange={(e) => { window.location.hash = `#/workspace/${e.target.value}`; }}>
              {[...new Set(SAMPLES.map((x) => x.concept))].map((concept) => (
                <optgroup key={concept} label={concept}>
                  {SAMPLES.filter((x) => x.concept === concept).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        )}
        <HowToRead />
      </div>

      <nav className="ws-tabs tabbar" aria-label="Workspace views">
        {([['code', 'Code'], ['visual', 'Visualization'], ['data', 'Details']] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>

      <main className="ws-grid" style={{ '--split': `${split}fr`, '--rest': `${100 - split}fr` } as CSSProperties}>
        <section ref={editor} className="ws-editor ink" aria-label="Code">
          <div className="ws-toolbar">
            <label className="ws-lang">
              <span className="sr-only">Language</span>
              <select className="select" value={language} onChange={(e) => changeLanguage(e.target.value as LanguageId)}>
                {LANGUAGES.map((l) => {
                  const known = backend.languages?.find((b) => b.id === l.id);
                  const recorded = l.id === 'python' && sampleTrace !== null;
                  const runnable = known ? known.executable && known.available !== false : false;
                  const why = known && !known.executable ? 'no execution engine'
                    : known?.available === false ? 'sandbox not set up'
                    : !known ? 'needs the backend' : '';
                  return (
                    <option key={l.id} value={l.id} disabled={!runnable && !recorded}>
                      {l.name}{!runnable && !recorded ? ` (${why})` : ''}
                    </option>
                  );
                })}
              </select>
            </label>
            <span className="ws-toolbar-gap" />
            <button type="button" className="tool" onClick={() => void copyCode()} aria-label="Copy code" title="Copy code">
              <Icon name={copied ? 'check' : 'copy'} />
            </button>
            <button type="button" className="tool" onClick={resetCode} disabled={code === originalCode && !liveTrace}
              aria-label={sample ? 'Reset to the example' : preset ? 'Reset to the implementation' : 'Reset to the starter program'} title="Reset code">
              <Icon name="reset" />
            </button>
            <button type="button" className="tool" onClick={() => setEditorWide((w) => !w)} aria-pressed={editorWide}
              aria-label={editorWide ? 'Leave full editor' : 'Full editor'} title="Full editor (Esc to leave)">
              <Icon name={editorWide ? 'shrink' : 'expand'} />
            </button>
            <button type="button" className="button button-primary ws-run" onClick={run} disabled={!canRun}
              aria-busy={execution.state.phase === 'running'} title="Run this code and record every step (Ctrl+Enter)">
              <Icon name="play" />{execution.state.phase === 'running' ? 'Running…' : 'Visualize'}
            </button>
          </div>
          <CodeEditor
            value={code}
            language={language}
            onChange={editCode}
            activeLine={stale ? null : lines.active}
            ranLine={stale ? null : lines.ran}
            errorLine={syntaxErrorLine ?? (stale ? null : lines.error)}
            visited={visited}
            recent={recent}
          />
          <div className={`ws-editor-foot${stale ? ' is-stale' : ''}`}>
            {!stale && (
              <p className="legend">
                <span className="legend-active">Runs next</span>
                <span className="legend-ran">Just ran</span>
                <span className="legend-visited">Ran earlier</span>
                {lines.state === 'finished' && <span className="legend-state">Finished</span>}
                {lines.state === 'error' && <span className="legend-state legend-state-error">Stopped by an error on line {lines.error}</span>}
                {lines.state === 'stopped' && <span className="legend-state">Recording stopped before the end</span>}
              </p>
            )}
            <RunPanel
              stale={stale && hasTrace}
              languageName={languageName}
              languageExecutable={languageExecutable}
              backendReachable={backend.reachable}
              sandboxDetail={sandboxDetail}
              state={execution.state}
              stdin={stdin}
              hideStdin
              hideRun
              showRestore={(sample !== null && (liveTrace !== null || stale)) || (!!preset && code.trimEnd() !== (presetCode(language) ?? '').trimEnd())}
              restoreLabel={preset ? 'Back to the implementation' : 'Back to the example'}
              language={language}
              onStdin={setStdin}
              onRun={run}
              onRestore={restoreExample}
              onRetryBackend={backend.recheck}
            />
          </div>
        </section>

        <Splitter value={split} onChange={setSplit} />

        <section className="ws-right" aria-label="Input and visualization">
          {((kind && literal) || readsInput) && (
            <InputPanel kind={kind} literal={literal} stdin={stdin} stdinHow={STDIN_HOW[language]}
              canRun={canRun} readsInput={readsInput} onStdin={setStdin} onApply={applyInput} />
          )}

          <div ref={canvas} className={`ws-canvas${vizFull ? ' is-full' : ''}`} aria-label="Visualization" role="region">
            {stale ? (
              <CanvasMessage state={execution.state} edited={sample !== null || !!preset} languageName={languageName}
                language={language} code={code} onGoToLine={goToLine}>
                {compileError && (
                  <details className="ws-canvas-ai">
                    <summary>Ask AI about this error</summary>
                    <AIPanel trace={null} index={0} language={language} code={code} compileError={compileError} onView={setAiView} />
                  </details>
                )}
              </CanvasMessage>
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
                <div className="ws-canvas-head">
                  <h2>{primary === 'algorithm' && featured ? featured.name
                    : barsList >= 0 ? (sorts[barsList]?.search ? 'Searching' : 'Sorting')
                    : primary === 'lists' ? (arrays.length > 1 ? 'Lists in memory' : 'List')
                    : primary === 'frames' ? 'Stack frames' : inspectorOnly ? 'Variables and output' : 'Decisions and loops'}</h2>
                  {featured?.id === 'graph' && (featuredView as GraphView | null)?.labelName && (
                    <p className="ws-canvas-note">Number by a node: <code>{(featuredView as GraphView).labelName}</code></p>
                  )}
                  <VariableStrip step={step} previous={index > 0 ? trace.steps[index - 1] : null} />
                </div>
                <div className="ws-canvas-body">
                  {film && movieId ? (
                    <MoviePlayer id={movieId} movie={film} index={index} speed={player.speed} playing={playing} label={pictureLabel}
                      waiting={featuredView !== null ? !(featuredView as GraphView).nodes.length : barsList < 0}>
                      {drawing}
                    </MoviePlayer>
                  ) : drawing}
                </div>
              </>
            )}
            {/* Full screen shows only this element, so the controls come along. */}
            {vizFull && <div className="ws-dock">{playback}</div>}
          </div>

          {!stale && (
            <StepExplanation explanation={explanation} playing={playing} isError={step.event === 'exception'} stepKey={index} />
          )}

          {!stale && (
            <section className="ws-details" aria-label="Details">
              <div className="ws-detail-tabs tabbar" role="tablist" aria-label="Details">
                {detailTabs.map(([id, label]) => (
                  <button key={id} type="button" role="tab" aria-selected={activeDetail === id}
                    className={(id === 'lists' && changed.lists) || (id === 'output' && changed.output) || (id === 'decisions' && changed.decisions)
                      || (id === 'loops' && changed.loops) || ((id === 'calls' || id === 'stack') && changed.calls) ? 'has-change' : undefined}
                    onClick={() => setDetailTab(id)}>{label}</button>
                ))}
              </div>
              <div className="ws-detail-body" role="tabpanel">
                {activeDetail === 'variables' && <Inspector trace={trace} index={index} withOutput={false} />}
                {activeDetail === 'output' && (step.stdout
                  ? <pre className="output">{step.stdout}</pre>
                  : <p className="muted">Nothing printed yet. What the program prints appears here as it runs.</p>)}
                {activeDetail === 'lists' && (arrays.length
                  ? arrays.map((view, k) => <ArrayViz key={view.objectId} view={view} style="boxes" stepKey={index} sort={sorts[k]} />)
                  : <p className="muted">No list exists at this step.</p>)}
                {activeDetail === 'decisions' && <ControlFlowViz pending={pending} active={branches} decisions={decisions} onSeek={seek} />}
                {activeDetail === 'loops' && (loops.length ? <LoopViz loops={loops} frames={step.frames} /> : <p className="muted">No loop is running at this step.</p>)}
                {activeDetail === 'stack' && <StackViz view={stack} />}
                {activeDetail === 'calls' && (calls.length ? <CallTreeViz roots={calls} /> : <p className="muted">No function has been called yet.</p>)}
                {extraViews.map((a) => activeDetail === `view-${a.id}` && (
                  <AlgorithmView key={a.id} id={a.id} view={a.viewAt(index)} stepKey={index} language={trace.language} />
                ))}
                {activeDetail === 'timeline' && (
                  <div className="dock-map">
                    <FlowMap trace={trace} index={index} revealed={mode === 'challenge' ? Math.max(furthest, index) : last} onSeek={(to) => seek(to)} />
                    <p className="muted">Time runs left to right, lines of code top to bottom. Recorded with {trace.runtime}.</p>
                  </div>
                )}
                {activeDetail === 'ai' && (
                  <AIPanel trace={trace} index={index} language={language} code={code} compileError={compileError} onView={setAiView} />
                )}
              </div>
            </section>
          )}
        </section>
      </main>

      <footer className="ws-dock">{playback}</footer>
    </div>
  );
}

/** Any of the ways the four languages read standard input. */
const READS_INPUT = /\binput\s*\(|\bstdin\b|readFileSync\(\s*0|Scanner|System\.in|\bcin\b|\bgetline\b|\bscanf\b|\bgetchar\b/;

const STDIN_HOW: Record<string, string> = {
  python: 'input()', javascript: "require('fs').readFileSync(0)", java: 'Scanner(System.in)', c: 'scanf()', cpp: 'std::cin',
};

/** An algorithm from the explorer, opened on one of its implementations. */
export function AlgorithmRoute({ algorithmId, language }: { algorithmId: string; language: string | undefined }) {
  const [algorithm, setAlgorithm] = useState<Algorithm | null | undefined>(undefined);
  const [recording, setRecording] = useState<Trace | null>(null);
  useEffect(() => {
    let current = true;
    setAlgorithm(undefined);
    void Promise.all([loadAlgorithms(), loadRecording(algorithmId)]).then(([all, run]) => {
      if (!current) return;
      const found = all.find((a) => a.id === algorithmId) ?? null;
      // A recording only stands for the exact code the catalog shows.
      setRecording(run && found?.implementations.python?.code.trimEnd() === run.source.trimEnd() ? run : null);
      setAlgorithm(found);
    });
    return () => { current = false; };
  }, [algorithmId]);
  const chosen = (LANGUAGES.find((l) => l.id === language && algorithm?.implementations[l.id])?.id ?? 'python') as LanguageId;
  const preset = useMemo(() => (algorithm ? { algorithm, language: chosen, recording } : null), [algorithm, chosen, recording]);
  if (algorithm === undefined) return <p className="page-loading">Loading…</p>;
  if (preset === null) {
    return <p className="page-loading">There is no algorithm “{algorithmId}”. <a href="#/explore">Back to the explorer</a></p>;
  }
  return <Workspace key={`${preset.algorithm.id}/${chosen}`} sample={null} preset={preset} />;
}

export function WorkspaceRoute({ sampleId }: { sampleId: string | undefined }) {
  const sample = findSample(sampleId);
  return <Workspace key={sample.id} sample={sample} />;
}

/** "Write your own code": the same workspace, starting from the learner's own program. */
export function PlaygroundRoute() {
  return <Workspace key="playground" sample={null} />;
}
