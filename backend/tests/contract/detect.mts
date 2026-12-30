/**
 * Prints, for each trace file given, the dedicated views the REAL frontend
 * registry recognises in it: { "<file>": ["graph", ...] }.
 *
 * Used by backend/tests/test_catalog.py and tools/tracers/tests to check that
 * every view the catalog lists for an implementation is one CodeFlow really
 * shows for its recording.
 *
 *   tsx detect.mts <trace.json> [...]
 */
import { readFileSync } from 'node:fs';
import { detectVisualizers } from '../../../frontend/src/core/visualizers/registry';
import { assertTrace } from '../../../frontend/src/core/validate';

const out: Record<string, string[]> = {};
for (const file of process.argv.slice(2)) {
  out[file] = detectVisualizers(assertTrace(JSON.parse(readFileSync(file, 'utf8')))).map((d) => d.id);
}
process.stdout.write(JSON.stringify(out));
