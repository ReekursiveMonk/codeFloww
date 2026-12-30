import type { Trace } from '../../../shared/trace';
import { arrayViews, type ViewHints } from './arrays';
import { barCaption, barMarks, barState } from './bars';
import type { SortView } from './sorting';
import type { GraphView } from './visualizers/graph';
import { detectVisualizers, PRIMARY_ORDER } from './visualizers/registry';

/**
 * The picture a recording shows at every step, as plain data.
 *
 * scripts/manim/render.py draws its movies from exactly these states, and the
 * workspace computes them again from the trace it holds. A movie is played only
 * when both agree (see `fingerprint`), so a movie can never show anything the
 * recording on screen does not contain: change the code or the input and the
 * live drawing takes over.
 */
export interface GraphPicture {
  kind: 'graph';
  directed: boolean;
  nodes: { key: string; x: number; y: number; flip: boolean; side: [number, number]; visited: boolean; waiting: boolean; label: string | null; held: string[] }[];
  edges: { from: string; to: string; weight: string | null; active: boolean; walked: boolean }[];
  frontier: string[];
  frontierName: string | null;
  order: string[];
  visitedName: string | null;
  labelName: string | null;
}

export interface BarsPicture {
  kind: 'bars';
  name: string;
  values: number[];
  cells: string[];
  states: string[];
  comparing: number[];
  marks: { name: string; index: number; min: boolean }[];
  range: [number, number] | null;
  swapped: [number, number] | null;
  shifted: [number, number] | null;
  caption: { text: string; strong: string; rest: string } | null;
}

export type Picture = GraphPicture | BarsPicture | null;

export function pictures(trace: Trace, hints?: ViewHints): Picture[] {
  const found = detectVisualizers(trace, { hints });
  const primary = PRIMARY_ORDER.map((id) => found.find((d) => d.id === id)).find(Boolean);
  if (primary) {
    if (primary.id !== 'graph') return [];
    return trace.steps.map((_, i) => {
      const v = primary.viewAt(i) as GraphView;
      if (!v.nodes.length) return null;
      return {
        kind: 'graph', directed: v.directed,
        nodes: v.nodes.map((n) => ({
          key: n.key.replace(/^['"]|['"]$/g, ''), x: n.x, y: n.y, flip: n.flip, side: n.side, visited: n.visited, waiting: n.inFrontier, label: n.label, held: n.badges,
        })),
        edges: v.edges.map((e) => ({ ...e, from: e.from.replace(/^['"]|['"]$/g, ''), to: e.to.replace(/^['"]|['"]$/g, '') })),
        frontier: v.frontier.map((k) => k.replace(/^['"]|['"]$/g, '')),
        frontierName: v.frontierName, visitedName: v.visitedName, labelName: v.labelName,
        order: v.order.map((k) => k.replace(/^['"]|['"]$/g, '')),
      };
    });
  }
  const sorting = found.find((d) => d.id === 'sorting');
  if (!sorting) return [];
  return trace.steps.map((_, i) => {
    const sortAt = sorting.viewAt(i) as (id: number) => SortView | null;
    const arrays = arrayViews(trace, i, hints);
    const view = arrays.find((a) => sortAt(a.objectId) !== null);
    if (!view || view.numeric === null || !view.cells.length) return null;
    const sort = sortAt(view.objectId);
    return {
      kind: 'bars', name: view.names.join(' / '), values: view.numeric, cells: view.cells,
      states: view.cells.map((_c, k) => barState(sort, k)),
      comparing: sort?.comparing?.positions ?? [],
      marks: barMarks(view, sort), range: view.range,
      swapped: sort?.swapped?.positions ?? null,
      shifted: sort?.shifted ? [sort.shifted.from, sort.shifted.to] : null,
      caption: barCaption(sort),
    };
  });
}

const LAYOUT = new Set(['x', 'y', 'flip', 'side']);

/** FNV-1a over every state. Positions on screen are left out: they are layout, not facts. */
export function fingerprint(states: Picture[]): string {
  const text = JSON.stringify(states, (k, v: unknown) => (LAYOUT.has(k) ? undefined : v));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${states.length}-${h.toString(16)}`;
}

export interface Movie {
  /** What the movie was drawn from; must match the trace on screen. */
  fingerprint: string;
  /** For each step, the time (in seconds) at which its picture has settled. */
  times: number[];
  width: number;
  height: number;
}
