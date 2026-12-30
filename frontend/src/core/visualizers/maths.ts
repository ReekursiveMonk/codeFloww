import type { Trace } from '../../../../shared/trace';
import { hasLists } from '../arrays';
import { factsOf, readValue, type Check } from '../facts';
import { isPlain, numberView, peelsOf, trailsOf, type NumberFound, type NumberView } from './numbers';
import type { Visualizer } from './types';

/**
 * Whole-number mathematics: does this divide that, which factors does a number
 * have, what do two numbers share.
 *
 * Three things are recognised, each from recorded remainders and values:
 * - checks:  conditions that ask whether a remainder is zero;
 * - factors: a number divided, exactly, by divisors that were just checked;
 * - Euclid:  a pair (a, b) replaced by (b, a % b), in a loop or by recursion.
 *
 * The current calculation, the digits and the variables come from the number
 * view, so digit sums inside a Smith number are drawn like any other digits.
 */

export interface DivisionRow {
  line: number;
  dividend: string;
  divisor: string;
  remainder: string;
  yes: boolean;
  now: boolean;
}

export interface Factoring {
  name: string;
  start: string;
  factors: { value: string; fresh: boolean }[];
  /** What is still to be split; "1" when the factorization is complete. */
  rest: string;
}

export interface EuclidRow { a: string; b: string; remainder: string; now: boolean }

export interface MathView extends NumberView {
  checks: DivisionRow[];
  /** Earlier checks not listed, so nothing is dropped quietly. */
  hiddenChecks: number;
  /** Divisors found so far of the number being checked now. */
  divisors: { of: string; values: string[] } | null;
  factoring: Factoring | null;
  euclid: { rows: EuclidRow[]; result: string | null } | null;
  /** The last line printed. */
  printed: string | null;
}

interface FactorRun { frameId: number; name: string; start: string; from: number; steps: { index: number; divisor: string; rest: string }[] }
interface EuclidRun { rows: { index: number; a: string; b: string; remainder: string }[] }

export interface MathFound extends NumberFound { factorings: FactorRun[]; euclid: EuclidRun | null }

const asks = (checks: Check[]) => checks.filter((c) => c.divides.length);

/** Exact divisions of a variable by a divisor that a condition had just found to divide it. */
function factoringsOf(trace: Trace): FactorRun[] {
  const { operations, checks } = factsOf(trace);
  const out: FactorRun[] = [];
  const otherwise = new Set<string>(); // variables also changed in some other way: halving in 3n + 1 is not factoring
  const open = new Map<string, FactorRun>();
  for (const op of operations) {
    if (op.kind !== 'set' || !op.target || op.before === null || !/^\d+$/.test(op.before) || !/^\d+$/.test(op.value)) continue;
    const key = `${op.frameId}/${op.target}`;
    const run = open.get(key);
    const asked = checks.filter((c) => c.frameId === op.frameId && c.index < op.index).findLast((c) => c.divides.length);
    const by = asked?.result ? asked.divides.find((d) => d.yes && d.dividendName === op.target && d.dividend === op.before
      && BigInt(op.value) * BigInt(d.divisor) === BigInt(op.before!)) : undefined;
    if (!by || by.divisor === '1') { if (op.value !== op.before) { open.delete(key); if (!isPlain(op)) otherwise.add(key); } continue; }
    const step = { index: op.index, divisor: by.divisor, rest: op.value };
    if (run && run.steps.at(-1)!.rest === op.before) run.steps.push(step);
    else {
      const fresh: FactorRun = { frameId: op.frameId, name: op.target, start: op.before, from: asked!.index, steps: [step] };
      open.set(key, fresh);
      out.push(fresh);
    }
  }
  return out.filter((run) => !otherwise.has(`${run.frameId}/${run.name}`));
}

/** (a, b) becoming (b, a % b), as remainders worked out one after another. */
function euclidOf(trace: Trace): EuclidRun | null {
  const rows: EuclidRun['rows'] = [];
  const chains: EuclidRun['rows'][] = [];
  const add = (row: EuclidRun['rows'][number]) => {
    const last = rows.at(-1);
    if (last && row.a === last.b && row.b === last.remainder) rows.push(row);
    else { if (rows.length) chains.push(rows.splice(0)); rows.push(row); }
  };
  for (const op of factsOf(trace).operations) {
    if (op.kind !== 'set') continue;
    for (const r of op.remainders) if (r.dividendName && r.divisorName) add({ index: op.index, a: r.dividend, b: r.divisor, remainder: r.remainder });
  }
  chains.push(rows.splice(0));
  // By recursion: gcd(a, b) calling gcd(b, a % b). The remainder is the argument the new call was given.
  trace.steps.forEach((step, index) => {
    if (step.event !== 'call' || step.frames.length < 2) return;
    const [caller, called] = step.frames.slice(-2);
    if (caller.name !== called.name) return;
    const [[a, b], [c, d]] = [caller, called].map((f) => f.locals.slice(0, 2).map((v) => readValue(v.value)));
    if ([a, b, c, d].some((n) => typeof n !== 'bigint') || b === 0n || c !== b || (a as bigint) % (b as bigint) !== d) return;
    add({ index, a: String(a), b: String(b), remainder: String(d) });
  });
  chains.push(rows.splice(0));
  const best = chains.filter((c) => c.at(-1)?.remainder === '0' && c.length >= 2).sort((x, y) => y.length - x.length)[0];
  return best ? { rows: best } : null;
}

function detect(trace: Trace): MathFound | null {
  const { checks } = factsOf(trace);
  const asked = asks(checks);
  const factorings = factoringsOf(trace);
  const euclid = euclidOf(trace);
  const peels = peelsOf(trace);
  const tried = new Map<string, Set<string>>();
  for (const d of asked.flatMap((c) => c.divides)) tried.set(d.dividend, (tried.get(d.dividend) ?? new Set()).add(d.divisor));
  const searched = [...tried.values()].some((divisors) => divisors.size >= 2);
  const trails = trailsOf(trace);
  // `n % 2` while a number is taken apart, or while a total is kept, belongs to that story and is
  // told by the number view. `n % digitSum` is a question of its own, and so is a check on its own.
  const alone = asked.length > 0 && !hasLists(trace)
    && (asked.some((c) => c.divides.some((d) => d.divisorName !== null)) || (!peels.length && !trails.length));
  if (!factorings.length && !euclid && !searched && !alone) return null;
  const split = new Set(factorings.map((f) => `${f.frameId}/${f.name}`));
  return { peels, trails: trails.filter((t) => !split.has(`${t.frameId}/${t.name}`)), tally: null, factorings, euclid };
}

const ROWS = 6;

function view(trace: Trace, index: number, found: MathFound): MathView {
  const { checks } = factsOf(trace);
  const base = numberView(trace, index, found);
  const done = asks(checks).filter((c) => c.index <= index);
  const rows: DivisionRow[] = done.flatMap((c) => c.divides.map((d) => ({
    line: c.line, dividend: d.dividend, divisor: d.divisor, remainder: d.remainder, yes: d.yes, now: c.index === index,
  })));
  const target = rows.at(-1)?.dividend ?? null;
  const values = target === null ? [] : [...new Set(rows.filter((r) => r.dividend === target && r.yes).map((r) => r.divisor))];
  const tried = target === null ? 0 : new Set(rows.filter((r) => r.dividend === target).map((r) => r.divisor)).size;

  const run = found.factorings.filter((f) => f.from <= index).at(-1);
  const steps = run?.steps.filter((s) => s.index <= index) ?? [];
  const pairs = found.euclid?.rows.filter((r) => r.index <= index) ?? [];
  const printed = trace.steps[index].stdout.trimEnd().split('\n').at(-1) || null;
  return {
    ...base,
    checks: rows.slice(-ROWS),
    hiddenChecks: Math.max(0, rows.length - ROWS),
    divisors: target !== null && values.length && tried >= 2 && !run ? { of: target, values } : null,
    factoring: run && steps.length ? {
      name: run.name, start: run.start, rest: steps.at(-1)!.rest,
      factors: steps.map((s) => ({ value: s.divisor, fresh: s.index === index })),
    } : null,
    euclid: pairs.length ? {
      rows: pairs.slice(-ROWS).map((r) => ({ a: r.a, b: r.b, remainder: r.remainder, now: r.index === index })),
      result: pairs.at(-1)!.remainder === '0' ? pairs.at(-1)!.b : null,
    } : null,
    printed,
  };
}

export const mathVisualizer: Visualizer<MathFound, MathView> = { id: 'maths', name: 'Factors and divisibility', detect, view };
