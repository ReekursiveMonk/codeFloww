import type { Trace } from '../../../shared/trace';
import type { Explanation } from '../core/explain';
import { call, type Outcome } from './api';
import type { AlgorithmSummary } from './algorithms';

/**
 * The backend's optional AI endpoints (backend/app/ai.py). Keys live on the
 * backend only; the browser never sees one. Every answer says where it came
 * from: `ai` (checked against the recording before it was sent), `rules` (the
 * recording's own explanation, used when AI is unavailable or its answer was
 * withheld), or `none`, with a note saying why.
 */

export interface AIStatus { available: boolean; provider: string; model: string; detail: string }

export interface AIAnswer {
  source: 'ai' | 'rules' | 'none' | 'catalog';
  text: string;
  note?: string;
  provider?: string;
  model?: string;
  rules?: Explanation;
  complexity?: { time: { best: string; average: string; worst: string }; space: string };
}

export interface AISearch { source: 'ai' | 'rules'; results: AlgorithmSummary[]; note: string }

export interface ViewDefinition { kind: 'array'; variable: string; pointers: string[]; range: [string, string] | null; title: string }
export interface AIView { source: string; definition: ViewDefinition | null; problems: string[]; note: string }

/**
 * Every AI answer names its source. A body without one is a refusal (too long,
 * not a recording), and is reported as such instead of being shown as a blank answer.
 */
async function post<T>(path: string, body: unknown): Promise<Outcome<T>> {
  const result = await call<T & { source?: unknown; detail?: unknown }>(path, { method: 'POST', body: JSON.stringify(body) });
  if (!result.ok || typeof result.value?.source === 'string') return result;
  const detail = result.value?.detail;
  return { ok: false, failure: { kind: 'unreadable', message: typeof detail === 'string' ? detail : 'The backend could not use this request. The code or question may be too long.' } };
}

export const aiStatus = () => call<AIStatus>('/api/ai/status');
export const aiSearch = (query: string) => post<AISearch>('/api/ai/search', { query });
export const aiExplainStep = (trace: Trace, stepIndex: number) => post<AIAnswer>('/api/ai/explain-step', { trace, stepIndex });
/** A question about a run, answered from its recording up to `stepIndex`. */
export const aiAsk = (trace: Trace, stepIndex: number, question: string) => post<AIAnswer>('/api/ai/ask', { trace, stepIndex, question });
export const aiExplainError = (body: { trace?: Trace; language?: string; source?: string; error?: unknown }) =>
  post<AIAnswer>('/api/ai/explain-error', body);
export const aiExplainCode = (language: string, source: string) => post<AIAnswer>('/api/ai/explain-code', { language, source });
export const aiComplexity = (body: { algorithmId?: string; language?: string; source?: string }) =>
  post<AIAnswer>('/api/ai/complexity', body);
export const aiTutor = (algorithmId: string, question: string) => post<AIAnswer>('/api/ai/tutor', { algorithmId, question });
export const aiSuggestView = (trace: Trace) => post<AIView>('/api/ai/suggest-view', { trace });
