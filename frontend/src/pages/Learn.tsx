import { useEffect, useState } from 'react';
import { AppNav } from '../components/AppNav';
import { Icon } from '../components/Icons';
import { CodeBlock } from '../components/editor/CodeBlock';
import { AIAnswerView } from '../components/panels/AIAnswerView';
import { AskForm } from '../components/panels/AskForm';
import { DRAFT_KEY, emptyDraft, readDraft, writeDraft } from '../core/playground';
import { rank } from '../core/search';
import { aiAsk, aiComplexity, aiExplainCode, aiExplainError, aiStatus, aiTutor, type AIAnswer, type AIStatus } from '../data/ai';
import { CATEGORY_ORDER, loadAlgorithms, type Algorithm } from '../data/algorithms';
import { executeCode, type ExecuteResult, type Outcome } from '../data/api';
import { LANGUAGES, type LanguageId } from '../data/languages';

const QUESTIONS = ['How does it work, step by step?', 'Why does it have this complexity?', 'When should I use it, and when not?', 'Walk me through the code line by line.'];
const RUN_QUESTIONS = ['Walk me through what happened.', 'Why is this the output?', 'It does not do what I expected. Where should I look?'];

/**
 * Learn with AI. Two ways in: ask about an algorithm from the catalog (answers
 * are grounded in its entry and code), or paste code: it is run in the sandbox,
 * and explanations and answers come from the recording of that run. Without a
 * run, code can still be explained from reading it, and is labelled so.
 * Without an AI key, the page still shows the catalog material and says so.
 */
export function Learn({ algorithmId }: { algorithmId: string | undefined }) {
  const [status, setStatus] = useState<AIStatus | null>(null);
  const [all, setAll] = useState<Algorithm[]>([]);
  const [mode, setMode] = useState<'algorithm' | 'code'>(algorithmId ? 'algorithm' : 'algorithm');
  useEffect(() => { void aiStatus().then((r) => setStatus(r.ok ? r.value : { available: false, provider: '', model: '', detail: 'The CodeFlow backend is not reachable.' })); }, []);
  useEffect(() => { void loadAlgorithms().then(setAll); }, []);
  useEffect(() => { document.title = 'Learn with AI · CodeFlow'; }, []);
  const entry = all.find((a) => a.id === algorithmId) ?? null;

  return (
    <div className="page learn">
      <AppNav current="learn" />
      <main className="page-main">
        <header className="page-head">
          <h1>Learn with AI</h1>
          <p>
            Ask about an algorithm, or paste code and get it explained. An AI answer that states a value CodeFlow cannot
            confirm is not shown. For real values, run the code: every step comes from that run.
          </p>
        </header>
        {status && !status.available && (
          <p className="notice learn-status" role="status">AI is not available: {status.detail} Everything else in CodeFlow works without it.</p>
        )}
        <div className="segmented" role="group" aria-label="What to learn about">
          <button type="button" aria-pressed={mode === 'algorithm'} onClick={() => setMode('algorithm')}>An algorithm</button>
          <button type="button" aria-pressed={mode === 'code'} onClick={() => setMode('code')}>My code</button>
        </div>
        {mode === 'algorithm'
          ? <AlgorithmTutor all={all} entry={entry} aiReady={status?.available === true} />
          : <CodeTutor aiReady={status?.available === true} />}
      </main>
    </div>
  );
}

function AlgorithmTutor({ all, entry, aiReady }: { all: Algorithm[]; entry: Algorithm | null; aiReady: boolean }) {
  const [find, setFind] = useState('');
  const [answers, setAnswers] = useState<{ q: string; a: AIAnswer }[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setAnswers([]); }, [entry?.id]);
  const matches = find.trim() ? rank(all, find).slice(0, 6).map((r) => r.entry) : [];

  async function ask(q: string) {
    if (!entry || !q.trim()) return;
    setBusy(true);
    const r = await aiTutor(entry.id, q);
    setBusy(false);
    setAnswers((list) => [...list, { q, a: r.ok ? r.value : { source: 'none', text: '', note: r.failure.message } }]);
  }

  // Somewhere to start when nothing is chosen: the catalog's own beginner entries.
  const first = all.filter((a) => a.difficulty === 'beginner')
    .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.name.localeCompare(b.name)).slice(0, 8);

  return (
    <div className="learn-cols">
      <section className="learn-pane" aria-label="Algorithm">
        <div className="learn-find">
          <label className="label">
            Algorithm
            <span className="searchbox">
              <Icon name="search" />
              <input type="search" className="input" value={find} onChange={(e) => setFind(e.target.value)} placeholder={entry ? 'Choose another' : 'Search the catalog, e.g. binary search'} />
            </span>
          </label>
        </div>
        {matches.length > 0 && (
          <ul className="learn-matches">
            {matches.map((m) => <li key={m.id}><a href={`#/learn/${m.id}`} onClick={() => setFind('')}>{m.name} <span>{m.category}</span></a></li>)}
          </ul>
        )}
        {find.trim() && matches.length === 0 && <p className="muted">Nothing in the catalog matches “{find.trim()}”.</p>}
        {entry ? (
          <div className="learn-entry">
            <h2>{entry.name}</h2>
            <p>{entry.description}</p>
            <p className="muted">Time {entry.complexity.time.average} on average, {entry.complexity.time.worst} at worst. Extra space {entry.complexity.space}.</p>
            <div className="algo-actions">
              <a className="button" href={`#/algorithm/${entry.id}/python`}><Icon name="play" />Watch it run</a>
              <a className="button button-quiet" href={`#/explore/${entry.id}`}>Read more</a>
            </div>
            <details>
              <summary>Python code</summary>
              <CodeBlock code={entry.implementations.python!.code} language="python" label={`${entry.name} in Python`} />
            </details>
          </div>
        ) : first.length > 0 && !find.trim() && (
          <>
            <h3>Good places to start</h3>
            <ul className="learn-list">
              {first.map((m) => <li key={m.id}><a href={`#/learn/${m.id}`}>{m.name} <span>{m.category}</span></a></li>)}
            </ul>
          </>
        )}
      </section>

      <section className="learn-pane learn-talk" aria-label="Ask">
        <h2>{entry ? 'Ask about it' : 'Ask a question'}</h2>
        {!entry && <p className="muted">Choose an algorithm first. Answers are based on its catalog entry and code.</p>}
        {entry && (
          <>
            <ol className="learn-thread">
              {answers.map((x, i) => (
                <li key={i}><p className="learn-q">{x.q}</p><AIAnswerView answer={x.a} /></li>
              ))}
            </ol>
            <AskForm id="learn-question" placeholder={aiReady ? `Your question about ${entry.name}` : 'AI is not available'}
              disabled={!aiReady} busy={busy} suggestions={QUESTIONS} onAsk={ask} />
          </>
        )}
      </section>
    </div>
  );
}

type Said = { q?: string; a: AIAnswer };
const answerOf = (r: Outcome<AIAnswer>): AIAnswer => (r.ok ? r.value : { source: 'none', text: '', note: r.failure.message });

/** What a run did, in the words of the run itself. */
function RunSummary({ result }: { result: ExecuteResult }) {
  const steps = result.trace?.steps.length ?? 0;
  return (
    <div className="learn-run" role="status">
      <p className="ai-source">
        {result.trace ? `${result.message} ${steps} steps recorded${result.runtime ? ` with ${result.runtime}` : ''}.` : result.message}
        {result.error && !result.message.includes(result.error.message) ? ` ${result.error.type}: ${result.error.message}${result.error.line ? ` (line ${result.error.line})` : ''}` : ''}
      </p>
      {result.stdout && <pre className="output" aria-label="Output">{result.stdout}</pre>}
    </div>
  );
}

function CodeTutor({ aiReady }: { aiReady: boolean }) {
  const [language, setLanguage] = useState<LanguageId>('python');
  const [code, setCode] = useState('');
  const [stdin, setStdin] = useState('');
  const [run, setRun] = useState<ExecuteResult | null>(null);
  const [said, setSaid] = useState<Said[]>([]);
  const [busy, setBusy] = useState<'run' | 'ai' | null>(null);
  const trace = run?.trace ?? null;

  // A run belongs to the exact text that was run. Editing it ends the conversation about it.
  function change(update: () => void) { update(); setRun(null); setSaid([]); }

  async function say(q: string | undefined, request: Promise<Outcome<AIAnswer>>) {
    setBusy('ai');
    const a = answerOf(await request);
    setBusy(null);
    setSaid((list) => [...list, { q, a }]);
  }

  async function runAndExplain() {
    setSaid([]);
    setRun(null);
    setBusy('run');
    const r = await executeCode(language, code, stdin);
    setBusy(null);
    if (!r.ok) { setSaid([{ a: { source: 'none', text: '', note: r.failure.message } }]); return; }
    setRun(r.value);
    if (!aiReady) return;
    const { trace: recorded, error } = r.value;
    if (recorded) {
      await say(undefined, recorded.steps.some((s) => s.error) ? aiExplainError({ trace: recorded })
        : aiAsk(recorded, recorded.steps.length - 1, 'Explain what this program did and how it got its result.'));
    } else if (error) await say(undefined, aiExplainError({ language, source: code, error }));
  }

  function openInPlayground() {
    let raw: string | null = null;
    try { raw = localStorage.getItem(DRAFT_KEY); } catch { /* storage blocked */ }
    const draft = readDraft(raw, emptyDraft({}));
    const next = { ...draft, language, code: { ...draft.code, [language]: code }, stdin };
    try { localStorage.setItem(DRAFT_KEY, writeDraft(next)); } catch { /* the draft lasts this visit only */ }
    window.location.hash = '#/playground';
  }

  return (
    <div className="learn-cols">
      <section className="learn-pane" aria-label="Your code">
        <label className="field">
          <span>Language</span>
          <select className="select" value={language} disabled={busy !== null} onChange={(e) => change(() => setLanguage(e.target.value as LanguageId))}>
            {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        <label>
          <span className="sr-only">Your code</span>
          <textarea className="textarea learn-code" value={code} readOnly={busy !== null} onChange={(e) => change(() => setCode(e.target.value))} spellCheck={false} placeholder="Paste a program here" />
        </label>
        <details className="learn-entry">
          <summary>Input for the program</summary>
          <label>
            <span className="sr-only">Input, one line per value the program reads</span>
            <textarea className="textarea" rows={3} value={stdin} readOnly={busy !== null} onChange={(e) => change(() => setStdin(e.target.value))} spellCheck={false} placeholder="One line per value it reads" />
          </label>
        </details>
        <div className="algo-actions">
          <button type="button" className="button button-primary" disabled={busy !== null || !code.trim()} aria-busy={busy !== null} onClick={() => void runAndExplain()}>
            {busy === 'run' ? 'Running…' : busy === 'ai' ? 'Thinking…' : aiReady ? 'Run and explain' : 'Run'}
          </button>
          <button type="button" className="button" disabled={!aiReady || busy !== null || !code.trim()} onClick={() => void say('What is this code written to do?', aiExplainCode(language, code))}>Explain without running</button>
          <button type="button" className="button" disabled={!aiReady || busy !== null || !code.trim()} onClick={() => void say('What is its complexity?', aiComplexity({ language, source: code }))}>Estimate its complexity</button>
          <button type="button" className="button button-quiet" disabled={busy !== null || !code.trim()} onClick={openInPlayground}>Watch it run</button>
        </div>
      </section>
      <section className="learn-pane learn-talk" aria-label="Explanation">
        <h2>Explanation</h2>
        {!run && said.length === 0 && busy === null && (
          <p className="muted">Run your code to have it explained. Values come from the recording of that run, and you can ask questions about it here.</p>
        )}
        {run && <RunSummary result={run} />}
        <ol className="learn-thread" aria-live="polite">
          {said.map((x, i) => (
            <li key={i}>{x.q && <p className="learn-q">{x.q}</p>}<AIAnswerView answer={x.a} fallbackTitle="From the recording, last step" /></li>
          ))}
        </ol>
        {busy === 'ai' && <p className="muted">Thinking…</p>}
        {trace && aiReady && (
          <AskForm id="run-question" placeholder="Ask about this run" disabled={false} busy={busy !== null} suggestions={RUN_QUESTIONS}
            onAsk={(q) => say(q, aiAsk(trace, trace.steps.length - 1, q))} />
        )}
      </section>
    </div>
  );
}
