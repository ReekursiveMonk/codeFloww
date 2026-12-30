import { useEffect, useMemo, useState } from 'react';
import type { Trace } from '../../../shared/trace';
import type { ViewHints } from '../core/arrays';
import { fingerprint, pictures, type Movie } from '../core/movie';
import { loadMovie } from '../data/movies';

/**
 * The movie for a program, but only while the trace on screen is the very run
 * it was drawn from: every picture of every step has to be the same. After an
 * edit, a preset or another input this returns null and the live view draws.
 */
export function useMovie(id: string | null, trace: Trace | null, hints: ViewHints | undefined): Movie | null {
  const [movie, setMovie] = useState<Movie | null>(null);
  useEffect(() => {
    setMovie(null);
    if (!id) return;
    let current = true;
    void loadMovie(id).then((m) => { if (current) setMovie(m); });
    return () => { current = false; };
  }, [id]);
  const matches = useMemo(() => movie !== null && trace !== null
    && movie.times.length === trace.steps.length
    && movie.fingerprint === fingerprint(pictures(trace, hints)), [movie, trace, hints]);
  return matches ? movie : null;
}
