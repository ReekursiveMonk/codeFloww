import type { Explanation } from '../../core/explain';
import { RichText } from './RichText';

interface Props {
  explanation: Explanation;
  /** Silences screen reader announcements while playing. */
  playing: boolean;
  isError: boolean;
  hideNext: boolean;
}

export function ExplanationPanel({ explanation, playing, isError, hideNext }: Props) {
  return (
    <section className={`explanation${isError ? ' is-error' : ''}`} aria-live={playing ? 'off' : 'polite'} aria-atomic="true">
      <h2>{explanation.title}</h2>
      <ul>{explanation.details.map((d, i) => <li key={i}><RichText text={d} /></li>)}</ul>
      {!hideNext && <p className="explanation-next"><RichText text={explanation.next} /></p>}
    </section>
  );
}
