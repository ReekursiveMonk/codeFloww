import type { SortView } from '../../core/sorting';

function positions(list: number[]): string {
  if (!list.length) return '';
  const contiguous = list.every((p, i) => i === 0 || p === list[i - 1] + 1);
  if (list.length === 1) return `position ${list[0]}`;
  if (contiguous) return `positions ${list[0]} to ${list[list.length - 1]}`;
  return `positions ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function count(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function sentence(parts: string[]) {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

const COUNTS = {
  swaps: (v: SortView) => count(v.swaps, 'swap', 'swaps'),
  shifts: (v: SortView) => count(v.shifts, 'shift', 'shifts'),
  writes: (v: SortView) => count(v.writes, 'write', 'writes'),
};

/** What a sort or search is doing to the list right now, in words. Every fact comes from `view`. */
export function SortViz({ view }: { view: SortView }) {
  const { comparing, justCompared, swapped, shifted, written, taken, selected, holding, range, search } = view;
  const moves = view.counts.includes('shifts') || view.counts.includes('writes');

  return (
    <div className="sortviz" aria-live="polite">
      {search && (
        search.found ? (
          <p className="sort-now sort-found">Found <code>{search.found.value}</code> at position {search.found.position}.</p>
        ) : search.ended ? (
          <p className="sort-now sort-missing">
            The search ended without finding {search.target ? <code>{search.target.value}</code> : 'the target'}.
          </p>
        ) : search.target ? (
          <p className="sort-target">Looking for <code>{search.target.value}</code> (<code>{search.target.name}</code>).</p>
        ) : null
      )}
      {comparing && (
        comparing.positions.length === 2 ? (
          <p className="sort-now sort-comparing">
            Comparing position {comparing.positions[0]} (<code>{comparing.values[0]}</code>) with position{' '}
            {comparing.positions[1]} (<code>{comparing.values[1]}</code>). The condition <code>{comparing.code}</code> runs next.
          </p>
        ) : (
          <p className="sort-now sort-comparing">
            Checking position {comparing.positions[0]} (<code>{comparing.values[0]}</code>). The condition{' '}
            <code>{comparing.code}</code> runs next.
          </p>
        )
      )}
      {swapped && (
        <p className="sort-now sort-swapped">
          Swapped. Position {swapped.positions[0]} now holds <code>{swapped.values[0]}</code> and position{' '}
          {swapped.positions[1]} holds <code>{swapped.values[1]}</code>.
        </p>
      )}
      {shifted && (
        <p className="sort-now sort-swapped">
          Shifted <code>{shifted.value}</code> from position {shifted.from} to position {shifted.to}.
        </p>
      )}
      {written && (
        <p className="sort-now sort-swapped">
          {written.positions.map((p, k) => (
            <span key={p}>
              {k > 0 && ' '}Position {p} changed from <code>{written.before[k]}</code> to <code>{written.after[k]}</code>.
            </span>
          ))}
        </p>
      )}
      {taken && (
        <p className="sort-now">
          Copied <code>{taken.value}</code> from position {taken.position} into <code>{taken.into}</code>.
        </p>
      )}
      {justCompared && (
        justCompared.positions.length === 2 ? (
          <p className="sort-now">
            Compared <code>{justCompared.values[0]}</code> and <code>{justCompared.values[1]}</code>:{' '}
            <code>{justCompared.code}</code> was{' '}
            <span className={`flow-result ${justCompared.result ? 'is-true' : 'is-false'}`}>{justCompared.result ? view.bools[0] : view.bools[1]}</span>
            {view.afterFalse ? `, ${view.afterFalse}` : ''}.
          </p>
        ) : (
          <p className="sort-now">
            Checked <code>{justCompared.values[0]}</code>: <code>{justCompared.code}</code> was{' '}
            <span className={`flow-result ${justCompared.result ? 'is-true' : 'is-false'}`}>{justCompared.result ? view.bools[0] : view.bools[1]}</span>.
          </p>
        )
      )}
      {selected && (
        <p className="sort-held">
          <code>{selected.name}</code> {selected.moved ? 'moved to' : 'points at'} position {selected.position}{' '}
          (<code>{selected.value}</code>), {selected.label}.
        </p>
      )}
      {holding && (
        <p className="sort-held"><code>{holding.name}</code> holds <code>{holding.value}</code>, {holding.label}.</p>
      )}
      {range && !search?.found && (
        range.low > range.high ? (
          <p className="sort-target">No positions are left to look at: <code>low</code> is past <code>high</code>.</p>
        ) : (
          <p className="sort-target">
            {search ? 'Still searching' : 'This call sorts'} positions {range.low} to {range.high}.
          </p>
        )
      )}
      <p className="sort-count">
        {sentence([count(view.comparisons, 'comparison', 'comparisons'), ...view.counts.map((c) => COUNTS[c](view))])} so far.
      </p>
      <ul className="sort-legend" aria-label="Colours in this list">
        <li className="key-compared">{search ? 'Being checked' : 'Being compared'}</li>
        {view.counts.includes('swaps') && <li className="key-swapped">Just swapped</li>}
        {moves && <li className="key-swapped">Just changed</li>}
        {view.usesSelect && <li className="key-selected">Selected</li>}
        {view.usesTakes && <li className="key-selected">Copied out</li>}
        {search ? <li className="key-selected">Found</li> : <li className="key-sorted">Sorted</li>}
      </ul>
      {search ? (
        search.note && <p className="muted sort-note">{search.note}</p>
      ) : view.sortedNote ? (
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
