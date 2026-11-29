/**
 * Playback position over a recorded trace, as a pure state machine.
 *
 * Kept out of React so every navigation rule can be tested directly. `limit` is
 * the furthest step that may be shown: the last step in Explore mode, the next
 * unanswered question in Challenge mode.
 */
export interface PlaybackState {
  index: number;
  playing: boolean;
}

export type PlaybackAction =
  | { type: 'first' }
  | { type: 'previous' }
  | { type: 'next' }
  | { type: 'last' }
  | { type: 'seek'; index: number }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'toggle' }
  /** One timer beat while playing. */
  | { type: 'tick' };

export const INITIAL_PLAYBACK: PlaybackState = { index: 0, playing: false };

export function playbackStep(state: PlaybackState, action: PlaybackAction, limit: number): PlaybackState {
  const last = Math.max(0, Math.floor(limit));
  const at = Math.max(0, Math.min(state.index, last));
  const stopped = (index: number): PlaybackState => ({ index: Math.max(0, Math.min(index, last)), playing: false });

  switch (action.type) {
    case 'first':
      return stopped(0);
    case 'previous':
      return stopped(at - 1);
    case 'next':
      return stopped(at + 1);
    case 'last':
      return stopped(last);
    case 'seek':
      return stopped(Number.isFinite(action.index) ? Math.floor(action.index) : at);
    case 'pause':
      return stopped(at);
    case 'play':
      // Nothing left to play: stay put rather than pretend to be playing.
      return at >= last ? stopped(at) : { index: at, playing: true };
    case 'toggle':
      return state.playing ? stopped(at) : playbackStep(state, { type: 'play' }, limit);
    case 'tick': {
      if (!state.playing || at >= last) return stopped(at);
      const next = at + 1;
      // Stop on arrival, so the control reads "Play" again at the end.
      return { index: next, playing: next < last };
    }
  }
}

export function stepCounter(index: number, count: number): string {
  return count > 0 ? `Step ${Math.min(index, count - 1) + 1} of ${count}` : 'No steps';
}
