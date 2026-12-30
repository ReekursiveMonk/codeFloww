import { useEffect, useRef } from 'react';
import type { Trace } from '../../../../shared/trace';
import { arrayViews } from '../../core/arrays';
import { sourceLine } from '../../core/explain';
import { sortView } from '../../core/sorting';
import { prefersReducedMotion } from '../../fx/scroll';
import { STORY_SAMPLE } from './shared';

/** One tile per recorded step: the line that runs, and the list as it stands there. */
interface Tile { step: number; code: string; values: number[]; swapped: number[] }

function tilesOf(trace: Trace): Tile[] {
  return trace.steps.map((step, index) => {
    const view = arrayViews(trace, index, STORY_SAMPLE.hints)[0];
    const sort = view ? sortView(trace, index, view.objectId, STORY_SAMPLE.hints) : null;
    return {
      step: index + 1,
      code: step.event === 'end' ? 'finished' : sourceLine(trace, step.line).trim(),
      values: view?.numeric ?? [],
      swapped: sort?.swapped?.positions ?? [],
    };
  });
}

const TILE_W = 208;
const TILE_H = 116;
const RADIUS = 143;
const DECAY = 0.016;
const IDLE_FRAMES = 120;

const LOOK = {
  light: { base: '#dddbd7', code: 'rgba(17,17,17,.24)', from: '#dc9660', to: '#cf8047', bar: 'rgba(10,10,10,.62)', swap: '#ffffff', note: 'rgba(10,10,10,.6)' },
  dark: { base: '#1a1817', code: 'rgba(255,255,255,.17)', from: '#97501f', to: '#7c4019', bar: 'rgba(255,255,255,.42)', swap: '#f2c39e', note: 'rgba(255,255,255,.55)' },
};

function eachTile(w: number, h: number, tiles: Tile[], draw: (tile: Tile, x: number, y: number) => void) {
  const cols = Math.ceil(w / TILE_W);
  const rows = Math.ceil(h / TILE_H);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) draw(tiles[(r * cols + c) % tiles.length], c * TILE_W, r * TILE_H);
}

/** Where the page's own words are; no code is written behind them. */
type Zone = { left: number; right: number; top: number; bottom: number };

function wordsOf(box: HTMLElement): Zone[] {
  const origin = box.getBoundingClientRect();
  const words = document.querySelectorAll('.hero h1, .hero-lede, .hero-actions, .hero .eyebrow, .hero-side, .hero-foot, .landing-nav .appnav');
  return [...words].map((e) => {
    const r = e.getBoundingClientRect();
    return { left: r.left - origin.left - 12, right: r.right - origin.left + 12, top: r.top - origin.top - 14, bottom: r.bottom - origin.top + 14 };
  });
}

/** The surface: the program as text, in the order its lines really ran. */
function paintCode(g: CanvasRenderingContext2D, w: number, h: number, tiles: Tile[], look: typeof LOOK.light, zones: Zone[]) {
  g.fillStyle = look.base;
  g.fillRect(0, 0, w, h);
  g.fillStyle = look.code;
  g.font = '500 13px "JetBrains Mono", monospace';
  eachTile(w, h, tiles, (tile, x, y) => {
    const line = y + TILE_H / 2;
    if (zones.some((z) => x + 20 < z.right && x + TILE_W - 22 > z.left && line + 9 > z.top && line - 9 < z.bottom)) return;
    g.save();
    g.beginPath(); g.rect(x, y, TILE_W - 22, TILE_H); g.clip();
    g.fillText(tile.code, x + 20, y + TILE_H / 2 + 5);
    g.restore();
  });
}

/** Under it: what each of those lines did, as the recorded list at that step. */
function paintRun(g: CanvasRenderingContext2D, w: number, h: number, tiles: Tile[], look: typeof LOOK.light) {
  const wash = g.createLinearGradient(0, 0, w, h);
  wash.addColorStop(0, look.from);
  wash.addColorStop(1, look.to);
  g.fillStyle = wash;
  g.fillRect(0, 0, w, h);
  const top = Math.max(1, ...tiles.flatMap((t) => t.values));
  g.font = '500 11px "JetBrains Mono", monospace';
  eachTile(w, h, tiles, (tile, x, y) => {
    g.fillStyle = look.note;
    g.fillText(`step ${tile.step}`, x + 20, y + 24);
    tile.values.forEach((value, i) => {
      const height = (value / top) * 58;
      g.fillStyle = tile.swapped.includes(i) ? look.swap : look.bar;
      g.fillRect(x + 20 + i * 24, y + 98 - height, 18, height);
    });
  });
}

/**
 * The hero's background: text on the surface, the run beneath it. The pointer
 * is a soft brush that uncovers the run for a moment. Both pictures are drawn
 * from the same recording, tile for tile. With reduced motion only the text
 * is drawn; without a pointer one slow stroke shows that something is there.
 */
export function LiquidReveal({ trace, ready }: { trace: Trace; ready: boolean }) {
  const base = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const begin = useRef<() => void>(() => {});

  useEffect(() => {
    const [under, over] = [base.current, top.current];
    const box = under?.parentElement;
    if (!under || !over || !box) return undefined;
    const tiles = tilesOf(trace);
    const still = prefersReducedMotion();
    const cover = document.createElement('canvas');
    const brush = document.createElement('canvas');
    const main = over.getContext('2d')!;
    let dpr = 1;
    let radius = RADIUS;

    function paint() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      radius = RADIUS * dpr;
      const { width, height } = box!.getBoundingClientRect();
      if (!width || !height) return;
      const look = document.documentElement.dataset.theme === 'dark' ? LOOK.dark : LOOK.light;
      for (const canvas of [under!, over!, cover]) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
      brush.width = brush.height = Math.ceil(radius * 2);
      const zones = wordsOf(box!);
      for (const [canvas, draw] of [[under!, paintCode], [cover, paintRun]] as const) {
        const g = canvas.getContext('2d')!;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        draw(g, width, height, tiles, look, zones);
      }
    }
    paint();
    const resize = new ResizeObserver(paint);
    resize.observe(box);
    const theme = new MutationObserver(paint);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    let alive = true;
    void document.fonts?.load('500 13px "JetBrains Mono"').then(() => { if (alive) paint(); }, () => {});
    const clean = () => { alive = false; resize.disconnect(); theme.disconnect(); };
    if (still) return clean;

    const points: [number, number][] = [];
    let last: [number, number] | null = null;
    let idle = 0;
    let frame = 0;
    let used = false;

    function stamp(x: number, y: number) {
      const g = brush.getContext('2d')!;
      const size = brush.width;
      const c = size / 2;
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, size, size);
      const soft = g.createRadialGradient(c, c, 0, c, c, radius);
      soft.addColorStop(0, 'rgba(255,255,255,1)');
      soft.addColorStop(0.55, 'rgba(255,255,255,.82)');
      soft.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = soft;
      g.fillRect(0, 0, size, size);
      g.globalCompositeOperation = 'source-in';
      g.drawImage(cover, x - c, y - c, size, size, 0, 0, size, size);
      main.globalCompositeOperation = 'source-over';
      main.drawImage(brush, x - c, y - c);
    }
    function tick() {
      const drawing = points.length > 0;
      idle = drawing ? 0 : idle + 1;
      main.globalCompositeOperation = 'destination-out';
      main.fillStyle = `rgba(0,0,0,${drawing ? DECAY : Math.min(DECAY + idle * 0.004, 0.5)})`;
      main.fillRect(0, 0, over!.width, over!.height);
      for (const [x, y] of points.splice(0)) stamp(x, y);
      if (idle >= IDLE_FRAMES) { main.clearRect(0, 0, over!.width, over!.height); frame = 0; return; } // rests until the next move
      frame = requestAnimationFrame(tick);
    }
    function moveTo(clientX: number, clientY: number) {
      const rect = over!.getBoundingClientRect();
      const x = (clientX - rect.left) * dpr;
      const y = (clientY - rect.top) * dpr;
      if (x < -radius || y < -radius || x > over!.width + radius || y > over!.height + radius) { last = null; return; }
      if (last) {
        const distance = Math.hypot(x - last[0], y - last[1]);
        const n = Math.min(Math.ceil(distance / Math.max(radius * 0.3, 1)), 60);
        for (let i = 1; i <= n; i++) points.push([last[0] + ((x - last[0]) * i) / n, last[1] + ((y - last[1]) * i) / n]);
      } else points.push([x, y]);
      last = [x, y];
      if (!frame) frame = requestAnimationFrame(tick);
    }
    const onMove = (e: PointerEvent) => { if (e.pointerType !== 'touch') { if (!used) last = null; used = true; moveTo(e.clientX, e.clientY); } };
    window.addEventListener('pointermove', onMove, { passive: true });

    let stroke = 0;
    begin.current = () => {
      const start = performance.now();
      stroke = requestAnimationFrame(function step(now) {
        const t = (now - start - 900) / 2200;
        if (used || t > 1) { if (!used) last = null; return; }
        if (t >= 0) {
          const rect = over!.getBoundingClientRect();
          moveTo(rect.left + rect.width * (0.34 + 0.62 * t), rect.top + rect.height * (0.78 - 0.3 * Math.sin(t * Math.PI)));
        }
        stroke = requestAnimationFrame(step);
      });
    };
    return () => { clean(); cancelAnimationFrame(frame); cancelAnimationFrame(stroke); window.removeEventListener('pointermove', onMove); };
  }, [trace]);

  useEffect(() => { if (ready) begin.current(); }, [ready]);

  return (
    <div className="liquid" aria-hidden="true">
      <canvas ref={base} />
      <canvas ref={top} />
    </div>
  );
}
