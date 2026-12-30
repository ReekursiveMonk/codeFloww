import type { ArrayView } from './arrays';
import type { SortView } from './sorting';

const OPERATOR = /(<=|>=|===|!==|==|!=|<|>)/;

export type BarState = 'found' | 'swapped' | 'written' | 'selected' | 'compared' | 'sorted' | 'checked' | 'idle';

/** What one bar is doing at this step, most important fact first. */
export function barState(sort: SortView | null, i: number): BarState {
  if (!sort) return 'idle';
  if (sort.search?.found?.position === i) return 'found';
  if (sort.swapped?.positions.includes(i)) return 'swapped';
  if (sort.shifted?.to === i || sort.written?.positions.includes(i)) return 'written';
  if (sort.selected?.position === i) return 'selected';
  if (sort.comparing?.positions.includes(i)) return 'compared';
  if (sort.sorted.includes(i)) return 'sorted';
  if (sort.search?.checked.includes(i)) return 'checked';
  return 'idle';
}

/** Index variables under each bar, with the selected minimum marked. */
export function barMarks(view: ArrayView, sort: SortView | null): { name: string; index: number; min: boolean }[] {
  const marks = view.pointers.map((p) => ({ name: p.name, index: p.index, min: sort?.selected?.name === p.name }));
  if (sort?.selected && !marks.some((m) => m.min)) {
    marks.push({ name: sort.selected.name, index: sort.selected.position, min: true });
  }
  return marks.filter((m) => m.index >= 0 && m.index < view.cells.length);
}

/** "5 < 10 ?": the condition about to run, with the values it reads at this step. */
function question(sort: SortView): string | null {
  const c = sort.comparing;
  if (!c) return null;
  const op = OPERATOR.exec(c.code)?.[1];
  if (c.positions.length === 2 && op) return `${c.values[0]} ${op} ${c.values[1]} ?`;
  // One list position against the search target, as `numbers[mid] < target`.
  const target = sort.search?.target;
  if (c.positions.length === 1 && op && target && new RegExp(`\\b${target.name}\\b`).test(c.code)) {
    const listFirst = c.code.indexOf('[') < c.code.search(new RegExp(`\\b${target.name}\\b`));
    return listFirst ? `${c.values[0]} ${op} ${target.value} ?` : `${target.value} ${op} ${c.values[0]} ?`;
  }
  return null;
}

/** The line under the bars: plain text, with the part to stress marked. */
export function barCaption(sort: SortView | null): { text: string; strong: string; rest: string } | null {
  if (!sort) return null;
  const ask = question(sort);
  if (ask) return { text: '', strong: ask, rest: '' };
  if (sort.swapped) return { text: 'Swapped ', strong: `${sort.swapped.values[1]} and ${sort.swapped.values[0]}`, rest: '' };
  const just = sort.justCompared;
  const op = just ? OPERATOR.exec(just.code)?.[1] : undefined;
  if (just && just.values.length === 2 && op) {
    return { text: `${just.values[0]} ${op} ${just.values[1]} was `, strong: just.result ? sort.bools[0] : sort.bools[1], rest: '' };
  }
  if (sort.search?.found) return { text: 'Found ', strong: sort.search.found.value, rest: ` at position ${sort.search.found.position}` };
  if (sort.search?.target) return { text: 'Looking for ', strong: sort.search.target.value, rest: '' };
  return null;
}
