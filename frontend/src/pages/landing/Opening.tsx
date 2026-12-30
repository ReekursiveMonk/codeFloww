import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icons';
import { goToChapter } from '../../components/story/chapters';
import { Split } from '../../components/story/Split';
import { arrayViews } from '../../core/arrays';
import { sortView } from '../../core/sorting';
import { findSample } from '../../data/catalog';
import { LANGUAGES } from '../../data/languages';
import { prefersReducedMotion } from '../../fx/scroll';
import { LiquidReveal } from './LiquidReveal';
import { exampleTrace, STORY_SAMPLE, storyTrace } from './shared';

const FEATURED = ['bubble-sort', 'binary-search', 'fibonacci'].map(findSample);

/** The recorded bubble sort in miniature: runs once, then rests on the sorted list. */
function LiveBars({ ready }: { ready: boolean }) {
  const trace = storyTrace();
  const last = trace.steps.length - 1;
  const [index, setIndex] = useState(() => (prefersReducedMotion() ? last : 2));
  useEffect(() => {
    if (!ready || index >= last) return undefined;
    const timer = window.setTimeout(() => setIndex(index + 1), index === 2 ? 1200 : 105);
    return () => window.clearTimeout(timer);
  }, [ready, index, last]);
  const view = arrayViews(trace, index, STORY_SAMPLE.hints)[0];
  const values = view?.numeric ?? [];
  const sort = view ? sortView(trace, index, view.objectId, STORY_SAMPLE.hints) : null;
  const top = Math.max(1, ...values);
  return (
    <span className="hero-tile ink" aria-hidden="true">
      {values.map((v, i) => (
        <span key={i} className={sort?.swapped?.positions.includes(i) ? 'is-swapped' : sort?.sorted.includes(i) ? 'is-sorted' : undefined} style={{ height: `${(v / top) * 100}%` }} />
      ))}
    </span>
  );
}

function HeroCard({ ready }: { ready: boolean }) {
  const [at, setAt] = useState(0);
  const go = (by: number) => setAt((i) => (i + by + FEATURED.length) % FEATURED.length);
  const sample = FEATURED[at];
  return (
    <div className="hero-card" role="group" aria-label="Recorded examples">
      <LiveBars ready={ready} />
      <div className="hero-panel">
        <a key={sample.id} className="hero-item" href={`#/workspace/${sample.id}`}>
          <span>{sample.concept}, {exampleTrace(sample.id).steps.length} steps</span>
          <strong>{sample.title}</strong>
        </a>
        <div className="hero-card-foot">
          <span className="hero-dots" aria-hidden="true">{FEATURED.map((s, i) => <span key={s.id} className={i === at ? 'is-on' : undefined} />)}</span>
          <span className="hero-arrows">
            <button type="button" onClick={() => go(-1)} aria-label="Previous example"><Icon name="arrow" /></button>
            <button type="button" onClick={() => go(1)} aria-label="Next example"><Icon name="arrow" /></button>
          </span>
        </div>
      </div>
    </div>
  );
}

/** The hero: the program as text, and under the pointer, what it did. */
export function Opening({ ready }: { ready: boolean }) {
  return (
    <section id="opening" className="hero" aria-labelledby="opening-title">
      <LiquidReveal trace={storyTrace()} ready={ready} />
      <div className="hero-veil" aria-hidden="true" />
      <p className="watermark hero-mark" aria-hidden="true">CODEFLOW</p>
      <div className="shell hero-grid">
        <div className="hero-copy">
          <p className="eyebrow rise" style={{ transitionDelay: '200ms' }}>Real runs, not simulations</p>
          <h1 id="opening-title" tabIndex={-1} className="display-1"><Split lines={['Code is more', 'than just text.', 'Watch it run.']} stagger={120} delay={250} ready={ready} /></h1>
          <p className="hero-lede rise" style={{ transitionDelay: '650ms' }}>
            CodeFlow runs your program and records every line, value and decision. Then it lets you walk through all of it.
          </p>
          <div className="hero-actions rise" style={{ transitionDelay: '750ms' }}>
            <a className="pill" href="#/explore">Start exploring<span className="pill-badge"><Icon name="arrow" /></span></a>
            <a className="button button-large" href="#/playground">Write your own code</a>
          </div>
        </div>
        <div className="hero-side">
          <div className="rise" style={{ transitionDelay: '400ms' }}><HeroCard ready={ready} /></div>
          <div className="hero-langs rise" style={{ transitionDelay: '550ms' }}>
            <p>Runs code in</p>
            <ul>{LANGUAGES.map((l) => <li key={l.id}>{l.name}</li>)}</ul>
          </div>
        </div>
      </div>
      <div className="shell hero-foot rise" style={{ transitionDelay: '900ms' }}>
        <span>Move the pointer to see what each line did</span>
        <a href="#about" onClick={(e) => goToChapter('about', e)}>Scroll to explore <span aria-hidden="true">↓</span></a>
      </div>
    </section>
  );
}
