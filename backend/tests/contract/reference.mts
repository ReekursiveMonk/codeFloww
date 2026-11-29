/**
 * Runs the REAL frontend contract code over a trace file and prints the result.
 *
 * Used by backend/tests/test_contract_parity.py so that "the Python side agrees
 * with shared/trace.ts" is demonstrated by executing the TypeScript itself,
 * rather than by a second Python description of what the TypeScript probably says.
 *
 *   tsx reference.mts <trace.json>
 */
import { readFileSync } from 'node:fs';
import { explain } from '../../../frontend/src/core/explain';
import { assertTrace } from '../../../frontend/src/core/validate';

const raw: unknown = JSON.parse(readFileSync(process.argv[2], 'utf8'));

let valid = true;
let error = '';
let explanations: unknown[] = [];

try {
  const trace = assertTrace(raw);
  explanations = trace.steps.map((_, i) => ({ index: i, ...explain(trace, i) }));
} catch (problem) {
  valid = false;
  error = problem instanceof Error ? problem.message : String(problem);
}

process.stdout.write(JSON.stringify({ valid, error, explanations }));
