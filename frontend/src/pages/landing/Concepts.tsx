import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Reveal } from '../../components/story/Reveal';
import { goToChapter } from '../../components/story/StoryThread';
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

const W = 160;
const H = 40;

/** The shape of a real run: time left to right, source lines top to bottom. */
const RunShape = memo(function RunShape({ id }: { id: string }) {
  const { d, steps } = useMemo(() => {
    const trace = exampleTrace(id);
    const rows = trace.source.trimEnd().split('\n').length;
    const path = stepPath(runPath(trace), W, (line) => 2 + ((line - 1) / Math.max(1, rows - 1)) * (H - 4));
    return { d: path, steps: trace.steps.length };
  }, [id]);
  return (
    <>
      <svg className="example-shape" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <path d={d} vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="example-steps">{steps} recorded steps</span>
    </>
  );
});

/**
 * Chapter 4. All thirteen examples, grouped by the idea they teach. Each is
 * drawn as the shape of its real run: loops are regular waves, recursion dives
 * and climbs, errors stop short. A sticky index follows along on large screens.
 */
export function Concepts() {
  const groups = useMemo(() => groupInOrder(SAMPLES, (s) => s.concept), []);
  const [current, setCurrent] = useState(groups[0].key);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) setCurrent((entry.target as HTMLElement).dataset.topic as Sample['concept']);
      }
    }, { rootMargin: '-35% 0px -60% 0px' });
    list.querySelectorAll('[data-topic]').forEach((group) => observer.observe(group));
    return () => observer.disconnect();
  }, []);

  return (
    <section id="examples" className="chapter concepts" aria-labelledby="examples-title">
      <div className="concepts-side">
        <h2 id="examples-title" tabIndex={-1} className="display-2 chapter-title">{SAMPLES.length} programs, {groups.length} ideas.</h2>
        <p className="lede">
          Every example is a real recorded run you can step through, rewind and edit. Each line below is the shape
          of its run: time goes across, the program's lines go down.
        </p>
        <nav aria-label="Topics" className="concepts-index">
          <ol>
            {groups.map(({ key, items }) => (
              <li key={key}>
                <a href={`#topic-${key}`} className={key === current ? 'is-now' : undefined} aria-current={key === current ? 'true' : undefined}
                  onClick={(e) => goToChapter(`topic-${key}`, e)}>
                  {key}<span>{items.length}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>
      </div>
      <div ref={listRef} className="concepts-list">
        {groups.map(({ key, items }) => (
          <section key={key} id={`topic-${key}`} data-topic={key} className="topic-group" aria-labelledby={`topic-${key}-title`}>
            <header>
              <h3 id={`topic-${key}-title`} tabIndex={-1}>{key}</h3>
              <p>{TOPICS[key]}</p>
            </header>
            <Reveal as="ul" variant="sequence" className="topic-examples">
              {items.map((sample) => (
                <li key={sample.id}>
                  <a className="example-row" href={`#/workspace/${sample.id}`}>
                    <RunShape id={sample.id} />
                    <span className="example-text"><strong>{sample.title}</strong><span>{sample.summary}</span></span>
                    <span className="example-go">Explore<Icon name="arrow" /></span>
                  </a>
                </li>
              ))}
            </Reveal>
          </section>
        ))}
      </div>
    </section>
  );
}
