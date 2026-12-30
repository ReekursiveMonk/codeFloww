import { memo } from 'react';
import { graphLabel, type GraphNode, type GraphView } from '../../core/visualizers/graph';
import { GRAPH_HEIGHT, GRAPH_WIDTH } from '../../core/visualizers/layout';

const R = 6.2;
const plain = (key: string) => key.replace(/^['"]|['"]$/g, '');

/** Room around the nodes for their names and numbers. */
const ROOM_X = R + 9;
const ROOM_Y = R + 9;

/**
 * The part of the drawing area the graph really uses, so that it is centred and
 * as large as the canvas allows. The shape never gets narrower than a square or
 * smaller than half the area, so a graph of two nodes is not blown up.
 */
function frame(nodes: GraphNode[]): string {
  if (!nodes.length) return `0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`;
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const [left, right, top, bottom] = [Math.min(...xs) - ROOM_X, Math.max(...xs) + ROOM_X, Math.min(...ys) - ROOM_Y, Math.max(...ys) + ROOM_Y];
  const width = Math.max(right - left, 60);
  const height = Math.max(bottom - top, 45);
  return `${((left + right - width) / 2).toFixed(2)} ${((top + bottom - height) / 2).toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)}`;
}

/**
 * A graph the program holds, drawn live from one step of its recording. Same
 * layout, colours and meanings as the Manim movies (scripts/manim), for any
 * run that has no movie: edited code, another input, a learner's own program.
 */
export const GraphViz = memo(function GraphViz({ view, stepKey, fit = true }: { view: GraphView; stepKey: number; fit?: boolean }) {
  const at = new Map(view.nodes.map((n) => [n.key, n]));
  const held = view.nodes.flatMap((n) => n.badges.map((name, i) => ({ name, node: n, i, count: n.badges.length })));
  return (
    <div className="graphviz">
      <svg className="graph-svg" viewBox={fit ? frame(view.nodes) : `0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`} role="img" aria-label={graphLabel(view)}>
        {view.edges.map((e) => {
          const a = at.get(e.from);
          const b = at.get(e.to);
          if (!a || !b) return null;
          // Draw from the end the program came from, so the line grows the right way.
          const back = !view.directed && (b.order ?? Infinity) < (a.order ?? Infinity);
          const [p, q] = back ? [b, a] : [a, b];
          const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
          const [ux, uy] = [(q.x - p.x) / len, (q.y - p.y) / len];
          const tip = view.directed ? 3.4 : 0;
          const [x1, y1] = [p.x + ux * (R + 0.6), p.y + uy * (R + 0.6)];
          const [x2, y2] = [q.x - ux * (R + 0.6), q.y - uy * (R + 0.6)];
          const up = ux > 0 ? -1 : 1; // the weight sits above the line
          const state = e.active ? ' is-active' : e.walked ? ' is-walked' : '';
          const arrow = view.directed
            && `${x2},${y2} ${x2 - ux * tip - uy * 1.5},${y2 - uy * tip + ux * 1.5} ${x2 - ux * tip + uy * 1.5},${y2 - uy * tip - ux * 1.5}`;
          const line = { x1, y1, x2: x2 - ux * tip * 0.8, y2: y2 - uy * tip * 0.8, pathLength: 1 };
          return (
            <g key={`${e.from}>${e.to}`} className={`graph-link${state}`}>
              <line {...line} className="graph-edge" />
              {state && <line key={state} {...line} className="graph-edge is-over" />}
              {e.active && <line key={`spark${stepKey}`} {...line} className="graph-spark" />}
              {arrow && <polygon points={arrow} className="graph-arrowhead" />}
              {e.weight !== null && (
                <text x={(x1 + x2) / 2 - uy * 3.6 * up * -1} y={(y1 + y2) / 2 + ux * 3.6 * up + 1.4} className="graph-weight">{e.weight}</text>
              )}
            </g>
          );
        })}
        {view.nodes.map((n) => (
          <g key={n.key} className={`graph-node${n.visited ? ' is-visited' : ''}${n.inFrontier ? ' is-frontier' : ''}`}>
            {n.entered && <circle key={stepKey} cx={n.x} cy={n.y} r={R} className="graph-ripple" />}
            <circle cx={n.x} cy={n.y} r={R + 1.3} className="graph-wait" />
            <circle cx={n.x} cy={n.y} r={R} className="graph-disc" />
            <text x={n.x} y={n.y + 1.8} className="graph-key" style={{ fontSize: `${Math.min(5.2, 13 / plain(n.key).length)}px` }}>{plain(n.key)}</text>
            {n.label !== null && (
              <text key={n.label} x={n.x + n.side[0] * (R + 5)} y={n.y + n.side[1] * (R + 4.6) + 1.6} className="graph-label">{n.label}</text>
            )}
          </g>
        ))}
        {held.map((h) => <Badge key={h.name} {...h} />)}
      </svg>
      <div className="graph-strips">
        {view.frontierName && <Strip name={view.frontierName} keys={view.frontier} kind="waiting" />}
        {view.visitedName && <Strip name={view.visitedName} keys={view.order} kind="visited" />}
      </div>
    </div>
  );
});

/** A variable's name beside the node it holds; it slides when the variable moves on. */
function Badge({ name, node, i, count }: { name: string; node: GraphNode; i: number; count: number }) {
  const width = name.length * 2.05 + 2.4;
  const all = node.badges.map((b) => b.length * 2.05 + 2.4);
  const before = all.slice(0, i).reduce((s, w) => s + w + 1, 0);
  const x = node.x - (all.reduce((s, w) => s + w, 0) + count - 1) / 2 + before;
  const y = node.y + (node.flip ? 1 : -1) * (R + 4.6) - 2.3;
  return (
    <g className="graph-tag" style={{ transform: `translate(${x}px, ${y}px)` }}>
      <rect width={width} height={4.6} rx={1} />
      <text x={width / 2} y={3.4}>{name}</text>
    </g>
  );
}

function Strip({ name, keys, kind }: { name: string; keys: string[]; kind: 'waiting' | 'visited' }) {
  return (
    <p className={`graph-strip is-${kind}`}>
      <code>{name}</code>
      {keys.map((k, i) => <span key={`${k}@${keys.slice(0, i).filter((x) => x === k).length}`}>{plain(k)}</span>)}
    </p>
  );
}
