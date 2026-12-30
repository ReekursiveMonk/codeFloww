import type { HeapObject, Step, Trace, Value } from '../../../../shared/trace';
import { formatValue } from '../format';
import type { Visualizer } from './types';

/**
 * Linked lists and binary trees, recognised from the objects themselves: a
 * class whose instances point at instances of the same class through exactly
 * one field (a linked list: next) or exactly two (a binary tree: left/right),
 * with at least two of them actually linked at some step. Names are never
 * used; `Node(next)` and `Item(link)` are the same shape.
 */

export interface LinkedNode {
  id: number;
  /** The node's own value: its first field that is not a link, as recorded. */
  value: string;
  x: number;
  y: number;
  badges: string[];
  /** A field of this node changed, or the node appeared, at exactly this step. */
  changed: boolean;
  created: boolean;
}

export interface LinkedEdge { from: number; to: number; field: string }

export interface LinkedView {
  shape: 'list' | 'tree';
  className: string;
  nodes: LinkedNode[];
  edges: LinkedEdge[];
  /** Width and height of the layout, in node slots. */
  width: number;
  height: number;
  /** Nodes recorded but not reachable from any root shown (cut at the limit). */
  hidden: number;
}

interface Found { shape: 'list' | 'tree'; className: string; links: string[] }

const MAX_NODES = 63;

function selfLinks(trace: Trace): Map<string, Set<string>> {
  const links = new Map<string, Set<string>>();
  for (const step of trace.steps) {
    for (const o of Object.values(step.heap)) {
      if (o.type !== 'object') continue;
      for (const f of o.fields) {
        if (f.value.k !== 'ref') continue;
        const target = step.heap[String(f.value.id)];
        if (target?.type === 'object' && target.className === o.className) {
          const set = links.get(o.className) ?? new Set<string>();
          set.add(f.name);
          links.set(o.className, set);
        }
      }
    }
  }
  return links;
}

function detect(trace: Trace): Found | null {
  let best: Found | null = null;
  let bestCount = 0;
  for (const [className, links] of selfLinks(trace)) {
    if (links.size !== 1 && links.size !== 2) continue;
    let count = 0;
    for (const step of trace.steps) {
      count = Math.max(count, Object.values(step.heap).filter((o) => o.type === 'object' && o.className === className).length);
    }
    if (count < 2 || count <= bestCount) continue;
    bestCount = count;
    best = { shape: links.size === 1 ? 'list' : 'tree', className, links: [...links].sort() };
  }
  if (best?.shape === 'tree') {
    // Order the two links as the program declared them (left before right).
    for (const step of trace.steps) {
      const o = Object.values(step.heap).find((x) => x.type === 'object' && x.className === best!.className);
      const order = o && o.type === 'object' ? o.fields.map((f) => f.name).filter((n) => best!.links.includes(n)) : [];
      if (order.length === 2) { best.links = order; break; }
    }
  }
  return best;
}

function nodeValue(o: HeapObject & { type: 'object' }, links: string[], heap: Step['heap']): string {
  const field = o.fields.find((f) => !links.includes(f.name) && f.value.k === 'prim')
    ?? o.fields.find((f) => !links.includes(f.name));
  return field ? formatValue(field.value, heap) : '';
}

function target(value: Value | undefined, heap: Step['heap'], className: string): number | null {
  if (!value || value.k !== 'ref') return null;
  const o = heap[String(value.id)];
  return o?.type === 'object' && o.className === className ? value.id : null;
}

function view(trace: Trace, index: number, found: Found): LinkedView {
  const step = trace.steps[index];
  const previous = index > 0 ? trace.steps[index - 1] : null;
  const ids = Object.entries(step.heap)
    .filter(([, o]) => o.type === 'object' && o.className === found.className).map(([k]) => Number(k));
  const pointed = new Set<number>();
  const children = new Map<number, (number | null)[]>();
  for (const id of ids) {
    const o = step.heap[String(id)] as HeapObject & { type: 'object' };
    const kids = found.links.map((name) => target(o.fields.find((f) => f.name === name)?.value, step.heap, found.className));
    kids.forEach((k) => k !== null && pointed.add(k));
    children.set(id, kids);
  }
  // Roots: nodes nothing of the same class points at, the ones a variable holds first.
  const held = new Map<number, string[]>();
  for (const frame of step.frames) {
    for (const v of frame.locals) {
      if (v.value.k === 'ref' && children.has(v.value.id)) held.set(v.value.id, [...(held.get(v.value.id) ?? []), v.name]);
    }
  }
  const roots = ids.filter((id) => !pointed.has(id)).sort((a, b) => Number(held.has(b)) - Number(held.has(a)) || a - b);

  const nodes: LinkedNode[] = [];
  const edges: LinkedEdge[] = [];
  const placed = new Set<number>();
  const changedAt = (id: number) => {
    const before = previous?.heap[String(id)];
    if (!before) return { changed: true, created: true };
    return { changed: JSON.stringify(before) !== JSON.stringify(step.heap[String(id)]), created: false };
  };
  const add = (id: number, x: number, y: number) => {
    const o = step.heap[String(id)] as HeapObject & { type: 'object' };
    nodes.push({ id, value: nodeValue(o, found.links, step.heap), x, y, badges: held.get(id) ?? [], ...changedAt(id) });
    placed.add(id);
  };

  let width = 0;
  let height = 0;
  if (found.shape === 'list') {
    let row = 0;
    for (const root of roots) {
      let col = 0;
      for (let id: number | null = root; id !== null && !placed.has(id) && nodes.length < MAX_NODES;) {
        add(id, col, row);
        const next: number | null = children.get(id)?.[0] ?? null;
        if (next !== null) edges.push({ from: id, to: next, field: found.links[0] });
        col += 1;
        id = next;
      }
      width = Math.max(width, col);
      row += 1;
    }
    height = row;
  } else {
    // In-order position across, depth down: a child is always below its parent,
    // a left child to the left and a right child to the right.
    let slot = 0;
    const walk = (id: number | null, depth: number): void => {
      if (id === null || placed.has(id) || nodes.length >= MAX_NODES) return;
      placed.add(id);
      const [left, right] = children.get(id) ?? [null, null];
      walk(left ?? null, depth + 1);
      const o = step.heap[String(id)] as HeapObject & { type: 'object' };
      nodes.push({ id, value: nodeValue(o, found.links, step.heap), x: slot, y: depth, badges: held.get(id) ?? [], ...changedAt(id) });
      slot += 1;
      height = Math.max(height, depth + 1);
      walk(right ?? null, depth + 1);
      (children.get(id) ?? []).forEach((child, k) => {
        if (child !== null) edges.push({ from: id, to: child, field: found.links[k] });
      });
    };
    for (const root of roots) walk(root, 0);
    width = slot;
  }
  const shown = new Set(nodes.map((n) => n.id));
  return {
    shape: found.shape,
    className: found.className,
    nodes,
    edges: edges.filter((e) => shown.has(e.from) && shown.has(e.to)),
    width: Math.max(width, 1),
    height: Math.max(height, 1),
    hidden: ids.length - nodes.length,
  };
}

export const linkedListVisualizer: Visualizer<Found, LinkedView> = {
  id: 'linked-list',
  name: 'Linked list',
  detect: (trace) => { const f = detect(trace); return f?.shape === 'list' ? f : null; },
  view,
};

export const binaryTreeVisualizer: Visualizer<Found, LinkedView> = {
  id: 'binary-tree',
  name: 'Binary tree',
  detect: (trace) => { const f = detect(trace); return f?.shape === 'tree' ? f : null; },
  view,
};
