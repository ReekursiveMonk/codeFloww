import { memo } from 'react';
import type { MathView } from '../../core/visualizers/maths';
import { Digits, Log, Trails, Working } from './NumberViz';

/** Divisibility, factors and common divisors, beside the calculation being done. */
export const MathViz = memo(function MathViz({ view }: { view: MathView }) {
  const { factoring, euclid, divisors, checks } = view;
  return (
    <div className="mathviz">
      {factoring && (
        <p className="math-factors" aria-label="Factors so far">
          <span>{factoring.start} =</span>
          {factoring.factors.map((f, i) => (
            <span key={i}>{i > 0 && <i aria-hidden="true">×</i>}<b className={f.fresh ? 'is-fresh' : undefined}>{f.value}</b></span>
          ))}
          {factoring.rest !== '1' && <span><i aria-hidden="true">×</i><b className="is-rest">{factoring.rest}</b><small>not split yet</small></span>}
        </p>
      )}
      {divisors && (
        <p className="math-divisors">Divisors of {divisors.of} found: {divisors.values.map((v) => <b key={v}>{v}</b>)}</p>
      )}
      <div className="math-cols">
        {euclid ? (
          <table className="math-table">
            <caption>{euclid.result ? <>No remainder left, so the greatest common divisor is <b>{euclid.result}</b></> : 'Each row divides the first number by the second'}</caption>
            <thead><tr><th scope="col">Number</th><th scope="col">Divided by</th><th scope="col">Remainder</th></tr></thead>
            <tbody>{euclid.rows.map((r, i) => <tr key={i} className={r.now ? 'is-now' : undefined}><td>{r.a}</td><td>{r.b}</td><td>{r.remainder}</td></tr>)}</tbody>
          </table>
        ) : checks.length > 0 && (
          <table className="math-table">
            <caption>{view.hiddenChecks > 0 ? `Last ${checks.length} checks, ${view.hiddenChecks} earlier` : 'Checks so far'}</caption>
            <thead><tr><th scope="col">Check</th><th scope="col">Remainder</th><th scope="col">Divides?</th></tr></thead>
            <tbody>
              {checks.map((c, i) => (
                <tr key={i} className={c.now ? 'is-now' : undefined}>
                  <td>{c.dividend} % {c.divisor}</td><td>{c.remainder}</td><td className={c.yes ? 'is-true' : 'is-false'}>{c.yes ? 'yes' : 'no'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="math-side">
          {view.strip && <Digits strip={view.strip} />}
          <Working calculation={view.calculation} condition={view.condition} />
          <Trails trails={view.trails} />
          {view.log.length > 0 && <Log log={view.log} />}
          {view.printed && <p className="math-printed">Last printed: <code>{view.printed}</code></p>}
        </div>
      </div>
    </div>
  );
});
