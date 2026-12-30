/**
 * Prints the picture a recording shows at each step, as the app computes it:
 *   tsx pictures.mts <trace.json> [example id]
 * render.py draws movies from this, so Manim never interprets a trace itself.
 */
import { readFileSync } from 'node:fs';
import { fingerprint, pictures } from '../../frontend/src/core/movie';
import { assertTrace } from '../../frontend/src/core/validate';
import { SAMPLES } from '../../frontend/src/data/catalog';

const trace = assertTrace(JSON.parse(readFileSync(process.argv[2], 'utf8')));
const states = pictures(trace, SAMPLES.find((s) => s.id === process.argv[3])?.hints);
process.stdout.write(JSON.stringify({ fingerprint: fingerprint(states), states }));
