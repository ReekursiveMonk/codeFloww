import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { prefersReducedMotion } from '../../fx/scroll';

/**
 * A headline that slides up out of its own line, once, when it is first seen.
 * `lines` are shown one per row; otherwise every word is its own piece and the
 * text wraps as usual. `ready` holds it back (until the intro has left).
 */
export function Split({ text, lines, stagger = lines ? 110 : 35, delay = 0, ready = true, soft }: {
  text?: string; lines?: string[]; stagger?: number; delay?: number; ready?: boolean;
  /** Words from this index on are drawn quieter. */
  soft?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || seen) return undefined;
    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined; }
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setSeen(true); watch.disconnect(); } }, { threshold: 0.2 });
    watch.observe(element);
    return () => watch.disconnect();
  }, [seen]);
  const pieces = lines ?? (text ?? '').split(' ');
  return (
    <span ref={ref} className={`split${lines ? ' is-lines' : ''}${seen && ready ? ' is-shown' : ''}`} style={{ '--delay': `${delay}ms`, '--stagger': `${stagger}ms` } as CSSProperties}>
      {pieces.map((piece, i) => (
        <span key={i}>{i > 0 ? ' ' : ''}<span className={`split-clip${soft !== undefined && i >= soft ? ' is-soft' : ''}`}><span style={{ '--i': i } as CSSProperties}>{piece}</span></span></span>
      ))}
    </span>
  );
}
