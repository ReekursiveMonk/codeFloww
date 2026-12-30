import type { Step, Trace } from '../../../../shared/trace';
import { formatValue } from '../format';
import { whole } from './common';
import type { Visualizer } from './types';

/**
 * Tower of Hanoi, recognised from the recorded calls of one function with a
 * disk count and three pegs: every call with n disks either makes no calls
 * (the smallest case) or makes exactly two, (n - 1, from, via, to) and then
 * (n - 1, via, to, from). The roles of the three peg parameters are found by
 * trying all six, and one call that breaks the pattern rules Hanoi out.
 *
 * What is drawn: the move each call stands for. A call moves its disk n from
 * `from` to `to` after its first recursive call has returned (or, with no
 * recursive calls, during its own lines). The pegs at a step are the starting
 * tower with every move made so far applied. That is labelled as derived from
 * the calls, because the program itself may only print the moves.
 */

export interface HanoiView {
  pegs: { name: string; disks: number[] }[];
  disks: number;
  moves: number;
  totalMoves: number;
  /** The move made at exactly this step. */
  justMoved: { disk: number; from: string; to: string } | null;
  /** The call running now, as written. */
  call: string | null;
  functionName: string;
}

interface Call { frameId: number; callIndex: number; returnIndex: number; n: number; pegs: [string, string, string]; parent: number | null; children: number[] }
interface Move { index: number; disk: number; from: string; to: string }
interface Found { functionName: string; moves: Move[]; disks: number; pegs: [string, string, string]; calls: Map<number, Call> }

function detect(trace: Trace): Found | null {
  const callsByFunction = new Map<string, Call[]>();
  const open = new Map<number, Call>();
  trace.steps.forEach((step, index) => {
    const frame = step.frames[step.frames.length - 1];
    if (step.event === 'call') {
      const parentFrame = step.frames[step.frames.length - 2];
      const call: Call = {
        frameId: frame.id, callIndex: index, returnIndex: -1, n: NaN, pegs: ['', '', ''],
        parent: parentFrame && open.has(parentFrame.id) ? parentFrame.id : null, children: [],
      };
      const args = frame.locals;
      const nArg = args.find((v) => whole(v.value) !== null);
      const others = args.filter((v) => v !== nArg && v.value.k === 'prim');
      if (nArg && others.length >= 3) {
        call.n = whole(nArg.value)!;
        call.pegs = others.slice(0, 3).map((v) => formatValue(v.value, step.heap)) as [string, string, string];
      }
      open.set(frame.id, call);
      if (call.parent !== null) open.get(call.parent)!.children.push(frame.id);
      const list = callsByFunction.get(frame.name) ?? [];
      list.push(call);
      callsByFunction.set(frame.name, list);
    } else if (step.event === 'return' && open.has(frame.id)) {
      open.get(frame.id)!.returnIndex = index;
    }
  });

  for (const [functionName, calls] of callsByFunction) {
    if (calls.length < 3 || calls.some((c) => Number.isNaN(c.n))) continue;
    const byFrame = new Map(calls.map((c) => [c.frameId, c]));
    const root = calls[0];
    if (root.n < 2 || root.returnIndex < 0) continue;
    const roles = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const [f, t, v] of roles) {
      const from = (c: Call) => c.pegs[f];
      const to = (c: Call) => c.pegs[t];
      const via = (c: Call) => c.pegs[v];
      let fine = true;
      for (const c of calls) {
        const kids = c.children.map((id) => byFrame.get(id)).filter((k): k is Call => k !== undefined);
        if (kids.length === 0) continue;
        if (kids.length !== 2) { fine = false; break; }
        const [a, b] = kids;
        if (a.n !== c.n - 1 || b.n !== c.n - 1
            || from(a) !== from(c) || to(a) !== via(c) || via(a) !== to(c)
            || from(b) !== via(c) || to(b) !== to(c) || via(b) !== from(c)) { fine = false; break; }
      }
      if (!fine || new Set(root.pegs).size !== 3) continue;
      // Every call with a disk to move moves it once.
      const moves: Move[] = [];
      for (const c of calls) {
        if (c.n < 1) continue;
        const kids = c.children.map((id) => byFrame.get(id)!);
        let at: number;
        if (kids.length) {
          const first = kids[0];
          if (first.returnIndex < 0) continue; // not finished in this recording
          at = first.returnIndex + 1;
        } else {
          // No recursive calls: the move is during its own lines, shown at its last line.
          let last = -1;
          for (let i = c.callIndex + 1; i < trace.steps.length; i++) {
            const s = trace.steps[i];
            if (!s.frames.some((fr) => fr.id === c.frameId)) break;
            if (s.event === 'line' && s.frames[s.frames.length - 1].id === c.frameId) last = i;
          }
          if (last < 0) continue;
          at = last;
        }
        moves.push({ index: at, disk: c.n, from: from(c), to: to(c) });
      }
      if (moves.length < 3) continue;
      moves.sort((x, y) => x.index - y.index || x.disk - y.disk);
      return { functionName, moves, disks: root.n, pegs: [from(root), via(root), to(root)], calls: byFrame };
    }
  }
  return null;
}

function view(trace: Trace, index: number, found: Found): HanoiView {
  const pegs = new Map(found.pegs.map((p) => [p, [] as number[]]));
  for (let d = found.disks; d >= 1; d--) pegs.get(found.pegs[0])!.push(d);
  let made = 0;
  let justMoved: HanoiView['justMoved'] = null;
  for (const m of found.moves) {
    if (m.index > index) break;
    const source = pegs.get(m.from);
    const target = pegs.get(m.to);
    if (!source || !target || source[source.length - 1] !== m.disk) break; // never draw an impossible move
    target.push(source.pop()!);
    made += 1;
    if (m.index === index) justMoved = { disk: m.disk, from: m.from, to: m.to };
  }
  const step: Step = trace.steps[index];
  const frame = step.frames[step.frames.length - 1];
  const call = found.calls.get(frame.id);
  return {
    pegs: found.pegs.map((name) => ({ name, disks: pegs.get(name)! })),
    disks: found.disks,
    moves: made,
    totalMoves: found.moves.length,
    justMoved,
    call: call ? `${found.functionName}(${call.n}, ${call.pegs.join(', ')})` : null,
    functionName: found.functionName,
  };
}

export const hanoiVisualizer: Visualizer<Found, HanoiView> = {
  id: 'hanoi',
  name: 'Tower of Hanoi',
  detect: (trace) => detect(trace),
  view,
};
