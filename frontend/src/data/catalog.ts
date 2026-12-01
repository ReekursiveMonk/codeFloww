import type { ViewHints } from '../core/arrays';

export interface Sample {
  id: string;
  title: string;
  concept: 'Loops' | 'Searching' | 'Sorting' | 'Recursion' | 'Memory' | 'Errors';
  summary: string;
  /** How lists are drawn: bars make order visible, boxes make positions visible. */
  arrayStyle: 'bars' | 'boxes';
  hints?: ViewHints;
}

export const SAMPLES: Sample[] = [
  { id: 'sum-list', title: 'Add up a list', concept: 'Loops', arrayStyle: 'boxes', summary: 'Watch a running total grow, one item per pass.' },
  { id: 'find-largest', title: 'Find the largest value', concept: 'Loops', arrayStyle: 'boxes', summary: 'See when an if statement lets a line run.' },
  { id: 'countdown', title: 'Countdown', concept: 'Loops', arrayStyle: 'boxes', summary: 'Follow a while loop until its condition fails.' },
  { id: 'linear-search', title: 'Linear search', concept: 'Searching', arrayStyle: 'boxes', summary: 'Check one position at a time.' },
  { id: 'binary-search', title: 'Binary search', concept: 'Searching', arrayStyle: 'boxes', summary: 'Halve the search area with every check.', hints: { pointers: ['low', 'mid', 'high'], range: ['low', 'high'] } },
  { id: 'bubble-sort', title: 'Bubble sort', concept: 'Sorting', arrayStyle: 'bars', summary: 'Neighbours swap until large values reach the end.', hints: { sorting: true } },
  { id: 'selection-sort', title: 'Selection sort', concept: 'Sorting', arrayStyle: 'bars', summary: 'Pick the smallest remaining value and place it.', hints: { pointers: ['start', 'smallest'] } },
  { id: 'factorial', title: 'Factorial', concept: 'Recursion', arrayStyle: 'boxes', summary: 'Calls stack up, then answers come back down.' },
  { id: 'fibonacci', title: 'Fibonacci', concept: 'Recursion', arrayStyle: 'boxes', summary: 'One call branches into two.' },
  { id: 'shared-list', title: 'Two names, one list', concept: 'Memory', arrayStyle: 'boxes', summary: 'Why changing one name can change another.' },
  { id: 'off-by-one', title: 'An off-by-one bug', concept: 'Errors', arrayStyle: 'boxes', summary: 'See exactly when a loop goes one step too far.' },
];

export const DEFAULT_SAMPLE = SAMPLES[0];

export function findSample(id: string | undefined): Sample {
  return SAMPLES.find((s) => s.id === id) ?? DEFAULT_SAMPLE;
}
