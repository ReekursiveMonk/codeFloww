import type { VariableView } from '../../core/scope';
import type { StackView } from '../../core/stack';

function Vars({ label, vars }: { label: string; vars: VariableView[] }) {
  if (vars.length === 0) return null;
  return (
    <div className="frame-vars">
      <span className="frame-vars-label">{label}</span>
      <ul>
        {vars.map((v) => (
          <li key={v.name} className={v.status !== 'unchanged' ? `is-${v.status}` : undefined}>
            <code>{v.name} = {v.display}</code>
            {v.status === 'new' && <span className="frame-tag">new</span>}
            {v.status === 'modified' && <span className="frame-tag">changed</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The call stack drawn as frames, newest on top. A frame appears the step its
 * call begins and leaves the step after it returns, showing what it returned.
 * Everything comes from core/stack.ts, which reads only the trace.
 */
export function StackViz({ view }: { view: StackView }) {
  const size = view.frames.length;
  return (
    <div className="stackviz">
      {view.popped.map((p) => (
        <p key={`popped-${p.id}`} className="frame-card frame-popped" role="note">
          <code>{p.call}</code>{' '}
          {p.returned !== undefined
            ? <>returned <code>{p.returned}</code> and was removed from the stack.</>
            : <>was ended by an error and removed from the stack.</>}
        </p>
      ))}

      <ol className="frames" aria-label="Call stack, newest call first">
        {view.frames.map((f) => (
          <li
            key={f.id}
            className={['frame-card', f.active && 'is-active', f.pushed && 'is-pushed'].filter(Boolean).join(' ')}
          >
            <div className="frame-head">
              <code>{f.call}</code>
              <span className="frame-state">
                {f.returning !== undefined ? 'returning'
                  : f.active ? 'running now'
                  : `waiting at line ${f.line}`}
                {f.depth > 1 && `, recursion depth ${f.depth}`}
              </span>
            </div>
            <Vars label="Parameters" vars={f.params} />
            <Vars label={f.name === '<module>' ? 'Variables' : 'Local variables'} vars={f.locals} />
            {f.params.length === 0 && f.locals.length === 0 && <p className="muted">No variables yet.</p>}
            {f.returning !== undefined && (
              <p className="frame-return">Returns <code>{f.returning}</code> to the frame below.</p>
            )}
          </li>
        ))}
      </ol>

      <p className="muted">
        {size} {size === 1 ? 'frame' : 'frames'} on the stack now. Deepest so far: {view.deepest}.
      </p>
    </div>
  );
}
