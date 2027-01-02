import type { ReactNode } from 'react';
import { LIMITS } from './limits';

export interface Column<T> {
  id: string;
  label: string;
  render: (row: T) => ReactNode;
  /** On a phone a row is a name, one figure and one state chip (04-ui.md §2): `title` is the name, `hide` stays behind the row's drawer. */
  phone?: 'title' | 'hide';
}

/**
 * At most five columns on a desktop (more is a drawer); on a phone the table is never drawn — it becomes rows
 * (CSS: `.dt` turns each row into a labelled card). `hidden`/`order` come from the person's arranged layout, which is cosmetic.
 */
export function DataTable<T>({ columns, rows, rowKey, empty, hidden = [], order = [] }: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  empty: ReactNode;
  hidden?: string[];
  order?: string[];
}) {
  const rank = (id: string) => (order.indexOf(id) === -1 ? 999 : order.indexOf(id));
  const cols = columns.filter((c) => !hidden.includes(c.id)).sort((a, b) => rank(a.id) - rank(b.id)).slice(0, LIMITS.tableColumnsDesktop);
  if (rows.length === 0) return <>{empty}</>;
  return (
    <div className="dt-card"><table className="dt">
      <thead>
        <tr>{cols.map((c) => <th key={c.id}>{c.label}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={rowKey(r)}>
            {cols.map((c) => <td key={c.id} data-label={c.label} data-phone={c.phone}>{c.render(r)}</td>)}
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

export function EmptyState({ title, sentence, action }: { title: string; sentence: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <b>{title}</b>
      <p>{sentence}</p>
      {action}
    </div>
  );
}
