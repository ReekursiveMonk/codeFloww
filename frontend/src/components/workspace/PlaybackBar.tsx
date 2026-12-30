import { memo, type CSSProperties } from 'react';
import { Icon } from '../Icons';

export const SPEED_CHOICES = [
  { label: '0.5×', ms: 1700 },
  { label: '1×', ms: 850 },
  { label: '2×', ms: 425 },
  { label: '4×', ms: 210 },
];

interface Props {
  index: number;
  count: number;
  /** Furthest step that may be shown now (earlier than the end in Challenge mode). */
  limit: number;
  playing: boolean;
  speed: number;
  disabled: boolean;
  fullscreen: boolean;
  onToggle(): void;
  onPrevious(): void;
  onNext(): void;
  onSeek(index: number): void;
  onSpeed(ms: number): void;
  onFullscreen(): void;
}

/**
 * The playback bar. Every control moves through the one recorded trace: the
 * slider is the step index, nothing is simulated. Keyboard: Space plays or
 * pauses, arrows step, Home and End jump.
 */
export const PlaybackBar = memo(function PlaybackBar(p: Props) {
  const atStart = p.disabled || p.index === 0;
  const atLimit = p.disabled || p.index >= p.limit;
  const shown = p.disabled ? 0 : p.index + 1;
  return (
    <div className="playback" role="group" aria-label="Playback">
      <div className="pb-buttons">
        <button type="button" className="pb-button" onClick={() => p.onSeek(0)} disabled={atStart}
          aria-label="First step" title="First step (Home)"><Icon name="first" /></button>
        <button type="button" className="pb-button" onClick={p.onPrevious} disabled={atStart}
          aria-label="Previous step" title="Previous step (Left arrow)"><Icon name="previous" /></button>
        <button type="button" className="pb-button pb-play" onClick={p.onToggle} disabled={atLimit && !p.playing}
          aria-label={p.playing ? 'Pause' : 'Play'} title="Play or pause (Space)">
          <Icon name={p.playing ? 'pause' : 'play'} />
        </button>
        <button type="button" className="pb-button" onClick={p.onNext} disabled={atLimit}
          aria-label="Next step" title="Next step (Right arrow)"><Icon name="next" /></button>
        <button type="button" className="pb-button" onClick={() => p.onSeek(p.limit)} disabled={atLimit}
          aria-label="Last step" title="Last step (End)"><Icon name="last" /></button>
      </div>
      <input
        className="pb-slider" type="range" min={0} max={Math.max(0, p.count - 1)} value={p.disabled ? 0 : p.index}
        disabled={p.disabled} aria-label="Step" aria-valuetext={`Step ${shown} of ${p.count}`}
        style={{ '--progress': `${p.count > 1 ? (p.index / (p.count - 1)) * 100 : 0}%` } as CSSProperties}
        onChange={(e) => p.onSeek(Math.min(Number(e.target.value), p.limit))}
      />
      <span className="pb-count" aria-hidden="true">{p.disabled ? 'No steps yet' : <><span className="pb-long">Step </span><b>{shown}</b><span className="pb-long"> of </span><span className="pb-brief"> / </span>{p.count}</>}</span>
      <label className="pb-speed">
        <span className="sr-only">Speed</span>
        <select className="select" value={p.speed} onChange={(e) => p.onSpeed(Number(e.target.value))}>
          {SPEED_CHOICES.map((s) => <option key={s.ms} value={s.ms}>{s.label}</option>)}
        </select>
      </label>
      <button type="button" className="pb-button pb-full" onClick={p.onFullscreen} aria-pressed={p.fullscreen}
        aria-label={p.fullscreen ? 'Leave full screen' : 'Show the visualization full screen'} title="Full screen visualization">
        <Icon name={p.fullscreen ? 'shrink' : 'expand'} />
      </button>
    </div>
  );
});
