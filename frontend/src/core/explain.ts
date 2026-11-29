import type { Trace } from '../../../shared/trace';
import { changesAt, lineThatRan, topFrame } from './diff';
import { formatValue, frameLabel } from './format';
import { outcomeAt } from './outcome';

export interface Explanation {
  title: string;
  /** What happened to get here. Backticks mark code. */
  details: string[];
  /** What is about to happen. Never reveals its result. */
  next: string;
}

const ERROR_HELP: Record<string, string> = {
  IndexError: 'The program asked for a position that is not in the list. Positions start at 0, so the last one is the length minus 1.',
  ZeroDivisionError: 'A number was divided by zero, which has no result.',
  NameError: 'A name was used before anything was stored in it. Check the spelling and the order of your lines.',
  TypeError: 'An operation was used on a kind of value that does not support it.',
  KeyError: 'The dictionary does not contain that key.',
  RecursionError: 'The function kept calling itself without reaching a stopping case.',
};

export function sourceLine(trace: Trace, line: number): string {
  return (trace.source.split('\n')[line - 1] ?? '').trim();
}

export function explain(trace: Trace, index: number): Explanation {
  const step = trace.steps[index];
  const ran = lineThatRan(trace, index);
  const details: string[] = [];

  const outcome = outcomeAt(trace, index);
  if (outcome?.kind === 'branch') {
    const { test, kind } = outcome.branch;
    details.push(outcome.result
      ? `The condition \`${test}\` was true, so Python went into the ${kind === 'while' ? 'loop' : 'indented block'}.`
      : `The condition \`${test}\` was false, so Python skipped ${kind === 'while' ? 'past the loop' : 'that block'}.`);
  } else if (outcome?.kind === 'loop') {
    details.push(outcome.entered
      ? `\`${outcome.loop.header}\` had another item, so a new pass of the loop began.`
      : `\`${outcome.loop.header}\` had no items left, so the loop ended.`);
  }

  for (const change of changesAt(trace, index)) {
    if (change.kind === 'new') details.push(`\`${change.name}\` was created with the value \`${change.after}\`.`);
    else if (change.kind === 'update') details.push(`\`${change.name}\` changed from \`${change.before}\` to \`${change.after}\`.`);
    else if (change.kind === 'mutate') {
      details.push(change.swapped
        ? `Positions ${change.swapped[0]} and ${change.swapped[1]} of \`${change.name}\` traded places.`
        : `The contents of \`${change.name}\` changed from \`${change.before}\` to \`${change.after}\`.`);
    } else if (change.kind === 'removed') {
      details.push(`\`${change.name}\` no longer exists.`);
    } else details.push(`The program printed \`${change.text.replace(/\n$/, '')}\`.`);
  }

  const frame = topFrame(step);
  const code = sourceLine(trace, step.line);
  let next = `Next, line ${step.line} runs: \`${code}\``;
  let title = ran ? `After line ${ran.line}`
    : index === 0 ? 'Ready to start' : `Inside ${frameLabel(frame.name)}`;

  if (step.event === 'call') {
    const args = frame.locals.map((v) => `\`${v.name} = ${formatValue(v.value, step.heap)}\``).join(', ');
    title = `Entered ${frame.name}()`;
    details.push(`A new call to \`${frame.name}\` started${args ? ` with ${args}` : ''}. It gets its own separate variables.`);
    next = 'Next, the first line inside the function runs.';
  } else if (step.event === 'return' && step.returnValue) {
    title = `${frame.name}() is returning`;
    const caller = step.frames[step.frames.length - 2];
    next = `Next, \`${formatValue(step.returnValue, step.heap)}\` goes back to ${
      caller ? `${frameLabel(caller.name)} at line ${caller.line}` : 'the caller'}.`;
  } else if (step.event === 'exception' && step.error) {
    title = `Error on line ${step.line}`;
    details.push(`\`${step.error.type}: ${step.error.message}\``);
    details.push(ERROR_HELP[step.error.type] ?? 'Python could not complete this line.');
    next = trace.status === 'error' && index === trace.steps.length - 1
      ? 'The program stopped here.' : 'Next, Python looks for code that handles this error.';
  } else if (step.event === 'end') {
    title = 'Program finished';
    next = 'There are no more lines to run.';
  }

  if (trace.status === 'truncated' && index === trace.steps.length - 1) {
    next = 'Recording stopped at the step limit. The program may never finish.';
  }
  if (!details.length) {
    details.push(index === 0 ? 'Nothing has run yet. Step forward to run the first line.'
      : ran ? 'No variables changed and nothing was printed.' : 'The function is ready to run its first line.');
  }
  return { title, details, next };
}
