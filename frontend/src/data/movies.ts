import type { Trace } from '../../../shared/trace';
import type { Movie } from '../core/movie';
import { assertTrace } from '../core/validate';

/**
 * Manim movies of recorded runs, rendered ahead of time by
 * scripts/manim/render.py into public/manim/<id>/. Nothing is fetched until a
 * program that has one is opened.
 */
const GRAPHS = ['bfs', 'dfs', 'dijkstra', 'prim', 'topological-sort', 'cycle-detection'];
const BARS = ['bubble-sort', 'selection-sort', 'insertion-sort', 'merge-sort', 'linear-search', 'binary-search'];

const base = (id: string) => `./manim/${id}`;

export const hasMovie = (id: string, kind: 'example' | 'algorithm') => (kind === 'example' ? BARS : GRAPHS).includes(id);
export const movieUrl = (id: string, theme: string) => `${base(id)}/${theme === 'light' ? 'light' : 'dark'}.mp4`;

async function json(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
}

export async function loadMovie(id: string): Promise<Movie | null> {
  try { return (await json(`${base(id)}/movie.json`)) as Movie; } catch { return null; }
}

/** The run a catalog movie was drawn from, so the algorithm opens ready to play without the backend. */
export async function loadRecording(id: string): Promise<Trace | null> {
  if (!hasMovie(id, 'algorithm')) return null;
  try { return assertTrace(await json(`${base(id)}/trace.json`)); } catch { return null; }
}
