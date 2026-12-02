import { useMemo } from 'react';
import { RichText } from '../../components/panels/RichText';
import { explain, sourceLine } from '../../core/explain';
import { findStep } from '../../core/story';
import { useScrollProgress } from '../../hooks/useScrollProgress';
import { CodeText, storyTrace } from './shared';

/**
 * Chapter 3. Four moves from text to understanding, joined by the thread. As
 * the chapter arrives the thread runs through them in order; each move shows a
 * piece of the same real run as evidence, not a promise.
 */
export function Transformation() {
  const trace = storyTrace();
  const { ref, step: lit } = useScrollProgress<HTMLElement>('enter', 5);

  const evidence = useMemo(() => {
    const lines = trace.source.trimEnd().split('\n');
    const swap = findStep(trace, (k) => explain(trace, k).details.some((d) => d.includes('traded places')));
    const change = findStep(trace, (k) => explain(trace, k).details.some((d) => d.includes('changed from')));
    const decision = findStep(trace, (k) => explain(trace, k).details.some((d) => /was false/i.test(d)));
    const pick = (k: number, test: (d: string) => boolean) => (k < 0 ? '' : explain(trace, k).details.find(test) ?? '');
    return {
      lines: lines.length,
      compare: sourceLine(trace, 6).trim(),
      swap: { step: swap, text: pick(swap, (d) => d.includes('traded places')) },
      change: pick(change, (d) => d.includes('changed from')),
      decision: pick(decision, (d) => /was false/i.test(d)),
    };
  }, [trace]);

  const moves = [
    {
      title: 'Write or select code',
      text: 'Start from one of the examples, or type your own Python into the editor.',
      proof: <><span className="move-proof-label">bubble_sort.py, {evidence.lines} lines</span><span className="move-proof-src"><CodeText line={evidence.compare} language="python" /></span></>,
    },
    {
      title: 'Execute the program',
      text: 'It runs for real, in an isolated sandbox, and every step is recorded as it happens.',
      proof: <span className="move-proof-label">Recorded with {trace.runtime}: {trace.steps.length} steps</span>,
    },
    {
      title: 'Watch every step',
      text: 'Move forward and back through what actually happened, at your own pace.',
      proof: <><span className="move-proof-label">Step {evidence.swap.step + 1}</span><RichText text={evidence.swap.text} /></>,
    },
    {
      title: 'Understand variables and decisions',
      text: 'See what each line changed, and why each condition sent Python one way or the other.',
      proof: <><RichText text={evidence.change} /> <RichText text={evidence.decision} /></>,
    },
  ];

  return (
    <section ref={ref} id="how" className="chapter how" aria-labelledby="how-title">
      <h2 id="how-title" tabIndex={-1} className="display-2 chapter-title">From text to understanding, in four moves.</h2>
      <div className="moves-wrap">
      <span className="moves-thread" aria-hidden="true"><span /></span>
      <ol className="moves">
        {moves.map((move, k) => (
          <li key={move.title} className={`move${k < lit ? ' is-done' : ''}${k === lit - 1 ? ' is-now' : ''}`}>
            <span className="move-stop" aria-hidden="true">{k + 1}</span>
            <h3>{move.title}</h3>
            <p>{move.text}</p>
            <p className="move-proof">{move.proof}</p>
          </li>
        ))}
      </ol>
      </div>
    </section>
  );
}
