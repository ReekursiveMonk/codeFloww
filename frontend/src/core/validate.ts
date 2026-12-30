import { TRACE_VERSION, type Trace, type TraceLanguage } from '../../../shared/trace';

const LANGUAGES: readonly TraceLanguage[] = ['python', 'javascript', 'java', 'c', 'cpp'];
const HEAP_TYPES = new Set(['list', 'tuple', 'set', 'dict', 'object']);

/** Rejects data that is not a trace, so the UI never renders half a result. */
export function assertTrace(data: unknown): Trace {
  const trace = data as Trace;
  const fail = (why: string): never => { throw new Error(`Invalid execution trace: ${why}`); };
  if (!trace || typeof trace !== 'object') fail('not an object');
  if (trace.version !== TRACE_VERSION) fail(`unsupported version ${String(trace.version)}`);
  if (typeof trace.source !== 'string') fail('missing source');
  if (!Array.isArray(trace.steps) || trace.steps.length === 0) fail('no steps');
  if (!trace.structure || !Array.isArray(trace.structure.loops)) fail('missing structure');
  if (!LANGUAGES.includes(trace.language)) fail(`unsupported language ${String(trace.language)}`);
  const lines = trace.source.split('\n').length;
  trace.steps.forEach((step, i) => {
    if (!Array.isArray(step.frames) || step.frames.length === 0) fail(`step ${i} has no frames`);
    if (!(step.line >= 1 && step.line <= lines)) fail(`step ${i} points outside the source`);
    for (const [key, object] of Object.entries(step.heap ?? {})) {
      if (!object || !HEAP_TYPES.has(object.type)) fail(`step ${i} heap object ${key} has unknown type`);
      if (object.type === 'object' && (typeof object.className !== 'string' || !Array.isArray(object.fields))) {
        fail(`step ${i} heap object ${key} is a malformed object`);
      }
    }
  });
  return trace;
}
