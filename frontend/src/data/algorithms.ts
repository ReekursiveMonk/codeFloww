import type { LanguageId } from './languages';

/**
 * The algorithm catalog, built from catalog/algorithms by
 * scripts/build_catalog.py. It is loaded only when the explorer or an
 * algorithm opens (a separate chunk), so the landing page never pays for it.
 */

export interface Complexity { time: { best: string; average: string; worst: string }; space: string }

export interface AlgorithmSummary {
  id: string;
  name: string;
  category: string;
  topics: string[];
  dataStructures: string[];
  aliases: string[];
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  description: string;
  complexity: Complexity;
  related: string[];
  sample?: string | null;
}

export interface Implementation { code: string; expectedOutput: string; views: string[] }

export interface Algorithm extends AlgorithmSummary {
  capabilities: string[];
  implementations: Partial<Record<LanguageId, Implementation>>;
}

let loaded: Promise<Algorithm[]> | null = null;

export function loadAlgorithms(): Promise<Algorithm[]> {
  loaded ??= import('./algorithms.json').then((m) => (m.default as unknown) as Algorithm[]);
  return loaded;
}

export const CATEGORY_ORDER = ['Sorting', 'Searching', 'Graphs', 'Trees', 'Recursion & Backtracking',
  'Dynamic Programming', 'Greedy & Other Techniques'];

/** What a dedicated view is called, for badges. */
export const VIEW_NAMES: Record<string, string> = {
  sorting: 'Sorting and searching', fibonacci: 'Fibonacci', hanoi: 'Tower of Hanoi', graph: 'Graph',
  'binary-tree': 'Binary tree', 'linked-list': 'Linked list', table: 'Table',
  pattern: 'Pattern', numbers: 'Numbers', maths: 'Factors and divisibility',
};
