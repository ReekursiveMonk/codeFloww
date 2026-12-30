import { memo, useMemo } from 'react';
import { Icon } from '../../components/Icons';
import { Reveal } from '../../components/story/Reveal';
import { Split } from '../../components/story/Split';
import { groupInOrder, runPath, stepPath } from '../../core/story';
import { SAMPLES, type Sample } from '../../data/catalog';
import { exampleTrace } from './shared';

/** What each topic helps with, in the learner's words. */
export const TOPICS: Record<Sample['concept'], string> = {
  Loops: 'Count each pass and follow the loop variable as it changes.',
  Searching: 'Watch where the program looks, and how fast the search area shrinks.',
  Sorting: 'See which values are compared, when they move, and what is already in place.',
  Recursion: 'Follow calls as they stack up, wait for each other, and return.',
  Memory: 'Find out when two names point to the very same list.',
  Errors: 'Rewind from a crash to the step that caused it.',
};

const W = 400;
const H = 120;

/** The shape of a real run: time left to right, source lines top to bottom. */
const RunShape = memo(function RunShape({ id }: { id: string }) {
  const d = useMemo(() => {
    const trace = exampleTrace(id);
    const rows = trace.source.trimEnd().split('\n').length;
    return stepPath(runPath(trace), W, (line) => 2 + ((line - 1) / Math.max(1, rows - 1)) * (H - 4));
  }, [id]);
  return (
    <svg className="work-shape" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={d} vectorEffect="non-scaling-stroke" />
    </svg>
  );
});

/**
 * All bundled examples, on one ink card per idea. The line across each card is
 * the shape of a real run: loops are regular waves, recursion dives and climbs,
 * errors stop short.
 */
export function Concepts() {
  const groups = useMemo(() => groupInOrder(SAMPLES, (s) => s.concept), []);
  return (
    <section id="examples" className="section shell" aria-labelledby="examples-title">
      <div className="section-head is-centred">
        <p className="eyebrow is-pill">Examples</p>
        <h2 id="examples-title" tabIndex={-1} className="display-2"><Split text={`${SAMPLES.length} recorded programs`} stagger={60} /></h2>
      </div>
      <ul className="works">
        {groups.map(({ key, items }, i) => (
          <Reveal as="li" key={key} delay={(i % 2) * 90}>
            <article className="work ink">
              <header>
                <span>{items.length === 1 ? '1 program' : `${items.length} programs`}</span>
                <a className="work-open" href={`#/workspace/${items[0].id}`} aria-label={`Open ${items[0].title}`}><Icon name="upRight" /></a>
              </header>
              <RunShape id={items[0].id} />
              <div className="work-text">
                <h3>{key}</h3>
                <p>{TOPICS[key]}</p>
                <ul>{items.map((s) => <li key={s.id}><a href={`#/workspace/${s.id}`} title={s.summary}>{s.title}</a></li>)}</ul>
              </div>
            </article>
          </Reveal>
        ))}
      </ul>
    </section>
  );
}
