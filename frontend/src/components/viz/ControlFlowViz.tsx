import type { ActiveBranch, Decision, DecisionKind } from '../../core/controlFlow';

const VERB: Record<DecisionKind, [string, string]> = {
  if: ['true', 'false'],
  elif: ['true', 'false'],
  while: ['true', 'false'],
  for: ['next item', 'no items left'],
};

function where(decision: Decision): string {
  if ('line' in decision.next) return `line ${decision.next.line}`;
  if ('returned' in decision.next) return 'the function returned';
  return 'the program ended';
}

function describe(branch: ActiveBranch) {
  const code = <code>{branch.kind} {branch.code}</code>;
  if (branch.side === 'then') return <>Running the body of {code}, because it was true</>;
  if (branch.orelseKind === 'elif') return <>{code} was false, so Python moved on to the elif</>;
  return <>Running the else of {code}, because it was false</>;
}

interface Props {
  pending: { line: number; kind: DecisionKind; code: string } | null;
  active: ActiveBranch[];
  decisions: Decision[];
  onSeek?(index: number): void;
  /** How many recent decisions to list. */
  limit?: number;
}

/** If/else and loop decisions, as recorded. Shows only steps already reached. */
export function ControlFlowViz({ pending, active, decisions, onSeek, limit = 4 }: Props) {
  const recent = decisions.slice(-limit).reverse();
  const hidden = decisions.length - recent.length;

  return (
    <div className="flow">
      {pending && (
        <p className="flow-pending">
          Line {pending.line} checks <code>{pending.code}</code> next.
        </p>
      )}

      {active.length > 0 && (
        <ul className="flow-active" aria-label="Branches running now">
          {active.map((b) => (
            <li key={`${b.frameId}-${b.line}`}>
              {describe(b)}
              <span className="muted"> (line {b.line}{b.frameLabel !== 'Main program' ? `, in ${b.frameLabel}` : ''})</span>
            </li>
          ))}
        </ul>
      )}

      {recent.length === 0 ? (
        <p className="muted">No decisions yet.</p>
      ) : (
        <ol className="flow-log" aria-label="Recent decisions, newest first">
          {recent.map((d) => {
            const label = VERB[d.kind][d.result ? 0 : 1];
            const body = (
              <>
                <span className="flow-step">step {d.index + 1}</span>
                <code>{d.kind === 'for' ? d.code : `${d.kind} ${d.code}`}</code>
                <span className={`flow-result ${d.result ? 'is-true' : 'is-false'}`}>{label}</span>
                <span className="flow-next">went to {where(d)}</span>
                {d.frameLabel !== 'Main program' && <span className="muted">in {d.frameLabel}</span>}
              </>
            );
            return (
              <li key={`${d.checkedAt}-${d.index}`}>
                {onSeek ? (
                  <button type="button" className="flow-entry" onClick={() => onSeek(d.index)}
                    aria-label={`Go to step ${d.index + 1}: ${d.code} was ${label}`}>
                    {body}
                  </button>
                ) : <div className="flow-entry">{body}</div>}
              </li>
            );
          })}
        </ol>
      )}
      {hidden > 0 && <p className="muted">{hidden} earlier {hidden === 1 ? 'decision' : 'decisions'} not shown.</p>}
    </div>
  );
}
