/**
 * Scroll progress for the story, without taking over scrolling.
 *
 * The browser scrolls normally. One passive listener notes that the page moved;
 * on the next animation frame, only sections on (or near) the screen are
 * measured, all reads first and all writes after, and each gets a progress
 * value from 0 to 1 as the CSS variable `--p` (and an optional callback).
 * Everything visual is driven from that value with transform and opacity.
 */

export type ProgressMode =
  /** 0 as the element's top enters at the bottom, 1 as its bottom leaves at the top. */
  | 'through'
  /** For a tall section with a sticky child: 0 when it pins, 1 when it unpins. */
  | 'pinned'
  /** 0 as the top enters at the bottom, 1 once the top reaches 35% from the top. */
  | 'enter';

export interface Box { top: number; height: number }

const clamp = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/** Pure: progress for a box measured against a viewport of `vh` pixels. */
export function progressFor(mode: ProgressMode, box: Box, vh: number): number {
  if (mode === 'through') return clamp((vh - box.top) / (vh + box.height));
  if (mode === 'enter') return clamp((vh - box.top) / (vh * 0.65));
  const travel = box.height - vh;
  return travel <= 0 ? (box.top <= 0 ? 1 : 0) : clamp(-box.top / travel);
}

/** Pure: progress as one of `steps` whole positions (0 .. steps - 1). */
export function stepFor(progress: number, steps: number): number {
  if (steps <= 1) return 0;
  return Math.min(steps - 1, Math.floor(progress * steps));
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface Entry {
  element: HTMLElement;
  mode: ProgressMode;
  onProgress?: (progress: number) => void;
  near: boolean;
  last: number;
}

const entries = new Set<Entry>();
let frame = 0;
let observer: IntersectionObserver | null = null;

function update() {
  frame = 0;
  const vh = window.innerHeight;
  // Read every box first, then write, so the browser lays out once.
  const measured: [Entry, number][] = [];
  for (const entry of entries) {
    if (!entry.near) continue;
    const rect = entry.element.getBoundingClientRect();
    measured.push([entry, progressFor(entry.mode, rect, vh)]);
  }
  for (const [entry, progress] of measured) {
    if (Math.abs(progress - entry.last) < 0.0005) continue;
    entry.last = progress;
    entry.element.style.setProperty('--p', progress.toFixed(4));
    entry.onProgress?.(progress);
  }
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(update);
}

function ensureListening() {
  if (observer) return;
  observer = new IntersectionObserver((records) => {
    for (const record of records) {
      for (const entry of entries) if (entry.element === record.target) entry.near = record.isIntersecting;
    }
    schedule();
  }, { rootMargin: '25% 0px' });
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
}

function stopListening() {
  if (!observer || entries.size) return;
  observer.disconnect();
  observer = null;
  window.removeEventListener('scroll', schedule);
  window.removeEventListener('resize', schedule);
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
}

/**
 * Tracks an element's scroll progress. With reduced motion the element is set
 * to its finished state (1) once and never tracked, so nothing scrubs.
 * Returns a function that stops tracking.
 */
export function trackProgress(element: HTMLElement, mode: ProgressMode, onProgress?: (progress: number) => void): () => void {
  if (prefersReducedMotion()) {
    element.style.setProperty('--p', '1');
    onProgress?.(1);
    return () => {};
  }
  ensureListening();
  const entry: Entry = { element, mode, onProgress, near: false, last: -1 };
  entries.add(entry);
  observer!.observe(element);
  return () => {
    entries.delete(entry);
    observer?.unobserve(element);
    stopListening();
  };
}
