import type { Trace } from '../../../shared/trace';

/**
 * Pure helpers for the landing story. Everything here is read from a recorded
 * trace; nothing is invented or animated ahead of what the run did.
 */

/** How many times each line has run before step `index` (step k's line runs when moving to k + 1). */
export function lineRuns(trace: Trace, index: number): Map<number, number> {
  const runs = new Map<number, number>();
  const end = Math.max(0, Math.min(index, trace.steps.length - 1));
  for (let k = 0; k < end; k++) {
    const step = trace.steps[k];
    if (step.event === 'end') continue;
    runs.set(step.line, (runs.get(step.line) ?? 0) + 1);
  }
  return runs;
}

export interface PathPoint { x: number; y: number }

/**
 * The run's path through the source: one point per step, x from 0 to 1 over
 * time and y the line number (1-based, unscaled). The finishing step stays on
 * the last line that ran.
 */
export function runPath(trace: Trace): PathPoint[] {
  const steps = trace.steps;
  const last = Math.max(1, steps.length - 1);
  let line = steps[0]?.line ?? 1;
  return steps.map((step, k) => {
    if (step.event !== 'end') line = step.line;
    return { x: k / last, y: line };
  });
}

/**
 * An SVG path for `points`, drawn as steps (straight across, then a jump), so
 * time stays on one axis and lines on the other. `height(line)` places a line.
 */
export function stepPath(points: PathPoint[], width: number, height: (line: number) => number): string {
  if (!points.length) return '';
  let d = `M${(points[0].x * width).toFixed(1)},${height(points[0].y).toFixed(1)}`;
  for (let k = 1; k < points.length; k++) {
    const x = (points[k].x * width).toFixed(1);
    d += `H${x}V${height(points[k].y).toFixed(1)}`;
  }
  return d;
}

/** Items grouped by a key, keeping the order in which keys first appear. */
export function groupInOrder<T, K extends string>(items: readonly T[], key: (item: T) => K): { key: K; items: T[] }[] {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = groups.get(k);
    if (group) group.push(item); else groups.set(k, [item]);
  }
  return [...groups].map(([k, list]) => ({ key: k, items: list }));
}

/** Which story section is being read: the last whose top has passed `line` (a page offset). */
export function activeSection(tops: readonly number[], line: number): { index: number; within: number } {
  if (!tops.length) return { index: 0, within: 0 };
  let index = 0;
  for (let k = 0; k < tops.length; k++) if (tops[k] <= line) index = k;
  const next = tops[index + 1];
  const span = next === undefined ? 1 : Math.max(1, next - tops[index]);
  const within = next === undefined ? (line >= tops[index] ? 1 : 0) : Math.min(1, Math.max(0, (line - tops[index]) / span));
  return { index, within };
}

/** The first step at or after `from` that satisfies `test`, or -1. */
export function findStep(trace: Trace, test: (index: number) => boolean, from = 0): number {
  for (let k = from; k < trace.steps.length; k++) if (test(k)) return k;
  return -1;
}
