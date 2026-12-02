import { useMemo } from 'react';
import { Inspector } from '../../components/panels/Inspector';
import { StepCard } from '../../components/panels/StepCard';
import { explain } from '../../core/explain';
import { useScrollProgress } from '../../hooks/useScrollProgress';
import { StoryBars, StoryCode, storyTrace, WORKSPACE_LINK } from './shared';

/** The stretch of the real run that scrolling plays here: the first full pass. */
const FROM = 3;
const SPAN = 20;

/**
 * Chapter 6. The workspace itself, built from its own components and fed the
 * same recording; scrolling through the chapter moves it forward one real step
 * at a time. It is a picture of the workspace, so it takes no focus or clicks:
 * the button under it opens the real thing.
 */
export function WorkspaceReveal() {
  const trace = storyTrace();
  const span = Math.min(SPAN, trace.steps.length - FROM);
  const { ref, step } = useScrollProgress<HTMLElement>('through', span);
  const index = FROM + step;
  const explanation = useMemo(() => explain(trace, index), [trace, index]);

  return (
    <section ref={ref} id="workspace" className="chapter reveal-ws" aria-labelledby="workspace-title">
      <div className="reveal-ws-copy">
        <h2 id="workspace-title" tabIndex={-1} className="display-2 chapter-title">Then watch it run, one step at a time.</h2>
        <p className="lede">
          This is the workspace, playing the same recording. Code on the left, what just happened in the middle, every
          variable on the right. Scroll, and it moves forward one real step.
        </p>
        <a className="button button-primary button-large" href={WORKSPACE_LINK}>Open the workspace with this program</a>
      </div>
      <div className="ws-frame" aria-hidden="true" {...{ inert: true }}>
        <div className="ws-frame-bar">
          <span className="ws-frame-mode is-on">Explore</span><span className="ws-frame-mode">Challenge</span>
          <span className="ws-frame-count">Step {index + 1} of {trace.steps.length}</span>
        </div>
        <div className="ws-frame-cols">
          <div className="ws-frame-col ws-frame-code"><p className="ws-frame-label">Code</p><StoryCode trace={trace} index={index} label="Code" /></div>
          <div className="ws-frame-col">
            <p className="ws-frame-label">What's happening</p>
            <StepCard index={index} count={trace.steps.length} explanation={explanation} playing={false} isError={false} hideNext={false} />
            <StoryBars trace={trace} index={index} />
          </div>
          <div className="ws-frame-col ws-frame-data"><Inspector trace={trace} index={index} /></div>
        </div>
        <div className="ws-frame-dock">
          {['First', 'Previous', 'Play', 'Next', 'Last'].map((label) => <span key={label} className={`button${label === 'Play' ? ' button-primary' : ''}`}>{label}</span>)}
        </div>
      </div>
      <p className="sr-only">
        A picture of the workspace at step {index + 1} of {trace.steps.length}: {explanation.title}.
      </p>
    </section>
  );
}
