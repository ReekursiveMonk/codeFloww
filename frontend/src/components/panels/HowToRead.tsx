import { useState } from 'react';

const KEY = 'codeflow-intro-dismissed';

function dismissedBefore(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

/** A small first-visit guide to the three columns. Dismissed once, gone for this browser. */
export function HowToRead() {
  const [hidden, setHidden] = useState(dismissedBefore);
  if (hidden) return null;

  function dismiss() {
    setHidden(true);
    try { localStorage.setItem(KEY, '1'); } catch { /* hidden until the page reloads */ }
  }

  return (
    <aside className="howto" aria-labelledby="howto-title">
      <h2 id="howto-title">How to read this screen</h2>
      <dl>
        <div>
          <dt>Code</dt>
          <dd>The <span className="howto-now">amber line</span> runs next. The <span className="howto-ran">teal line</span> just ran.</dd>
        </div>
        <div>
          <dt>What's happening</dt>
          <dd>The step card says what that line did, in plain words.</dd>
        </div>
        <div>
          <dt>Controls</dt>
          <dd>Next, or the right arrow key, moves one step. Previous goes back.</dd>
        </div>
      </dl>
      <button type="button" className="button" onClick={dismiss}>Got it</button>
    </aside>
  );
}
