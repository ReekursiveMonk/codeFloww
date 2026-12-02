import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { prefersReducedMotion } from '../../fx/scroll';

export type RevealVariant =
  /** Rises a little as it fades in: for blocks of text. */
  | 'rise'
  /** Fades only: for images and large visuals that should not move. */
  | 'fade'
  /** Uncovered from the left edge: for headlines read left to right. */
  | 'wipe'
  /** Children arrive one after another: for lists and steps. */
  | 'sequence';

interface Props {
  variant?: RevealVariant;
  /** Milliseconds before this one starts, after it enters the screen. */
  delay?: number;
  as?: 'div' | 'section' | 'li' | 'ol' | 'ul' | 'p' | 'h2' | 'h3';
  className?: string;
  children: ReactNode;
}

/**
 * Shows its content the first time it scrolls into view, once. With reduced
 * motion, or without IntersectionObserver, it is simply visible.
 */
export function Reveal({ variant = 'rise', delay = 0, as: Tag = 'div', className, children }: Props) {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || shown) return undefined;
    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') { setShown(true); return undefined; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setShown(true); observer.disconnect(); }
    }, { threshold: 0.15, rootMargin: '0px 0px -8% 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown]);
  return (
    <Tag
      ref={ref as never}
      className={`reveal reveal-${variant}${shown ? ' is-shown' : ''}${className ? ` ${className}` : ''}`}
      style={delay ? ({ '--reveal-delay': `${delay}ms` } as CSSProperties) : undefined}
    >
      {children}
    </Tag>
  );
}
