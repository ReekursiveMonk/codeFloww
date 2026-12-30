import type { Trace } from '../../../../shared/trace';
import type { ViewHints } from '../arrays';

/**
 * A dedicated, graphical view of one kind of algorithm.
 *
 * Every visualizer is two pure functions over a recorded trace:
 * - `detect` looks at the whole recording once and returns the evidence it
 *   found (which list, variable or function the algorithm lives in), or null.
 *   It recognises an algorithm by what the values did, checked step by step,
 *   never by variable names alone, so it works on a learner's own code.
 * - `view` gives the picture at one step, from the recording up to that step
 *   only. Previous, Next, Play and Pause therefore only change the step index;
 *   stepping back shows exactly what was true then, and nothing later leaks in.
 *
 * Drawing is separate (components/algo), so a visualizer can be tested without
 * a browser and a component can never show a state the recording lacks.
 */
export interface Visualizer<Found, View> {
  id: string;
  /** What the learner sees as the panel's title. */
  name: string;
  detect(trace: Trace, context: DetectContext): Found | null;
  view(trace: Trace, index: number, found: Found): View;
}

/** What a visualizer may know besides the recording: an example's own hints. */
export interface DetectContext {
  hints?: ViewHints;
}

/** A visualizer that matched a recording, ready to give a view at any step. */
export interface Detected<View = unknown> {
  id: string;
  name: string;
  viewAt(index: number): View;
}
