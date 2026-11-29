import { useEffect, useState } from 'react';
import { Landing } from './pages/Landing';
import { WorkspaceRoute } from './pages/Workspace';

/** Two screens do not justify a router library. */
function useHash() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  const match = /^#\/workspace(?:\/([\w-]+))?/.exec(hash);
  const isWorkspace = match !== null;
  useEffect(() => { window.scrollTo(0, 0); }, [isWorkspace]);
  return match ? <WorkspaceRoute sampleId={match[1]} /> : <Landing />;
}
