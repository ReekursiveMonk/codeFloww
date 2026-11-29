import { useCallback, useEffect, useState } from 'react';
import { fetchHealth, fetchLanguages, type BackendLanguage, type Health } from '../data/api';

export interface BackendState {
  /** null while the first check is still in flight. */
  health: Health | null;
  reachable: boolean | null;
  languages: BackendLanguage[] | null;
  recheck(): void;
}

/** Asks the backend once what it is and what it can run. */
export function useBackend(): BackendState {
  const [health, setHealth] = useState<Health | null>(null);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [languages, setLanguages] = useState<BackendLanguage[] | null>(null);
  const [attempt, setAttempt] = useState(0);

  const recheck = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [healthResult, languageResult] = await Promise.all([fetchHealth(), fetchLanguages()]);
      if (cancelled) return;
      setReachable(healthResult.ok);
      setHealth(healthResult.ok ? healthResult.value : null);
      setLanguages(languageResult.ok ? languageResult.value : null);
    })();
    return () => { cancelled = true; };
  }, [attempt]);

  return { health, reachable, languages, recheck };
}
