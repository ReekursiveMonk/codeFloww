import type { LanguageId } from '../data/languages';

/**
 * "Write your own code": what the playground keeps between visits.
 *
 * Only the learner's own text is stored, in this browser, per language. Never a
 * trace: a recording describes one run of one exact program, so after a reload
 * the code has to be run again before anything is shown for it.
 */
export interface PlaygroundDraft {
  language: LanguageId;
  code: Partial<Record<LanguageId, string>>;
  stdin: string;
}

export const DRAFT_KEY = 'codeflow-playground';
const LANGUAGE_IDS: readonly LanguageId[] = ['python', 'javascript', 'java', 'c', 'cpp'];
/** Far above anything a learner types; stops a stray paste from filling storage. */
const MAX_STORED_CHARS = 64_000;

/** A small program to start from, so the first press of Visualize already shows something real. */
export const PYTHON_STARTER = `# Write or paste any Python program, then press Visualize.
numbers = [4, 8, 15]
total = 0
for n in numbers:
    total += n
print(total)
`;

export function emptyDraft(starters: Partial<Record<LanguageId, string>>): PlaygroundDraft {
  return { language: 'python', code: { python: PYTHON_STARTER, ...starters }, stdin: '' };
}

/** Reads a stored draft, keeping only what is well formed. Anything else gives a fresh draft. */
export function readDraft(raw: string | null, fallback: PlaygroundDraft): PlaygroundDraft {
  if (!raw) return fallback;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return fallback; }
  if (!data || typeof data !== 'object') return fallback;
  const record = data as Record<string, unknown>;
  const language = LANGUAGE_IDS.includes(record.language as LanguageId) ? record.language as LanguageId : fallback.language;
  const code: Partial<Record<LanguageId, string>> = { ...fallback.code };
  if (record.code && typeof record.code === 'object') {
    for (const id of LANGUAGE_IDS) {
      const text = (record.code as Record<string, unknown>)[id];
      if (typeof text === 'string' && text.length <= MAX_STORED_CHARS) code[id] = text;
    }
  }
  const stdin = typeof record.stdin === 'string' && record.stdin.length <= MAX_STORED_CHARS ? record.stdin : '';
  return { language, code, stdin };
}

export function writeDraft(draft: PlaygroundDraft): string {
  return JSON.stringify(draft);
}
