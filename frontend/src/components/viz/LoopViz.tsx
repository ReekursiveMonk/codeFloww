import type { LoopState } from '../../core/loops';
import { frameLabel } from '../../core/format';
import type { Frame } from '../../../../shared/trace';

export function LoopViz({ loops, frames }: { loops: LoopState[]; frames: Frame[] }) {
  return (
    <ul className="loops">
      {loops.map((state) => {
        const frame = frames.find((f) => f.id === state.frameId);
        return (
          <li key={`${state.frameId}-${state.loop.line}`} className="loop">
            <div className="loop-head">
              <code>{state.loop.header}</code>
              <span>
                {state.passes === 0 ? 'About to check' : `Pass ${state.passes}`}
                {frame && frame.name !== '<module>' ? ` in ${frameLabel(frame.name)}` : ''}
              </span>
            </div>
            {state.passes > 0 && (
              <ol className="loop-passes" aria-label="Passes so far">
                {Array.from({ length: state.passes }, (_, i) => (
                  <li key={i} className={i === state.passes - 1 ? 'is-current' : ''}>
                    <span className="sr-only">Pass {i + 1}: </span>
                    {state.values[i] ?? i + 1}
                  </li>
                ))}
              </ol>
            )}
          </li>
        );
      })}
    </ul>
  );
}
