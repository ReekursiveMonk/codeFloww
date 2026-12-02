import { useMemo, useState } from 'react';
import { Icon } from '../../components/Icons';
import { RichText } from '../../components/panels/RichText';
import { buildQuestions } from '../../core/challenge';
import { explain } from '../../core/explain';
import { usePlayer } from '../../hooks/usePlayer';
import { StoryBars, StoryCode, storyTrace, WORKSPACE_LINK } from './shared';

/** Explore: real controls over the real run. */
function ExploreTry() {
  const trace = storyTrace();
  const last = trace.steps.length - 1;
  const { index, playing, previous, next, toggle, seek } = usePlayer(last);
  const explanation = useMemo(() => explain(trace, index), [trace, index]);
  return (
    <div className="mode-try">
      <StoryCode trace={trace} index={index} label="Bubble sort" className="is-small" />
      <p className="mode-step" aria-live="polite">
        <span className="story-step">Step {index + 1} of {trace.steps.length}</span> <RichText text={explanation.details[0] ?? explanation.title} />
      </p>
      <div className="mode-controls">
        <button type="button" className="button" onClick={previous} disabled={index === 0}>Previous</button>
        <button type="button" className="button" onClick={() => (index === last ? seek(0) : toggle())}>
          <Icon name={playing ? 'pause' : 'play'} />{playing ? 'Pause' : index === last ? 'Start again' : 'Play'}
        </button>
        <button type="button" className="button" onClick={next} disabled={index === last}>Next</button>
      </div>
    </div>
  );
}

/** Challenge: a question the workspace really asks, checked against what Python did. */
function ChallengeTry() {
  const trace = storyTrace();
  const question = useMemo(() => {
    const all = buildQuestions(trace);
    return all.find((q) => q.kind === 'condition') ?? all[0];
  }, [trace]);
  const [answer, setAnswer] = useState<string | null>(null);
  if (!question) return null;
  const correct = answer === question.answer;
  const outcome = explain(trace, Math.min(question.index + 1, trace.steps.length - 1)).details[0];
  return (
    <div className="mode-try">
      <StoryBars trace={trace} index={question.index} />
      <p className="mode-paused"><span className="story-step">Paused at step {question.index + 1}</span></p>
      <fieldset className="mode-question">
        <legend><RichText text={question.prompt} /></legend>
        <div className="mode-options">
          {question.options.map((option) => (
            <button
              key={option}
              type="button"
              className={`button${answer === option ? (correct ? ' is-right' : ' is-wrong') : ''}`}
              aria-pressed={answer === option}
              disabled={answer !== null && answer !== option}
              onClick={() => setAnswer(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </fieldset>
      <p className="mode-feedback" aria-live="polite">
        {answer !== null && (
          <>
            <strong>{correct ? 'Right.' : `Not this time: the answer was ${question.answer}.`}</strong>{' '}
            {outcome && <>What Python did: <RichText text={outcome} /></>}{' '}
            <button type="button" className="button-link" onClick={() => setAnswer(null)}>Try again</button>
          </>
        )}
      </p>
    </div>
  );
}

/**
 * Chapter 7. The workspace's two ways of working, each one live here: step
 * the run yourself, or answer before it reveals the result.
 */
export function Modes() {
  return (
    <section id="modes" className="chapter modes" aria-labelledby="modes-title">
      <h2 id="modes-title" tabIndex={-1} className="display-2 chapter-title">Explore it. Then prove you understand it.</h2>
      <div className="modes-pair">
        <div className="mode">
          <h3>Explore</h3>
          <p>Play, pause and rewind. Every step says what changed and which line runs next.</p>
          <ExploreTry />
        </div>
        <div className="mode">
          <h3>Challenge</h3>
          <p>The run stops at key moments and asks you first. Every answer is checked against what Python really did.</p>
          <ChallengeTry />
        </div>
      </div>
      <p className="modes-note">Switch between them with Explore and Challenge at the top of the <a href={WORKSPACE_LINK}>workspace</a>.</p>
    </section>
  );
}
