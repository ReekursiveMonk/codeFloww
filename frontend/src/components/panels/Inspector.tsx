import { memo } from 'react';
import type { Trace } from '../../../../shared/trace';
import { topFrame } from '../../core/diff';
import { frameLabel } from '../../core/format';
import { scopeAt, type VariableView } from '../../core/scope';
import { Section } from './Section';

const STATUS_TEXT: Record<VariableView['status'], string> = {
  new: 'new',
  modified: 'changed',
  unchanged: '',
};

export const Inspector = memo(function Inspector({ trace, index, withOutput = true }: { trace: Trace; index: number; withOutput?: boolean }) {
  const step = trace.steps[index];
  const previous = trace.steps[index - 1];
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
                  // A changed row is re-keyed by step, so its flash replays whenever the value really changes.
                  <div key={v.status === 'unchanged' ? v.name : `${v.name}@${index}`} className={`variable is-${v.status}`}>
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
                      {v.fields && (
                        <ul className="object-fields" aria-label={`Fields of ${v.name}`}>
                          {v.fields.length === 0 && <li className="muted">No fields set.</li>}
                          {v.fields.map((f) => (
                            <li key={f.name} className={f.changed ? 'is-changed' : undefined}>
                              <code>.{f.name}</code> <code>{f.display}</code>
                              {f.changed && <span className="status-tag">changed</span>}
                            </li>
                          ))}
                        </ul>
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

      {withOutput && <section className="panel" aria-labelledby="output-title">
        <h2 id="output-title">Output</h2>
        {step.stdout ? <pre className="output">{step.stdout}</pre> : <p className="muted">Nothing printed yet.</p>}
      </section>}

      <div className="panel panel-section">
        <Section
          id="stack"
          title="Call stack"
          summary={step.frames.length > 1
            ? <><code>{frameLabel(active.name)}</code>, {step.frames.length} calls deep</>
            : <>Main program, line {active.line}</>}
          changed={previous !== undefined && previous.frames.length !== step.frames.length}
          defaultOpen={false}
        >
          <ol className="stack">
            {[...step.frames].reverse().map((frame) => (
              <li key={frame.id} className={frame.id === active.id ? 'is-active' : ''}>
                <code>{frameLabel(frame.name)}</code><span>line {frame.line}</span>
              </li>
            ))}
          </ol>
        </Section>
      </div>
    </>
  );
});
