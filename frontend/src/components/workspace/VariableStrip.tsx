import { memo } from 'react';
import type { Step } from '../../../../shared/trace';
import { formatValue } from '../../core/format';

/**
 * The running function's simple variables (numbers, text, true/false), as
 * recorded at this step, with the ones that changed on the line that just ran
 * marked. Lists and objects are drawn in the canvas and the Variables tab.
 */
export const VariableStrip = memo(function VariableStrip({ step, previous }: { step: Step; previous: Step | null }) {
  const frame = step.frames[step.frames.length - 1];
  const before = previous?.frames.find((f) => f.id === frame.id);
  const shown = frame.locals.filter((v) => v.value.k === 'prim').slice(0, 8);
  if (!shown.length) return null;
  return (
    <dl className="varstrip" aria-label={`Variables in ${frame.name === '<module>' ? 'the main program' : frame.name}`}>
      {shown.map((v) => {
        const text = formatValue(v.value, step.heap);
        const old = before?.locals.find((x) => x.name === v.name);
        const changed = !old || formatValue(old.value, previous!.heap) !== text;
        return (
          <div key={v.name} className={changed && previous ? 'is-changed' : undefined}>
            <dt>{v.name}</dt><dd>{text}</dd>
          </div>
        );
      })}
    </dl>
  );
});
