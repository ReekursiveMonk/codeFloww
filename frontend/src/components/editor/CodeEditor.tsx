import { useEffect, useId, useMemo, useRef, type KeyboardEvent } from 'react';
import { tokenizeLine } from '../../core/highlight';

const LINE_HEIGHT = 24;
const PADDING = 12;

interface Props {
  value: string;
  language: string;
  onChange(value: string): void;
  /** The line about to run. */
  activeLine: number | null;
  /** The line that just ran. */
  ranLine: number | null;
  errorLine: number | null;
  /** Lines that have already run at least once by this step. */
  visited?: ReadonlySet<number>;
  /** The lines that ran before that one, newest first: a fading trail in the gutter. */
  recent?: readonly number[];
}

/**
 * A dependency-free editor: a transparent textarea over highlighted text.
 * Its props are the whole interface, so a richer editor can replace it later.
 */
export function CodeEditor({ value, language, onChange, activeLine, ranLine, errorLine, visited, recent }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const releaseTab = useRef(false);
  const helpId = useId();
  const lines = value.split('\n');
  // The highlighted text only changes with the code, not with the step, so React
  // can skip the whole subtree while the learner steps through a run.
  const highlighted = useMemo(() => (
    <pre aria-hidden="true">
      {value.split('\n').map((line, i) => (
        <div key={i}>
          {tokenizeLine(line, language).map((t, j) => <span key={j} className={`tok-${t.type}`}>{t.text}</span>)}
          {'\u200b'}
        </div>
      ))}
    </pre>
  ), [value, language]);
  const columns = Math.max(24, ...lines.map((l) => l.length + 2));

  // The editor's height and scroll position are cached as they change, so a
  // step never has to read layout (which would force the browser to finish
  // laying out the whole page in the middle of rendering).
  const view = useRef({ top: 0, height: 0 });
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    view.current = { top: box.scrollTop, height: box.clientHeight };
    const onScroll = () => { view.current.top = box.scrollTop; };
    const sizes = new ResizeObserver(([entry]) => { view.current.height = entry.contentRect.height; });
    box.addEventListener('scroll', onScroll, { passive: true });
    sizes.observe(box);
    return () => { box.removeEventListener('scroll', onScroll); sizes.disconnect(); };
  }, []);

  useEffect(() => {
    // Scroll only the editor; scrollIntoView would also move the page.
    const box = scroller.current;
    if (!box || activeLine === null) return;
    const { top: scrollTop, height } = view.current;
    const top = PADDING + (activeLine - 1) * LINE_HEIGHT;
    let next = scrollTop;
    if (top < scrollTop + LINE_HEIGHT) next = Math.max(0, top - LINE_HEIGHT);
    else if (top + 2 * LINE_HEIGHT > scrollTop + height) next = top + 2 * LINE_HEIGHT - height;
    if (next !== scrollTop) { box.scrollTop = next; view.current.top = next; }
  }, [activeLine]);

  function insert(area: HTMLTextAreaElement, text: string) {
    // insertText keeps the browser's undo history; the fallback does not.
    if (!document.execCommand('insertText', false, text)) {
      area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
      onChange(area.value);
    }
  }

  function handleKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    const area = event.currentTarget;
    if (event.key === 'Escape') {
      releaseTab.current = true;
      return;
    }
    if (event.key === 'Tab' && !event.shiftKey && !releaseTab.current) {
      event.preventDefault();
      insert(area, '    ');
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const current = area.value.slice(0, area.selectionStart).split('\n').pop() ?? '';
      const indent = /^\s*/.exec(current)?.[0] ?? '';
      insert(area, `\n${indent}${/[:{]\s*$/.test(current) ? '    ' : ''}`);
    }
    releaseTab.current = false;
  }

  // The "runs next" band keeps its element between steps, so CSS can glide it to
  // the new line. The "just ran" band is re-keyed per step, so it fades in fresh.
  const band = (line: number | null, kind: string, key?: string) =>
    line !== null && (
      // Positioned with a transform, so gliding between lines never triggers layout.
      <div key={key ?? kind} className={`editor-band editor-band-${kind}`} data-line={line}
        style={{ transform: `translateY(${PADDING + (line - 1) * LINE_HEIGHT}px)` }} />
    );

  return (
    <div className="editor">
      <div className="editor-scroll" ref={scroller}>
        <div className="editor-content">
          {band(ranLine !== activeLine ? ranLine : null, 'ran', `ran-${ranLine}-${activeLine}`)}
          {/* An error line is marked even when nothing is playing, so a syntax
              error points at the line that caused it. */}
          {errorLine !== null ? band(errorLine, 'error') : band(activeLine, 'active')}
          <ol className="editor-gutter" aria-hidden="true">
            {lines.map((_, i) => (
              <li key={i} className={i + 1 === (errorLine ?? activeLine) ? 'is-active' : i + 1 === ranLine ? 'is-ran' : recent?.includes(i + 1) ? `is-visited is-recent-${recent.indexOf(i + 1) + 1}` : visited?.has(i + 1) ? 'is-visited' : ''}>
                {i + 1}
              </li>
            ))}
          </ol>
          <div className="editor-code" style={{ minWidth: `${columns}ch` }}>
            {highlighted}
            <textarea
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKey}
              aria-label="Code editor"
              aria-describedby={helpId}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              wrap="off"
            />
          </div>
        </div>
      </div>
      <p className="editor-help" id={helpId}>Press Esc, then Tab, to leave the editor.</p>
    </div>
  );
}
