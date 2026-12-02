import { useEffect, useMemo, useState } from 'react';
import { ParticleField } from '../../components/fx/ParticleField';
import { Icon } from '../../components/Icons';
import { RichText } from '../../components/panels/RichText';
import { goToChapter } from '../../components/story/StoryThread';
import { explain, sourceLine } from '../../core/explain';
import { prefersReducedMotion } from '../../fx/scroll';
import { useScrollProgress } from '../../hooks/useScrollProgress';
import { usePlayer } from '../../hooks/usePlayer';
import { CodeText, StoryBars, storyTrace, useOnScreen, WORKSPACE_LINK } from './shared';

/** Where the background pulses start: between the headline and the run, so they flow into it. */
const BEAT_FROM: [number, number] = [0.46, 0.5];
/** A real step to show when nothing plays: the first swap. */
const STILL_STEP = 6;
const LOOP_PAUSE_MS = 2600;

/**
 * Chapter 1. The real recording plays beside the headline, looping, and the
 * background network pulses with each step. It pauses when it is off screen,
 * never starts with reduced motion, and can always be paused.
 */
export function Opening() {
  const trace = storyTrace();
  const last = trace.steps.length - 1;
  const { index, playing, seek, toggle, play } = usePlayer(last);
  const [wanted, setWanted] = useState(() => !prefersReducedMotion());
  const [runRef, onScreen] = useOnScreen<HTMLElement>();
  const { ref: sectionRef } = useScrollProgress<HTMLElement>('through');

  useEffect(() => { if (!wanted) seek(STILL_STEP); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Play only while wanted and visible; loop after a pause on the sorted list.
  useEffect(() => {
    if (wanted && onScreen && !playing && index < last) play();
    if ((!wanted || !onScreen) && playing) toggle();
  }, [wanted, onScreen, playing, index, last, play, toggle]);
  useEffect(() => {
    if (!wanted || !onScreen || index < last) return undefined;
    const timer = window.setTimeout(() => seek(0), LOOP_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [wanted, onScreen, index, last, seek]);

  const explanation = useMemo(() => explain(trace, index), [trace, index]);
  const step = trace.steps[index];
  const line = step.event === 'end' ? null : step.line;

  return (
    <section ref={sectionRef} id="opening" className="chapter opening fx-stage" aria-labelledby="opening-title">
      <ParticleField mode="live" seed={5} beat={index} beatFrom={BEAT_FROM} paused={!onScreen} />
      <div className="fx-veil opening-veil" />
      <div className="opening-inner">
        <div className="opening-copy">
          <h1 id="opening-title" tabIndex={-1} className="display-1 opening-title">Code is More Than Just Text.</h1>
          <p className="opening-sub">See Code Come to Life.</p>
          <p className="lede">
            CodeFlow runs real Python and records every step it takes: each line, each value, each decision. Then it
            lets you walk through all of it.
          </p>
          <div className="opening-actions">
            <a className="button button-primary button-large" href={WORKSPACE_LINK}>Start Exploring</a>
            <a className="button button-large" href="#problem" onClick={(e) => goToChapter('problem', e)}>Discover How It Works</a>
          </div>
          <a className="opening-cue" href="#problem" onClick={(e) => goToChapter('problem', e)}>
            <span className="opening-cue-line" aria-hidden="true" /><span>Scroll to follow the run</span>
          </a>
        </div>

        <figure ref={runRef} className="opening-run parallax" aria-labelledby="opening-run-caption">
          <div className="opening-run-head">
            <span className="story-file">bubble_sort.py</span>
            <button type="button" className="button button-quiet opening-toggle" onClick={() => setWanted((w) => !w)} aria-pressed={!wanted}>
              <Icon name={wanted ? 'pause' : 'play'} />{wanted ? 'Pause' : 'Play'}
            </button>
          </div>
          <StoryBars trace={trace} index={index} />
          <p className="opening-line" aria-hidden="true">
            {line ? <><span className="opening-line-n">Line {line}</span><CodeText line={sourceLine(trace, line).trim()} language="python" /></> : <span className="opening-line-n">Finished</span>}
          </p>
          <figcaption id="opening-run-caption">
            <span className="story-step">Step {index + 1} of {trace.steps.length}</span>{' '}
            <RichText text={explanation.details[0] ?? explanation.title} />
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
