/**
 * The execution trace contract.
 *
 * Every visualization, explanation and challenge question in CodeFlow is derived
 * from this structure. Only a real interpreter may produce it. In Phase 1 that is
 * tools/trace-recorder; in Phase 2 the sandboxed execution service must emit the
 * same shape.
 */
export const TRACE_VERSION = 1;

export type Value =
  | { k: 'prim'; t: 'int' | 'float' | 'str' | 'bool' | 'NoneType'; v: string }
  | { k: 'ref'; id: number }
  | { k: 'func'; name: string }
  | { k: 'other'; t: string; v: string };

export type HeapObject =
  | { type: 'list' | 'tuple' | 'set'; items: Value[]; truncated?: boolean }
  | { type: 'dict'; entries: [Value, Value][]; truncated?: boolean };

export interface Variable {
  name: string;
  value: Value;
}

export interface Frame {
  /** Unique per function invocation, so two recursive calls never share an id. */
  id: number;
  /** "<module>" for top-level code. */
  name: string;
  line: number;
  locals: Variable[];
}

/**
 * A snapshot taken by the interpreter.
 * - line:      `line` is ABOUT to run.
 * - call:      a function was entered; `line` is its `def` line.
 * - return:    the innermost frame is about to return `returnValue`.
 * - exception: `line` raised.
 * - end:       the program finished.
 */
export type StepEvent = 'line' | 'call' | 'return' | 'exception' | 'end';

export interface Step {
  event: StepEvent;
  line: number;
  /** Outermost first; the last entry is the active frame. */
  frames: Frame[];
  heap: Record<string, HeapObject>;
  stdout: string;
  returnValue?: Value;
  error?: { type: string; message: string };
}

export interface LoopInfo {
  kind: 'for' | 'while';
  line: number;
  bodyStart: number;
  endLine: number;
  header: string;
}

export interface BranchInfo {
  kind: 'if' | 'while';
  line: number;
  bodyStart: number;
  bodyEnd: number;
  test: string;
  /**
   * Where the other side of an `if` lives, when it has one. Read from the
   * syntax tree, so it says where an else/elif IS, never whether it ran.
   * Optional and additive: traces recorded before it existed omit it, and
   * TRACE_VERSION is unchanged.
   */
  orelseStart?: number;
  orelseEnd?: number;
  /** "elif" when the other side is an elif chain, "else" otherwise. */
  orelseKind?: 'else' | 'elif';
}

export interface SubscriptInfo {
  line: number;
  array: string;
  /** Index of the form `name + offset`, or a constant when `name` is null. */
  name: string | null;
  offset: number;
}

/** Facts read from the source's syntax tree. No runtime values. */
export interface Structure {
  loops: LoopInfo[];
  branches: BranchInfo[];
  subscripts: SubscriptInfo[];
}

export interface Trace {
  version: typeof TRACE_VERSION;
  language: 'python';
  runtime: string;
  source: string;
  status: 'completed' | 'error' | 'truncated';
  structure: Structure;
  steps: Step[];
}
