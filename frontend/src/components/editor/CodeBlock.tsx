import { CodeText } from './CodeText';

/** Read-only code with line numbers and the same colours as the editor. */
export function CodeBlock({ code, language, label }: { code: string; language: string; label: string }) {
  const lines = code.replace(/\n$/, '').split('\n');
  return (
    <figure className="codeblock">
      <figcaption className="sr-only">{label}</figcaption>
      <ol>
        {lines.map((line, i) => <li key={i}><CodeText line={line} language={language} /></li>)}
      </ol>
    </figure>
  );
}
