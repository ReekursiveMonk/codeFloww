import { useEffect, useRef } from 'react';
import { fieldSettings, particleCount, watchTier, type FieldMode, type FieldSettings, type MotionTier } from '../../fx/motionTier';
import { Network, NetworkRenderer, readPalette } from '../../fx/particles';

interface Props {
  /** Live: the landing page's moving network. Ambient: a quiet backdrop behind work. */
  mode: FieldMode;
  className?: string;
  seed?: number;
  /** Each change fires one bright pulse, so the network can move in step with something real. */
  beat?: number;
  /** Where beats start, as fractions of the canvas width and height. */
  beatFrom?: [number, number];
  /** Rest the animation (the last frame stays), e.g. while the learner steps through code. */
  paused?: boolean;
}

interface FieldHandle { stop(): void; spark(at?: [number, number]): void; pause(paused: boolean): void }

/**
 * A decorative canvas. React only mounts it; the animation runs outside React
 * state, so it never causes a re-render. It stops when the tab is hidden or the
 * canvas is off-screen, and draws one still frame when motion is reduced.
 */
export function ParticleField({ mode, className, seed = 7, beat, beatFrom, paused = false }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const handle = useRef<FieldHandle | null>(null);
  useEffect(() => {
    if (!ref.current) return undefined;
    const field = runField(ref.current, mode, seed);
    handle.current = field;
    return () => { field.stop(); handle.current = null; };
  }, [mode, seed]);
  useEffect(() => { handle.current?.pause(paused); }, [paused, mode, seed]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (beat !== undefined) handle.current?.spark(beatFrom);
    // beatFrom is read at the moment of the beat; it does not trigger one.
  }, [beat]);
  return <canvas ref={ref} className={`fx-field fx-${mode}${className ? ` ${className}` : ''}`} aria-hidden="true" />;
}

/** Starts the field on a canvas. `stop` releases everything; `spark` fires one extra pulse. */
export function runField(canvas: HTMLCanvasElement, mode: FieldMode, seed: number): FieldHandle {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { stop() {}, spark() {}, pause() {} };

  const net = new Network(seed);
  const renderer = new NetworkRenderer();
  renderer.setPalette(readPalette(canvas));

  let tier: MotionTier = 'desktop';
  let settings: FieldSettings = fieldSettings(tier, mode);
  let width = 0;
  let height = 0;
  let dpr = 1;
  let onScreen = true;
  let resting = false;
  let frame = 0;
  let last = 0;
  // Frame cost, reported on the element for performance checks; written rarely.
  let costTotal = 0;
  let costFrames = 0;

  const running = () => settings.fps > 0 && onScreen && !resting && !document.hidden && width > 0 && height > 0;

  function paint(dt: number) {
    const started = performance.now();
    if (dt > 0) net.advance(dt, settings);
    renderer.draw(ctx!, net, settings, dpr);
    if (dt > 0) net.flow(dt, settings);
    costTotal += performance.now() - started;
    if (++costFrames >= 30) {
      canvas.dataset.frameMs = (costTotal / costFrames).toFixed(2);
      costTotal = 0;
      costFrames = 0;
    }
  }

  // Adaptive load: if the device cannot keep up, ease off instead of stuttering.
  let windowStart = 0;
  let windowPaints = 0;
  let easedOff = 0;
  function adapt(now: number) {
    if (!windowStart) { windowStart = now; windowPaints = 0; return; }
    windowPaints++;
    if (now - windowStart < 2000) return;
    const achieved = (windowPaints * 1000) / (now - windowStart);
    windowStart = now;
    windowPaints = 0;
    if (easedOff >= 2 || achieved >= settings.fps * 0.8) return;
    easedOff++;
    settings = {
      ...settings,
      fps: Math.max(20, Math.round(settings.fps / 2)),
      density: settings.density * 0.75,
      maxParticles: Math.max(settings.minParticles, Math.round(settings.maxParticles * 0.75)),
      pulses: Math.max(1, settings.pulses - 2),
    };
    canvas.dataset.easedOff = String(easedOff);
    net.resize(width, height, particleCount(settings, width, height));
    canvas.dataset.particles = String(net.count);
  }

  function loop(now: number) {
    frame = 0;
    if (!running()) return;
    frame = requestAnimationFrame(loop);
    const interval = 1000 / settings.fps;
    if (last && now - last < interval - 1) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    paint(dt);
    adapt(now);
  }

  function schedule() {
    canvas.dataset.running = String(running());
    if (running()) {
      if (!frame) { last = 0; windowStart = 0; frame = requestAnimationFrame(loop); }
    } else {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      // Still or paused fields keep their last picture, so the identity never disappears.
      if (settings.fps === 0 && width > 0) paint(0);
    }
  }

  function fit() {
    const box = canvas.getBoundingClientRect();
    width = Math.max(0, Math.round(box.width));
    height = Math.max(0, Math.round(box.height));
    dpr = Math.min(window.devicePixelRatio || 1, settings.maxDpr);
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    net.resize(width, height, particleCount(settings, width, height));
    canvas.dataset.tier = tier;
    canvas.dataset.particles = String(net.count);
    if (width > 0) paint(0);
    schedule();
  }

  const stopTier = watchTier((next) => {
    tier = next;
    settings = fieldSettings(tier, mode);
    easedOff = 0;
    delete canvas.dataset.easedOff;
    fit();
  });

  const resize = new ResizeObserver(() => fit());
  resize.observe(canvas);

  const visibility = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    schedule();
  });
  visibility.observe(canvas);

  const onVisibility = () => schedule();
  document.addEventListener('visibilitychange', onVisibility);

  // The theme lives on <html>; recolour when it changes.
  const theme = new MutationObserver(() => {
    renderer.setPalette(readPalette(canvas));
    if (width > 0) paint(0);
  });
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  return {
    stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      stopTier();
      resize.disconnect();
      visibility.disconnect();
      theme.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    },
    pause(next) {
      if (next === resting) return;
      resting = next;
      schedule();
    },
    spark(at) {
      // Only a moving field can carry a pulse; a still or paused one ignores beats.
      if (!running() || settings.pulses === 0) return;
      net.spark(settings, 4, at ? at[0] * width : undefined, at ? at[1] * height : undefined);
      canvas.dataset.sparks = String((Number(canvas.dataset.sparks) || 0) + 1);
    },
  };
}
