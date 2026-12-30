import { memo } from 'react';
import type { Explanation } from '../../core/explain';
import { RichText } from '../panels/RichText';

/**
 * One step, in words: the recording's own explanation (core/explain.ts),
 * compact. "More" opens the rest of the explanation, still from the recording.
 */
export const StepExplanation = memo(function StepExplanation({ explanation, playing, isError, stepKey }: {
  explanation: Explanation; playing: boolean; isError: boolean; stepKey: number;
}) {
  const [first, ...rest] = explanation.details;
  return (
    <section className={`stepline${isError ? ' is-error' : ''}`} aria-live={playing ? 'off' : 'polite'} aria-atomic="true">
      <div key={stepKey} className="stepline-body">
        <p className="stepline-title"><RichText text={explanation.title} /></p>
        {first && <p className="stepline-main"><RichText text={first} /></p>}
        {(rest.length > 0 || explanation.next) && (
          <details className="stepline-more">
            <summary>More about this step</summary>
            <ul>{rest.map((d, i) => <li key={i}><RichText text={d} /></li>)}</ul>
            {explanation.next && <p className="stepline-next"><RichText text={explanation.next} /></p>}
          </details>
        )}
      </div>
    </section>
  );
});
