/**
 * The execution trace contract.
 *
 * Every visualization, explanation and challenge question in CodeFlow is derived
 * from this structure. Only a real interpreter may produce it. In Phase 1 that is
 * tools/trace-recorder; in Phase 2 the sandboxed execution service must emit the
 * same shape.
 */
export const TRACE_VERSION = 1;

/**
 * Stage 6.0 additions, all optional or new members of a union, so every trace
 * recorded before them is still a valid version 1 trace and means the same:
 * - `language` may name the other languages CodeFlow plans to run. A language is
 *   only executable once its adapter passes its tests; see backend/app/languages.py.
 * - `label` keeps a value's or a list's type as the source language names it
 *   (`double`, `int[]`, `std::vector<int>`). Python traces never set it.
 * - `object` holds the fields of an instance of a class the program defined.
 */
export type TraceLanguage = 'python' | 'javascript' | 'java' | 'c' | 'cpp';

export type Value =
  | { k: 'prim'; t: 'int' | 'float' | 'str' | 'bool' | 'NoneType'; v: string; label?: string }
  | { k: 'ref'; id: number }
  | { k: 'func'; name: string }
  | { k: 'other'; t: string; v: string };

export interface Field {
  name: string;
  value: Value;
}

export type HeapObject =
  | { type: 'list' | 'tuple' | 'set'; items: Value[]; truncated?: boolean; label?: string }
  | { type: 'dict'; entries: [Value, Value][]; truncated?: boolean; label?: string }
  /**
   * An instance of a class the program itself defined. Fields are read without
   * running any of the program's code (no properties, getters or repr), and are
   * capped like a list's items. Anything that cannot be read that way is an
   * `other` value naming its class instead.
   */
  | { type: 'object'; className: string; fields: Field[]; truncated?: boolean };

export interface Variable {
  name: string;
  value: Value;
}

export interface Frame {
  /** Unique per function invocation, so two recursive calls never share an id. */
  id: number;
  /** "<module>" for top-level Python code; other languages use the real entry function's name. */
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
  language: TraceLanguage;
  runtime: string;
  source: string;
  status: 'completed' | 'error' | 'truncated';
  structure: Structure;
  steps: Step[];
}
