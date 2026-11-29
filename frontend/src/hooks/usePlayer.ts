import { useCallback, useEffect, useReducer, useState } from 'react';
import { INITIAL_PLAYBACK, playbackStep, type PlaybackAction, type PlaybackState } from '../core/playback';

export const SPEEDS = [
  { label: 'Slow', ms: 1500 },
  { label: 'Normal', ms: 850 },
  { label: 'Fast', ms: 350 },
];

interface Dispatched {
  action: PlaybackAction;
  limit: number;
}

const reducer = (state: PlaybackState, { action, limit }: Dispatched) => playbackStep(state, action, limit);

/**
 * Playback position over a recorded trace. The rules live in core/playback.ts;
 * this hook only adds the timer and binds the current limit.
 * `limit` is the furthest step that may be shown (Challenge mode gates it).
 */
export function usePlayer(limit: number) {
  const [state, dispatch] = useReducer(reducer, INITIAL_PLAYBACK);
  const [speed, setSpeed] = useState(SPEEDS[1].ms);
  const bound = Math.max(0, limit);
  const index = Math.min(state.index, bound);
  const playing = state.playing && index < bound;

  const send = useCallback((action: PlaybackAction) => dispatch({ action, limit: bound }), [bound]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => send({ type: 'tick' }), speed);
    return () => window.clearTimeout(timer);
  }, [playing, index, speed, send]);

  const seek = useCallback((to: number) => send({ type: 'seek', index: to }), [send]);
  const first = useCallback(() => send({ type: 'first' }), [send]);
  const previous = useCallback(() => send({ type: 'previous' }), [send]);
  const next = useCallback(() => send({ type: 'next' }), [send]);
  const last = useCallback(() => send({ type: 'last' }), [send]);
  const toggle = useCallback(() => send({ type: 'toggle' }), [send]);
  // Safe to call twice, unlike toggle (React's StrictMode runs effects twice).
  const play = useCallback(() => send({ type: 'play' }), [send]);

  return { index, playing, speed, setSpeed, seek, reset: first, first, previous, next, last, toggle, play };
}
