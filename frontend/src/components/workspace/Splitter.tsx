import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

const KEY = 'codeflow-split';
export const SPLIT = { min: 28, max: 65, start: 42 };
const clamp = (n: number) => Math.min(SPLIT.max, Math.max(SPLIT.min, Math.round(n * 10) / 10));

/** The editor's share of the width, in percent, remembered in this browser. */
export function useSplit(): [number, (value: number) => void] {
  const [split, setSplit] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(KEY));
      if (saved) return clamp(saved);
    } catch { /* storage blocked: use the default */ }
    return SPLIT.start;
  });
  return [split, (value) => {
    setSplit(clamp(value));
    try { localStorage.setItem(KEY, String(clamp(value))); } catch { /* lasts this visit only */ }
  }];
}

/** The line between editor and visualization: drag it, use the arrow keys, or double-click to reset. */
export function Splitter({ value, onChange }: { value: number; onChange(value: number): void }) {
  const dragging = useRef(false);
  function move(event: PointerEvent<HTMLDivElement>) {
    const grid = event.currentTarget.parentElement;
    if (!dragging.current || !grid) return;
    const box = grid.getBoundingClientRect();
    onChange(((event.clientX - box.left) / box.width) * 100);
  }
  function key(event: KeyboardEvent) {
    const to = { ArrowLeft: value - 2, ArrowRight: value + 2, Home: SPLIT.min, End: SPLIT.max }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    onChange(to);
  }
  return (
    <div className="ws-splitter" role="separator" aria-orientation="vertical" aria-label="Editor width" tabIndex={0}
      aria-valuenow={Math.round(value)} aria-valuemin={SPLIT.min} aria-valuemax={SPLIT.max} title="Drag to resize, double-click to reset"
      onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={move} onPointerUp={() => { dragging.current = false; }} onPointerCancel={() => { dragging.current = false; }}
      onDoubleClick={() => onChange(SPLIT.start)} onKeyDown={key} />
  );
}
