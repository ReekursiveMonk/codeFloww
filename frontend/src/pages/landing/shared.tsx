import { memo, useEffect, useRef, useState } from 'react';
import type { Trace } from '../../../../shared/trace';
import { ArrayViz } from '../../components/viz/ArrayViz';
import { arrayViews } from '../../core/arrays';
import { tokenizeLine } from '../../core/highlight';
import { sortView } from '../../core/sorting';
import { findSample } from '../../data/catalog';
import { recordedTrace } from '../../data/traces';

/** The story's running example: the real recorded bubble sort, loaded once. */
export const STORY_SAMPLE = findSample('bubble-sort');
let cached: Trace | null = null;
export function storyTrace(): Trace {
  cached ??= recordedTrace(STORY_SAMPLE.id);
  return cached;
}

const traces = new Map<string, Trace>();
/** Any example's recording, validated once per page visit. */
export function exampleTrace(id: string): Trace {
  let trace = traces.get(id);
  if (!trace) { trace = recordedTrace(id); traces.set(id, trace); }
  return trace;
}

export const WORKSPACE_LINK = `#/workspace/${STORY_SAMPLE.id}`;

/** One highlighted line of code. */
export function CodeText({ line, language }: { line: string; language: string }) {
  return <code>{tokenizeLine(line, language).map((t, j) => <span key={j} className={`tok-${t.type}`}>{t.text}</span>)}</code>;
}

interface LinesProps {
  trace: Trace;
  index: number;
  /** Mark the line that just ran as well as the one about to run. */
  showRan?: boolean;
  className?: string;
  label: string;
}

/** The program's source with the real step's bands: amber runs next, teal just ran. */
export const StoryCode = memo(function StoryCode({ trace, index, showRan = true, className, label }: LinesProps) {
  const step = trace.steps[index];
  const ran = showRan && index > 0 && trace.steps[index - 1].event !== 'end' ? trace.steps[index - 1].line : null;
  const next = step.event === 'end' ? null : step.line;
  return (
    <ol className={`story-code${className ? ` ${className}` : ''}`} aria-label={label}>
      {trace.source.trimEnd().split('\n').map((line, i) => {
        const n = i + 1;
        return (
          <li key={i} className={n === next ? 'is-next' : n === ran ? 'is-ran' : undefined} aria-current={n === next ? 'step' : undefined}>
            <span className="story-ln" aria-hidden="true">{n}</span>
            <CodeText line={line} language="python" />
          </li>
        );
      })}
    </ol>
  );
});

/** The real list at a real step, drawn by the workspace's own list view. */
export const StoryBars = memo(function StoryBars({ trace, index }: { trace: Trace; index: number }) {
  const view = arrayViews(trace, index, STORY_SAMPLE.hints)[0];
  if (!view) return <p className="muted story-bars-empty">The list is created on line 1.</p>;
  return <ArrayViz view={view} style="bars" stepKey={index} sort={sortView(trace, index, view.objectId, STORY_SAMPLE.hints)} />;
});

/** True while the element is on (or near) the screen; always true without IntersectionObserver. */
export function useOnScreen<T extends Element>(margin = '0px') {
  const ref = useRef<T>(null);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setOnScreen(true); return undefined; }
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting), { rootMargin: margin });
    observer.observe(element);
    return () => observer.disconnect();
  }, [margin]);
  return [ref, onScreen] as const;
}

/** Matches a media query, following changes. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}
