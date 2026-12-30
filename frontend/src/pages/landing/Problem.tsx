import { useMemo, type CSSProperties } from 'react';
import { RichText } from '../../components/panels/RichText';
import { explain } from '../../core/explain';
import { lineRuns, runPath, stepPath } from '../../core/story';
import { useScrollProgress } from '../../hooks/useScrollProgress';
import { CodeText, storyTrace, useMedia } from './shared';

/** Path drawing units: one row per source line, matched to the code's rows in CSS. */
const ROW = 10;
const WIDTH = 100;

/**
 * Chapter 2. On the left, the program as written: nine lines, read top to
 * bottom. Scrolling runs it: the real path Python took is drawn beside the
 * lines, each line counts how often it ran, and the step explains itself. On
 * large screens the chapter pins while it runs; elsewhere it runs as it passes.
 */
export function Problem() {
  const trace = storyTrace();
  const count = trace.steps.length;
  const pinned = useMedia('(min-width: 900px) and (min-height: 640px)');
  const { ref, step: index } = useScrollProgress<HTMLElement>(pinned ? 'pinned' : 'through', count);

  const lines = useMemo(() => trace.source.trimEnd().split('\n'), [trace]);
  const points = useMemo(() => runPath(trace), [trace]);
  const y = (line: number) => (line - 0.5) * ROW;
  const fullPath = useMemo(() => stepPath(points, WIDTH, y), [points]);
  const donePath = useMemo(() => stepPath(points.slice(0, index + 1), WIDTH, y), [points, index]);
  const runs = useMemo(() => lineRuns(trace, index), [trace, index]);
  const explanation = useMemo(() => explain(trace, index), [trace, index]);
  const step = trace.steps[index];
  const next = step.event === 'end' ? null : step.line;
  const ran = index > 0 && trace.steps[index - 1].event !== 'end' ? trace.steps[index - 1].line : null;
  const here = points[index];
  const busiest = useMemo(() => [...lineRuns(trace, count - 1)].sort((a, b) => b[1] - a[1])[0], [trace, count]);

  return (
    <section ref={ref} id="problem" className={`chapter problem${pinned ? ' is-pinned' : ''}`} aria-labelledby="problem-title">
      <div className="problem-pin">
        <h2 id="problem-title" tabIndex={-1} className="display-2 chapter-title">Ever wondered what actually happens when your code runs?</h2>
        <div className="problem-board ink" style={{ '--rows': lines.length } as CSSProperties}>
          <div className="problem-head">
            <p><strong>What you write</strong> {lines.length} lines, read top to bottom</p>
            <p><strong>What Python does</strong> <span className="story-step">Step {index + 1} of {count}</span></p>
          </div>
          <div className="problem-body">
            <ol className="problem-code" aria-label="Bubble sort, with how many times each line has run">
              {lines.map((line, i) => {
                const n = i + 1;
                const times = runs.get(n) ?? 0;
                return (
                  <li key={i} className={n === next ? 'is-next' : n === ran ? 'is-ran' : undefined}>
                    <span className="story-ln" aria-hidden="true">{n}</span>
                    <CodeText line={line} language="python" />
                    <span className="problem-times" aria-label={times ? `ran ${times} ${times === 1 ? 'time' : 'times'}` : undefined}>
                      {times ? `×${times}` : ''}
                    </span>
                  </li>
                );
              })}
            </ol>
            <div className="problem-track">
            <svg className="problem-path" viewBox={`0 0 ${WIDTH} ${lines.length * ROW}`} preserveAspectRatio="none" aria-hidden="true">
              <path className="problem-path-all" d={fullPath} vectorEffect="non-scaling-stroke" />
              <path className="problem-path-done" d={donePath} vectorEffect="non-scaling-stroke" />
            </svg>
            <span className="problem-dot" aria-hidden="true" style={{ '--x': here.x, '--y': here.y } as CSSProperties} />
            </div>
          </div>
          <p className="problem-explain" aria-live="off"><RichText text={explanation.details[0] ?? explanation.title} /></p>
        </div>
        <p className="problem-note">
          Nine lines of text became {count} steps. Python jumped back to the loops again and again, and
          line {busiest?.[0]} alone ran {busiest?.[1]} times. That path is what CodeFlow shows you.
        </p>
      </div>
    </section>
  );
}
