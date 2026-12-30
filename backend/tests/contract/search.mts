/**
 * Ranks the built catalog with the REAL frontend search for each query given,
 * printing { "<query>": [[id, score], ...] }. Used by backend/tests/test_catalog.py.
 *
 *   tsx search.mts <query> [...]
 */
import { readFileSync } from 'node:fs';
import { rank } from '../../../frontend/src/core/search';

const catalog = JSON.parse(readFileSync(new URL('../../../frontend/src/data/algorithms.json', import.meta.url), 'utf8'));
const out: Record<string, [string, number][]> = {};
for (const query of process.argv.slice(2)) {
  out[query] = rank(catalog, query).map((r) => [r.entry.id, Math.round(r.score * 1000) / 1000]);
}
process.stdout.write(JSON.stringify(out));
