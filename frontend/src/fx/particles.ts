/**
 * The background network: drifting nodes at three depths, links that glow when
 * nodes come close, and pulses that flow from node to node.
 *
 * `Network` is the simulation and touches no browser API, so it runs in tests.
 * `NetworkRenderer` draws it on a 2D canvas. Nothing here allocates per frame:
 * positions live in typed arrays, neighbours come from a spatial grid, and glows
 * are pre-rendered sprites rather than per-frame shadows.
 */
import type { FieldSettings } from './motionTier';

/** A small seeded generator, so a given seed always gives the same network. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Depth runs from far (0.25) to near (1). Near nodes are larger, brighter and faster. */
const DEPTHS = [0.3, 0.6, 1];

export interface Pulse { from: number; to: number; t: number; speed: number; hops: number }

export class Network {
  width = 0;
  height = 0;
  count = 0;
  x = new Float32Array(0);
  y = new Float32Array(0);
  z = new Float32Array(0);
  vx = new Float32Array(0);
  vy = new Float32Array(0);
  pulses: Pulse[] = [];
  /** Extra pulses fired on demand (a demo step), on top of the ambient ones. */
  sparks: Pulse[] = [];
  private random: () => number;
  // Spatial grid: cell heads and a next-pointer per particle.
  private cell = 1;
  private cols = 0;
  private rows = 0;
  private heads = new Int32Array(0);
  private next = new Int32Array(0);

  constructor(seed = 7) {
    this.random = rng(seed);
  }

  private grow(capacity: number) {
    if (capacity <= this.x.length) return;
    const copy = (a: Float32Array) => { const b = new Float32Array(capacity); b.set(a); return b; };
    this.x = copy(this.x); this.y = copy(this.y); this.z = copy(this.z);
    this.vx = copy(this.vx); this.vy = copy(this.vy);
    this.next = new Int32Array(capacity);
  }

  private spawn(i: number) {
    const r = this.random;
    this.x[i] = r() * this.width;
    this.y[i] = r() * this.height;
    this.z[i] = DEPTHS[Math.floor(r() * DEPTHS.length)] * (0.85 + r() * 0.15);
    const angle = r() * Math.PI * 2;
    const speed = 0.35 + r() * 0.65;
    this.vx[i] = Math.cos(angle) * speed;
    this.vy[i] = Math.sin(angle) * speed;
  }

  /** Fits the network to a new size and particle count, keeping existing nodes in place. */
  resize(width: number, height: number, count: number) {
    if (this.width > 0 && this.height > 0 && (width !== this.width || height !== this.height)) {
      const sx = width / this.width;
      const sy = height / this.height;
      for (let i = 0; i < this.count; i++) { this.x[i] *= sx; this.y[i] *= sy; }
    }
    this.width = width;
    this.height = height;
    this.grow(count);
    for (let i = this.count; i < count; i++) this.spawn(i);
    this.count = count;
    this.pulses = this.pulses.filter((p) => p.from < count && p.to < count);
    this.sparks = this.sparks.filter((p) => p.from < count && p.to < count);
  }

  /**
   * Fires one extra, faster pulse from a node near `(atX, atY)` (CSS pixels), or
   * from a random node. At most `max` sparks travel at once.
   */
  spark(settings: FieldSettings, max = 4, atX?: number, atY?: number) {
    if (this.count < 2 || this.sparks.length >= max) return;
    let from = Math.floor(this.random() * this.count);
    if (atX !== undefined && atY !== undefined) {
      let best = Infinity;
      for (let i = 0; i < this.count; i++) {
        const d = (this.x[i] - atX) ** 2 + (this.y[i] - atY) ** 2;
        if (d < best) { best = d; from = i; }
      }
    }
    const options = this.neighbours(from, settings.linkDistance, this.scratch);
    if (!options.length) return;
    this.sparks.push({ from, to: options[Math.floor(this.random() * options.length)], t: 0, speed: 1.6, hops: 5 });
  }

  private buildGrid(cell: number) {
    this.cell = Math.max(1, cell);
    this.cols = Math.max(1, Math.ceil(this.width / this.cell));
    this.rows = Math.max(1, Math.ceil(this.height / this.cell));
    const size = this.cols * this.rows;
    if (this.heads.length < size) this.heads = new Int32Array(size);
    this.heads.fill(-1, 0, size);
    for (let i = 0; i < this.count; i++) {
      const c = Math.min(this.cols - 1, Math.max(0, Math.floor(this.x[i] / this.cell)));
      const r = Math.min(this.rows - 1, Math.max(0, Math.floor(this.y[i] / this.cell)));
      const k = r * this.cols + c;
      this.next[i] = this.heads[k];
      this.heads[k] = i;
    }
  }

  /** Longest link between two nodes: far layers link over shorter distances. */
  reach(i: number, j: number, linkDistance: number) {
    return linkDistance * (0.55 + 0.45 * Math.min(this.z[i], this.z[j]));
  }

  /**
   * Calls `visit` once for every linked pair (i < j) with its strength 0..1.
   * Only neighbouring grid cells are searched.
   */
  forEachLink(linkDistance: number, visit: (i: number, j: number, strength: number) => void) {
    this.buildGrid(linkDistance);
    for (let i = 0; i < this.count; i++) {
      const c = Math.min(this.cols - 1, Math.max(0, Math.floor(this.x[i] / this.cell)));
      const r = Math.min(this.rows - 1, Math.max(0, Math.floor(this.y[i] / this.cell)));
      for (let dr = -1; dr <= 1; dr++) {
        const rr = r + dr;
        if (rr < 0 || rr >= this.rows) continue;
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc;
          if (cc < 0 || cc >= this.cols) continue;
          for (let j = this.heads[rr * this.cols + cc]; j !== -1; j = this.next[j]) {
            if (j <= i) continue;
            const dx = this.x[j] - this.x[i];
            const dy = this.y[j] - this.y[i];
            const reach = this.reach(i, j, linkDistance);
            const d2 = dx * dx + dy * dy;
            if (d2 >= reach * reach) continue;
            visit(i, j, 1 - Math.sqrt(d2) / reach);
          }
        }
      }
    }
  }

  /** Neighbours of `i` within reach. Uses the grid from the last forEachLink call. */
  neighbours(i: number, linkDistance: number, out: number[]) {
    out.length = 0;
    const c = Math.min(this.cols - 1, Math.max(0, Math.floor(this.x[i] / this.cell)));
    const r = Math.min(this.rows - 1, Math.max(0, Math.floor(this.y[i] / this.cell)));
    for (let dr = -1; dr <= 1; dr++) {
      const rr = r + dr;
      if (rr < 0 || rr >= this.rows) continue;
      for (let dc = -1; dc <= 1; dc++) {
        const cc = c + dc;
        if (cc < 0 || cc >= this.cols) continue;
        for (let j = this.heads[rr * this.cols + cc]; j !== -1; j = this.next[j]) {
          if (j === i) continue;
          const dx = this.x[j] - this.x[i];
          const dy = this.y[j] - this.y[i];
          const reach = this.reach(i, j, linkDistance);
          if (dx * dx + dy * dy < reach * reach) out.push(j);
        }
      }
    }
    return out;
  }

  /** Moves every node by `dt` seconds; nodes leaving one edge come back at the other. */
  advance(dt: number, settings: FieldSettings) {
    const margin = 24;
    const w = this.width + margin * 2;
    const h = this.height + margin * 2;
    for (let i = 0; i < this.count; i++) {
      const speed = settings.drift * (0.35 + 0.65 * this.z[i]);
      let x = this.x[i] + this.vx[i] * speed * dt + margin;
      let y = this.y[i] + this.vy[i] * speed * dt + margin;
      x = ((x % w) + w) % w;
      y = ((y % h) + h) % h;
      this.x[i] = x - margin;
      this.y[i] = y - margin;
    }
  }

  private scratch: number[] = [];

  /** Moves pulses along their links. Call after forEachLink so the grid is current. */
  flow(dt: number, settings: FieldSettings) {
    const r = this.random;
    while (this.pulses.length < settings.pulses && this.count > 1) {
      const from = Math.floor(r() * this.count);
      const options = this.neighbours(from, settings.linkDistance, this.scratch);
      if (!options.length) break;
      this.pulses.push({ from, to: options[Math.floor(r() * options.length)], t: 0, speed: 0.45 + r() * 0.5, hops: 3 + Math.floor(r() * 6) });
    }
    if (this.pulses.length > settings.pulses) this.pulses.length = settings.pulses;

    this.travel(this.pulses, dt, settings);
    this.travel(this.sparks, dt, settings);
  }

  private travel(list: Pulse[], dt: number, settings: FieldSettings) {
    const r = this.random;
    for (let k = list.length - 1; k >= 0; k--) {
      const p = list[k];
      p.t += p.speed * dt;
      if (p.t < 1) continue;
      // Arrived: carry on to a neighbour, preferring to flow left to right.
      const options = p.hops > 0 ? this.neighbours(p.to, settings.linkDistance, this.scratch).filter((j) => j !== p.from) : [];
      if (!options.length) { list.splice(k, 1); continue; }
      let best = options[0];
      let score = -Infinity;
      for (const j of options) {
        const s = (this.x[j] - this.x[p.to]) + r() * settings.linkDistance * 0.8;
        if (s > score) { score = s; best = j; }
      }
      p.from = p.to; p.to = best; p.t = 0; p.hops -= 1;
    }
  }
}

// ------------------------------------------------------------------ drawing

export interface Palette {
  node: string; // "r g b"
  link: string;
  pulse: string;
  blend: GlobalCompositeOperation;
  strength: number;
}

/** Reads the network colours from the theme's CSS variables. */
export function readPalette(element: Element): Palette {
  const css = getComputedStyle(element);
  const get = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const blend = get('--fx-blend', 'lighter');
  return {
    node: get('--fx-node', '168 190 255'),
    link: get('--fx-link', '110 140 255'),
    pulse: get('--fx-pulse', '225 235 255'),
    blend: (blend === 'lighter' ? 'lighter' : 'source-over') as GlobalCompositeOperation,
    strength: Number(get('--fx-strength', '1')) || 1,
  };
}

function sprite(rgb: string, size: number, core: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  const [r, gg, b] = rgb.split(/\s+/).map(Number);
  g.addColorStop(0, `rgba(${r},${gg},${b},1)`);
  g.addColorStop(core, `rgba(${r},${gg},${b},0.55)`);
  g.addColorStop(1, `rgba(${r},${gg},${b},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

const BUCKETS = 6;

export class NetworkRenderer {
  private nodeSprite: HTMLCanvasElement | null = null;
  private pulseSprite: HTMLCanvasElement | null = null;
  private palette: Palette | null = null;
  /** "r,g,b" forms, built once per palette: some canvases reject space-separated rgb(). */
  private link = '0,0,0';
  private pulse = '0,0,0';
  // Links are grouped by strength so each group is one stroke call.
  private buckets: number[][] = Array.from({ length: BUCKETS }, () => []);

  setPalette(palette: Palette) {
    this.palette = palette;
    this.link = palette.link.trim().split(/\s+/).join(',');
    this.pulse = palette.pulse.trim().split(/\s+/).join(',');
    // Tight cores and short falloff: points of light, not halos.
    this.nodeSprite = sprite(palette.node, 16, 0.35);
    this.pulseSprite = sprite(palette.pulse, 24, 0.3);
  }

  draw(ctx: CanvasRenderingContext2D, net: Network, settings: FieldSettings, dpr: number) {
    const palette = this.palette;
    if (!palette || !this.nodeSprite || !this.pulseSprite) return;
    const strength = palette.strength * settings.opacity;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, net.width, net.height);
    ctx.globalCompositeOperation = palette.blend;

    // Links, faded by distance and by the farther node's depth.
    for (const b of this.buckets) b.length = 0;
    net.forEachLink(settings.linkDistance, (i, j, s) => {
      const depth = Math.min(net.z[i], net.z[j]);
      const k = Math.min(BUCKETS - 1, Math.floor(s * depth * BUCKETS));
      this.buckets[k].push(i, j);
    });
    for (let k = 0; k < BUCKETS; k++) {
      const pairs = this.buckets[k];
      if (!pairs.length) continue;
      const level = (k + 1) / BUCKETS;
      ctx.beginPath();
      for (let p = 0; p < pairs.length; p += 2) {
        ctx.moveTo(net.x[pairs[p]], net.y[pairs[p]]);
        ctx.lineTo(net.x[pairs[p + 1]], net.y[pairs[p + 1]]);
      }
      // Thin lines only: the network is atmosphere, not an effect.
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(${this.link},${(0.05 + 0.4 * level) * strength})`;
      ctx.stroke();
    }

    // Nodes: glow sprites sized and lit by depth.
    for (let i = 0; i < net.count; i++) {
      const z = net.z[i];
      const size = 2.5 + 5.5 * z;
      ctx.globalAlpha = Math.min(1, (0.25 + 0.75 * z) * strength);
      ctx.drawImage(this.nodeSprite, net.x[i] - size / 2, net.y[i] - size / 2, size, size);
    }

    // Pulses: a bright head with a short fading trail along the link.
    for (const p of net.sparks.length ? [...net.pulses, ...net.sparks] : net.pulses) {
      const ax = net.x[p.from], ay = net.y[p.from], bx = net.x[p.to], by = net.y[p.to];
      const hx = ax + (bx - ax) * p.t, hy = ay + (by - ay) * p.t;
      const tail = Math.max(0, p.t - 0.5);
      const tx = ax + (bx - ax) * tail, ty = ay + (by - ay) * tail;
      ctx.globalAlpha = Math.min(1, 0.9 * strength);
      const gradient = ctx.createLinearGradient(tx, ty, hx, hy);
      gradient.addColorStop(0, `rgba(${this.pulse},0)`);
      gradient.addColorStop(1, `rgba(${this.pulse},0.8)`);
      ctx.strokeStyle = gradient;
      ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
      const size = 10;
      ctx.drawImage(this.pulseSprite, hx - size / 2, hy - size / 2, size, size);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}
