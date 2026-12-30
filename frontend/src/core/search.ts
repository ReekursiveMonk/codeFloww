/**
 * Algorithm search over the catalog's own words. An exact mirror of
 * backend/app/catalog.py (tokens, score, rank); backend/tests/test_catalog.py
 * runs both over the same queries and requires the same ranking.
 */

export interface SearchableAlgorithm {
  id: string;
  name: string;
  aliases: string[];
  category: string;
  topics: string[];
  dataStructures: string[];
  description: string;
}

const STOP_WORDS = new Set(
  ('a an and algorithm algorithms are by can do does find for from how i in into is it its me my of on '
    + 'or show that the this to using use what when which with work works').split(' '),
);
const SYNONYMS: Record<string, string> = {
  sort: 'sorting', sorted: 'sorting', order: 'sorting', ordering: 'sorting',
  search: 'searching', lookup: 'searching', look: 'searching',
  dp: 'dynamic', memo: 'dynamic', memoization: 'dynamic', memoisation: 'dynamic', tabulation: 'dynamic',
  recursive: 'recursion', recurse: 'recursion',
  backtrack: 'backtracking',
  mst: 'spanning',
  shortest: 'shortest', cheapest: 'shortest',
  bst: 'binary search tree',
  prime: 'primes',
  hashing: 'hash', hashmap: 'hash', dictionary: 'hash',
};
const WEIGHTS: [keyof Fields, number][] = [
  ['name', 6], ['aliases', 6], ['id', 4], ['category', 3], ['topics', 3], ['dataStructures', 2], ['description', 1],
];

interface Fields { name: string[]; aliases: string[]; id: string[]; category: string[]; topics: string[]; dataStructures: string[]; description: string[] }

export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().match(/[a-z0-9+]+/g) ?? []) {
    const word = raw.length > 3 && raw.endsWith('s') && !raw.endsWith('ss') ? raw.slice(0, -1) : raw;
    if (STOP_WORDS.has(word) || STOP_WORDS.has(raw)) continue;
    const mapped = SYNONYMS[raw] ?? SYNONYMS[word] ?? word;
    for (const part of mapped.split(' ')) if (!out.includes(part)) out.push(part);
  }
  return out;
}

function fields(entry: SearchableAlgorithm): Fields {
  return {
    name: tokens(entry.name),
    aliases: tokens(entry.aliases.join(' ')),
    id: tokens(entry.id.replace(/-/g, ' ')),
    category: tokens(entry.category),
    topics: tokens(entry.topics.join(' ')),
    dataStructures: tokens(entry.dataStructures.join(' ')),
    description: tokens(entry.description),
  };
}

function matches(word: string, candidate: string): number {
  if (candidate === word) return 1;
  if (word.length >= 3 && candidate.startsWith(word)) return 0.6;
  if (candidate.length >= 4 && word.startsWith(candidate)) return 0.5;
  return 0;
}

export function score(entry: SearchableAlgorithm, query: string): { score: number; matched: string[] } {
  const words = tokens(query);
  if (!words.length) return { score: 0, matched: [] };
  const f = fields(entry);
  let total = 0;
  const matched: string[] = [];
  for (const word of words) {
    let best = 0;
    let bestField = '';
    for (const [field, weight] of WEIGHTS) {
      for (const candidate of f[field]) {
        const hit = matches(word, candidate) * weight;
        if (hit > best) { best = hit; bestField = field; }
      }
    }
    if (best) {
      total += best;
      if (!matched.includes(bestField)) matched.push(bestField);
    }
  }
  const phrase = words.join(' ');
  if ([entry.name, ...entry.aliases].some((n) => tokens(n).join(' ') === phrase)) total += 10;
  const all = Object.values(f).flat();
  const hits = words.filter((w) => all.some((c) => matches(w, c) > 0)).length;
  if (hits * 2 < words.length) return { score: 0, matched: [] };
  return { score: total, matched };
}

/** Matching entries, best first; ties by name. */
export function rank<T extends SearchableAlgorithm>(entries: T[], query: string): { entry: T; score: number; matched: string[] }[] {
  return entries
    .map((entry) => ({ entry, ...score(entry, query) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || (a.entry.name < b.entry.name ? -1 : a.entry.name > b.entry.name ? 1 : 0));
}
