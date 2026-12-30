import { useEffect, useState, type CSSProperties } from 'react';
import { Logo } from '../../components/Icons';
import { pauseLenis } from '../../fx/lenis';
import { prefersReducedMotion } from '../../fx/scroll';

const FILL_MS = 1300;
const SEEN = 'codeflow-intro';
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** The intro plays once per visit: never again on the way back to this page, and not with reduced motion. */
export function introWanted(): boolean {
  if (prefersReducedMotion()) return false;
  try { return sessionStorage.getItem(SEEN) === null; } catch { return false; }
}

/** A short curtain: counts to 100, slides up, and hands over to the page. */
export function Loader({ onDone }: { onDone(): void }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    try { sessionStorage.setItem(SEEN, '1'); } catch { /* it plays again next time */ }
    const root = document.documentElement;
    root.classList.add('is-locked');
    pauseLenis(true);
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / FILL_MS);
      setCount(Math.round(ease(t) * 100));
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => { cancelAnimationFrame(frame); root.classList.remove('is-locked'); pauseLenis(false); };
  }, []);
  const leaving = count === 100;
  // A hidden tab may never finish the slide: the page must not stay covered.
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = window.setTimeout(onDone, 720);
    return () => window.clearTimeout(timer);
  }, [leaving, onDone]);
  return (
    <div className={`loader ink${leaving ? ' is-leaving' : ''}`} role="status" aria-label="Loading CodeFlow">
      <div className="loader-centre" aria-hidden="true"><Logo /><p>Write code. Watch it run.</p></div>
      <div className="loader-progress" aria-hidden="true">
        <span className="loader-track"><span style={{ transform: `scaleX(${count / 100})` } as CSSProperties} /></span>
        <p><span>Loading</span><span>{String(count).padStart(3, '0')}</span></p>
      </div>
    </div>
  );
}
