import { memo, useLayoutEffect, useRef, type CSSProperties } from 'react';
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

export const ArrayViz = memo(function ArrayViz({ view, style, stepKey, sort }: Props) {
  const list = useRef<HTMLOListElement>(null);
  // Cells that received a value from another cell at this step glide in from
  // where it came from. The distance is measured, so any cell width works.
  useLayoutEffect(() => {
    const cells = list.current?.children;
    if (!cells) return;
    for (const li of Array.from(cells) as HTMLElement[]) {
      const from = li.dataset.from;
      const body = li.firstElementChild as HTMLElement | null;
      if (from === undefined || !body) continue;
      const source = cells[Number(from)] as HTMLElement | undefined;
      if (!source) continue;
      body.style.setProperty('--glide-dx', `${source.offsetLeft - li.offsetLeft}px`);
      body.style.setProperty('--glide-dy', `${source.offsetTop - li.offsetTop}px`); // a long list wraps onto rows
    }
  }, [stepKey]);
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
        <ol className="array-cells" ref={list}>
          {view.cells.map((cell, i) => {
            const swapFrom = view.swapped?.includes(i)
              ? (view.swapped[0] === i ? view.swapped[1] : view.swapped[0]) - i
              : 0;
            // An insertion-sort shift: this cell's value was copied from a neighbour.
            const shiftFrom = !swapFrom && sort?.shifted?.to === i ? sort.shifted.from - i : 0;
            const from = swapFrom || shiftFrom;
            const referenced = view.referenced.includes(i);
            const outside = view.range !== null && (i < view.range[0] || i > view.range[1]);
            const markers = view.pointers.filter((p) => p.index === i);
            const compared = sort?.comparing?.positions.includes(i) ?? false;
            const swapped = sort?.swapped?.positions.includes(i) ?? false;
            const moved = sort?.shifted?.to === i || (sort?.written?.positions.includes(i) ?? false);
            const selected = sort?.selected?.position === i || sort?.taken?.position === i;
            const sorted = sort?.sorted.includes(i) ?? false;
            const found = sort?.search?.found?.position === i;
            const checked = !found && (sort?.search?.checked.includes(i) ?? false);
            const classes = ['cell', referenced && 'is-referenced', view.changed.includes(i) && 'is-changed',
              outside && 'is-outside', compared && 'is-compared', swapped && 'is-swapped', moved && 'is-moved',
              selected && 'is-selected', sorted && 'is-sorted', found && 'is-found', checked && 'is-checked']
              .filter(Boolean).join(' ');
            return (
              <li key={i} className={classes} title={cell} data-from={from ? i + from : undefined}>
                <div
                  key={from ? `move-${stepKey}` : 'still'}
                  className={`cell-body${swapFrom ? ' is-swapping' : shiftFrom ? ' is-gliding' : ''}`}
                  style={{ '--swap-from': from } as CSSProperties}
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
                  {found && <span className="cell-found" aria-hidden="true">found</span>}
                </span>
                <span className="sr-only">
                  {referenced ? ', used by the next line' : ''}{outside ? ', outside the search range' : ''}
                  {compared ? ', being compared' : ''}{swapped ? ', just swapped' : ''}{moved ? ', just changed' : ''}
                  {selected ? ', selected' : ''}{sorted ? ', sorted' : ''}{found ? ', found' : ''}{checked ? ', already checked' : ''}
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
});
