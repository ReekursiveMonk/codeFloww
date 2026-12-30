import type { Trace } from '../../../shared/trace';
import { changesAt, lineThatRan, topFrame } from './diff';
import { boolText, formatValue } from './format';
import { sourceLine } from './explain';
import { outcomeAt } from './outcome';

export interface Question {
  /** Asked while snapshot `index` is shown; answered by snapshot `index + 1`. */
  index: number;
  kind: 'condition' | 'value' | 'output' | 'return' | 'nextLine';
  prompt: string;
  options: string[];
  answer: string;
}

const LITERAL_ASSIGNMENT = /^\w+\s*=\s*(-?\d+(\.\d+)?|"[^"]*"|'[^']*'|\[[\d,\s-]*\])\s*(#.*)?$/;

/** Adds plausible wrong answers, then orders choices without favouring any slot. */
function buildOptions(answer: string, candidates: string[]): string[] {
  const options = [answer];
  const asNumber = /^-?\d+$/.test(answer) ? Number(answer) : null;
  const near = asNumber === null ? [] : [asNumber + 1, asNumber - 1, asNumber * 2, asNumber + 2].map(String);
  for (const candidate of [...candidates, ...near]) {
    if (options.length === 4) break;
    if (!options.includes(candidate)) options.push(candidate);
  }
  const numeric = options.every((o) => /^-?\d+(\.\d+)?$/.test(o));
  return options.sort(numeric ? (a, b) => Number(a) - Number(b) : (a, b) => a.localeCompare(b));
}

function questionAt(trace: Trace, index: number): Question | null {
  const step = trace.steps[index];
  const after = trace.steps[index + 1];
  if (!step || !after || step.event !== 'line') return null;
  const frame = topFrame(step);
  const code = sourceLine(trace, step.line);

  if (after.event === 'return' && after.returnValue && topFrame(after).id === frame.id) {
    const answer = formatValue(after.returnValue, after.heap);
    const args = frame.locals.map((v) => formatValue(v.value, step.heap));
    return {
      index, kind: 'return', answer,
      prompt: `Line ${step.line} is about to run: \`${code}\`. What will this call to \`${frame.name}\` return?`,
      options: buildOptions(answer, args),
    };
  }

  const outcome = outcomeAt(trace, index + 1);
  if (outcome?.kind === 'branch') {
    return {
      index, kind: 'condition', answer: boolText(trace.language, outcome.result),
      prompt: `Is the condition \`${outcome.branch.test}\` true right now?`,
      options: [boolText(trace.language, true), boolText(trace.language, false)],
    };
  }

  const ran = lineThatRan(trace, index + 1);
  if (!ran || ran.frameId !== frame.id) return null;
  const changes = changesAt(trace, index + 1);

  const printed = changes.find((c) => c.kind === 'output');
  if (printed?.kind === 'output') {
    const answer = printed.text.replace(/\n$/, '');
    const others = frame.locals
      .filter((v) => v.value.k !== 'func')
      .map((v) => formatValue(v.value, step.heap));
    const options = buildOptions(answer, others);
    if (options.length > 1) {
      return { index, kind: 'output', answer, options, prompt: `What will line ${step.line} print? \`${code}\`` };
    }
  }

  if (outcome?.kind === 'loop') {
    const answer = `Line ${after.line}`;
    const candidates = [outcome.loop.bodyStart, outcome.loop.endLine + 1, outcome.loop.line, outcome.loop.endLine]
      .filter((l) => l <= trace.source.trimEnd().split('\n').length && sourceLine(trace, l) !== '')
      .map((l) => `Line ${l}`);
    // `endLine + 1` is often blank; include the real exit line from this trace.
    const exits = trace.steps.flatMap((_, i) => {
      const o = outcomeAt(trace, i);
      return o?.kind === 'loop' && o.loop.line === outcome.loop.line ? [`Line ${trace.steps[i].line}`] : [];
    });
    const options = [...new Set([answer, ...exits, ...candidates])].slice(0, 4)
      .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
    return { index, kind: 'nextLine', answer, options, prompt: `Which line runs after \`${code}\` this time?` };
  }

  const changed = changes.find((c) => c.kind === 'update' || c.kind === 'new' || c.kind === 'mutate');
  // Skip definitions, loop headers, and `x = 5`, which asks nothing of the learner.
  if (changed && !/^(def|for|class)\b/.test(code) && !LITERAL_ASSIGNMENT.test(code)) {
    const answer = changed.after;
    const candidates = changed.kind === 'new' ? [] : [changed.before];
    for (const v of frame.locals) {
      if (v.value.k === 'prim') candidates.push(formatValue(v.value, step.heap));
    }
    if (changed.kind === 'mutate') {
      for (const s of trace.steps) {
        const object = s.heap[String(changed.objectId)];
        if (object) candidates.splice(1, 0, formatValue({ k: 'ref', id: changed.objectId }, s.heap));
        if (new Set(candidates).size > 5) break;
      }
    }
    const options = buildOptions(answer, candidates);
    if (options.length < 2) return null;
    return {
      index, kind: 'value', answer, options,
      prompt: `Line ${step.line} is about to run: \`${code}\`. What will \`${changed.name}\` be afterwards?`,
    };
  }
  return null;
}

/** Up to `limit` questions spread across the run, built only from the trace. */
export function buildQuestions(trace: Trace, limit = 6): Question[] {
  const all = trace.steps.flatMap((_, i) => questionAt(trace, i) ?? []);
  if (all.length <= limit) return all;
  const chosen: Question[] = [];
  const used = new Set<Question['kind']>();
  for (let slot = 0; slot < limit; slot++) {
    const group = all.slice(Math.floor((slot * all.length) / limit), Math.floor(((slot + 1) * all.length) / limit));
    const pick = group.find((q) => !used.has(q.kind)) ?? group[slot % group.length];
    chosen.push(pick);
    used.add(pick.kind);
  }
  return chosen;
}
