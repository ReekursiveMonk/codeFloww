import type { AIAnswer } from '../../data/ai';
import { CodeText } from '../editor/CodeText';

/** One AI answer, always labelled with where it came from. */
export function AIAnswerView({ answer, fallbackTitle }: { answer: AIAnswer; fallbackTitle?: string }) {
  return (
    <div className={`ai-answer is-${answer.source}`} aria-live="polite">
      {answer.source === 'ai' && answer.text ? (
        <>
          <p className="ai-source">AI ({answer.model || answer.provider}){answer.note ? ` · ${answer.note}` : ''}</p>
          {answer.text.split(/\n{2,}/).map((p, i) => <p key={i}><Inline text={p} /></p>)}
        </>
      ) : (
        <>
          {answer.note && <p className="ai-source">{answer.note}</p>}
          {answer.rules && (
            <div className="ai-rules">
              <p className="ai-source">{fallbackTitle ?? 'From the recording'}</p>
              <p><strong>{answer.rules.title}.</strong> {answer.rules.details.map((d, i) => <span key={i}><Inline text={d} /> </span>)}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Text with `code` spans and **bold** words, the two marks a model may use. */
export function Inline({ text }: { text: string }) {
  return <>{text.split(/(`[^`]+`|\*\*[^*`\n]+\*\*)/).map((part, i) => part.startsWith('`') && part.endsWith('`') && part.length > 2
    ? <CodeText key={i} line={part.slice(1, -1)} language="python" />
    : part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>)}</>;
}
