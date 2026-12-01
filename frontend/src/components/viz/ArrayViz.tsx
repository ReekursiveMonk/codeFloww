import type { CSSProperties } from 'react';
import type { ArrayView } from '../../core/arrays';
import type { SortView } from '../../core/sorting';
import { SortViz } from './SortViz';

interface Props {
  view: ArrayView;
  style: 'bars' | 'boxes';
  /** Changes every step, so a swap animation can replay. */
  stepKey: number;
  /** Comparisons, swaps and sorted positions, when this list is being sorted. */
  sort?: SortView | null;
}

export function ArrayViz({ view, style, stepKey, sort }: Props) {
  const bars = style === 'bars' && view.numeric !== null && view.numeric.every((n) => n >= 0);
  const max = bars ? Math.max(1, ...view.numeric!) : 1;
  const label = `${view.type === 'tuple' ? 'Tuple' : 'List'} ${view.names.join(' and ')}`;

  return (
    <figure className="array">
      <figcaption>
        {view.names.map((n) => <code key={n}>{n}</code>)}
        {view.names.length > 1 && <span className="array-note">{view.names.length} names for the same list</span>}
      </figcaption>
      <div className="array-scroll" tabIndex={0} role="group" aria-label={label}>
        {view.cells.length === 0 && <p className="muted">This {view.type === 'tuple' ? 'tuple' : 'list'} is empty.</p>}
        <ol className="array-cells">
          {view.cells.map((cell, i) => {
            const swapFrom = view.swapped?.includes(i)
              ? (view.swapped[0] === i ? view.swapped[1] : view.swapped[0]) - i
              : 0;
            const referenced = view.referenced.includes(i);
            const outside = view.range !== null && (i < view.range[0] || i > view.range[1]);
            const markers = view.pointers.filter((p) => p.index === i);
            const compared = sort?.comparing?.positions.includes(i) ?? false;
            const swapped = sort?.swapped?.positions.includes(i) ?? false;
            const sorted = sort?.sorted.includes(i) ?? false;
            const classes = ['cell', referenced && 'is-referenced', view.changed.includes(i) && 'is-changed',
              outside && 'is-outside', compared && 'is-compared', swapped && 'is-swapped', sorted && 'is-sorted']
              .filter(Boolean).join(' ');
            return (
              <li key={i} className={classes} title={cell}>
                <div
                  key={swapFrom ? `swap-${stepKey}` : 'still'}
                  className={`cell-body${swapFrom ? ' is-swapping' : ''}`}
                  style={{ '--swap-from': swapFrom } as CSSProperties}
                >
                  {bars && (
                    <div className="cell-bar-track">
                      <div className="cell-bar" style={{ height: `${Math.max(4, (view.numeric![i] / max) * 100)}%` }} />
                    </div>
                  )}
                  <span className="cell-value">{cell}</span>
                </div>
                <span className="cell-index">{i}</span>
                <span className="cell-markers">
                  {markers.map((m) => <span key={m.name} className="marker">{m.name}</span>)}
                  {sorted && <span className="cell-sorted" aria-hidden="true">sorted</span>}
                </span>
                <span className="sr-only">
                  {referenced ? ', used by the next line' : ''}{outside ? ', outside the search range' : ''}
                  {compared ? ', being compared' : ''}{swapped ? ', just swapped' : ''}{sorted ? ', sorted' : ''}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      {view.previousLength !== null && view.previousLength !== view.cells.length && (
        <p className="array-size">
          {view.cells.length > view.previousLength ? 'Grew' : 'Shrank'} from {view.previousLength} to{' '}
          {view.cells.length} {view.cells.length === 1 ? 'item' : 'items'}.
        </p>
      )}
      {sort && <SortViz view={sort} />}
      {view.truncated && <p className="muted">Only the first 100 items are shown.</p>}
      {view.outOfRange.map((o) => (
        <p key={o.expression} className="array-warning">
          <code>{o.expression}</code> asks for position {o.index}, which does not exist. This list has positions 0 to {view.cells.length - 1}.
        </p>
      ))}
    </figure>
  );
}
