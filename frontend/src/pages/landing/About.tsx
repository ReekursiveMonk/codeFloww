import { useMemo } from 'react';
import { Icon } from '../../components/Icons';
import { goToChapter } from '../../components/story/chapters';
import { Reveal } from '../../components/story/Reveal';
import { Split } from '../../components/story/Split';
import { runPath, stepPath } from '../../core/story';
import { storyTrace } from './shared';

const STATEMENT = 'Reading code tells you what it says. CodeFlow shows you what it does: every line, value and decision, in the order they really happened.';

export function About() {
  const trace = storyTrace();
  const path = useMemo(() => {
    const rows = trace.source.trimEnd().split('\n').length;
    return stepPath(runPath(trace), 400, (line) => 6 + ((line - 1) / (rows - 1)) * 248);
  }, [trace]);
  return (
    <section id="about" className="about shell" aria-labelledby="about-title">
      <div className="about-shape">
        <svg viewBox="0 0 400 260" preserveAspectRatio="none" aria-hidden="true"><path d={path} vectorEffect="non-scaling-stroke" /></svg>
        <p className="eyebrow">What it is</p>
        <Reveal as="p" className="about-note">The shape of a real run: {trace.steps.length} steps of a bubble sort, left to right, jumping between its lines.</Reveal>
      </div>
      <div className="about-text">
        <h2 id="about-title" tabIndex={-1}><Split text={STATEMENT} soft={7} /></h2>
        <Reveal className="about-foot" delay={200}>
          <p>Nothing is drawn that the recording does not contain.</p>
          <a className="pill is-outline" href="#how" onClick={(e) => goToChapter('how', e)}>How it works<span className="pill-badge"><Icon name="arrow" /></span></a>
        </Reveal>
      </div>
    </section>
  );
}

/** Four pills that say the whole thing. */
export function Band() {
  return (
    <section className="shell" aria-label="Write, run, see">
      <ul className="band">
        <Reveal as="li" className="band-light">Write</Reveal>
        <Reveal as="li" className="band-accent" delay={120}>Run</Reveal>
        <Reveal as="li" className="band-ink" delay={240}><Icon name="arrow" /></Reveal>
        <Reveal as="li" className="band-ghost" delay={360}>See</Reveal>
      </ul>
    </section>
  );
}
