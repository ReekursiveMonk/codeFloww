import { memo } from 'react';
import type { FibView } from '../../core/visualizers/fibonacci';
import { CodeText } from '../editor/CodeText';

const MODE_NOTE: Record<FibView['mode'], string> = {
  list: 'Each new item is checked against the recording: it equals the sum of the two items before it.',
  variable: 'Each value is checked against the recording: it equals the sum of the two values before it.',
  recursion: 'A number joins the sequence the first time a call returns it. Its two inputs are the results the call got back from its own two calls.',
};

/**
 * The Fibonacci sequence as cards, drawn from one step of a real recording.
 * Nothing here is timed or scripted: the card that animates in is the one the
 * recording added at this step, and stepping back simply shows the earlier step.
 */
export const FibonacciViz = memo(function FibonacciViz({ view, stepKey, language }: { view: FibView; stepKey: number; language: string }) {
  const { addition } = view;
  return (
    <div className="fibviz">
      <p className="fib-source">Built from <Coded text={view.source} />. {MODE_NOTE[view.mode]}</p>
      {view.cards.length === 0 ? (
        <p className="muted">The sequence appears here once the program starts building it.</p>
      ) : (
        <ol className="fib-cards" aria-label="Sequence so far">
          {view.cards.map((card) => {
            const entering = card.position === view.entered;
            return (
              <li
                // The entering card is re-keyed by step, so its entrance replays exactly when the recording adds it.
                key={entering ? `${card.position}@${stepKey}` : card.position}
                className={`fib-card${card.role ? ` is-${card.role}` : ''}${card.value === null ? ' is-unknown' : ''}${entering ? ' is-entering' : ''}`}
              >
                <span className="fib-value">{card.value ?? '?'}</span>
                <span className="fib-label">{card.label}</span>
                <span className="sr-only">
                  {card.value === null ? ', not known yet' : ''}
                  {card.role === 'operand' ? ', being added' : card.role === 'result' ? ', just computed' : card.role === 'current' ? ', current' : ''}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {addition && (
        <div key={`${addition.state}@${stepKey}`} className={`fib-sum is-${addition.state}`} aria-live="polite">
          <span className="fib-term is-operand"><span className="fib-term-value">{addition.left.value}</span><RichLabel text={addition.left.label} /></span>
          <span className="fib-op" aria-hidden="true">+</span>
          <span className="fib-term is-operand"><span className="fib-term-value">{addition.right.value}</span><RichLabel text={addition.right.label} /></span>
          <span className="fib-op" aria-hidden="true">=</span>
          {addition.result ? (
            <span className="fib-term is-result"><span className="fib-term-value">{addition.result.value}</span><RichLabel text={addition.result.label} /></span>
          ) : (
            <span className="fib-term is-waiting"><span className="fib-term-value">?</span><span className="fib-term-label">next step</span></span>
          )}
          <p className="sr-only">
            {addition.result
              ? `${addition.left.value} plus ${addition.right.value} gave ${addition.result.value}.`
              : `About to add ${addition.left.value} and ${addition.right.value}.`}
          </p>
          {addition.repeat && (
            <p className="fib-note">This value was already known. This call worked it out again.</p>
          )}
        </div>
      )}

      <div className="fib-context">
        {view.line && (
          <p className="fib-line"><span>Line {view.line.number} ran</span><CodeText line={view.line.code.trim()} language={language} /></p>
        )}
        {view.variables.length > 0 && (
          <ul className="fib-vars" aria-label="Whole-number variables at this step">
            {view.variables.map((v) => <li key={v.name}><code>{v.name}</code> = <code>{v.value}</code></li>)}
          </ul>
        )}
      </div>
    </div>
  );
});

/** Text that names code between backticks (`b`), shown in code type. */
function Coded({ text }: { text: string }) {
  return <>{text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</>;
}

function RichLabel({ text }: { text: string }) {
  return <span className="fib-term-label"><Coded text={text} /></span>;
}
