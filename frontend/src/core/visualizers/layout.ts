/** The drawing area every graph is laid out in, in SVG units (16:9). */
export const GRAPH_WIDTH = 160;
export const GRAPH_HEIGHT = 90;
const MARGIN_X = 18;
const MARGIN_Y = 17;

/**
 * Places nodes so that the distance on screen follows the number of edges
 * between them (stress minimisation), then turns the picture to its widest side
 * and fits it to the area. Nothing is random, so a graph always looks the same.
 */
export interface Place {
  x: number;
  y: number;
  /** Variable names go below the node, because edges leave upwards. */
  flip: boolean;
  /** Where the node's number goes: the side with the most room between edges. */
  side: [number, number];
}

export function layoutGraph(nodes: string[], edges: [string, string][]): Map<string, Place> {
  const n = nodes.length;
  const at = new Map(nodes.map((k, i) => [k, i]));
  const near: Set<number>[] = nodes.map(() => new Set());
  for (const [a, b] of edges) {
    const i = at.get(a);
    const j = at.get(b);
    if (i === undefined || j === undefined || i === j) continue;
    near[i].add(j);
    near[j].add(i);
  }
  const far = Math.sqrt(n) + 1; // between separate parts of the graph
  const hops = nodes.map((_, start) => {
    const d = new Array<number>(n).fill(far);
    d[start] = 0;
    const queue = [start];
    for (let q = 0; q < queue.length; q++) {
      for (const next of near[queue[q]]) {
        if (next === start || queue.includes(next)) continue;
        d[next] = d[queue[q]] + 1;
        queue.push(next);
      }
    }
    return d;
  });

  const lines = near.flatMap((set, i) => [...set].filter((j) => j > i).map((j) => [i, j] as [number, number]));
  // The result depends on where nodes start, so start from several fixed orders
  // and keep the drawing with the fewest crossings, then the truest distances.
  let p: number[][] = [];
  let best = Infinity;
  let seed = 7;
  const order = nodes.map((_, i) => i);
  for (let attempt = 0; attempt < (n > 40 ? 1 : 24); attempt++) {
    const start: number[][] = [];
    order.forEach((node, i) => {
      const angle = (2 * Math.PI * i) / n - Math.PI / 2;
      start[node] = [Math.cos(angle) * (n / 4), Math.sin(angle) * (n / 4)];
    });
    const settled = settle(start, hops);
    const cost = Math.round((tangles(settled, lines) * 1000 + stress(settled, hops)) * 1000);
    if (cost < best) { best = cost; p = settled; }
    for (let i = n - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const k = seed % (i + 1);
      [order[i], order[k]] = [order[k], order[i]];
    }
  }

  // Turn the longest direction to the horizontal.
  const mean = [0, 1].map((c) => p.reduce((s, q) => s + q[c], 0) / n);
  let [xx, xy, yy] = [0, 0, 0];
  for (const q of p) {
    const [dx, dy] = [q[0] - mean[0], q[1] - mean[1]];
    xx += dx * dx; xy += dx * dy; yy += dy * dy;
  }
  const turn = -0.5 * Math.atan2(2 * xy, xx - yy);
  let turned = p.map(([x, y]) => {
    const [dx, dy] = [x - mean[0], y - mean[1]];
    return [dx * Math.cos(turn) - dy * Math.sin(turn), dx * Math.sin(turn) + dy * Math.cos(turn)];
  });
  // Directed edges should mostly point right; otherwise the first node goes on the left.
  const rightward = edges.reduce((sum, [a, b]) => {
    const [i, j] = [at.get(a), at.get(b)];
    return i === undefined || j === undefined ? sum : sum + turned[j][0] - turned[i][0];
  }, 0);
  if (Math.abs(rightward) > 1e-6 ? rightward < 0 : n > 0 && turned[0][0] > 0) turned = turned.map(([x, y]) => [-x, y]);

  const range = (c: number) => {
    const v = turned.map((q) => q[c]);
    return [Math.min(...v), Math.max(...v)];
  };
  const [x0, x1] = range(0);
  const [y0, y1] = range(1);
  const fitX = (GRAPH_WIDTH - 2 * MARGIN_X) / Math.max(x1 - x0, 1e-3);
  const fitY = (GRAPH_HEIGHT - 2 * MARGIN_Y) / Math.max(y1 - y0, 1e-3);
  const both = Math.min(fitX, fitY);
  // Stretch the roomier side a little, so a graph uses the width it has.
  const [kx, ky] = [Math.min(fitX, both * 1.5), Math.min(fitY, both * 1.5)];
  const placed = turned.map(([x, y]) => [
    Math.round((GRAPH_WIDTH / 2 + (x - (x0 + x1) / 2) * kx) * 100) / 100,
    Math.round((GRAPH_HEIGHT / 2 + (y - (y0 + y1) / 2) * ky) * 100) / 100,
  ]);
  return new Map(nodes.map((k, i) => {
    const [x, y] = placed[i];
    // How closely an edge leaves in this direction, 1 being exactly along it.
    const toward = (ux: number, uy: number) => Math.max(-1, ...[...near[i]].map((j) => {
      const [dx, dy] = [placed[j][0] - x, placed[j][1] - y];
      return (ux * dx + uy * dy) / (Math.hypot(dx, dy) || 1);
    }));
    const flip = toward(0, -1) > 0.45 && toward(0, 1) < toward(0, -1);
    const sides: [number, number][] = [[0, flip ? -1 : 1], [1, 0], [-1, 0]];
    const free = sides.map(([ux, uy]) => toward(ux, uy));
    // Above or below reads best; go beside the node only when an edge is in the way.
    const side = free[0] < 0.8 ? sides[0] : sides[free.indexOf(Math.min(...free))];
    return [k, { x, y, flip, side }];
  }));
}

/** Moves nodes until their distances are as close to `hops` as they get. */
function settle(start: number[][], hops: number[][]): number[][] {
  let p = start;
  for (let round = 0; round < 200; round++) {
    p = p.map(([x, y], i) => {
      let [sx, sy, sum] = [0, 0, 0];
      for (let j = 0; j < p.length; j++) {
        if (j === i) continue;
        const [dx, dy] = [x - p[j][0], y - p[j][1]];
        const len = Math.hypot(dx, dy) || 1e-6;
        const w = 1 / hops[i][j] ** 2;
        sx += w * (p[j][0] + (dx / len) * hops[i][j]);
        sy += w * (p[j][1] + (dy / len) * hops[i][j]);
        sum += w;
      }
      // Half steps: moving every node at once can otherwise swing back and forth.
      return sum ? [(x + sx / sum) / 2, (y + sy / sum) / 2] : [x, y];
    });
  }
  return p;
}

function stress(p: number[][], hops: number[][]): number {
  let total = 0;
  for (let i = 0; i < p.length; i++) {
    for (let j = i + 1; j < p.length; j++) {
      total += (Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]) / hops[i][j] - 1) ** 2;
    }
  }
  return total;
}

/** Edges that cross, and edges that run through a node they do not join. */
function tangles(p: number[][], lines: [number, number][]): number {
  const side = (a: number[], b: number[], c: number[]) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  let count = 0;
  lines.forEach(([a, b], i) => {
    for (const [c, d] of lines.slice(i + 1)) {
      if (a === c || a === d || b === c || b === d) continue;
      if (side(p[a], p[b], p[c]) !== side(p[a], p[b], p[d]) && side(p[c], p[d], p[a]) !== side(p[c], p[d], p[b])) count += 1;
    }
    const [dx, dy] = [p[b][0] - p[a][0], p[b][1] - p[a][1]];
    const len2 = dx * dx + dy * dy || 1;
    p.forEach((q, k) => {
      if (k === a || k === b) return;
      const t = ((q[0] - p[a][0]) * dx + (q[1] - p[a][1]) * dy) / len2;
      if (t > 0 && t < 1 && Math.hypot(p[a][0] + t * dx - q[0], p[a][1] + t * dy - q[1]) < 0.3) count += 1;
    });
  });
  return count;
}
