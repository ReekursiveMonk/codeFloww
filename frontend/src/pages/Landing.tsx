import { useEffect, useMemo, useState } from 'react';
import { Icon, Logo } from '../components/Icons';
import { RichText } from '../components/panels/RichText';
import { ThemeToggle } from '../components/ThemeToggle';
import { ArrayViz } from '../components/viz/ArrayViz';
import { FlowMap } from '../components/viz/FlowMap';
import { arrayViews } from '../core/arrays';
import { explain, sourceLine } from '../core/explain';
import { tokenizeLine } from '../core/highlight';
import { findSample } from '../data/catalog';
import { recordedTrace } from '../data/traces';
import { usePlayer } from '../hooks/usePlayer';

const DEMO = findSample('bubble-sort');

/** The product itself, playing a real recorded run. */
function LiveDemo() {
  const trace = useMemo(() => recordedTrace(DEMO.id), []);
  const last = trace.steps.length - 1;
  const { index, playing, seek, toggle, play } = usePlayer(last);
  const [autoplay] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const step = trace.steps[index];
  const view = arrayViews(trace, index)[0];
  const lines = trace.source.trimEnd().split('\n');
  const explanation = explain(trace, index);

  useEffect(() => { if (autoplay) play(); }, [autoplay, play]);

  function playOrReplay() {
    if (index === last) seek(0);
    toggle();
  }

  return (
    <div className="demo">
      <div className="demo-main">
        <ol className="demo-code" aria-label="Bubble sort program">
          {lines.map((line, i) => (
            <li key={i} className={i + 1 === step.line && step.event !== 'end' ? 'is-active' : ''}
              aria-current={i + 1 === step.line ? 'step' : undefined}>
              <code>{tokenizeLine(line, 'python').map((t, j) => <span key={j} className={`tok-${t.type}`}>{t.text}</span>)}</code>
            </li>
          ))}
        </ol>
        <div className="demo-visual">
          {view ? <ArrayViz view={view} style="bars" stepKey={index} /> : <p className="muted">Creating the list…</p>}
          <p className="demo-caption"><RichText text={explanation.details[0]} /></p>
          <p className="sr-only">Current line: {sourceLine(trace, step.line)}</p>
        </div>
      </div>
      <div className="demo-controls">
        <button type="button" className="button" onClick={playOrReplay}>
          <Icon name={playing ? 'pause' : 'play'} />{playing ? 'Pause' : index === last ? 'Replay' : 'Play'}
        </button>
        <FlowMap trace={trace} index={index} revealed={last} onSeek={seek} height={52} />
      </div>
    </div>
  );
}

const CYCLE = [
  ['Write code', 'Start with a small program.'],
  ['Watch it run', 'Move through it one step at a time, forward or back.'],
  ['See what changed', 'Variables, lists and calls show exactly what each line did.'],
  ['Predict the next step', 'Commit to an answer before the program reveals it.'],
  ['Build your logic', 'Check your thinking against what really happens.'],
];

const TOPICS = [
  { id: 'sum-list', name: 'Loops', text: 'Count each pass and follow the loop variable.' },
  { id: 'binary-search', name: 'Searching', text: 'Watch the search area shrink around the target.' },
  { id: 'bubble-sort', name: 'Sorting', text: 'See which values are compared and when they swap.' },
  { id: 'fibonacci', name: 'Recursion', text: 'Follow calls as they branch, wait and return.' },
  { id: 'shared-list', name: 'Memory', text: 'Find out when two names point to one list.' },
  { id: 'off-by-one', name: 'Errors', text: 'Rewind from a crash to the step that caused it.' },
];

export function Landing() {
  useEffect(() => { document.title = 'CodeFlow: Understand every step. Visualize every flow.'; }, []);
  return (
    <div className="landing">
      <header className="landing-nav">
        <Logo />
        <div>
          <ThemeToggle />
          <a className="button" href="#/workspace/sum-list">Open the workspace</a>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <h1>Understand every step. Visualize every flow.</h1>
            <p>
              CodeFlow turns code execution into something you can watch, helping beginner and intermediate
              programmers see how programming logic actually works.
            </p>
            <a className="button button-primary button-large" href="#/workspace/bubble-sort">Step through this program</a>
          </div>
          <LiveDemo />
        </section>

        <section className="section" aria-labelledby="cycle-title">
          <h2 id="cycle-title">Learn what happens when code runs</h2>
          <ol className="cycle">
            {CYCLE.map(([name, text]) => <li key={name}><h3>{name}</h3><p>{text}</p></li>)}
          </ol>
        </section>

        <section className="section" aria-labelledby="topics-title">
          <h2 id="topics-title">Pick something that has puzzled you</h2>
          <ul className="topics">
            {TOPICS.map((t) => (
              <li key={t.id}>
                <a href={`#/workspace/${t.id}`}><strong>{t.name}</strong><span>{t.text}</span></a>
              </li>
            ))}
          </ul>
        </section>

        <section className="section modes" aria-labelledby="modes-title">
          <h2 id="modes-title">Two ways to work through a program</h2>
          <div>
            <h3>Explore</h3>
            <p>Play, pause, rewind and jump around. Each step explains what just changed and which line runs next.</p>
          </div>
          <div>
            <h3>Challenge</h3>
            <p>The run stops at key moments and asks what happens next. The answer comes from the program’s real run.</p>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <p>
          Early preview. CodeFlow currently plays real recorded runs of its example Python programs.
          Running your own code is not available yet.
        </p>
      </footer>
    </div>
  );
}
