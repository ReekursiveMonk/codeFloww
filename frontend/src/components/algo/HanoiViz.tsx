import { memo, type CSSProperties } from 'react';
import type { HanoiView } from '../../core/visualizers/hanoi';

/**
 * The Tower of Hanoi moves that the recorded calls stand for, applied in order
 * up to this step. Each disk is as wide as its number.
 */
export const HanoiViz = memo(function HanoiViz({ view, stepKey }: { view: HanoiView; stepKey: number }) {
  return (
    <div className="hanoiviz">
      <p className="algo-source">
        Derived from the recorded calls of <code>{view.functionName}</code>: each call moves its disk after its first recursive call returns.
        {view.call && <> Running now: <code>{view.call}</code>.</>}
      </p>
      <div className="hanoi-pegs" role="img"
        aria-label={view.pegs.map((p) => `${p.name}: ${p.disks.length ? p.disks.join(', ') : 'empty'}`).join('; ')}>
        {view.pegs.map((peg, at) => (
          <div key={peg.name} className="hanoi-peg">
            <div className="hanoi-stack">
              {peg.disks.map((d) => {
                const moved = view.justMoved?.disk === d;
                // Lifted off its old peg, carried across, lowered onto the new one.
                const from = moved ? view.pegs.findIndex((p) => p.name === view.justMoved!.from) - at : 0;
                return (
                  <span key={moved ? `${d}@${stepKey}` : d} className={`hanoi-slot${moved ? ' is-carried' : ''}`} style={{ '--from': from } as CSSProperties}>
                    <span className="hanoi-disk" style={{ width: `${30 + (70 * d) / Math.max(1, view.disks)}%` }}>{d}</span>
                  </span>
                );
              })}
            </div>
            <span className="hanoi-name">{peg.name.replace(/^['"]|['"]$/g, '')}</span>
          </div>
        ))}
      </div>
      <p className="algo-note" aria-live="polite">
        {view.justMoved
          ? <>Disk {view.justMoved.disk} moved from <code>{view.justMoved.from}</code> to <code>{view.justMoved.to}</code>. </>
          : null}
        Move {view.moves} of {view.totalMoves}.
      </p>
    </div>
  );
});
