import type { Trace } from '../../../shared/trace';
import { assertTrace } from '../core/validate';

/**
 * Talks to the CodeFlow backend.
 *
 * Phase 1 behaviour does not depend on any of this: the recorded samples are
 * bundled and play with the backend switched off. Only running your own code
 * needs a server.
 */

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
export const API_BASE = (env?.VITE_CODEFLOW_API ?? 'http://localhost:8000').replace(/\/$/, '');

/** Matches ExecutionStatus in backend/app/models.py. */
export type ExecutionStatus =
  | 'ok' | 'syntax_error' | 'runtime_error' | 'timeout' | 'resource_limit'
  | 'truncated' | 'unsupported_language' | 'invalid_request' | 'invalid_trace'
  | 'environment_unavailable' | 'internal_error';

export interface ExecutionError {
  type: string;
  message: string;
  line?: number | null;
  column?: number | null;
}

export interface ExecuteResult {
  status: ExecutionStatus;
  message: string;
  trace: Trace | null;
  stdout: string;
  error: ExecutionError | null;
  runtime: string | null;
  durationMs: number;
}

export interface BackendLanguage {
  id: string;
  name: string;
  executable: boolean;
  note: string;
  /** Whether its sandbox image is built and Docker is running; null if it cannot run at all. */
  available?: boolean | null;
  /** What to do when it is not available. */
  detail?: string | null;
}

export interface Health {
  status: string;
  version: string;
  traceVersion: number;
  sandbox: { available: boolean; kind: string; detail: string };
}

/** Why a call did not produce a result. Distinguished so the UI can say which. */
export type Failure =
  | { kind: 'offline'; message: string }
  | { kind: 'unreadable'; message: string };

export type Outcome<T> = { ok: true; value: T } | { ok: false; failure: Failure };

const REQUEST_TIMEOUT_MS = 30_000;

export async function call<T>(path: string, init?: RequestInit): Promise<Outcome<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  // A Content-Type header on a body-less GET means nothing and would turn a
  // simple request into one needing a CORS preflight, so it is only set when
  // there is actually a body to describe.
  const headers: Record<string, string> = { ...((init?.headers as Record<string, string>) ?? {}) };
  if (init?.body !== undefined) headers['Content-Type'] = 'application/json';

  try {
    const response = await fetch(`${API_BASE}${path}`, { ...init, signal: controller.signal, headers });
    // Execution outcomes arrive as 2xx *and* as 4xx/5xx with the same body, so
    // the body is read either way and only unreadable bodies are a failure.
    const body = (await response.json()) as T;
    return { ok: true, value: body };
  } catch (problem) {
    const aborted = problem instanceof DOMException && problem.name === 'AbortError';
    return {
      ok: false,
      failure: aborted
        ? { kind: 'offline', message: 'The backend did not answer in time.' }
        : { kind: 'offline', message: 'CodeFlow could not reach the backend.' },
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchHealth(): Promise<Outcome<Health>> {
  return call<Health>('/api/health');
}

export async function fetchLanguages(): Promise<Outcome<BackendLanguage[]>> {
  const result = await call<{ languages: BackendLanguage[] }>('/api/languages');
  if (!result.ok) return result;
  const languages = result.value?.languages;
  return Array.isArray(languages)
    ? { ok: true, value: languages }
    : { ok: false, failure: { kind: 'unreadable', message: 'The backend sent an unexpected answer.' } };
}

export async function executeCode(
  language: string,
  source: string,
  stdin: string,
): Promise<Outcome<ExecuteResult>> {
  const result = await call<ExecuteResult>('/api/execute', {
    method: 'POST',
    body: JSON.stringify({ language, source, stdin }),
  });
  if (!result.ok) return result;

  const body = result.value;
  if (!body || typeof body.status !== 'string') {
    return { ok: false, failure: { kind: 'unreadable', message: 'The backend sent an unexpected answer.' } };
  }

  // A trace is only accepted once it passes the same check the bundled samples
  // pass. A backend that sends something malformed is refused here, not drawn.
  if (body.trace != null) {
    try {
      return { ok: true, value: { ...body, trace: assertTrace(body.trace) } };
    } catch (problem) {
      return {
        ok: false,
        failure: {
          kind: 'unreadable',
          message: problem instanceof Error ? problem.message : 'The trace could not be read.',
        },
      };
    }
  }
  return { ok: true, value: { ...body, trace: null } };
}
