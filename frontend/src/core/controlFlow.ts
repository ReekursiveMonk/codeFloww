import type { BranchInfo, LoopInfo, Trace } from '../../../shared/trace';
import { topFrame } from './diff';
import { frameLabel } from './format';

export type DecisionKind = 'if' | 'elif' | 'while' | 'for';

export interface Decision {
  /** The step at which the outcome became visible. */
  index: number;
  /** The step at which the condition or loop header was about to run. */
  checkedAt: number;
  frameId: number;
  frameLabel: string;
  line: number;
  kind: DecisionKind;
  /** The condition, or the loop header. */
  code: string;
  /** True: the body ran (or the loop took another item). */
  result: boolean;
  /** Where execution actually went next in the same function. */
  next: { line: number } | { returned: true } | { ended: true };
}

export interface ActiveBranch {
  frameId: number;
  frameLabel: string;
  line: number;
  kind: 'if' | 'elif';
  code: string;
  side: 'then' | 'else';
  orelseKind?: 'else' | 'elif';
  /** The recorded decision that led here, when the trace shows one. */
  decision?: Decision;
}

type Point =
  | { kind: 'branch'; info: BranchInfo }
  | { kind: 'loop'; info: LoopInfo };

function pointAt(trace: Trace, line: number): Point | null {
  const branch = trace.structure.branches.find((b) => b.line === line && b.bodyStart !== b.line);
  if (branch) return { kind: 'branch', info: branch };
  const loop = trace.structure.loops.find((l) => l.kind === 'for' && l.line === line && l.bodyStart !== l.line);
  return loop ? { kind: 'loop', info: loop } : null;
}

function kindOf(trace: Trace, point: Point): DecisionKind {
  if (point.kind === 'loop') return 'for';
  if (point.info.kind === 'while') return 'while';
  const text = (trace.source.split('\n')[point.info.line - 1] ?? '').trimStart();
  return text.startsWith('elif') ? 'elif' : 'if';
}

const cache = new WeakMap<Trace, Decision[]>();

/**
 * Every decision the trace shows, oldest first.
 *
 * A decision is read from where execution went next *in the same function*,
 * skipping over any calls made while evaluating the condition. If the condition
 * itself raised, or the function never got control back, there is no decision
 * to show and none is invented.
 */
export function allDecisions(trace: Trace): Decision[] {
  const known = cache.get(trace);
  if (known) return known;

  const found: Decision[] = [];
  const steps = trace.steps;
  for (let p = 0; p < steps.length; p++) {
    const at = steps[p];
    if (at.event !== 'line') continue;
    const point = pointAt(trace, at.line);
    if (!point) continue;
    const frameId = topFrame(at).id;

    for (let q = p + 1; q < steps.length; q++) {
      const after = steps[q];
      if (!after.frames.some((f) => f.id === frameId)) break; // the frame is gone
      if (topFrame(after).id !== frameId) continue; // inside a call made by the condition
      if (after.event === 'exception') break; // the condition raised: no decision
      if (after.event === 'call') continue;

      const body = point.kind === 'loop'
        ? [point.info.bodyStart, point.info.endLine]
        : [point.info.bodyStart, point.info.bodyEnd];
      const result = after.event === 'line' && after.line >= body[0] && after.line <= body[1];
      found.push({
        index: q,
        checkedAt: p,
        frameId,
        frameLabel: frameLabel(topFrame(at).name),
        line: at.line,
        kind: kindOf(trace, point),
        code: point.kind === 'loop' ? point.info.header : point.info.test,
        result,
        next: after.event === 'line' ? { line: after.line }
          : after.event === 'return' ? { returned: true } : { ended: true },
      });
      break;
    }
  }
  cache.set(trace, found);
  return found;
}

/** Decisions visible at step `index`, oldest first. Never reveals a later one. */
export function decisionsUpTo(trace: Trace, index: number): Decision[] {
  return allDecisions(trace).filter((d) => d.index <= index);
}

/** The condition or loop header about to be checked at this step, if any. */
export function pendingCheck(trace: Trace, index: number): { line: number; kind: DecisionKind; code: string } | null {
  const step = trace.steps[index];
  if (!step || step.event !== 'line') return null;
  const point = pointAt(trace, step.line);
  if (!point) return null;
  return {
    line: step.line,
    kind: kindOf(trace, point),
    code: point.kind === 'loop' ? point.info.header : point.info.test,
  };
}

/**
 * The if/elif/else sides each function on the stack is currently inside,
 * outermost first. Ranges come from the syntax tree; whether a side was taken
 * comes from the recorded decision, and the two must agree to be shown.
 */
export function activeBranches(trace: Trace, index: number): ActiveBranch[] {
  const step = trace.steps[index];
  if (!step || step.event === 'end') return [];
  const visible = decisionsUpTo(trace, index);
  const result: ActiveBranch[] = [];

  for (const frame of step.frames) {
    for (const branch of trace.structure.branches) {
      if (branch.kind !== 'if' || branch.bodyStart === branch.line) continue;
      const inThen = frame.line >= branch.bodyStart && frame.line <= branch.bodyEnd;
      const inElse = branch.orelseStart !== undefined && branch.orelseEnd !== undefined
        && frame.line >= branch.orelseStart && frame.line <= branch.orelseEnd;
      if (!inThen && !inElse) continue;

      const decision = [...visible].reverse().find((d) => d.frameId === frame.id && d.line === branch.line);
      const side = inThen ? 'then' : 'else';
      // Static ranges say where a line sits; only a recorded decision says it
      // ran. If they disagree, say nothing rather than guess.
      if (!decision || decision.result !== (side === 'then')) continue;

      const text = (trace.source.split('\n')[branch.line - 1] ?? '').trimStart();
      result.push({
        frameId: frame.id,
        frameLabel: frameLabel(frame.name),
        line: branch.line,
        kind: text.startsWith('elif') ? 'elif' : 'if',
        code: branch.test,
        side,
        orelseKind: branch.orelseKind,
        decision,
      });
    }
  }
  return result;
}
