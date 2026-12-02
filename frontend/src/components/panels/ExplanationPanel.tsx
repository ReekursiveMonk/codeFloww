import { memo } from 'react';
import type { Explanation } from '../../core/explain';
import { RichText } from './RichText';

interface Props {
  explanation: Explanation;
  /** Silences screen reader announcements while playing. */
  playing: boolean;
  isError: boolean;
  hideNext: boolean;
  /**
   * Changes on every step. The content is re-keyed by it so its fade replays;
   * the live region itself stays mounted, so screen readers keep announcing.
   */
  stepKey?: number;
}

export const ExplanationPanel = memo(function ExplanationPanel({ explanation, playing, isError, hideNext, stepKey }: Props) {
  return (
    <section className={`explanation${isError ? ' is-error' : ''}`} aria-live={playing ? 'off' : 'polite'} aria-atomic="true">
      <div key={stepKey} className="explanation-body">
        <h2>{explanation.title}</h2>
        <ul>{explanation.details.map((d, i) => <li key={i}><RichText text={d} /></li>)}</ul>
        {!hideNext && <p className="explanation-next"><RichText text={explanation.next} /></p>}
      </div>
    </section>
  );
});
