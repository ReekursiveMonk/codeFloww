import { memo } from 'react';
import type { Explanation } from '../../core/explain';
import { ExplanationPanel } from './ExplanationPanel';

interface Props {
  index: number;
  count: number;
  explanation: Explanation;
  playing: boolean;
  isError: boolean;
  hideNext: boolean;
}

/**
 * The anchor of the workspace: which step this is, what just happened and what
 * runs next. The words are the existing explanation, unchanged.
 */
export const StepCard = memo(function StepCard({ index, count, explanation, playing, isError, hideNext }: Props) {
  const progress = count > 1 ? index / (count - 1) : 1;
  return (
    <div className={`stepcard${isError ? ' is-error' : ''}`}>
      <div className="stepcard-head">
        <span className="stepcard-count">Step <strong key={index}>{index + 1}</strong> of {count}</span>
        <span className="stepcard-progress" aria-hidden="true"><span style={{ transform: `scaleX(${progress})` }} /></span>
      </div>
      <ExplanationPanel explanation={explanation} playing={playing} isError={isError} hideNext={hideNext} stepKey={index} />
    </div>
  );
});
