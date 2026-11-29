import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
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
}

/**
 * A dependency-free editor: a transparent textarea over highlighted text.
 * Its props are the whole interface, so a richer editor can replace it later.
 */
export function CodeEditor({ value, language, onChange, activeLine, ranLine, errorLine }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const releaseTab = useRef(false);
  const helpId = useId();
  const lines = value.split('\n');
  const columns = Math.max(24, ...lines.map((l) => l.length + 2));

  useEffect(() => {
    // Scroll only the editor; scrollIntoView would also move the page.
    const box = scroller.current;
    if (!box || activeLine === null) return;
    const top = PADDING + (activeLine - 1) * LINE_HEIGHT;
    if (top < box.scrollTop + LINE_HEIGHT) box.scrollTop = Math.max(0, top - LINE_HEIGHT);
    else if (top + 2 * LINE_HEIGHT > box.scrollTop + box.clientHeight) box.scrollTop = top + 2 * LINE_HEIGHT - box.clientHeight;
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

  const band = (line: number | null, kind: string) =>
    line !== null && (
      <div className={`editor-band editor-band-${kind}`} style={{ top: PADDING + (line - 1) * LINE_HEIGHT }} />
    );

  return (
    <div className="editor">
      <div className="editor-scroll" ref={scroller}>
        <div className="editor-content">
          {band(ranLine !== activeLine ? ranLine : null, 'ran')}
          {/* An error line is marked even when nothing is playing, so a syntax
              error points at the line that caused it. */}
          {errorLine !== null ? band(errorLine, 'error') : band(activeLine, 'active')}
          <ol className="editor-gutter" aria-hidden="true">
            {lines.map((_, i) => (
              <li key={i} className={i + 1 === (errorLine ?? activeLine) ? 'is-active' : i + 1 === ranLine ? 'is-ran' : ''}>
                {i + 1}
              </li>
            ))}
          </ol>
          <div className="editor-code" style={{ minWidth: `${columns}ch` }}>
            <pre aria-hidden="true">
              {lines.map((line, i) => (
                <div key={i}>
                  {tokenizeLine(line, language).map((t, j) => <span key={j} className={`tok-${t.type}`}>{t.text}</span>)}
                  {'​'}
                </div>
              ))}
            </pre>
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
