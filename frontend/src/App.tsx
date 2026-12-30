import { lazy, Suspense, useEffect, useState } from 'react';
import { Landing } from './pages/Landing';

// The landing page loads first; every other screen is its own chunk.
const workspace = () => import('./pages/Workspace');
const WorkspaceRoute = lazy(() => workspace().then((m) => ({ default: m.WorkspaceRoute })));
const PlaygroundRoute = lazy(() => workspace().then((m) => ({ default: m.PlaygroundRoute })));
const AlgorithmRoute = lazy(() => workspace().then((m) => ({ default: m.AlgorithmRoute })));
const Explore = lazy(() => import('./pages/Explore').then((m) => ({ default: m.Explore })));
const Learn = lazy(() => import('./pages/Learn').then((m) => ({ default: m.Learn })));

/** A handful of screens do not justify a router library. */
function useHash() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return hash;
}

type Screen =
  | { kind: 'landing' }
  | { kind: 'workspace'; sampleId?: string }
  | { kind: 'playground' }
  | { kind: 'algorithm'; id: string; language?: string }
  | { kind: 'explore'; id?: string }
  | { kind: 'learn'; id?: string };

export function route(hash: string): Screen {
  let m: RegExpExecArray | null;
  if ((m = /^#\/workspace(?:\/([\w-]+))?/.exec(hash))) return { kind: 'workspace', sampleId: m[1] };
  if (/^#\/playground\b/.test(hash)) return { kind: 'playground' };
  if ((m = /^#\/algorithm\/([\w-]+)(?:\/(\w+))?/.exec(hash))) return { kind: 'algorithm', id: m[1], language: m[2] };
  if ((m = /^#\/explore(?:\/([\w-]+))?/.exec(hash))) return { kind: 'explore', id: m[1] };
  if ((m = /^#\/learn(?:\/([\w-]+))?/.exec(hash))) return { kind: 'learn', id: m[1] };
  return { kind: 'landing' };
}

export function App() {
  const screen = route(useHash());
  const key = screen.kind === 'explore' ? 'explore' : JSON.stringify(screen);
  useEffect(() => { if (screen.kind !== 'explore') window.scrollTo(0, 0); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (screen.kind === 'landing') return <Landing />;
  return (
    <Suspense fallback={<p className="page-loading">Loading…</p>}>
      {screen.kind === 'workspace' && <WorkspaceRoute sampleId={screen.sampleId} />}
      {screen.kind === 'playground' && <PlaygroundRoute />}
      {screen.kind === 'algorithm' && <AlgorithmRoute algorithmId={screen.id} language={screen.language} />}
      {screen.kind === 'explore' && <Explore selectedId={screen.id} />}
      {screen.kind === 'learn' && <Learn algorithmId={screen.id} />}
    </Suspense>
  );
}
