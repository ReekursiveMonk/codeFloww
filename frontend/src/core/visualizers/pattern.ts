import type { Trace } from '../../../../shared/trace';
import { hasLists } from '../arrays';
import { lineThatRan, topFrame } from '../diff';
import { sourceLine } from '../explain';
import { activeLoops, loopTarget } from '../loops';
import type { Visualizer } from './types';

/**
 * Output that forms a pattern: triangles, pyramids, diamonds, grids of numbers
 * or letters. The picture is the program's own output, character by character,
 * each remembered with the step that printed it.
 *
 * How much appears at once is whatever the program really did. A loop that
 * prints one star per pass adds one star per step; Python's `print("*" * n)`
 * adds a whole row in one step, and is shown and described that way.
 */

export interface PatternCell {
  row: number;
  /** Position in the row, counted in characters from 0. */
  col: number;
  /** Characters it covers: 2 for the number 12, more for a tab. */
  width: number;
  text: string;
  kind: 'mark' | 'space' | 'tab';
  /** Printed by the line that just ran. */
  fresh: boolean;
}

export interface PatternLoop { line: number; name: string | null; value: string | null; pass: number }

export interface PatternView {
  cells: PatternCell[];
  /** Rows and columns the whole pattern takes, so the picture keeps its place while it grows. */
  rows: number;
  cols: number;
  /** Rows started so far. */
  rowsSoFar: number;
  /** Where the next character goes, or null once the pattern is complete. */
  next: { row: number; col: number } | null;
  /** What the line that just ran printed, or null when it printed nothing. */
  printed: { line: number; code: string; text: string; characters: number; rows: number; newRow: boolean; how: 'one' | 'some' | 'row' | 'end-row' } | null;
  /** The loops running now, outermost first, with the pass each is on. */
  loops: PatternLoop[];
  /** Text a variable is collecting before it is printed as a row. */
  building: { name: string; text: string } | null;
  /** Printed before the pattern, such as a question for the user. */
  preface: string;
}

interface Write { index: number; text: string }

export interface PatternFound {
  /** The steps whose output belongs to the pattern. */
  first: number;
  last: number;
  /** Length of the output that came before the pattern. */
  skip: number;
  /** Length of the output up to the pattern's end. */
  until: number;
  rows: number;
  cols: number;
  /** Numbers of several digits share a cell when the rows are lists of numbers. */
  numbers: boolean;
  tab: number;
  /** A text variable whose value is printed as each row. */
  builder: string | null;
}

const MAX_ROWS = 40;
const MAX_COLS = 80;

function writes(trace: Trace): Write[] {
  const out: Write[] = [];
  for (let i = 0; i < trace.steps.length; i++) {
    const was = i ? trace.steps[i - 1].stdout.length : 0;
    if (trace.steps[i].stdout.length > was) out.push({ index: i, text: trace.steps[i].stdout.slice(was) });
  }
  return out;
}

/** Whether a text has a word in it. "ABC", "CBA" and "AAA" are letters of a pattern, "Done" is a word. */
function hasWord(text: string): boolean {
  return (text.match(/[A-Za-z]{2,}/g) ?? []).some((run) =>
    [...run].some((c, i) => i > 0 && Math.abs(c.charCodeAt(0) - run.charCodeAt(i - 1)) > 1));
}

const itemsOf = (row: string) => row.trim().split(/[\s,[\]()]+/).filter(Boolean);

function looksLikePattern(rows: string[], perRow: number[], lists: boolean): boolean {
  const full = rows.filter((r) => r.trim());
  if (full.length < 3 || full.some((r) => /=/.test(r) && /\d/.test(r))) return false;
  const counts = full.map((r) => itemsOf(r).length);
  const lengths = full.map((r) => r.trimEnd().length);
  // A list printed whole is a pattern only as a triangle growing from one item: Pascal's, printed as lists.
  // Rows that only add to the row before are a list being filled, which the list view draws better.
  const filling = full.every((r, i) => i === 0 || itemsOf(r).join(' ').startsWith(itemsOf(full[i - 1]).join(' ')));
  if (full.some((r) => /[[\]()]/.test(r))) return !filling && counts.every((c, i) => c === i + 1);
  // Only marks: stars, dots, dashes.
  if (full.every((r) => !/[A-Za-z0-9]/.test(r))) return true;
  // Rows put together from several prints, by a loop inside a loop.
  if (perRow.filter((n) => n >= 2).length >= 2 && counts.some((c) => c > 1 || lengths[0] !== lengths.at(-1))) return true;
  if (lists) return !filling && counts.every((c, i) => c === i + 1);
  // Rows printed whole: they have to change size steadily, or be rows of several items.
  const steady = (xs: number[]) => {
    const steps = xs.slice(1).map((x, i) => Math.abs(x - xs[i]));
    return steps.every((s) => s === steps[0]) && steps[0] > 0;
  };
  return steady(counts) || (counts.every((c) => c === 1) && steady(lengths)) || (counts.every((c) => c >= 3 && c === counts[0]));
}

function detect(trace: Trace): PatternFound | null {
  let all = writes(trace);
  if (all.length < 3 || all.length > 1000) return null;
  if (all.some((w) => /[^\n\t\x20-\x7e\u00a1-\uffff]/.test(w.text))) return null; // cursor movements and colours are not drawn
  let from = 0;
  while (from < all.length && hasWord(all[from].text)) from++;
  let to = all.length;
  while (to > from && hasWord(all[to - 1].text)) to--;
  const skip = all.slice(0, from).reduce((n, w) => n + w.text.length, 0);
  all = all.slice(from, to);
  if (all.length < 3 || all.some((w) => hasWord(w.text))) return null;
  const text = all.map((w) => w.text).join('');
  if (hasWord(text.replace(/\n/g, ' ')) && all.length < text.replace(/\s/g, '').length) return null;
  const rows = text.replace(/\n+$/, '').split('\n');
  // How many steps printed something visible in each row.
  const perRow = rows.map(() => 0);
  let row = 0;
  for (const w of all) {
    w.text.split('\n').forEach((piece, i) => {
      if (i) row++;
      if (piece && row < perRow.length) perRow[row]++;
    });
  }
  if (!looksLikePattern(rows, perRow, hasLists(trace))) return null;
  const numbers = rows.some((r) => /\d[\s,]+\S/.test(r.trim()));
  const widest = Math.max(...rows.flatMap((r) => itemsOf(r).map((t) => t.length)), 1);
  const tab = widest < 4 ? 4 : 8;
  const cols = Math.max(...rows.map((r) => layout(r, numbers, tab).cols));
  if (rows.length > MAX_ROWS || cols > MAX_COLS) return null;
  return {
    first: all[0].index, last: all.at(-1)!.index, skip, until: skip + text.length,
    rows: rows.length, cols, numbers, tab, builder: builderOf(trace, all),
  };
}

/** A text variable that held exactly what each row's print wrote. */
function builderOf(trace: Trace, all: Write[]): string | null {
  const rows = all.filter((w) => w.text.trim());
  const held = (w: Write) => topFrame(trace.steps[w.index - 1] ?? trace.steps[0]).locals
    .filter((v) => v.value.k === 'prim' && v.value.t === 'str' && v.value.v.slice(1, -1) === w.text.replace(/\n$/, ''))
    .map((v) => v.name);
  const names = rows.length >= 2 ? held(rows[0]) : [];
  return names.find((n) => rows.every((w) => held(w).includes(n))) ?? null;
}

interface Piece { col: number; width: number; text: string; kind: PatternCell['kind']; at: number }

/** The cells of one row. `at` is where each begins in the row's text. */
function layout(row: string, numbers: boolean, tab: number): { cells: Piece[]; cols: number } {
  const cells: Piece[] = [];
  let col = 0;
  for (let i = 0; i < row.length;) {
    const digits = numbers ? /^-?\d+/.exec(row.slice(i))?.[0] : undefined;
    const text = digits ?? row[i];
    const width = text === '\t' ? tab - (col % tab) : text.length;
    cells.push({ col, width, text, at: i, kind: text === '\t' ? 'tab' : text === ' ' ? 'space' : 'mark' });
    col += width;
    i += text.length;
  }
  return { cells, cols: col };
}

function view(trace: Trace, index: number, found: PatternFound): PatternView {
  const step = trace.steps[index];
  const output = step.stdout.slice(found.skip, found.until);
  const before = index ? trace.steps[index - 1].stdout.slice(found.skip, found.until) : '';
  const lines = output.split('\n');
  const cells: PatternCell[] = [];
  let start = 0;
  lines.forEach((line, row) => {
    for (const c of layout(line, found.numbers, found.tab).cells) {
      cells.push({ row, col: c.col, width: c.width, text: c.text, kind: c.kind, fresh: start + c.at + c.text.length > before.length });
    }
    start += line.length + 1;
  });
  const wrote = output.slice(before.length);
  const ran = lineThatRan(trace, index);
  const visible = wrote.replace(/\n/g, '');
  const complete = index >= found.last;
  const lastRow = lines.length - 1;
  const frame = topFrame(step);
  const holder = found.builder ? frame.locals.find((v) => v.name === found.builder)?.value : undefined;
  return {
    cells,
    rows: found.rows,
    cols: found.cols,
    rowsSoFar: Math.min(found.rows, lines.filter((l, i) => l || i < lastRow).length),
    next: complete ? null : { row: lastRow, col: layout(lines[lastRow], found.numbers, found.tab).cols },
    printed: wrote && ran ? {
      line: ran.line, code: sourceLine(trace, ran.line).trim(), text: wrote, characters: visible.length,
      rows: wrote.split('\n').filter(Boolean).length, newRow: wrote.endsWith('\n'),
      how: !visible ? 'end-row' : (before === '' || before.endsWith('\n')) && wrote.endsWith('\n') ? 'row' : visible.trim().length <= 1 || /^\s*-?\d+\s*$/.test(visible) ? 'one' : 'some',
    } : null,
    loops: activeLoops(trace, index).map((l) => ({
      line: l.loop.line,
      name: loopTarget(l.loop, trace.language) || null,
      value: l.values.at(-1) ?? null,
      pass: l.passes,
    })),
    building: holder?.k === 'prim' && holder.t === 'str' ? { name: found.builder!, text: holder.v.slice(1, -1) } : null,
    preface: step.stdout.slice(0, found.skip),
  };
}

export const patternVisualizer: Visualizer<PatternFound, PatternView> = { id: 'pattern', name: 'Pattern being printed', detect, view };
