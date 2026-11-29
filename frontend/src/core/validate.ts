import { TRACE_VERSION, type Trace } from '../../../shared/trace';

/** Rejects data that is not a trace, so the UI never renders half a result. */
export function assertTrace(data: unknown): Trace {
  const trace = data as Trace;
  const fail = (why: string): never => { throw new Error(`Invalid execution trace: ${why}`); };
  if (!trace || typeof trace !== 'object') fail('not an object');
  if (trace.version !== TRACE_VERSION) fail(`unsupported version ${String(trace.version)}`);
  if (typeof trace.source !== 'string') fail('missing source');
  if (!Array.isArray(trace.steps) || trace.steps.length === 0) fail('no steps');
  if (!trace.structure || !Array.isArray(trace.structure.loops)) fail('missing structure');
  const lines = trace.source.split('\n').length;
  trace.steps.forEach((step, i) => {
    if (!Array.isArray(step.frames) || step.frames.length === 0) fail(`step ${i} has no frames`);
    if (!(step.line >= 1 && step.line <= lines)) fail(`step ${i} points outside the source`);
  });
  return trace;
}
