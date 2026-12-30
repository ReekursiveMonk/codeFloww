import { tokenizeLine } from '../../core/highlight';

/** One line of code, highlighted for display only. */
export function CodeText({ line, language }: { line: string; language: string }) {
  return <code>{tokenizeLine(line, language).map((t, j) => <span key={j} className={`tok-${t.type}`}>{t.text}</span>)}</code>;
}
