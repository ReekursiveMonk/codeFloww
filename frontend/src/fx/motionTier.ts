/**
 * How much motion this device gets. Pure functions first, so the choice is
 * testable without a browser; a small watcher at the end connects them to one.
 *
 * Every tier keeps the visual identity. Phones get fewer particles at a lower
 * frame rate, not a blank background; reduced motion gets one still frame.
 */

export type MotionTier = 'desktop' | 'tablet' | 'mobile' | 'reduced';
/** Live: the landing page's moving network. Ambient: a quiet backdrop behind work. */
export type FieldMode = 'live' | 'ambient';

export interface DeviceHints {
  width: number;
  reducedMotion: boolean;
  /** A touch screen as the main pointer. */
  coarsePointer: boolean;
  /** navigator.hardwareConcurrency, when known. */
  cores?: number;
  /** The browser asked for less data (Save-Data). */
  saveData?: boolean;
}

export function chooseTier(d: DeviceHints): MotionTier {
  if (d.reducedMotion) return 'reduced';
  // Data saving gets the lightest moving tier, never a blank one.
  if (d.saveData) return 'mobile';
  const bySize: MotionTier = d.width < 760 ? 'mobile' : d.width < 1280 || d.coarsePointer ? 'tablet' : 'desktop';
  // A weak processor steps down one tier rather than straight to the lightest.
  if (d.cores !== undefined && d.cores <= 2) return bySize === 'desktop' ? 'tablet' : 'mobile';
  return bySize;
}

export interface FieldSettings {
  /** Particles per million CSS pixels of canvas, before the cap. */
  density: number;
  maxParticles: number;
  minParticles: number;
  /** Frames per second; 0 draws a single still frame. */
  fps: number;
  /** Device pixel ratio is clamped to this. */
  maxDpr: number;
  /** Longest link, in CSS pixels, for a particle at full depth. */
  linkDistance: number;
  /** Pulses travelling along links at once. */
  pulses: number;
  /** CSS pixels per second for the nearest layer; farther layers move less. */
  drift: number;
  /** Overall opacity of the drawing. */
  opacity: number;
}

const LIVE: Record<MotionTier, FieldSettings> = {
  desktop: { density: 115, maxParticles: 150, minParticles: 50, fps: 60, maxDpr: 2, linkDistance: 175, pulses: 8, drift: 14, opacity: 1 },
  tablet: { density: 105, maxParticles: 90, minParticles: 36, fps: 60, maxDpr: 1.5, linkDistance: 160, pulses: 5, drift: 12, opacity: 1 },
  mobile: { density: 125, maxParticles: 48, minParticles: 28, fps: 30, maxDpr: 1.5, linkDistance: 140, pulses: 3, drift: 10, opacity: 1 },
  reduced: { density: 105, maxParticles: 90, minParticles: 30, fps: 0, maxDpr: 1.5, linkDistance: 160, pulses: 0, drift: 0, opacity: 0.9 },
};

/** Ambient stays out of the way of code: fewer, slower, dimmer, rarely pulsing. */
const AMBIENT: Record<MotionTier, FieldSettings> = {
  desktop: { density: 40, maxParticles: 60, minParticles: 20, fps: 30, maxDpr: 1.5, linkDistance: 150, pulses: 2, drift: 5, opacity: 0.45 },
  tablet: { density: 35, maxParticles: 36, minParticles: 16, fps: 24, maxDpr: 1.25, linkDistance: 125, pulses: 1, drift: 4, opacity: 0.4 },
  mobile: { density: 35, maxParticles: 18, minParticles: 10, fps: 20, maxDpr: 1, linkDistance: 110, pulses: 1, drift: 3, opacity: 0.35 },
  reduced: { density: 35, maxParticles: 36, minParticles: 12, fps: 0, maxDpr: 1.25, linkDistance: 125, pulses: 0, drift: 0, opacity: 0.35 },
};

export function fieldSettings(tier: MotionTier, mode: FieldMode): FieldSettings {
  return (mode === 'live' ? LIVE : AMBIENT)[tier];
}

/** How many particles a canvas of this size gets. */
export function particleCount(settings: FieldSettings, width: number, height: number): number {
  const byArea = Math.round((width * height / 1_000_000) * settings.density);
  return Math.max(settings.minParticles, Math.min(settings.maxParticles, byArea));
}

/** Reads the current device. Browser only. */
export function readDevice(): DeviceHints {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return {
    width: window.innerWidth,
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    cores: navigator.hardwareConcurrency || undefined,
    saveData: connection?.saveData === true,
  };
}

/** Calls `onChange` with the tier now and whenever it changes. Returns a stop function. */
export function watchTier(onChange: (tier: MotionTier) => void): () => void {
  let current = chooseTier(readDevice());
  onChange(current);
  const check = () => {
    const next = chooseTier(readDevice());
    if (next !== current) { current = next; onChange(next); }
  };
  const queries = ['(prefers-reduced-motion: reduce)', '(pointer: coarse)'].map((q) => window.matchMedia(q));
  queries.forEach((q) => q.addEventListener('change', check));
  let timer = 0;
  const onResize = () => { window.clearTimeout(timer); timer = window.setTimeout(check, 200); };
  window.addEventListener('resize', onResize);
  return () => {
    queries.forEach((q) => q.removeEventListener('change', check));
    window.removeEventListener('resize', onResize);
    window.clearTimeout(timer);
  };
}
