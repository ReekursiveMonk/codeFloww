/**
 * Input presets for the workspace's Input panel.
 *
 * An input is never fed to the visualization directly: it is written into the
 * program's own source (the list literal the program starts from), and the
 * program is then run for real. What is drawn is always the recording of that run.
 */

export type InputKind = 'sort' | 'sorted-list' | 'list';

export interface ListLiteral {
  name: string;
  values: number[];
  /** Offsets of the text between the brackets, so only the values are replaced. */
  start: number;
  end: number;
}

const PATTERNS: Record<string, RegExp[]> = {
  python: [/^[ \t]*([A-Za-z_]\w*)\s*=\s*\[([-\d,\s]*)\]/m],
  javascript: [/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\[([-\d,\s]*)\]/],
  java: [/\bint\s*\[\]\s*([A-Za-z_]\w*)\s*=\s*(?:new\s+int\s*\[\s*\]\s*)?\{([-\d,\s]*)\}/],
  // Only `name[] = {...}`: with a written size, another length would not fit it.
  c: [/\bint\s+([A-Za-z_]\w*)\s*\[\s*\]\s*=\s*\{([-\d,\s]*)\}/],
  cpp: [/\b(?:std::)?vector\s*<\s*int\s*>\s*([A-Za-z_]\w*)\s*=\s*\{([-\d,\s]*)\}/, /\bint\s+([A-Za-z_]\w*)\s*\[\s*\]\s*=\s*\{([-\d,\s]*)\}/],
};

/** The first list of whole numbers the program starts from, if it has one. */
export function findListLiteral(code: string, language: string): ListLiteral | null {
  for (const pattern of PATTERNS[language] ?? []) {
    const m = pattern.exec(code);
    if (!m || m.index === undefined) continue;
    const values = m[2].split(',').map((s) => s.trim()).filter(Boolean).map(Number);
    if (values.length < 2 || values.some((v) => !Number.isInteger(v))) continue;
    const inner = m[0].lastIndexOf(m[2]);
    const start = m.index + inner;
    return { name: m[1], values, start, end: start + m[2].length };
  }
  return null;
}

export function withList(code: string, literal: ListLiteral, values: number[]): string {
  return code.slice(0, literal.start) + values.join(', ') + code.slice(literal.end);
}

export const LIMITS = { min: 2, max: 12, low: -99, high: 999 };

/** Reads typed input like "10, 5, 20" or "[10 5 20]". Returns the values, or why not. */
export function parseList(text: string, kind: InputKind): { values: number[] } | { error: string } {
  const parts = text.replace(/[[\]{}()]/g, ' ').split(/[\s,;]+/).filter(Boolean);
  if (parts.length < LIMITS.min) return { error: `Enter at least ${LIMITS.min} whole numbers, separated by commas.` };
  if (parts.length > LIMITS.max) return { error: `Use at most ${LIMITS.max} numbers, so every step stays readable.` };
  const values: number[] = [];
  for (const p of parts) {
    if (!/^-?\d+$/.test(p)) return { error: `“${p}” is not a whole number.` };
    const n = Number(p);
    if (n < LIMITS.low || n > LIMITS.high) return { error: `Keep numbers between ${LIMITS.low} and ${LIMITS.high}.` };
    values.push(n);
  }
  if (kind === 'sorted-list' && values.some((v, i) => i > 0 && v < values[i - 1])) {
    return { error: 'This search only works on a list in ascending order. Sort the numbers first.' };
  }
  return { values };
}

export const SORT_PRESETS = ['Random', 'Small', 'Reverse sorted', 'Already sorted', 'Nearly sorted', 'All equal'] as const;
export type SortPreset = (typeof SORT_PRESETS)[number];

/** A preset list of `size` values. `random` is injectable so tests are repeatable. */
export function presetValues(preset: SortPreset, size: number, random: () => number = Math.random): number[] {
  const n = Math.max(LIMITS.min + 1, Math.min(size, 10));
  const pick = () => 1 + Math.floor(random() * 30);
  switch (preset) {
    case 'Random': return Array.from({ length: n }, pick);
    case 'Small': return [3, 1, 2];
    case 'Reverse sorted': return Array.from({ length: n }, (_, i) => (n - i) * 3);
    case 'Already sorted': return Array.from({ length: n }, (_, i) => (i + 1) * 3);
    case 'Nearly sorted': {
      const list = Array.from({ length: n }, (_, i) => (i + 1) * 3);
      const k = Math.min(n - 2, 1 + Math.floor(random() * (n - 2)));
      [list[k], list[k + 1]] = [list[k + 1], list[k]];
      return list;
    }
    case 'All equal': return Array.from({ length: n }, () => 7);
  }
}

const SORTED_SEARCHES = new Set(['binary-search', 'jump-search', 'interpolation-search', 'exponential-search', 'two-pointers']);
const LIST_ALGORITHMS = new Set(['linear-search', 'sum-list', 'find-largest', 'kadane', 'sliding-window', 'two-sum-hash']);

/** Which input this algorithm or example takes, or null when presets would not make sense. */
export function inputKind(id: string | null, category: string | null, sorting: boolean): InputKind | null {
  if (sorting || category === 'Sorting') return 'sort';
  if (id && SORTED_SEARCHES.has(id)) return 'sorted-list';
  if (id && LIST_ALGORITHMS.has(id)) return 'list';
  return null;
}
