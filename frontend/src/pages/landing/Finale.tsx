import { ParticleField } from '../../components/fx/ParticleField';
import { StoryBars, storyTrace, useOnScreen, WORKSPACE_LINK } from './shared';

/**
 * Chapter 8. The story ends where it began: the same network, and the list
 * from the opening, now sorted, exactly as the recording finished.
 */
export function Finale() {
  const trace = storyTrace();
  const last = trace.steps.length - 1;
  const [ref, onScreen] = useOnScreen<HTMLElement>('200px');
  return (
    <section ref={ref} id="finale" className="chapter finale fx-stage" aria-labelledby="finale-title">
      <ParticleField mode="live" seed={5} paused={!onScreen} />
      <div className="fx-veil finale-veil" />
      <div className="finale-inner">
        <figure className="finale-run">
          <StoryBars trace={trace} index={last} />
          <figcaption>Step {last + 1} of {trace.steps.length}. Python printed <code>{trace.steps[last].stdout.trim()}</code></figcaption>
        </figure>
        <h2 id="finale-title" tabIndex={-1} className="display-1"><span>Stop Guessing.</span> <span>Start Understanding.</span></h2>
        <p className="lede">Pick an example or bring your own Python. Every step you see is one your program really took.</p>
        <a className="button button-primary button-large" href={WORKSPACE_LINK}>Start Visualizing</a>
      </div>
    </section>
  );
}
