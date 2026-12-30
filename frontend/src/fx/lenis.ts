import Lenis from 'lenis';
import { prefersReducedMotion } from './scroll';

let active: Lenis | null = null;

/** Smooth wheel scrolling for the landing page only. Off with reduced motion. Returns a stop function. */
export function startLenis(): () => void {
  if (prefersReducedMotion()) return () => {};
  const lenis = new Lenis({ smoothWheel: true });
  active = lenis;
  let frame = requestAnimationFrame(function step(time) {
    lenis.raf(time);
    frame = requestAnimationFrame(step);
  });
  return () => { cancelAnimationFrame(frame); lenis.destroy(); if (active === lenis) active = null; };
}

export function pauseLenis(paused: boolean): void {
  if (paused) active?.stop(); else active?.start();
}

export function scrollToElement(target: HTMLElement): void {
  const room = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
  if (active) active.scrollTo(target, { offset: -room });
  else target.scrollIntoView({ behavior: 'auto', block: 'start' });
}
