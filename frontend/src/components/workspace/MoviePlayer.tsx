import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Movie } from '../../core/movie';
import { movieUrl } from '../../data/movies';

function useTheme(): string {
  const read = () => document.documentElement.dataset.theme ?? 'dark';
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    const watch = new MutationObserver(() => setTheme(read()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => watch.disconnect();
  }, []);
  return theme;
}

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * A Manim movie driven by the playback bar. The movie never runs by itself: one
 * step forward plays that step's stretch of film and stops where its picture
 * has settled; previous and the slider jump to the step asked for. Until the
 * film can show a frame, and if it cannot be loaded, the live view is shown.
 */
export function MoviePlayer({ id, movie, index, speed, playing, label, waiting, children }: {
  id: string; movie: Movie; index: number; speed: number; playing: boolean; label: string; children: ReactNode;
  /** The program has not created what the movie shows yet. */
  waiting: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const shown = useRef(index);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const src = movieUrl(id, useTheme());
  const target = movie.times[index];

  useEffect(() => { setReady(false); setFailed(false); }, [src]);

  useEffect(() => {
    const film = video.current;
    const from = shown.current;
    shown.current = index;
    if (!film || !ready) return;
    const jump = () => { film.pause(); if (Math.abs(film.currentTime - target) > 0.01) film.currentTime = target; };
    if (index !== from + 1 || still()) { jump(); return; }
    // Catch up first when steps come faster than the film can play them.
    if (film.currentTime < movie.times[from] - 0.7 || film.currentTime > target) film.currentTime = movie.times[from];
    const length = target - film.currentTime;
    if (length < 0.02) { jump(); return; }
    // While playing, the movement has to end before the next step is due.
    film.playbackRate = Math.min(8, Math.max(1, playing ? length / ((speed * 0.8) / 1000) : length / 0.7));
    let frame = 0;
    const watch = () => {
      if (film.currentTime >= target - 0.02) jump();
      else frame = requestAnimationFrame(watch);
    };
    film.play().then(() => { frame = requestAnimationFrame(watch); }, () => { /* interrupted by the next step, or blocked */ });
    return () => cancelAnimationFrame(frame);
    // `playing` and `speed` only set the pace of a step that starts now.
  }, [index, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  if (failed) return <>{children}</>;
  return (
    <div className={`movie${ready ? ' is-ready' : ''}`} style={{ '--movie-ratio': `${movie.width} / ${movie.height}` } as CSSProperties}>
      {waiting && ready && <p className="movie-wait">This fills in once the program creates it. Press play or step forward.</p>}
      {!ready && <div className="movie-live">{children}</div>}
      <video key={src} ref={video} src={src} width={movie.width} height={movie.height} muted playsInline preload="auto"
        role="img" aria-label={label}
        onLoadedMetadata={(e) => { e.currentTarget.currentTime = movie.times[shown.current]; }}
        onSeeked={() => setReady(true)} onError={() => setFailed(true)} />
    </div>
  );
}
