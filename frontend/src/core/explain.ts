import type { Trace } from '../../../shared/trace';
import { changesAt, lineThatRan, topFrame, type FieldChange } from './diff';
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

const LANGUAGE_NAMES: Record<string, string> = { python: 'Python', javascript: 'JavaScript', java: 'Java', c: 'C', cpp: 'C++' };

/** Help for the errors each other language reports most often. Mirrors backend/app/explain.py. */
const LANGUAGE_ERROR_HELP: Record<string, Record<string, string>> = {
  javascript: {
    TypeError: 'A value was used in a way its type does not allow, such as reading a property of null or undefined, or calling something that is not a function.',
    ReferenceError: 'A name was used that was never declared, or a `let`/`const` was used before its line ran.',
    RangeError: 'A value was outside the allowed range. "Maximum call stack size exceeded" means a function kept calling itself without reaching a stopping case.',
    SyntaxError: 'Some text could not be read as JavaScript.',
  },
  java: {
    ArrayIndexOutOfBoundsException: 'The program asked for a position that is not in the array. Positions start at 0, so the last one is the length minus 1.',
    IndexOutOfBoundsException: 'The program asked for a position that is not in the list. Positions start at 0, so the last one is the size minus 1.',
    StringIndexOutOfBoundsException: 'The program asked for a character position that is not in the string.',
    NullPointerException: 'A variable that holds null was used as if it referred to an object.',
    ArithmeticException: 'An integer was divided by zero, which has no result.',
    StackOverflowError: 'The method kept calling itself without reaching a stopping case.',
    OutOfMemoryError: 'The program used more memory than it is allowed.',
    NumberFormatException: 'Text was converted to a number, but it does not look like one.',
    ClassCastException: 'An object was treated as a type it is not.',
  },
  c: {
    SegmentationFault: 'The program read or wrote memory it does not own. A NULL or dangling pointer, or an index past the end of an array, is the usual cause.',
    ArithmeticError: 'An integer was divided by zero, which has no result.',
    Abort: 'The program stopped itself by calling abort(), or a failed check (assert, a damaged malloc block) stopped it.',
  },
  cpp: {
    SegmentationFault: 'The program read or wrote memory it does not own. A null or dangling pointer, or an index past the end of an array, is the usual cause.',
    ArithmeticError: 'An integer was divided by zero, which has no result.',
    'std::out_of_range': '`.at()` was asked for a position that is not there. Positions start at 0, so the last one is the size minus 1.',
    'std::bad_alloc': 'The program asked for more memory than it is allowed.',
    Abort: 'The program stopped itself by calling abort().',
  },
};

export function languageName(trace: Trace): string {
  return LANGUAGE_NAMES[trace.language] ?? 'The program';
}

function errorHelp(trace: Trace, type: string): string {
  if (trace.language === 'python') return ERROR_HELP[type] ?? 'Python could not complete this line.';
  return LANGUAGE_ERROR_HELP[trace.language]?.[type] ?? `${languageName(trace)} could not complete this line.`;
}

/**
 * Python's `for` takes items; so do JS for-of, Java for-each and C++ range-for.
 * A C-style `for (init; condition; update)` tests a condition instead.
 */
function loopSentence(trace: Trace, header: string, entered: boolean): string {
  if (trace.language !== 'python' && header.includes(';')) {
    return entered ? `The condition in \`${header}\` held, so a new pass of the loop began.`
      : `The condition in \`${header}\` no longer held, so the loop ended.`;
  }
  return entered ? `\`${header}\` had another item, so a new pass of the loop began.`
    : `\`${header}\` had no items left, so the loop ended.`;
}

export function sourceLine(trace: Trace, line: number): string {
  return (trace.source.split('\n')[line - 1] ?? '').trim();
}

/** More changed fields than this read better as one before-and-after. */
const MAX_FIELD_SENTENCES = 3;

function fieldSentence(name: string, f: FieldChange): string {
  const where = `\`${name}.${f.field}\``;
  if (f.before === null) return `${where} was set to \`${f.after}\`.`;
  if (f.after === null) return `${where} no longer exists.`;
  return `${where} changed from \`${f.before}\` to \`${f.after}\`.`;
}

export function explain(trace: Trace, index: number): Explanation {
  const step = trace.steps[index];
  const ran = lineThatRan(trace, index);
  const details: string[] = [];

  const outcome = outcomeAt(trace, index);
  if (outcome?.kind === 'branch') {
    const { test, kind } = outcome.branch;
    const name = languageName(trace);
    const block = trace.language === 'python' ? 'indented block' : 'block';
    details.push(outcome.result
      ? `The condition \`${test}\` was true, so ${name} went into the ${kind === 'while' ? 'loop' : block}.`
      : `The condition \`${test}\` was false, so ${name} skipped ${kind === 'while' ? 'past the loop' : 'that block'}.`);
  } else if (outcome?.kind === 'loop') {
    details.push(loopSentence(trace, outcome.loop.header, outcome.entered));
  }

  for (const change of changesAt(trace, index)) {
    if (change.kind === 'new') details.push(`\`${change.name}\` was created with the value \`${change.after}\`.`);
    else if (change.kind === 'update') details.push(`\`${change.name}\` changed from \`${change.before}\` to \`${change.after}\`.`);
    else if (change.kind === 'mutate') {
      if (change.swapped) {
        details.push(`Positions ${change.swapped[0]} and ${change.swapped[1]} of \`${change.name}\` traded places.`);
      } else if (change.fields?.length && change.fields.length <= MAX_FIELD_SENTENCES) {
        for (const f of change.fields) details.push(fieldSentence(change.name, f));
      } else {
        details.push(`The contents of \`${change.name}\` changed from \`${change.before}\` to \`${change.after}\`.`);
      }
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
    details.push(errorHelp(trace, step.error.type));
    next = trace.status === 'error' && index === trace.steps.length - 1
      ? 'The program stopped here.' : `Next, ${languageName(trace)} looks for code that handles this error.`;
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
