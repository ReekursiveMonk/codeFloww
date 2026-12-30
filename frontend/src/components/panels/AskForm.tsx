import { useState } from 'react';

/** One question field with its button and, below it, questions to start from. */
export function AskForm({ id, placeholder, disabled, busy, suggestions = [], onAsk }: {
  id: string; placeholder: string; disabled: boolean; busy: boolean; suggestions?: string[]; onAsk(question: string): Promise<void>;
}) {
  const [question, setQuestion] = useState('');
  return (
    <>
      <form className="learn-ask" onSubmit={(e) => { e.preventDefault(); void onAsk(question.trim()).then(() => setQuestion('')); }}>
        <label htmlFor={id} className="sr-only">Your question</label>
        <input id={id} className="input" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={600}
          placeholder={placeholder} disabled={disabled} autoComplete="off" />
        <button type="submit" className="button button-primary" disabled={disabled || busy || !question.trim()} aria-busy={busy}>{busy ? 'Thinking…' : 'Ask'}</button>
      </form>
      {suggestions.length > 0 && (
        <div className="learn-questions" role="group" aria-label="Suggested questions">
          {suggestions.map((q) => <button key={q} type="button" className="chip" disabled={disabled || busy} onClick={() => void onAsk(q)}>{q}</button>)}
        </div>
      )}
    </>
  );
}
