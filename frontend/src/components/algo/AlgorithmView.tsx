import { lazy, Suspense } from 'react';
import type { FibView } from '../../core/visualizers/fibonacci';
import type { GraphView } from '../../core/visualizers/graph';
import type { HanoiView } from '../../core/visualizers/hanoi';
import type { LinkedView } from '../../core/visualizers/linked';
import type { MathView } from '../../core/visualizers/maths';
import type { NumberView } from '../../core/visualizers/numbers';
import type { PatternView } from '../../core/visualizers/pattern';
import type { TableView } from '../../core/visualizers/table';

// Each drawing loads only when a recording needs it.
const FibonacciViz = lazy(() => import('./FibonacciViz').then((m) => ({ default: m.FibonacciViz })));
const GraphViz = lazy(() => import('./GraphViz').then((m) => ({ default: m.GraphViz })));
const LinkedViz = lazy(() => import('./LinkedViz').then((m) => ({ default: m.LinkedViz })));
const TableViz = lazy(() => import('./TableViz').then((m) => ({ default: m.TableViz })));
const HanoiViz = lazy(() => import('./HanoiViz').then((m) => ({ default: m.HanoiViz })));
const PatternViz = lazy(() => import('./PatternViz').then((m) => ({ default: m.PatternViz })));
const NumberViz = lazy(() => import('./NumberViz').then((m) => ({ default: m.NumberViz })));
const MathViz = lazy(() => import('./MathViz').then((m) => ({ default: m.MathViz })));

/** The drawing for one detected algorithm view at one step. */
export function AlgorithmView({ id, view, stepKey, language, fit = true }: {
  id: string; view: unknown; stepKey: number; language: string;
  /** Frame the drawing around its content. Off while it stands in for a movie, which has a fixed frame. */
  fit?: boolean;
}) {
  return (
    <Suspense fallback={<p className="muted">Loading the view…</p>}>
      {id === 'fibonacci' && <FibonacciViz view={view as FibView} stepKey={stepKey} language={language} />}
      {id === 'graph' && <GraphViz view={view as GraphView} stepKey={stepKey} fit={fit} />}
      {(id === 'binary-tree' || id === 'linked-list') && <LinkedViz view={view as LinkedView} stepKey={stepKey} />}
      {id === 'table' && <TableViz view={view as TableView} stepKey={stepKey} />}
      {id === 'hanoi' && <HanoiViz view={view as HanoiView} stepKey={stepKey} />}
      {id === 'pattern' && <PatternViz view={view as PatternView} />}
      {id === 'numbers' && <NumberViz view={view as NumberView} />}
      {id === 'maths' && <MathViz view={view as MathView} />}
    </Suspense>
  );
}
