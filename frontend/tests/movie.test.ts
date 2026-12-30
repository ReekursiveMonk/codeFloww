import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { fingerprint, pictures, type GraphPicture, type Movie } from '../src/core/movie';
import { assertTrace } from '../src/core/validate';
import { layoutGraph } from '../src/core/visualizers/layout';
import { SAMPLES } from '../src/data/catalog';
import { hasMovie } from '../src/data/movies';

const here = new URL('.', import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, here), 'utf8')) as unknown;
const MOVIES = '../public/manim/';
const ids = readdirSync(new URL(MOVIES, here));

/** The recording a movie was drawn from: the catalog's own, or the bundled example. */
function recording(id: string) {
  const own = `${MOVIES}${id}/trace.json`;
  return assertTrace(read(existsSync(new URL(own, here)) ? own : `../src/data/traces/${id}.json`));
}

test('every listed movie exists, in both themes', () => {
  assert.equal(ids.length, 12);
  for (const id of ids) {
    assert.ok(hasMovie(id, 'example') || hasMovie(id, 'algorithm'), id);
    for (const theme of ['dark', 'light']) assert.ok(statSync(new URL(`${MOVIES}${id}/${theme}.mp4`, here)).size > 50_000, `${id} ${theme}`);
  }
});

test('every movie shows exactly what its recording shows, step by step', () => {
  for (const id of ids) {
    const movie = read(`${MOVIES}${id}/movie.json`) as Movie;
    const trace = recording(id);
    const states = pictures(trace, SAMPLES.find((s) => s.id === id)?.hints);
    assert.equal(movie.fingerprint, fingerprint(states), `${id}: run scripts/manim/render.py ${id}`);
    assert.equal(movie.times.length, trace.steps.length, id);
    movie.times.forEach((t, i) => {
      if (!i) return;
      const moved = JSON.stringify(states[i]) !== JSON.stringify(states[i - 1]);
      assert.ok(moved ? t > movie.times[i - 1] : t === movie.times[i - 1], `${id} step ${i}`);
    });
  }
});

test('the recordings behind catalog movies run the code the catalog shows', () => {
  const catalog = read('../src/data/algorithms.json') as { id: string; implementations: { python: { code: string } } }[];
  for (const id of ids.filter((x) => hasMovie(x, 'algorithm'))) {
    assert.equal(recording(id).source.trimEnd(), catalog.find((a) => a.id === id)!.implementations.python.code.trimEnd(), id);
  }
});

test('a different run does not match the movie', () => {
  const trace = recording('bubble-sort');
  const hints = SAMPLES.find((s) => s.id === 'bubble-sort')!.hints;
  const other = structuredClone(trace);
  const list = Object.values(other.steps[5].heap).find((o) => o.type === 'list')!;
  if (list.type === 'list' && list.items[0].k === 'prim') list.items[0].v = '7';
  assert.notEqual(fingerprint(pictures(other, hints)), fingerprint(pictures(trace, hints)));
});

test('edges: the one being examined, and the ones the program really used', () => {
  const at = (id: string, i: number) => pictures(recording(id))[i] as GraphPicture;
  const names = (p: GraphPicture, k: 'active' | 'walked') => p.edges.filter((e) => e[k]).map((e) => e.from + e.to).sort();
  assert.deepEqual(names(at('bfs', 12), 'active'), ['AB']);
  assert.deepEqual(names(at('bfs', 63), 'walked'), ['AB', 'AC', 'BD', 'BE', 'CF']);
  // Popping B while `neighbour` still holds C examines nothing.
  assert.deepEqual(names(at('bfs', 22), 'active'), []);
  // Dijkstra first reaches B straight from A, then finds the shorter way through C.
  assert.deepEqual(names(at('dijkstra', 14), 'walked'), ['AB']);
  assert.deepEqual(names(at('dijkstra', 26), 'walked'), ['AC', 'CB']);
  assert.deepEqual(names(at('dijkstra', 54), 'walked'), ['AC', 'BD', 'CB']);
  // Prim keeps its cheapest edge as a tuple; that is the edge joined to the tree.
  assert.deepEqual(names(at('prim', 70), 'walked'), ['AB', 'BC', 'BD']);
});

test('graph layout: inside the frame, nothing overlapping, no needless crossing, always the same', () => {
  const nodes = ['A', 'B', 'C', 'D'];
  const edges: [string, string][] = [['A', 'B'], ['A', 'C'], ['B', 'D'], ['C', 'B'], ['C', 'D']];
  const places = layoutGraph(nodes, edges);
  assert.deepEqual(places, layoutGraph(nodes, edges));
  const p = nodes.map((n) => places.get(n)!);
  for (const a of p) {
    assert.ok(a.x >= 10 && a.x <= 150 && a.y >= 10 && a.y <= 80);
    for (const b of p) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 20);
  }
  const side = (a: typeof p[0], b: typeof p[0], c: typeof p[0]) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  const [A, B, C, D] = p;
  assert.ok(side(A, B, C) === side(A, B, D) || side(C, D, A) === side(C, D, B), 'AB and CD do not cross');
  assert.ok(side(A, C, B) === side(A, C, D) || side(B, D, A) === side(B, D, C), 'AC and BD do not cross');
  // One node, and a graph in two parts, still get places.
  assert.equal(layoutGraph(['x'], []).size, 1);
  assert.ok([...layoutGraph(['a', 'b', 'c', 'd'], [['a', 'b'], ['c', 'd']]).values()].every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)));
});
