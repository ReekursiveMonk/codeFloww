import { memo, type CSSProperties } from 'react';
import type { ArrayView } from '../../core/arrays';
import { barCaption, barMarks, barState } from '../../core/bars';
import type { SortView } from '../../core/sorting';

/**
 * A list of numbers as bars: the main picture for sorting and searching.
 * Every mark comes from the recording at this step: which positions the next
 * condition compares, what was just swapped or written, which index variables
 * point where, the selected minimum, the positions already final, and the
 * part of the list a search or a recursive call is working on.
 */
export const SortBars = memo(function SortBars({ view, sort, stepKey }: { view: ArrayView; sort: SortView | null; stepKey: number }) {
  const values = view.numeric ?? [];
  const low = Math.min(0, ...values);
  const high = Math.max(1, ...values);
  const span = high - low || 1;
  const zero = ((high - 0) / span) * 100; // where 0 sits, from the top, in percent
  const caption = barCaption(sort);
  const marks = barMarks(view, sort);
  const n = Math.max(1, view.cells.length);
  const level = (mark: (typeof marks)[number]) => marks.filter((m) => m.index === mark.index).indexOf(mark);
  // The middle of column i, counting the gaps between columns.
  const centre = (i: number) => `calc(${((i + 0.5) / n) * 100}% + ${(i - ((n - 1) * (i + 0.5)) / n).toFixed(3)} * var(--bar-gap))`;

  const levels = Math.max(1, ...marks.map((m) => level(m) + 1));
  const density = n > 40 ? ' is-packed' : n > 18 ? ' is-dense' : '';

  return (
    <figure className={`bars${density}`} style={{ '--n': n, '--levels': levels } as CSSProperties} aria-label={`List ${view.names.join(' and ')}: ${view.cells.join(', ')}`}>
      <figcaption className="bars-name">{view.names.map((n) => <code key={n}>{n}</code>)}</figcaption>
      <ol className="bars-row" style={{ gridTemplateColumns: `repeat(${Math.max(1, view.cells.length)}, minmax(0, 1fr))` }}>
        {view.cells.map((cell, i) => {
          const value = values[i] ?? 0;
          const height = (Math.abs(value) / span) * 100;
          const compared = sort?.comparing?.positions.includes(i) ?? false;
          const state = barState(sort, i);
          const moved = state === 'swapped' || state === 'written';
          const outside = view.range !== null && (i < view.range[0] || i > view.range[1]);
          // Where this value stood a step ago, in places to the right: it slides from there.
          const from = sort?.swapped?.positions.includes(i) ? sort.swapped.positions.find((p) => p !== i)! - i
            : sort?.shifted?.to === i ? sort.shifted.from - i : 0;
          return (
            <li key={i} className={`bar is-${state}${compared ? ' is-in-comparison' : ''}${outside ? ' is-outside' : ''}`}>
              <div key={moved ? `${i}@${stepKey}` : i} className={`bar-slot${from ? ' is-travelling' : ''}`} style={{ '--from': from } as CSSProperties}>
                <div className="bar-track">
                  <div
                    className="bar-fill"
                    style={value >= 0
                      ? { top: `${zero - height}%`, height: `${Math.max(height, 1.5)}%` }
                      : { top: `${zero}%`, height: `${Math.max(height, 1.5)}%` }}
                  >
                    <span className="bar-value">{cell}</span>
                  </div>
                </div>
              </div>
              <span className="bar-index">{i}</span>
              <span className="sr-only">{state !== 'idle' ? `, ${state}` : ''}{outside ? ', outside the current range' : ''}</span>
            </li>
          );
        })}
      </ol>
      {/* One layer for all index variables, so each slides to its new place. */}
      <div className="bars-marks">
        {marks.map((m) => (
          <span key={m.name} className={`bar-mark${m.min ? ' is-min' : ''}`} style={{ left: centre(m.index), top: `${level(m) * 24}px` }}>{m.name}</span>
        ))}
      </div>
      <p className="bars-caption" aria-live="polite">
        {caption ? <>{caption.text}<strong>{caption.strong}</strong>{caption.rest}</> : '\u00a0'}
      </p>
    </figure>
  );
});
