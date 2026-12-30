import { memo, type CSSProperties } from 'react';
import type { PatternView } from '../../core/visualizers/pattern';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the line that just ran did to the output, in one sentence. */
function Printed({ view }: { view: PatternView }) {
  const { printed, building } = view;
  if (!printed) {
    return building
      ? <>Nothing printed on this step. <code>{building.name}</code> {building.text ? <>holds <code className="pat-text">{building.text}</code></> : 'is still empty'}.</>
      : <>Nothing printed on this step.</>;
  }
  const where = <>Line {printed.line}</>;
  switch (printed.how) {
    case 'end-row': return <>{where} ended the row.</>;
    case 'row': return printed.rows > 1
      ? <>{where} printed {printed.rows} rows in one step.</>
      : <>{where} printed the whole row in one step: {plural(printed.characters, 'character')}.</>;
    case 'one': return <>{where} printed <code className="pat-text">{printed.text.trim() || 'a space'}</code>.</>;
    default: return <>{where} printed {plural(printed.characters, 'character')} in one step.</>;
  }
}

/**
 * The program's output as a grid, one cell per character it really printed.
 * Spaces the program printed are dotted, so a pyramid's indent can be told
 * from the empty part of the canvas.
 */
export const PatternViz = memo(function PatternViz({ view }: { view: PatternView }) {
  const size = view.cols > 48 ? 11 : view.cols > 28 ? 15 : view.cols > 16 ? 20 : 26;
  const row = view.next?.row ?? null;
  const text = Array.from({ length: view.rows }, (_, r) => view.cells.filter((c) => c.row === r).map((c) => c.text).join('')).filter(Boolean);
  return (
    <div className="patviz" style={{ '--pat-cell': `${size}px`, '--pat-cols': view.cols } as CSSProperties}>
      <div className="pat-grid" role="img" aria-label={text.length ? `Printed so far: ${text.join(', ')}` : 'Nothing printed yet'}>
        {Array.from({ length: view.rows }, (_, r) => (
          <span key={`r${r}`} className={`pat-row${r === row ? ' is-now' : ''}`} style={{ gridRow: r + 1, gridColumn: 1 }}>
            {r < view.rowsSoFar || r === row ? r + 1 : ''}
          </span>
        ))}
        {view.cells.map((c) => (
          <span key={`${c.row}:${c.col}`} className={`pat-cell is-${c.kind}${c.fresh ? ' is-fresh' : ''}`}
            style={{ gridRow: c.row + 1, gridColumn: `${c.col + 2} / span ${c.width}` }}>
            {c.kind === 'mark' ? c.text : ''}
          </span>
        ))}
        {view.next && view.next.row < view.rows && view.next.col < view.cols && (
          <span className="pat-cell is-next" style={{ gridRow: view.next.row + 1, gridColumn: view.next.col + 2 }} />
        )}
      </div>
      <p className="pat-note"><Printed view={view} /></p>
      <ul className="pat-facts" aria-label="Position and loops">
        {view.next
          ? <li>Row <b>{view.next.row + 1}</b>, column <b>{view.next.col + 1}</b> is next</li>
          : <li>All {view.rows} rows are printed</li>}
        {view.loops.map((l) => (
          <li key={l.line}>
            {l.name && l.value !== null ? <><code>{l.name} = {l.value}</code>, </> : <>Loop on line {l.line}, </>}
            {l.pass > 0 ? `pass ${l.pass}` : 'about to start'}
          </li>
        ))}
      </ul>
      {view.preface.trim() && <p className="pat-preface">Printed before the pattern: <code>{view.preface.trim()}</code></p>}
    </div>
  );
});
