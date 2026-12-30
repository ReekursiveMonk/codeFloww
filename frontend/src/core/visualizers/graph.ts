import type { HeapObject, Step, Trace, Value } from '../../../../shared/trace';
import { topFrame } from '../diff';
import { formatValue } from '../format';
import { histories, key, nameOf, num } from './common';
import { layoutGraph, type Place } from './layout';
import type { Visualizer } from './types';

/**
 * Graph traversal (BFS, DFS, Dijkstra, Prim, topological order...), recognised
 * from data the program really holds:
 *
 * - an adjacency structure: a dict from node to its neighbours (a list or set
 *   of nodes, of [node, weight] pairs, or a dict neighbour -> weight), or a list
 *   of lists whose items are node numbers 0..n-1;
 * - and evidence that the program walks it: a collection of nodes that grows
 *   (visited, order), or numbers per node that change (distances).
 *
 * Without both, nothing is drawn: a dict of lists alone may be anything.
 */

export interface GraphNode {
  key: string;
  x: number;
  y: number;
  /** Draw variable names below the node instead of above. */
  flip: boolean;
  /** Direction from the node to its number. */
  side: [number, number];
  visited: boolean;
  /** 1 for the first node visited, 2 for the next, and so on. */
  order: number | null;
  inFrontier: boolean;
  /** The node's number in the per-node values (a distance), as recorded. */
  label: string | null;
  /** Variables of the running code whose value is this node. */
  badges: string[];
  /** Became visited at exactly this step. */
  entered: boolean;
}

export interface GraphEdge {
  from: string;
  to: string;
  weight: string | null;
  /** The program's loop variables hold both ends right now: it is looking along this edge. */
  active: boolean;
  /** The program reached a node (or set its number) along this edge, at or before this step. */
  walked: boolean;
}

export interface GraphView {
  adjacency: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  directed: boolean;
  visitedName: string | null;
  frontierName: string | null;
  labelName: string | null;
  /** Nodes in the order they became visited, up to this step. */
  order: string[];
  /** Nodes waiting in the queue, stack or heap, in the order the program holds them. */
  frontier: string[];
}

interface Found {
  adjacencyId: number;
  nodes: string[];
  positions: Map<string, Place>;
  visitedId: number | null;
  visitedIsFlags: boolean;
  frontierId: number | null;
  labelId: number | null;
  /** Variables that hold nodes, numbered in the order the program first set them. */
  badgeNames: Map<string, number>;
  /** Whether this run shows which edge led to a node; if not, edges join visited nodes. */
  tracesEdges: boolean;
}

type Edges = { to: string; weight: string | null }[];

/** The neighbours an object lists, if it is an adjacency structure, by node. */
function readAdjacency(object: HeapObject, heap: Step['heap']): Map<string, Edges> | null {
  const graph = new Map<string, Edges>();
  const neighbours = (value: Value): Edges | null => {
    if (value.k !== 'ref') return null;
    const inner = heap[String(value.id)];
    if (!inner) return null;
    if (inner.type === 'dict') {
      const out: Edges = [];
      for (const [k, v] of inner.entries) {
        const to = key(k, heap);
        if (to === null || num(v) === null) return null;
        out.push({ to, weight: formatValue(v, heap) });
      }
      return out;
    }
    if (inner.type !== 'list' && inner.type !== 'set' && inner.type !== 'tuple') return null;
    const out: Edges = [];
    for (const item of inner.items) {
      const plain = key(item, heap);
      if (plain !== null) { out.push({ to: plain, weight: null }); continue; }
      if (item.k !== 'ref') return null;
      const pair = heap[String(item.id)];
      // [node, weight], (node, weight), or a two-field object such as std::pair.
      const parts = !pair ? null
        : pair.type === 'list' || pair.type === 'tuple' ? pair.items
        : pair.type === 'object' && pair.fields.length === 2 ? pair.fields.map((f) => f.value) : null;
      if (!parts || parts.length !== 2) return null;
      const to = key(parts[0], heap);
      if (to === null || num(parts[1]) === null) return null;
      out.push({ to, weight: formatValue(parts[1], heap) });
    }
    return out;
  };
  if (object.type === 'dict') {
    for (const [k, v] of object.entries) {
      const from = key(k, heap);
      const list = from === null ? null : neighbours(v);
      if (from === null || list === null) return null;
      graph.set(from, list);
    }
  } else if (object.type === 'object' && object.className === 'Object') {
    // A plain JavaScript object used as a map: its keys are strings.
    for (const f of object.fields) {
      const list = neighbours(f.value);
      if (list === null) return null;
      graph.set(JSON.stringify(f.name), list);
    }
  } else if (object.type === 'list') {
    object.items.forEach((v, i) => {
      const list = neighbours(v);
      if (list) graph.set(String(i), list);
    });
    if (graph.size !== object.items.length) return null;
    // Neighbour lists name each neighbour once; rows of 0s and 1s (a grid or
    // an adjacency matrix) repeat values, and are not read as neighbour lists.
    for (const list of graph.values()) {
      if (new Set(list.map((e) => e.to)).size !== list.length) return null;
    }
  } else return null;
  if (graph.size < 3) return null;
  let edges = 0;
  for (const list of graph.values()) {
    for (const e of list) {
      if (!graph.has(e.to)) return null; // every neighbour must itself be a node
      edges += 1;
    }
  }
  return edges >= 2 ? graph : null;
}

/** Members of a collection of nodes at one step: set/list items, dict keys, or flags. */
function members(object: HeapObject | undefined, heap: Step['heap'], nodes: Set<string>, flags: boolean, pairs = false): string[] | null {
  if (!object) return null;
  if (flags) {
    if (object.type !== 'list') return null;
    const out: string[] = [];
    object.items.forEach((v, i) => { if (v.k === 'prim' && v.t === 'bool' && /^(True|true)$/.test(v.v)) out.push(String(i)); });
    return out;
  }
  const values = object.type === 'dict' ? object.entries.map(([k]) => k)
    : object.type === 'object' ? null : object.items;
  if (!values) return null;
  const out: string[] = [];
  for (const v of values) {
    let k = key(v, heap);
    // A priority queue holds (distance, node): read the node when only one part is one.
    if (k === null && pairs && v.k === 'ref') {
      const pair = heap[String(v.id)];
      const parts = pair && (pair.type === 'tuple' || pair.type === 'list')
        ? pair.items.map((x) => key(x, heap)).filter((x): x is string => x !== null && nodes.has(x)) : [];
      if (parts.length === 1) k = parts[0];
    }
    if (k === null || !nodes.has(k)) return null;
    out.push(k);
  }
  return out;
}

/** Which nodes the running calls' variables hold, innermost call first. */
function heldNodes(step: Step, names: Map<string, number>, nodes: Set<string>): string[] {
  const out: string[] = [];
  for (const frame of [...step.frames].reverse()) {
    for (const v of frame.locals) {
      if (!names.has(v.name)) continue;
      const k = key(v.value, step.heap);
      if (k !== null && nodes.has(k)) out.push(k);
    }
  }
  return out;
}

/** The node the program came from when it reached `to` at this step, if the recording shows one. */
function cameFrom(step: Step, to: string, graph: Map<string, Edges>, names: Map<string, number>, nodes: Set<string>): string | null {
  const joins = (from: string) => from !== to && (graph.get(from)?.some((e) => e.to === to) ?? false);
  // An edge the program keeps as a tuple, such as best = (u, v, weight), says it outright.
  for (const v of topFrame(step).locals) {
    if (v.value.k !== 'ref') continue;
    const o = step.heap[String(v.value.id)];
    if (o?.type !== 'tuple' || o.items.length < 2 || o.items.length > 3) continue;
    const [from, end] = [key(o.items[0], step.heap), key(o.items[1], step.heap)];
    if (from !== null && end === to && joins(from)) return from;
  }
  return heldNodes(step, names, nodes).find(joins) ?? null;
}

/** How many steps ago a variable of the running call last changed. */
function age(trace: Trace, index: number, name: string): number {
  const id = topFrame(trace.steps[index]).id;
  const read = (i: number) => {
    const v = trace.steps[i].frames.find((f) => f.id === id)?.locals.find((l) => l.name === name);
    return v ? formatValue(v.value, trace.steps[i].heap) : null;
  };
  const now = read(index);
  let i = index;
  while (i > 0 && read(i - 1) === now) i -= 1;
  return index - i;
}

function readLabels(object: HeapObject | undefined, heap: Step['heap']): Map<string, string> {
  const labels = new Map<string, string>();
  if (object?.type === 'dict') {
    for (const [k, v] of object.entries) labels.set(key(k, heap) ?? '', formatValue(v, heap));
  } else if (object?.type === 'list') {
    object.items.forEach((v, i) => labels.set(String(i), formatValue(v, heap)));
  }
  return labels;
}

/** The edge each node was last reached along, from the recording up to `index`. */
function reachedAlong(trace: Trace, index: number, found: Found): Map<string, string> {
  const via = new Map<string, string>();
  const nodes = new Set(found.nodes);
  let before: string[] | null = null;
  let labels: Map<string, string> | null = null;
  for (let i = 0; i <= index; i++) {
    const step = trace.steps[i];
    const held = step.heap[String(found.adjacencyId)];
    const graph = held ? readAdjacency(held, step.heap) : null;
    if (!graph) continue;
    if (found.visitedId !== null) {
      const o = step.heap[String(found.visitedId)];
      const now = o ? members(o, step.heap, nodes, found.visitedIsFlags) : null;
      if (now && before) {
        for (const n of now) {
          if (before.includes(n)) continue;
          const from = cameFrom(step, n, graph, found.badgeNames, nodes);
          if (from !== null) via.set(n, from);
        }
      }
      if (now) before = now;
    } else if (found.labelId !== null) {
      // No visited collection (Dijkstra with distances only): a changed number is a better way in.
      const o = step.heap[String(found.labelId)];
      if (!o) continue;
      const now = readLabels(o, step.heap);
      if (labels) {
        for (const [n, value] of now) {
          if (labels.get(n) === undefined || labels.get(n) === value) continue;
          const from = cameFrom(step, n, graph, found.badgeNames, nodes);
          if (from !== null) via.set(n, from);
        }
      }
      labels = now;
    }
  }
  return via;
}

/**
 * A list of neighbour lists is only taken for a graph if its lists are never
 * overwritten in place: edges are added, not rewritten. A table the program
 * fills in (dynamic programming, a board) has its cells written, so it is not.
 */
function onlyAppended(trace: Trace, id: number): boolean {
  let previous: string[][] | null = null;
  for (const step of trace.steps) {
    const outer = step.heap[String(id)];
    if (!outer || outer.type !== 'list') continue;
    const rows = outer.items.map((v) => {
      const inner = v.k === 'ref' ? step.heap[String(v.id)] : undefined;
      return inner && 'items' in inner ? inner.items.map((x) => formatValue(x, step.heap)) : [];
    });
    if (previous) {
      if (rows.length < previous.length) return false;
      for (let i = 0; i < previous.length; i++) {
        if (previous[i].some((cell, j) => rows[i][j] !== cell)) return false;
      }
    }
    previous = rows;
  }
  return true;
}

function detect(trace: Trace): Found | null {
  // 1. The adjacency structure with the most nodes, by heap identity.
  let adjacencyId: number | null = null;
  let graph: Map<string, Edges> | null = null;
  for (const step of trace.steps) {
    for (const [k, o] of Object.entries(step.heap)) {
      const g = readAdjacency(o, step.heap);
      if (g && (!graph || g.size > graph.size)) { graph = g; adjacencyId = Number(k); }
    }
  }
  if (!graph || adjacencyId === null) return null;
  const isLists = trace.steps.some((s) => s.heap[String(adjacencyId)]?.type === 'list');
  if (isLists && !onlyAppended(trace, adjacencyId)) return null;
  const nodes = new Set(graph.keys());

  // 2. Evidence of a walk: a collection of nodes that grows, or per-node numbers that change.
  let visitedId: number | null = null;
  let visitedIsFlags = false;
  let frontierId: number | null = null;
  let labelId: number | null = null;
  let bestGrowth = 1;
  let bestTurnover = 1;
  let bestLabelChanges = 1;
  for (const [id, states] of histories(trace)) {
    if (id === adjacencyId) continue;
    for (const flags of isLists ? [false, true] : [false]) {
      const sizes: number[] = [];
      let fine = true;
      let lastKey = '';
      for (const { index, object } of states) {
        const m = members(object, trace.steps[index].heap, nodes, flags, !flags);
        if (m === null) { fine = false; break; }
        const text = m.join('|');
        if (text !== lastKey) { sizes.push(m.length); lastKey = text; }
      }
      if (!fine || sizes.length < 3) continue;
      let grew = 0;
      let shrank = 0;
      for (let i = 1; i < sizes.length; i++) {
        if (sizes[i] > sizes[i - 1]) grew += 1;
        if (sizes[i] < sizes[i - 1]) shrank += 1;
      }
      const plain = states.every(({ index, object }) => members(object, trace.steps[index].heap, nodes, flags) !== null);
      if (shrank === 0 && grew > bestGrowth && plain) { bestGrowth = grew; visitedId = id; visitedIsFlags = flags; }
      else if (shrank > 0 && grew > 0 && grew + shrank > bestTurnover && !flags) { bestTurnover = grew + shrank; frontierId = id; }
    }
    // Per-node numbers: a dict keyed by every node, or a list with one number per node.
    let changes = 0;
    let previous = '';
    let numeric = true;
    for (const { index, object } of states) {
      const heap = trace.steps[index].heap;
      let values: string[] | null = null;
      if (object.type === 'dict' && object.entries.every(([k, v]) => nodes.has(key(k, heap) ?? '\u0000') && num(v) !== null)) {
        values = object.entries.map(([k, v]) => `${key(k, heap)}=${formatValue(v, heap)}`);
      } else if (isLists && object.type === 'list' && object.items.length === nodes.size && object.items.every((v) => num(v) !== null)) {
        values = object.items.map((v) => formatValue(v, heap));
      }
      if (!values) { numeric = false; break; }
      const text = values.join('|');
      if (text !== previous) { if (previous) changes += 1; previous = text; }
    }
    if (numeric && changes > bestLabelChanges) { bestLabelChanges = changes; labelId = id; }
  }
  if (visitedId === null && labelId === null) return null;

  // 3. Variables that hold a node whenever they hold anything.
  const badgeNames = new Map<string, number>();
  const seen = new Map<string, { node: number; total: number; values: Set<string> }>();
  for (const step of trace.steps) {
    for (const v of topFrame(step).locals) {
      if (v.value.k !== 'prim' || v.value.t === 'bool') continue;
      const entry = seen.get(v.name) ?? { node: 0, total: 0, values: new Set<string>() };
      const k = key(v.value, step.heap);
      entry.total += 1;
      if (k !== null && nodes.has(k)) { entry.node += 1; entry.values.add(k); }
      seen.set(v.name, entry);
    }
  }
  for (const [name, e] of seen) if (e.node === e.total && e.values.size >= 2) badgeNames.set(name, badgeNames.size);

  const ordered = [...nodes].sort((a, b) => {
    const [x, y] = [Number(a), Number(b)];
    return Number.isFinite(x) && Number.isFinite(y) ? x - y : a.localeCompare(b);
  });
  const positions = layoutGraph(ordered, [...graph].flatMap(([from, list]) => list.map((e) => [from, e.to] as [string, string])));
  const found: Found = { adjacencyId, nodes: ordered, positions, visitedId, visitedIsFlags, frontierId, labelId, badgeNames, tracesEdges: false };
  found.tracesEdges = reachedAlong(trace, trace.steps.length - 1, found).size > 0;
  return found;
}

function at(trace: Trace, index: number, id: number | null): { object: HeapObject; step: Step } | null {
  if (id === null) return null;
  for (let i = index; i >= 0; i--) {
    const object = trace.steps[i].heap[String(id)];
    if (object) return { object, step: trace.steps[i] };
  }
  return null;
}

function view(trace: Trace, index: number, found: Found): GraphView {
  const step = trace.steps[index];
  const nodes = new Set(found.nodes);
  const adjacency = at(trace, index, found.adjacencyId);
  const graph = adjacency ? readAdjacency(adjacency.object, adjacency.step.heap) : null;
  const edges: GraphEdge[] = [];
  let symmetric = true;
  if (graph) {
    for (const [from, list] of graph) {
      for (const e of list) {
        edges.push({ from, to: e.to, weight: e.weight, active: false, walked: false });
        if (!graph.get(e.to)?.some((back) => back.to === from)) symmetric = false;
      }
    }
  }
  const shownEdges = symmetric ? edges.filter((e) => e.from <= e.to || !nodes.has(e.from)) : edges;

  const visitedNow = step.heap[String(found.visitedId)]
    ? members(step.heap[String(found.visitedId)], step.heap, nodes, found.visitedIsFlags) ?? [] : [];
  // The order nodes became visited, read from every step up to this one.
  const order: string[] = [];
  if (found.visitedId !== null) {
    for (let i = 0; i <= index; i++) {
      const o = trace.steps[i].heap[String(found.visitedId)];
      const m = o ? members(o, trace.steps[i].heap, nodes, found.visitedIsFlags) : null;
      m?.forEach((n) => { if (!order.includes(n)) order.push(n); });
    }
  }
  const previous = index > 0 && found.visitedId !== null ? trace.steps[index - 1].heap[String(found.visitedId)] : undefined;
  const before = previous ? members(previous, trace.steps[index - 1].heap, nodes, found.visitedIsFlags) ?? [] : [];
  const frontier = found.frontierId !== null && step.heap[String(found.frontierId)]
    ? members(step.heap[String(found.frontierId)], step.heap, nodes, false, true) ?? [] : [];
  // A comprehension's own scope hides the caller's variables for a moment; keep the last reading.
  const labelled = at(trace, index, found.labelId);
  const labels = labelled ? readLabels(labelled.object, labelled.step.heap) : new Map<string, string>();
  const badges = new Map<string, string[]>();
  for (const v of topFrame(step).locals) {
    if (!found.badgeNames.has(v.name)) continue;
    const k = key(v.value, step.heap);
    if (k !== null && nodes.has(k)) badges.set(k, [...(badges.get(k) ?? []), v.name]);
  }

  // The edge being looked along: an outer variable (node) and the inner one set
  // from it (neighbour), and only while the inner one is the newer,
  // so a leftover neighbour of the previous node lights nothing up.
  const holding = topFrame(step).locals.flatMap((v) => {
    const k = found.badgeNames.has(v.name) ? key(v.value, step.heap) : null;
    return k !== null && nodes.has(k) ? [{ k, rank: found.badgeNames.get(v.name)!, age: age(trace, index, v.name) }] : [];
  });
  const via = found.tracesEdges ? reachedAlong(trace, index, found) : null;
  for (const e of edges) {
    e.active = holding.some((a) => holding.some((b) => a.k === e.from && b.k === e.to && b.rank > a.rank && b.age <= a.age));
    e.walked = via ? via.get(e.to) === e.from : visitedNow.includes(e.from) && visitedNow.includes(e.to);
  }
  if (symmetric) {
    // One line stands for both directions.
    for (const e of shownEdges) {
      const back = edges.find((x) => x.from === e.to && x.to === e.from);
      if (back) { e.active ||= back.active; e.walked ||= back.walked; }
    }
  }

  // Only the nodes the structure holds at this step: a graph built as the
  // program runs grows on screen as it grows in memory.
  const present = graph ? found.nodes.filter((k) => graph.has(k)) : [];
  return {
    adjacency: nameOf(step, found.adjacencyId) ?? 'graph',
    directed: !symmetric,
    nodes: present.map((k) => ({
      key: k,
      ...found.positions.get(k)!,
      visited: visitedNow.includes(k),
      order: order.includes(k) ? order.indexOf(k) + 1 : null,
      inFrontier: frontier.includes(k),
      label: labels.get(k) ?? null,
      badges: badges.get(k) ?? [],
      entered: visitedNow.includes(k) && !before.includes(k),
    })),
    edges: graph ? shownEdges : [],
    visitedName: found.visitedId !== null ? nameOf(step, found.visitedId) : null,
    frontierName: found.frontierId !== null ? nameOf(step, found.frontierId) : null,
    labelName: found.labelId !== null ? nameOf(step, found.labelId) : null,
    order,
    frontier,
  };
}

/** The step in words, for screen readers; also describes the movie of the same step. */
export function graphLabel(view: GraphView): string {
  const plain = (k: string) => k.replace(/^['"]|['"]$/g, '');
  const parts = [`Graph with ${view.nodes.length} nodes.`];
  parts.push(view.order.length ? `Visited so far: ${view.order.map(plain).join(', ')}.` : 'No node visited yet.');
  if (view.frontierName) parts.push(`${view.frontierName}: ${view.frontier.map(plain).join(', ') || 'empty'}.`);
  if (view.labelName) parts.push(`${view.labelName}: ${view.nodes.map((n) => `${plain(n.key)} ${n.label ?? 'none'}`).join(', ')}.`);
  return parts.join(' ');
}

export const graphVisualizer: Visualizer<Found, GraphView> = {
  id: 'graph',
  name: 'Graph traversal',
  detect: (trace) => detect(trace),
  view,
};
