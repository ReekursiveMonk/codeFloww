/** What the marks on this screen mean, one click away instead of taking up a row. */
export function HowToRead() {
  return (
    <details className="howto" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}>
      <summary aria-label="How to read this screen" title="How to read this screen">?</summary>
      <dl>
        <div><dt>Code</dt><dd>The <span className="howto-now">amber line</span> runs next. The <span className="howto-ran">teal line</span> just ran.</dd></div>
        <div><dt>Picture</dt><dd>Amber is being looked at now, teal has just changed or been visited, violet is in its final place.</dd></div>
        <div><dt>Keys</dt><dd>Space plays or pauses. The left and right arrows move one step, Home and End jump.</dd></div>
      </dl>
    </details>
  );
}
