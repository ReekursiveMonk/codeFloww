import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

const SCALES = [3, 2.6, 2.2, 1.8, 1.6, 1.4, 1.25, 1.1, 1, 0.9, 0.8, 0.7, 0.6];

/**
 * Puts a drawing in the middle of the canvas at the largest size that fits.
 *
 * The content is laid out at `canvas width / scale` and then scaled, so text
 * wraps and long lists break onto rows as if the canvas had that size. Sizes
 * are tried from large to small until both width and height fit; content too
 * large for the smallest readable size scrolls instead of shrinking further.
 *
 * While one recording plays in a canvas of one size, the scale only ever goes
 * down: the picture must not grow and shrink from step to step. A new size
 * (panel resize, full screen) or a new recording (`fitKey`) starts over.
 */
export function Stage({ children, max, min = 0.6, fitKey }: { children: ReactNode; max: number; min?: number; fitKey: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const sizer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const settled = useRef({ key: '', at: 0 });

  const fit = useCallback(() => {
    const [box, hold, content] = [outer.current, sizer.current, inner.current];
    if (!box || !hold || !content) return;
    const width = box.offsetWidth;
    const height = box.offsetHeight;
    if (!width || !height) return; // hidden: another tab is showing
    const smallest = width < 520 ? Math.max(min, 0.8) : min;
    const choices = SCALES.filter((s) => s <= max && s >= smallest);
    const key = `${width}x${height}|${fitKey}|${choices.length}`;
    let at = settled.current.key === key ? settled.current.at : 0;
    for (; ; at++) {
      const scale = choices[at];
      content.style.width = `${width / scale}px`;
      content.style.setProperty('--stage-scale', String(scale));
      const fits = content.scrollWidth <= content.clientWidth + 1 && content.offsetHeight * scale <= height + 0.5;
      if (fits || at === choices.length - 1) break;
    }
    settled.current = { key, at };
    const scale = choices[at];
    content.style.transform = `scale(${scale})`;
    hold.style.width = `${Math.max(width, content.scrollWidth * scale > width + 1 ? content.scrollWidth * scale : 0)}px`;
    hold.style.height = `${content.offsetHeight * scale}px`;
  }, [fitKey, max, min]);

  useLayoutEffect(fit); // after every step
  useEffect(() => {
    // The canvas was resized, or a drawing that loads on demand arrived.
    const watch = new ResizeObserver(fit);
    if (outer.current) watch.observe(outer.current);
    if (inner.current) watch.observe(inner.current);
    return () => watch.disconnect();
  }, [fit]);

  return (
    <div ref={outer} className="stagebox">
      <div ref={sizer} className="stagebox-size">
        <div ref={inner} className="stagebox-content">{children}</div>
      </div>
    </div>
  );
}
