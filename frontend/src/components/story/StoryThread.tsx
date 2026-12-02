import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { activeSection } from '../../core/story';
import { prefersReducedMotion } from '../../fx/scroll';

export interface Chapter { id: string; label: string }

interface Props {
  chapters: Chapter[];
  /** Called when the chapter being read changes. */
  onChapter(index: number): void;
}

/** Jump to a chapter without changing the URL hash (the hash is the app's router). */
export function goToChapter(id: string, event?: MouseEvent) {
  event?.preventDefault();
  const target = document.getElementById(id);
  if (!target) return;
  target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  const heading = target.querySelector<HTMLElement>('h1, h2, h3');
  heading?.focus({ preventScroll: true });
}

/**
 * The amber thread: how far the story has run. On wide screens it is a rail on
 * the left with one stop per chapter, like line numbers for the page; elsewhere
 * a thin bar under the navigation. The browser scrolls normally: one passive
 * listener schedules a frame, which reads the scroll position and writes one
 * transform. Section offsets are measured only when the page changes size.
 */
export function StoryThread({ chapters, onChapter }: Props) {
  const railRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const currentRef = useRef(0);
  const onChapterRef = useRef(onChapter);
  onChapterRef.current = onChapter;

  useEffect(() => {
    let tops: number[] = [];
    let frame = 0;
    const measure = () => {
      tops = chapters.map(({ id }) => {
        const element = document.getElementById(id);
        return element ? element.getBoundingClientRect().top + window.scrollY : 0;
      });
    };
    const update = () => {
      frame = 0;
      const line = window.scrollY + window.innerHeight * 0.45;
      const { index, within } = activeSection(tops, line);
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const fill = atEnd ? 1 : Math.min(1, (index + within) / Math.max(1, chapters.length - 1));
      railRef.current?.style.setProperty('--fill', fill.toFixed(4));
      const chapter = atEnd ? chapters.length - 1 : index;
      if (chapter !== currentRef.current) {
        currentRef.current = chapter;
        setCurrent(chapter);
        onChapterRef.current(chapter);
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const remeasure = () => { measure(); schedule(); };
    measure();
    update();
    const resize = new ResizeObserver(remeasure);
    resize.observe(document.body);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', remeasure, { passive: true });
    return () => {
      resize.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', remeasure);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [chapters]);

  return (
    <div ref={railRef} className="thread">
      <div className="thread-bar" aria-hidden="true"><span className="thread-fill" /></div>
      <nav className="thread-rail" aria-label="Story chapters">
        <span className="thread-line" aria-hidden="true"><span className="thread-fill" /></span>
        <ol>
          {chapters.map((chapter, k) => (
            <li key={chapter.id} className={k < current ? 'is-done' : k === current ? 'is-now' : ''}>
              <a href={`#${chapter.id}`} onClick={(e) => goToChapter(chapter.id, e)} aria-current={k === current ? 'step' : undefined}>
                <span className="thread-stop" aria-hidden="true" />
                <span className="thread-label">{chapter.label}</span>
              </a>
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}
