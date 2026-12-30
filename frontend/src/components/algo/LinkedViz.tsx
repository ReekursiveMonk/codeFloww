import { memo, type CSSProperties } from 'react';
import type { LinkedView } from '../../core/visualizers/linked';

const W = 64;
const H = 62;

/**
 * Linked nodes (a linked list or a binary tree) exactly as the recording holds
 * them at one step: every arrow is a field that points at that node right now.
 */
export const LinkedViz = memo(function LinkedViz({ view }: { view: LinkedView; stepKey: number }) {
  if (!view.nodes.length) return <p className="muted">The nodes appear here once the program creates them.</p>;
  const pos = new Map(view.nodes.map((n) => [n.id, n]));
  const width = view.width * W + 16;
  const height = view.height * H + 32;
  // In a recursive call several frames hold a variable of the same name: number them.
  const used = new Map<string, number>();
  const tags = view.nodes.flatMap((n) => n.badges.map((name, i) => {
    used.set(name, (used.get(name) ?? 0) + 1);
    return { n, name, i, key: `${name}#${used.get(name)}` };
  }));
  const cx = (x: number) => 8 + x * W + W / 2;
  const cy = (y: number) => 34 + y * H + 14;
  return (
    <div className="linkedviz">
      <p className="algo-source">
        Each box is a <code>{view.className}</code> object; arrows are its {view.shape === 'tree' ? 'two link fields' : 'link field'} as recorded.
        {view.hidden > 0 && ` ${view.hidden} more not shown.`}
      </p>
      <div className="linked-scroll">
        <svg className="linked-svg" viewBox={`0 0 ${width} ${height}`} style={{ '--w': width, '--h': height } as CSSProperties} role="img"
          aria-label={`${view.nodes.length} ${view.className} nodes: ${view.nodes.map((n) => n.value).join(', ')}`}>
          <defs>
            <marker id="linked-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" className="graph-arrowhead" />
            </marker>
          </defs>
          {view.edges.map((e) => {
            const a = pos.get(e.from)!;
            const b = pos.get(e.to)!;
            const [x1, y1, x2, y2] = view.shape === 'list'
              ? [cx(a.x) + 18, cy(a.y), cx(b.x) - 20, cy(b.y)]
              : [cx(a.x), cy(a.y) + 13, cx(b.x), cy(b.y) - 15];
            // Drawn again only when the link, or the place of either end, changed.
            return <line key={`${e.from}-${e.field}-${e.to}:${x1},${y1},${x2},${y2}`} x1={x1} y1={y1} x2={x2} y2={y2} pathLength={1}
              className={`linked-edge${b.badges.length && a.badges.length ? ' is-between' : ''}`} markerEnd="url(#linked-arrow)" />;
          })}
          {view.nodes.map((n) => (
            <g key={n.id} className={`linked-node${n.changed ? ' is-changed' : ''}${n.created ? ' is-entering' : ''}${n.badges.length ? ' is-held' : ''}`}
              style={{ transform: `translate(${cx(n.x)}px, ${cy(n.y)}px)` }}>
              <rect x={-18} y={-13} width={36} height={26} rx={5} />
              <text y={4} className="linked-value">{n.value}</text>
            </g>
          ))}
          {/* A variable's name slides from node to node as the program walks them. */}
          {tags.map(({ n, name, i, key }) => {
            const width = name.length * 6.2 + 8;
            const before = n.badges.slice(0, i).reduce((s, b) => s + b.length * 6.2 + 11, 0);
            const all = n.badges.reduce((s, b) => s + b.length * 6.2 + 11, -3);
            // In a tree the arrow comes in from above, so names go beside the node.
            const [dx, dy] = view.shape === 'tree' ? [22 + before, -7] : [before - all / 2, -30];
            return (
              <g key={key} className="linked-tag" style={{ transform: `translate(${cx(n.x) + dx}px, ${cy(n.y) + dy}px)` }}>
                <rect width={width} height={14} rx={3} />
                <text x={width / 2} y={10.5}>{name}</text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
});
