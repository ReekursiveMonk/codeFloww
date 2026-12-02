import { useEffect, useRef, useState } from 'react';
import { stepFor, trackProgress, type ProgressMode } from '../fx/scroll';

/**
 * Attach to an element to receive its scroll progress as the CSS variable `--p`.
 * With `steps`, also returns which of those steps the scroll is on, as React
 * state that changes only when the step changes (not on every scroll frame).
 */
export function useScrollProgress<T extends HTMLElement>(mode: ProgressMode, steps?: number) {
  const ref = useRef<T>(null);
  const [step, setStep] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    return trackProgress(element, mode, steps
      ? (progress) => setStep((current) => {
        const next = stepFor(progress, steps);
        return next === current ? current : next;
      })
      : undefined);
  }, [mode, steps]);
  return { ref, step };
}
