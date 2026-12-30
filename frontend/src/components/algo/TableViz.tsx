import { memo } from 'react';
import type { TableView } from '../../core/visualizers/table';

/** A table the program fills in, cell by cell, as recorded at one step. */
export const TableViz = memo(function TableViz({ view, stepKey }: { view: TableView; stepKey: number }) {
  const written = new Set(view.written.map(([r, c]) => `${r}:${c}`));
  const readRow = new Set(view.reading.filter((r) => r.col === null).map((r) => r.row));
  const readCell = new Set(view.reading.filter((r) => r.col !== null).map((r) => `${r.row}:${r.col}`));
  return (
    <div className="tableviz">
      <p className="algo-source">
        <code>{view.name}</code>, as recorded at this step. Cells written by the line that just ran are marked; the {view.flat ? 'cell' : 'row'} the next line reads is outlined.
      </p>
      <div className="table-scroll">
        <table className="dp-table">
          <thead>
            <tr>
              {!view.flat && <th scope="col"><span className="sr-only">Row</span></th>}
              {view.rows[0]?.map((_, j) => <th key={j} scope="col">{j}</th>)}
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row, i) => (
              <tr key={i} className={readRow.has(i) ? 'is-read' : undefined}>
                {!view.flat && <th scope="row">{i}</th>}
                {row.map((cell, j) => {
                  const hit = written.has(`${i}:${j}`);
                  return (
                    <td key={hit ? `${j}@${stepKey}` : j}
                      className={`${hit ? 'is-written' : ''}${readCell.has(`${i}:${j}`) ? ' is-read' : ''}`}>
                      {cell}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(view.cut.rows > 0 || view.cut.cols > 0) && (
        <p className="algo-note">{view.cut.rows} more rows and {view.cut.cols} more columns are not shown.</p>
      )}
    </div>
  );
});
