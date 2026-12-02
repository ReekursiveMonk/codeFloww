import { useMemo, type KeyboardEvent, type PointerEvent } from 'react';
import type { Trace } from '../../../../shared/trace';

interface Props {
  trace: Trace;
  index: number;
  /** Steps after this are hidden, so Challenge mode gives nothing away. */
  revealed: number;
  onSeek?(index: number): void;
  height?: number;
}

/**
 * The shape of a run: time goes left to right, source lines top to bottom.
 * Loops show up as repeating teeth. It doubles as the timeline scrubber.
 */
export function FlowMap({ trace, index, revealed, onSeek, height = 64 }: Props) {
  const count = trace.steps.length;
  const lineCount = Math.max(2, trace.source.trimEnd().split('\n').length);
  const x = (i: number) => ((i + 0.5) / count) * 1000;
  const y = (line: number) => 6 + ((line - 1) / (lineCount - 1)) * (height - 12);
  // Horizontal-then-vertical segments read as "stayed on a line, then jumped".
  // The path depends only on the trace and how much is revealed, not on the step.
  const path = useMemo(() => trace.steps.slice(0, revealed + 1)
    .map((s, i) => (i === 0 ? `M${x(0)},${y(s.line)}` : `H${x(i)}V${y(s.line)}`)).join(''),
  // x and y are pure functions of count, lineCount and height.
  [trace, revealed, count, lineCount, height]);

  function seekFromPointer(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const at = Math.floor(((event.clientX - box.left) / box.width) * count);
    onSeek?.(Math.min(revealed, Math.max(0, at)));
  }

  function seekFromKey(event: KeyboardEvent) {
    const moves: Record<string, number> = {
      ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1,
      PageDown: index - 5, PageUp: index + 5, Home: 0, End: revealed,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    event.stopPropagation();
    onSeek?.(Math.min(revealed, Math.max(0, moves[event.key])));
  }

  const interactive = onSeek
    ? {
        role: 'slider', tabIndex: 0, 'aria-label': 'Step timeline', 'aria-valuemin': 1,
        'aria-valuemax': count, 'aria-valuenow': index + 1,
        'aria-valuetext': `Step ${index + 1} of ${count}, line ${trace.steps[index].line}`,
        onKeyDown: seekFromKey,
        onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          seekFromPointer(e);
        },
        onPointerMove: (e: PointerEvent<HTMLDivElement>) => { if (e.buttons === 1) seekFromPointer(e); },
      }
    : { 'aria-hidden': true };

  return (
    <div className={`flowmap${onSeek ? ' is-interactive' : ''}`} style={{ height }} {...interactive}>
      <svg viewBox={`0 0 1000 ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <path d={path} className="flowmap-path" />
        <line x1={x(index)} x2={x(index)} y1={0} y2={height} className="flowmap-cursor" />
      </svg>
      <span className="flowmap-dot" style={{ left: `${x(index) / 10}%`, top: y(trace.steps[index].line) }} />
    </div>
  );
}
