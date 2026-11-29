import type { BranchInfo, LoopInfo, Trace } from '../../../shared/trace';
import { topFrame } from './diff';

export type Outcome =
  | { kind: 'branch'; branch: BranchInfo; result: boolean }
  | { kind: 'loop'; loop: LoopInfo; entered: boolean };

/**
 * What a condition or `for` header decided, read from where execution really
 * went. Returns null whenever the trace does not show it unambiguously.
 */
export function outcomeAt(trace: Trace, index: number): Outcome | null {
  const step = trace.steps[index];
  const previous = trace.steps[index - 1];
  if (!step || !previous || previous.event !== 'line' || step.event !== 'line') return null;
  if (topFrame(step).id !== topFrame(previous).id) return null;

  const branch = trace.structure.branches.find((b) => b.line === previous.line);
  if (branch && branch.bodyStart !== branch.line) {
    return { kind: 'branch', branch, result: step.line >= branch.bodyStart && step.line <= branch.bodyEnd };
  }
  const loop = trace.structure.loops.find((l) => l.kind === 'for' && l.line === previous.line);
  if (loop && loop.bodyStart !== loop.line) {
    return { kind: 'loop', loop, entered: step.line >= loop.bodyStart && step.line <= loop.endLine };
  }
  return null;
}
