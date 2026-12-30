import { useEffect, useState } from 'react';
import { parseList, presetValues, SORT_PRESETS, type InputKind, type ListLiteral } from '../../core/input';
import { Icon } from '../Icons';

interface Props {
  /** The kind of input this algorithm takes, or null when presets do not apply. */
  kind: InputKind | null;
  /** The list the program currently starts from, read from its code. */
  literal: ListLiteral | null;
  stdin: string;
  stdinHow: string;
  /** Whether running is possible now (backend, sandbox and language all ready). */
  canRun: boolean;
  /** The code asks for standard input. */
  readsInput: boolean;
  onStdin(value: string): void;
  /** Writes these values into the program's list and runs it. */
  onApply(values: number[]): void;
}

const NOTES: Record<InputKind, string> = {
  sort: 'Choose a starting list. It is written into the code, and the program is run for real.',
  'sorted-list': 'This search needs a list in ascending order. It is written into the code and run for real.',
  list: 'Choose the list the program starts with. It is written into the code and run for real.',
};

/**
 * Input: presets for algorithms that take a list, a validated custom list, and
 * the program's own input (stdin). Nothing here is drawn directly; an input
 * becomes part of the program, and only its recorded run is shown.
 */
export function InputPanel({ kind, literal, stdin, stdinHow, canRun, readsInput, onStdin, onApply }: Props) {
  // Open on wide screens; on a phone the visualization comes first.
  const [open, setOpen] = useState(() => typeof window === 'undefined' || !window.matchMedia?.('(max-width: 820px)').matches);
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState(literal ? literal.values.join(', ') : '');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (!custom) setText(literal ? literal.values.join(', ') : ''); }, [literal, custom]);

  const presets = kind === 'sort' && literal;
  function apply(values: number[]) {
    setError(null);
    setText(values.join(', '));
    onApply(values);
  }
  function submit() {
    if (!kind) return;
    const parsed = parseList(text, kind);
    if ('error' in parsed) { setError(parsed.error); return; }
    apply(parsed.values);
  }

  const note = kind ? NOTES[kind] + (canRun ? '' : ' Running needs the CodeFlow backend with this language set up.') : undefined;
  return (
    <section className={`inputpanel${open ? ' is-open' : ''}`} aria-labelledby="input-title">
      <div className="inputpanel-row">
        <button type="button" className="panel-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="chevron" />
          <h2 id="input-title">Input</h2>
          {literal && kind ? <code className="panel-head-note">{literal.name} = [{literal.values.join(', ')}]</code>
            : stdin ? <span className="panel-head-note">Set</span> : null}
        </button>
        {open && kind && literal && (
          <div className="presets" role="group" aria-label="Input presets" title={note}>
            {presets && SORT_PRESETS.map((p) => (
              <button key={p} type="button" className="preset" disabled={!canRun}
                onClick={() => { setCustom(false); apply(presetValues(p, literal.values.length)); }}>{p}</button>
            ))}
            <button type="button" className="preset" aria-pressed={custom} onClick={() => setCustom(!custom)}>Custom</button>
          </div>
        )}
      </div>
      {open && custom && kind && literal && (
        <form className="custom-input" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <label>
            <span><code>{literal.name}</code> =</span>
            <input value={text} onChange={(e) => { setText(e.target.value); setError(null); }}
              aria-invalid={error !== null} aria-describedby={error ? 'input-error' : undefined}
              inputMode="numeric" spellCheck={false} placeholder="10, 5, 20, 15, 6" />
          </label>
          <button type="submit" className="button button-primary" disabled={!canRun}>Run with this list</button>
          <p className={error ? 'input-error' : 'input-hint'} id="input-error" role={error ? 'alert' : undefined}>{error ?? note}</p>
        </form>
      )}
      {open && readsInput && (
        <label className="stdin">
          <span>Read by the program with <code>{stdinHow}</code>, one value per line.</span>
          <textarea value={stdin} onChange={(e) => onStdin(e.target.value)} rows={2} spellCheck={false} placeholder={'Ada\n35'} />
        </label>
      )}
    </section>
  );
}
