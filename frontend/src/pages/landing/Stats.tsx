import { useEffect, useMemo, useRef, useState } from 'react';
import { Reveal } from '../../components/story/Reveal';
import { Split } from '../../components/story/Split';
import { loadAlgorithms } from '../../data/algorithms';
import { SAMPLES } from '../../data/catalog';
import { LANGUAGES } from '../../data/languages';
import { prefersReducedMotion } from '../../fx/scroll';
import { exampleTrace } from './shared';

/** Counts up as it scrolls from the bottom edge to the middle of the window. */
function Count({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [part, setPart] = useState(() => (prefersReducedMotion() ? 1 : 0));
  useEffect(() => {
    if (prefersReducedMotion()) return undefined;
    let frame = 0;
    const read = () => {
      frame = 0;
      const box = ref.current?.getBoundingClientRect();
      if (!box) return;
      const [from, to] = [window.innerHeight, window.innerHeight / 2 - box.height / 2];
      setPart((old) => Math.max(old, Math.min(1, Math.max(0, (from - box.top) / (from - to)))));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(read); };
    read();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule); };
  }, []);
  return <span ref={ref}><span aria-hidden="true">{Math.round(part * value)}</span><span className="sr-only">{value}</span></span>;
}

/** Every number is counted from what ships with the app, not typed in. */
export function Stats() {
  const [algorithms, setAlgorithms] = useState<number | null>(null);
  useEffect(() => { void loadAlgorithms().then((all) => setAlgorithms(all.length)); }, []);
  const steps = useMemo(() => SAMPLES.reduce((n, s) => n + exampleTrace(s.id).steps.length, 0), []);
  const stats: [number, string][] = [
    [algorithms ?? 0, 'algorithms to explore'],
    [LANGUAGES.length, 'languages, each run for real'],
    [SAMPLES.length, 'recorded examples'],
    [steps, 'recorded steps in those examples'],
  ];
  return (
    <section className="shell stats-wrap" aria-labelledby="stats-title">
      <Reveal className="stats ink">
        <p className="eyebrow">By the numbers</p>
        <h2 id="stats-title" tabIndex={-1}><Split text="All of it real, all of it yours to step through." /></h2>
        <ul>
          {stats.map(([value, label], i) => <Reveal as="li" key={label} delay={i * 90}><strong><Count value={value} /></strong><p>{label}</p></Reveal>)}
        </ul>
      </Reveal>
    </section>
  );
}
