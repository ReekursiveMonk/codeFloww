import { useMemo } from 'react';
import { Icon } from '../../components/Icons';
import { PlaybackBar } from '../../components/workspace/PlaybackBar';
import { SortBars } from '../../components/workspace/SortBars';
import { StepExplanation } from '../../components/workspace/StepExplanation';
import { VariableStrip } from '../../components/workspace/VariableStrip';
import { arrayViews } from '../../core/arrays';
import { explain } from '../../core/explain';
import { sortView } from '../../core/sorting';
import { useScrollProgress } from '../../hooks/useScrollProgress';
import { STORY_SAMPLE, StoryCode, storyTrace, WORKSPACE_LINK } from './shared';

/** The stretch of the real run that scrolling plays here: the first full pass. */
const FROM = 3;
const SPAN = 20;
const nothing = () => {};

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

  const list = arrayViews(trace, index, STORY_SAMPLE.hints)[0];

  return (
    <section ref={ref} id="workspace" className="chapter reveal-ws" aria-labelledby="workspace-title">
      <div className="reveal-ws-copy">
        <h2 id="workspace-title" tabIndex={-1} className="display-2 chapter-title">Then watch it run, one step at a time.</h2>
        <p className="lede">
          This is the workspace, playing the same recording. Your code, a picture of your data, and in
          words what the last line did. Scroll, and it moves forward one real step.
        </p>
        <a className="button button-primary button-large" href={WORKSPACE_LINK}>Open the workspace with this program</a>
      </div>
      <div className="ws-frame" aria-hidden="true" {...{ inert: true }}>
        <div className="ws-frame-cols">
          <div className="ws-frame-code ink">
            <div className="ws-toolbar">
              <span className="ws-frame-lang">Python</span><span className="ws-toolbar-gap" />
              <span className="button button-primary ws-run"><Icon name="play" />Visualize</span>
            </div>
            <StoryCode trace={trace} index={index} label="Code" />
          </div>
          <div className="ws-frame-view">
            <div className="ws-canvas">
              <div className="ws-canvas-head">
                <h3>Sorting</h3>
                <VariableStrip step={trace.steps[index]} previous={trace.steps[index - 1]} />
              </div>
              <div className="ws-canvas-body">
                {list && <SortBars view={list} sort={sortView(trace, index, list.objectId, STORY_SAMPLE.hints)} stepKey={index} />}
              </div>
            </div>
            <StepExplanation explanation={explanation} playing={false} isError={false} stepKey={index} />
          </div>
        </div>
        <div className="ws-dock">
          <PlaybackBar index={index} count={trace.steps.length} limit={trace.steps.length - 1} playing={false} speed={850} disabled={false} fullscreen={false}
            onToggle={nothing} onPrevious={nothing} onNext={nothing} onSeek={nothing} onSpeed={nothing} onFullscreen={nothing} />
        </div>
      </div>
      <p className="sr-only">
        A picture of the workspace at step {index + 1} of {trace.steps.length}: {explanation.title}.
      </p>
    </section>
  );
}
