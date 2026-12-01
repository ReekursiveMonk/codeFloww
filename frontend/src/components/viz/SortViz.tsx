import type { SortView } from '../../core/sorting';

function positions(list: number[]): string {
  if (!list.length) return '';
  const contiguous = list.every((p, i) => i === 0 || p === list[i - 1] + 1);
  if (list.length === 1) return `position ${list[0]}`;
  if (contiguous) return `positions ${list[0]} to ${list[list.length - 1]}`;
  return `positions ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}


/** What a sort is doing to the list right now, in words. Every fact comes from `view`. */
export function SortViz({ view }: { view: SortView }) {
  const { comparing, justCompared, swapped } = view;

  return (
    <div className="sortviz" aria-live="polite">
      {comparing && (
        <p className="sort-now sort-comparing">
          Comparing position {comparing.positions[0]} (<code>{comparing.values[0]}</code>) with position{' '}
          {comparing.positions[1]} (<code>{comparing.values[1]}</code>). The condition <code>{comparing.code}</code> runs next.
        </p>
      )}
      {swapped && (
        <p className="sort-now sort-swapped">
          Swapped. Position {swapped.positions[0]} now holds <code>{swapped.values[0]}</code> and position{' '}
          {swapped.positions[1]} holds <code>{swapped.values[1]}</code>.
        </p>
      )}
      {justCompared && (
        <p className="sort-now">
          Compared <code>{justCompared.values[0]}</code> and <code>{justCompared.values[1]}</code>:{' '}
          <code>{justCompared.code}</code> was{' '}
          <span className={`flow-result ${justCompared.result ? 'is-true' : 'is-false'}`}>{justCompared.result ? 'True' : 'False'}</span>
          {justCompared.result ? '' : ', so they stay where they are'}.
        </p>
      )}
      <p className="sort-count">
        {view.comparisons === 1 ? '1 comparison' : `${view.comparisons} comparisons`} and {view.swaps === 1 ? '1 swap' : `${view.swaps} swaps`} so far.
      </p>
      <ul className="sort-legend" aria-label="Colours in this list">
        <li className="key-compared">Being compared</li>
        <li className="key-swapped">Just swapped</li>
        <li className="key-sorted">Sorted</li>
      </ul>
      {view.sortedNote ? (
        <p className="muted sort-note">{view.sortedNote}</p>
      ) : (
        <p className="muted sort-note">
          {view.sorted.length
            ? `Sorted: ${positions(view.sorted)}. `
            : 'No position is sorted yet. '}
          A position is marked sorted once the recording shows the program never compares or moves it again.
        </p>
      )}
    </div>
  );
}
