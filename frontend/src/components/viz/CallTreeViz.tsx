import type { CallNode } from '../../core/callTree';

const STATUS: Record<CallNode['state'], string> = {
  running: 'running now', waiting: 'waiting', returned: 'returned', failed: 'stopped by an error',
};

function Node({ node }: { node: CallNode }) {
  return (
    <li>
      <span className={`call call-${node.state}`}>
        <code>{node.label}</code>
        <span className="call-state">
          {node.state === 'returned' ? <>returned <code>{node.returned}</code></> : STATUS[node.state]}
        </span>
      </span>
      {node.children.length > 0 && <ul>{node.children.map((c) => <Node key={c.frameId} node={c} />)}</ul>}
    </li>
  );
}

export function CallTreeViz({ roots }: { roots: CallNode[] }) {
  return <ul className="calltree">{roots.map((r) => <Node key={r.frameId} node={r} />)}</ul>;
}
