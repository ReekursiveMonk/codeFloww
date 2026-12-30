import { useRef, useState, type KeyboardEvent } from 'react';
import { LANGUAGE_SAMPLES, type LanguageSample } from '../../data/languageSamples';
import { CodeText, WORKSPACE_LINK } from './shared';

/** Which matching part of the program a line is, so the same idea lines up across languages. */
function partOf(sample: LanguageSample, line: number): 'loop' | 'compare' | 'swap' | null {
  if (line === sample.lines.outer || line === sample.lines.inner) return 'loop';
  if (line === sample.lines.compare) return 'compare';
  if (sample.lines.swap.includes(line)) return 'swap';
  return null;
}

/**
 * Chapter 5. The same bubble sort in Python, JavaScript, Java, C and C++, with
 * the loops, the comparison and the swap marked in each so the shared idea is
 * easy to see. Python is the recorded program of the story; the others run in
 * their own sandboxes, which are set up separately, and the page says so.
 */
export function Languages() {
  const [selected, setSelected] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const sample = LANGUAGE_SAMPLES[selected];

  function onKey(event: KeyboardEvent) {
    const count = LANGUAGE_SAMPLES.length;
    const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };
    let next: number | null = null;
    if (event.key in moves) next = (selected + moves[event.key] + count) % count;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = count - 1;
    if (next === null) return;
    event.preventDefault();
    setSelected(next);
    tabs.current[next]?.focus();
  }

  return (
    <section id="languages" className="chapter languages" aria-labelledby="languages-title">
      <h2 id="languages-title" tabIndex={-1} className="display-2 chapter-title">The same idea, five ways to write it.</h2>
      <p className="lede chapter-lede">
        Bubble sort compares neighbours and swaps them until the list is in order. The loops, the comparison and the
        swap are marked in every language, so you can see how each one says the same thing.
      </p>
      <div className="lang">
        <div className="lang-tabs" role="tablist" aria-label="Language" onKeyDown={onKey}>
          {LANGUAGE_SAMPLES.map((item, k) => (
            <button
              key={item.id}
              ref={(el) => { tabs.current[k] = el; }}
              type="button"
              role="tab"
              id={`lang-tab-${item.id}`}
              aria-selected={k === selected}
              aria-controls="lang-panel"
              tabIndex={k === selected ? 0 : -1}
              onClick={() => setSelected(k)}
            >
              {item.name}
              <span className={`lang-tab-status${item.bundled ? ' is-runs' : ''}`}>{item.bundled ? 'Recorded example' : 'Runs in its sandbox'}</span>
            </button>
          ))}
        </div>
        <div className="lang-panel" role="tabpanel" id="lang-panel" aria-labelledby={`lang-tab-${sample.id}`}>
          <div className="lang-code-wrap ink">
            <div className="lang-file">
              <span className="story-file">{sample.file}</span>
              <ul className="lang-legend" aria-label="Marked lines">
                <li className="is-loop">Loops</li><li className="is-compare">Compare neighbours</li><li className="is-swap">Swap</li>
              </ul>
            </div>
            <ol key={sample.id} className="lang-code" aria-label={`Bubble sort in ${sample.name}`}>
              {sample.code.split('\n').map((line, i) => {
                const part = partOf(sample, i + 1);
                return (
                  <li key={i} className={part ? `is-${part}` : undefined}>
                    <span className="story-ln" aria-hidden="true">{i + 1}</span>
                    <CodeText line={line} language={sample.id} />
                    {part && <span className="sr-only">({part === 'loop' ? 'loop' : part === 'compare' ? 'compares neighbours' : 'swap'})</span>}
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="lang-side">
            {sample.bundled ? (
              <p className="lang-status is-runs"><strong>Runs in CodeFlow.</strong> This is the exact program the story has been running. Step through it yourself.</p>
            ) : (
              <p className="lang-status is-display"><strong>Runs in its own sandbox.</strong> Build the {sample.name} sandbox once, then write, run and step through {sample.name} like Python.</p>
            )}
            <h3>What to notice</h3>
            <ul className="lang-notes">{sample.notes.map((note) => <li key={note}>{note}</li>)}</ul>
            <p className="lang-prints">Prints <code>{sample.prints}</code></p>
            {sample.bundled
              ? <a className="button button-primary" href={WORKSPACE_LINK}>Step through the Python version</a>
              : <a className="button" href="#/playground">Write your own code</a>}
          </div>
        </div>
      </div>
    </section>
  );
}
