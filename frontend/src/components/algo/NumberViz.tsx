import { memo } from 'react';
import type { Calculation, Condition, DigitStrip, NumberView, Trail } from '../../core/visualizers/numbers';

const isBool = (text: string) => /^(true|false)$/i.test(text);

/** `rev = 12 * 10 + 3 = 123`, with the values the recording had. */
function Equation({ c }: { c: Calculation }) {
  const result = <b className={isBool(c.value) ? `is-${c.value.toLowerCase()}` : undefined}>{c.value}</b>;
  const lead = c.kind === 'return' ? 'returns' : c.kind === 'print' ? 'prints' : `${c.target} =`;
  return (
    <>
      <span className="num-target">{lead}</span>{' '}
      {c.shown === c.value ? result : <><span className="num-shown">{c.shown}</span> <span className="num-eq">{isBool(c.value) ? 'is' : '='}</span> {result}</>}
    </>
  );
}

/** The calculation or condition of the line that just ran. Keeps its room when the line had neither. */
export function Working({ calculation, condition }: { calculation: Calculation | null; condition: Condition | null }) {
  return (
    <div className="num-working" aria-live="polite">
      {calculation ? (
        <>
          <p className="num-equation"><Equation c={calculation} /></p>
          <p className="num-source">
            Line {calculation.line}: <code>{calculation.kind === 'set' ? `${calculation.target} = ${calculation.source}` : calculation.source}</code>
            {calculation.before !== null && calculation.before !== calculation.value && <>, was <code>{calculation.before}</code></>}
          </p>
        </>
      ) : condition ? (
        <>
          <p className="num-equation"><span className="num-shown">{condition.shown}</span> <span className="num-eq">is</span> <b className={condition.result ? 'is-true' : 'is-false'}>{condition.result ? 'true' : 'false'}</b></p>
          <p className="num-source">Line {condition.line} checked <code>{condition.code}</code></p>
        </>
      ) : <p className="num-source">No calculation on this step.</p>}
    </div>
  );
}

/** A number taken apart from its last digit. */
export function Digits({ strip }: { strip: DigitStrip }) {
  if (!strip.digits) {
    return (
      <figure className="num-strip">
        <figcaption><code>{strip.name}</code> started as {strip.start} and is divided by {strip.base}</figcaption>
        <table className="num-divisions">
          <thead><tr><th scope="col">Value</th><th scope="col">Divided by {strip.base}</th><th scope="col">Remainder</th></tr></thead>
          <tbody>
            {strip.divisions.slice(-6).map((d, i, all) => (
              <tr key={d.from} className={i === all.length - 1 ? 'is-now' : undefined}><td>{d.from}</td><td>{d.to}</td><td><b>{d.digit}</b></td></tr>
            ))}
            {!strip.divisions.length && <tr><td>{strip.now}</td><td /><td /></tr>}
          </tbody>
        </table>
      </figure>
    );
  }
  return (
    <figure className="num-strip">
      <ol className="num-digits" aria-label={`Digits of ${strip.start}`}>
        {strip.digits.map((d, i) => (
          <li key={i} className={`is-${d.state}`}>
            {d.text}<span className="sr-only">{d.state === 'taken' ? ', removed' : d.state === 'current' ? ', being read' : ''}</span>
          </li>
        ))}
      </ol>
      <figcaption><code>{strip.name}</code> started as {strip.start}, now {strip.now}</figcaption>
    </figure>
  );
}

export function Trails({ trails }: { trails: Trail[] }) {
  if (!trails.length) return null;
  return (
    <ul className="num-trails" aria-label="Values so far">
      {trails.map((t) => (
        <li key={t.name}>
          <code>{t.name}</code>
          <ol>
            {t.hidden > 0 && <li className="is-more">{t.hidden} earlier</li>}
            {t.values.map((v, i) => <li key={t.hidden + i} className={i === t.values.length - 1 ? `is-last${t.fresh ? ' is-fresh' : ''}` : undefined}>{v}</li>)}
          </ol>
        </li>
      ))}
    </ul>
  );
}

export function Log({ log }: { log: Calculation[] }) {
  const earlier = log.filter((c) => !c.now).slice(-4);
  return (
    <section className="num-log">
      <h3>Before this</h3>
      {earlier.length ? <ol>{earlier.map((c, i) => <li key={`${c.line}@${i}`}><Equation c={c} /></li>)}</ol> : <p>No calculation yet.</p>}
    </section>
  );
}

/** Numbers being worked on: the digits, the calculation, and the values so far. */
export const NumberViz = memo(function NumberViz({ view }: { view: NumberView }) {
  return (
    <div className="numviz">
      <div className="num-main">
        {view.strip && <Digits strip={view.strip} />}
        <Working calculation={view.calculation} condition={view.condition} />
        <Trails trails={view.trails} />
        {view.tally && (
          <figure className="num-tally">
            <figcaption><code>{view.tally.name}</code></figcaption>
            <ol>{view.tally.entries.map((e) => <li key={e.key} className={e.fresh ? 'is-fresh' : undefined}><b>{e.count}</b><span>{e.key}</span></li>)}</ol>
          </figure>
        )}
      </div>
      <Log log={view.log} />
    </div>
  );
});
