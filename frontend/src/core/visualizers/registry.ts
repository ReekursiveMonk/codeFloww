import type { Trace } from '../../../../shared/trace';
import type { ViewHints } from '../arrays';
import { sortView, type SortView } from '../sorting';
import { behaviourHints, detectSorting } from './behaviour';
import { fibonacciVisualizer } from './fibonacci';
import { graphVisualizer } from './graph';
import { hanoiVisualizer } from './hanoi';
import { binaryTreeVisualizer, linkedListVisualizer } from './linked';
import { mathVisualizer } from './maths';
import { numberVisualizer } from './numbers';
import { patternVisualizer } from './pattern';
import { tableVisualizer } from './table';
import type { Detected, DetectContext, Visualizer } from './types';

/**
 * Sorting and searching, as a plug-in. A bundled example switches it on with
 * its hints, as it always has; any other recording earns it by behaviour
 * (core/visualizers/behaviour.ts): a list really sorted in place, or a real
 * binary search. The view itself is unchanged (core/sorting.ts).
 */
export const sortingVisualizer: Visualizer<ViewHints, (objectId: number) => SortView | null> = {
  id: 'sorting',
  name: 'Sorting and searching',
  detect: (trace, { hints }) => (hints && (hints.sorting || hints.search) ? hints : behaviourHints(trace)),
  view: (trace, index, hints) => (objectId) => sortView(trace, index, objectId, hints),
};

/** Lists the sorting and Fibonacci views already draw are not drawn again as a table. */
function drawnElsewhere(trace: Trace): Set<number> {
  const out = new Set<number>();
  const sorted = detectSorting(trace);
  if (sorted) out.add(sorted.objectId);
  const fib = fibonacciVisualizer.detect(trace, {}) as { mode?: string; objectId?: number } | null;
  if (fib?.mode === 'list' && fib.objectId !== undefined) out.add(fib.objectId);
  return out;
}

/** Every dedicated view, in the order they are tried. Add new algorithms here. */
export const VISUALIZERS: Visualizer<unknown, unknown>[] = [
  sortingVisualizer as Visualizer<unknown, unknown>,
  fibonacciVisualizer as Visualizer<unknown, unknown>,
  hanoiVisualizer as Visualizer<unknown, unknown>,
  graphVisualizer as Visualizer<unknown, unknown>,
  binaryTreeVisualizer as Visualizer<unknown, unknown>,
  linkedListVisualizer as Visualizer<unknown, unknown>,
  tableVisualizer(drawnElsewhere) as Visualizer<unknown, unknown>,
];

/**
 * General views: patterns of output, divisibility and factors, numbers being
 * worked on. Each draws a kind of program, not one algorithm, so they are only
 * asked when no dedicated view recognised the recording, and only the first
 * that fits is used. A table being filled is the one exception: a pattern
 * printed from it (Pascal's triangle kept in an array), or a number taken
 * apart into it (how often each digit occurs), is shown beside it.
 */
export const GENERAL_VIEWS: Visualizer<unknown, unknown>[] = [
  patternVisualizer as Visualizer<unknown, unknown>,
  mathVisualizer as Visualizer<unknown, unknown>,
  numberVisualizer as Visualizer<unknown, unknown>,
];

/**
 * Which detected view is the main picture, most specific first. Sorting is
 * drawn inside the lists panel, so it is not in this list.
 */
export const PRIMARY_ORDER = ['hanoi', 'graph', 'binary-tree', 'linked-list', 'fibonacci', 'table', 'pattern', 'maths', 'numbers'];

/** The dedicated views this recording supports, each ready to give its view at any step. */
export function detectVisualizers(trace: Trace, context: DetectContext = {}): Detected[] {
  const found: Detected[] = [];
  const add = (visualizer: Visualizer<unknown, unknown>): boolean => {
    const evidence = visualizer.detect(trace, context);
    if (evidence === null) return false;
    found.push({ id: visualizer.id, name: visualizer.name, viewAt: (index) => visualizer.view(trace, index, evidence) });
    return true;
  };
  VISUALIZERS.forEach(add);
  if (!found.length) GENERAL_VIEWS.some(add);
  else if (found.every((d) => d.id === 'table') && !add(patternVisualizer as Visualizer<unknown, unknown>)
    && numberVisualizer.detect(trace, context)?.tally) add(numberVisualizer as Visualizer<unknown, unknown>);
  return found;
}
