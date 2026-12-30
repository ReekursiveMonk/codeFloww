import sumList from './traces/sum-list.json';
import findLargest from './traces/find-largest.json';
import countdown from './traces/countdown.json';
import fibonacciLoop from './traces/fibonacci-loop.json';
import linearSearch from './traces/linear-search.json';
import binarySearch from './traces/binary-search.json';
import bubbleSort from './traces/bubble-sort.json';
import selectionSort from './traces/selection-sort.json';
import insertionSort from './traces/insertion-sort.json';
import mergeSort from './traces/merge-sort.json';
import factorial from './traces/factorial.json';
import fibonacci from './traces/fibonacci.json';
import sharedList from './traces/shared-list.json';
import offByOne from './traces/off-by-one.json';
import type { Trace } from '../../../shared/trace';
import { assertTrace } from '../core/validate';

const recorded: Record<string, unknown> = {
  'sum-list': sumList,
  'find-largest': findLargest,
  'countdown': countdown,
  'fibonacci-loop': fibonacciLoop,
  'linear-search': linearSearch,
  'binary-search': binarySearch,
  'bubble-sort': bubbleSort,
  'selection-sort': selectionSort,
  'insertion-sort': insertionSort,
  'merge-sort': mergeSort,
  'factorial': factorial,
  'fibonacci': fibonacci,
  'shared-list': sharedList,
  'off-by-one': offByOne,
};

/**
 * Real runs saved by tools/trace-recorder. Phase 2 adds a second source with the
 * same Trace shape: the execution service.
 */
export function recordedTrace(id: string): Trace {
  return assertTrace(recorded[id]);
}
