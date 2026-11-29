import type { Trace } from '../../../../shared/trace';
import { topFrame } from '../../core/diff';
import { frameLabel } from '../../core/format';
import { scopeAt, type VariableView } from '../../core/scope';

const STATUS_TEXT: Record<VariableView['status'], string> = {
  new: 'new',
  modified: 'changed',
  unchanged: '',
};

export function Inspector({ trace, index }: { trace: Trace; index: number }) {
  const step = trace.steps[index];
  const scope = scopeAt(trace, index);
  const active = topFrame(step);
  const nested = scope.frames.length > 1;

  return (
    <>
      <section className="panel" aria-labelledby="variables-title">
        <h2 id="variables-title">Variables</h2>

        {scope.ended.map((call) => (
          <p key={call.id} className="scope-ended" role="note">
            <code>{call.label}</code> finished
            {call.returned !== undefined && <> and returned <code>{call.returned}</code></>}. Its variables no longer exist.
          </p>
        ))}

        {scope.frames.map((frame) => (
          <div key={frame.id} className={`scope${frame.active ? ' is-active' : ''}`}>
            {nested && (
              <h3>
                {frame.label}, {frame.active ? 'running now' : 'waiting'}
                {frame.entered && <span className="scope-tag"> just called</span>}
              </h3>
            )}
            {frame.variables.length === 0 && frame.removed.length === 0 ? (
              <p className="muted">No variables yet.</p>
            ) : (
              <dl>
                {frame.variables.map((v) => (
                  <div key={v.name} className={`variable is-${v.status}`}>
                    <dt><code>{v.name}</code><span>{v.type}</span></dt>
                    <dd>
                      <code>{v.display}</code>
                      {v.sharedObjectId !== undefined && (
                        <span className="object-id">object #{v.sharedObjectId}, shared</span>
                      )}
                      {v.status !== 'unchanged' && (
                        <span className="status-tag">
                          {STATUS_TEXT[v.status]}
                          {v.previous !== undefined && <>, was <code>{v.previous}</code></>}
                        </span>
                      )}
                    </dd>
                  </div>
                ))}
                {frame.removed.map((r) => (
                  <div key={`removed-${r.name}`} className="variable is-removed">
                    <dt><code>{r.name}</code><span>removed</span></dt>
                    <dd><code>{r.previous}</code><span className="status-tag">no longer exists</span></dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        ))}
      </section>

      <section className="panel" aria-labelledby="stack-title">
        <h2 id="stack-title">Call stack</h2>
        <ol className="stack">
          {[...step.frames].reverse().map((frame) => (
            <li key={frame.id} className={frame.id === active.id ? 'is-active' : ''}>
              <code>{frameLabel(frame.name)}</code><span>line {frame.line}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="panel" aria-labelledby="output-title">
        <h2 id="output-title">Output</h2>
        {step.stdout ? <pre className="output">{step.stdout}</pre> : <p className="muted">Nothing printed yet.</p>}
      </section>
    </>
  );
}
