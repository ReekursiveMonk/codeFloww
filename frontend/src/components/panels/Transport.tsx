import { memo } from 'react';
import { stepCounter } from '../../core/playback';
import { SPEEDS } from '../../hooks/usePlayer';
import { Icon } from '../Icons';

interface Props {
  index: number;
  count: number;
  /** Furthest step that may be shown now (earlier than the end in Challenge mode). */
  limit: number;
  playing: boolean;
  speed: number;
  disabled: boolean;
  onFirst(): void;
  onPrevious(): void;
  onToggle(): void;
  onNext(): void;
  onLast(): void;
  onSpeed(ms: number): void;
}

/**
 * Playback controls with visible words. Each visible word is part of the
 * button's accessible name ("First" in "First step"), so voice control users
 * can say what they see.
 */
export const Transport = memo(function Transport(p: Props) {
  const atStart = p.disabled || p.index === 0;
  const atLimit = p.disabled || p.index >= p.limit;
  return (
    <div className="transport" role="group" aria-label="Playback controls">
      <button type="button" className="button transport-step" onClick={p.onFirst} disabled={atStart}
        aria-label="First step" title="First step (Home)"><Icon name="first" /><span className="transport-word">First</span></button>
      <button type="button" className="button transport-step" onClick={p.onPrevious} disabled={atStart}
        aria-label="Previous step" title="Previous step (Left arrow)"><Icon name="previous" /><span className="transport-word">Previous</span></button>
      <button type="button" className="button button-primary button-play" onClick={p.onToggle}
        disabled={atLimit && !p.playing} title="Play or pause (Space)">
        <Icon name={p.playing ? 'pause' : 'play'} />{p.playing ? 'Pause' : 'Play'}
      </button>
      <button type="button" className="button transport-step" onClick={p.onNext} disabled={atLimit}
        aria-label="Next step" title="Next step (Right arrow)"><span className="transport-word">Next</span><Icon name="next" /></button>
      <button type="button" className="button transport-step" onClick={p.onLast} disabled={atLimit}
        aria-label="Last step" title={p.limit < p.count - 1 ? 'Furthest step you can see now (End)' : 'Last step (End)'}>
        <span className="transport-word">Last</span><Icon name="last" />
      </button>
      <span className="transport-count" aria-live="off">{p.disabled ? 'No steps' : stepCounter(p.index, p.count)}</span>
      <label className="field transport-speed">
        <span>Speed</span>
        <select value={p.speed} onChange={(e) => p.onSpeed(Number(e.target.value))}>
          {SPEEDS.map((s) => <option key={s.ms} value={s.ms}>{s.label}</option>)}
        </select>
      </label>
    </div>
  );
});
