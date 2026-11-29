import type { Question } from '../../core/challenge';
import { RichText } from './RichText';

interface Props {
  question: Question | null;
  chosen: string | undefined;
  answered: number;
  correct: number;
  total: number;
  nextQuestionIn: number | null;
  atEnd: boolean;
  onAnswer(option: string): void;
  onContinue(): void;
  onRestart(): void;
}

export function ChallengePanel(props: Props) {
  const { question, chosen, answered, correct, total } = props;
  return (
    <section className="challenge" aria-labelledby="challenge-title">
      <header>
        <h2 id="challenge-title">Predict what happens</h2>
        <span>{correct} correct, {answered} of {total} answered</span>
      </header>

      {question ? (
        <>
          <p className="challenge-prompt"><RichText text={question.prompt} /></p>
          <div className="challenge-options" role="group" aria-label="Answers">
            {question.options.map((option) => {
              const state = chosen === undefined ? ''
                : option === question.answer ? 'is-correct' : option === chosen ? 'is-wrong' : '';
              return (
                <button key={option} type="button" className={`option ${state}`} disabled={chosen !== undefined}
                  onClick={() => props.onAnswer(option)}>
                  <code>{option}</code>
                  {state === 'is-correct' && <span>Correct answer</span>}
                  {state === 'is-wrong' && <span>Your answer</span>}
                </button>
              );
            })}
          </div>
          <div role="status">
            {chosen !== undefined && (
              <p className="challenge-feedback">
                {chosen === question.answer ? 'You predicted it.' : 'Not this time. Step forward and watch why.'}
              </p>
            )}
          </div>
          {chosen !== undefined && (
            <button type="button" className="button button-primary" onClick={props.onContinue}>Run this step</button>
          )}
        </>
      ) : props.atEnd ? (
        <>
          <p className="challenge-prompt">You finished with {correct} of {total} correct.</p>
          <button type="button" className="button" onClick={props.onRestart}>Try this challenge again</button>
        </>
      ) : (
        <p>
          {props.nextQuestionIn !== null
            ? `Step forward. The next question is ${props.nextQuestionIn} ${props.nextQuestionIn === 1 ? 'step' : 'steps'} ahead.`
            : 'No more questions. Step forward to see the program finish.'}
        </p>
      )}
    </section>
  );
}
