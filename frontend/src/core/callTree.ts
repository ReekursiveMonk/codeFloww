import type { Trace } from '../../../shared/trace';
import { topFrame } from './diff';
import { formatValue } from './format';

export interface CallNode {
  frameId: number;
  label: string;
  state: 'running' | 'waiting' | 'returned' | 'failed';
  returned?: string;
  children: CallNode[];
}

/** The tree of function calls made up to snapshot `index`. */
export function callTree(trace: Trace, index: number): CallNode[] {
  const roots: CallNode[] = [];
  const nodes = new Map<number, CallNode>();

  for (let i = 0; i <= index && i < trace.steps.length; i++) {
    const step = trace.steps[i];
    const frame = topFrame(step);
    if (step.event === 'call') {
      const args = frame.locals.map((v) => formatValue(v.value, step.heap)).join(', ');
      const node: CallNode = { frameId: frame.id, label: `${frame.name}(${args})`, state: 'running', children: [] };
      nodes.set(frame.id, node);
      const parent = nodes.get(step.frames[step.frames.length - 2]?.id);
      (parent ? parent.children : roots).push(node);
    }
    if (step.event === 'return' && step.returnValue) {
      const node = nodes.get(frame.id);
      if (node) node.returned = formatValue(step.returnValue, step.heap);
    }
  }

  const current = trace.steps[index];
  const live = current ? current.frames.map((f) => f.id) : [];
  const activeId = live[live.length - 1];
  for (const node of nodes.values()) {
    if (node.returned !== undefined) node.state = 'returned';
    else if (!live.includes(node.frameId)) node.state = 'failed';
    else node.state = node.frameId === activeId ? 'running' : 'waiting';
  }
  return roots;
}
