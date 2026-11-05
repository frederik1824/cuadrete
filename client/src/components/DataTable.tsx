import { ReactNode } from 'react';
import '../datatable.css';

export type DataColumn<T> = {
  key: string;
  label: string;
  render?: (row: T) => ReactNode;
  className?: string;
  sortable?: boolean;
};

type DataTableProps<T> = {
  rows: T[];
  columns?: DataColumn<T>[];
  total: number;
  page: number;
  size: number;
  sort: string;
  dir: string;
  loading: boolean;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
  onSort: (key: string) => void;
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string | undefined;
  footer?: ReactNode;
  children?: ReactNode;
  className?: string;
};

export function DataTable<T extends { id: number | string }>({
  rows,
  columns,
  total,
  page,
  size,
  sort,
  dir,
  loading,
  onPage,
  onSize,
  onSort,
  onRowClick,
  rowClassName,
  footer,
  children,
  className,
}: DataTableProps<T>) {
  const tableColumns = columns || [];
  const start = total ? (page - 1) * size + 1 : 0;
  const end = Math.min(page * size, total);
  return <>
    <div className="table-wrap datatable-scroll" aria-busy={loading}>
      {children || <table className={['table', className].filter(Boolean).join(' ')}>
        <thead>
          <tr>
            {tableColumns.map((column) => (
              <th
                key={column.key}
                className={column.className}
                aria-sort={column.sortable && sort === column.key
                  ? (dir === 'asc' ? 'ascending' : 'descending')
                  : 'none'}
              >
                {column.sortable ? (
                  <button
                    type="button"
                    className="datatable-sort"
                    aria-label={`Ordenar por ${column.label}`}
                    onClick={() => onSort(column.key)}
                  >
                    {column.label}{sort === column.key ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                ) : column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading && !rows.length ? (
            Array.from({ length: Math.min(size || 5, 6) }).map((_, rIdx) => (
              <tr key={`skel-row-${rIdx}`} className="datatable-skeleton-row" aria-hidden="true">
                {tableColumns.map((column, cIdx) => (
                  <td key={`skel-col-${column.key || cIdx}`} className={column.className}>
                    <div
                      className="skeleton skeleton-text"
                      style={{
                        width:
                          cIdx === 0
                            ? `${55 + ((rIdx * 13) % 30)}%`
                            : cIdx === tableColumns.length - 1
                            ? '45%'
                            : `${45 + ((rIdx * 17 + cIdx * 23) % 40)}%`,
                        height: 14,
                        borderRadius: 4,
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))
          ) : !rows.length ? (
            <tr><td colSpan={tableColumns.length} style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--muted)' }}>Sin resultados</td></tr>
          ) : (
            rows.map((row) => (
              <tr key={row.id} className={[onRowClick ? 'click' : '', rowClassName?.(row) || ''].filter(Boolean).join(' ')}
                onClick={() => onRowClick?.(row)}>
                {tableColumns.map((column) => (
                  <td key={column.key} className={column.className}>
                    {column.render ? column.render(row) : (row as any)[column.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>}
    </div>
    <div className="datatable-controls">
      <span aria-live="polite">{start}–{end} de {total.toLocaleString('es-DO')}</span>
      <label>
        Tamaño
        <select
          className="input sm"
          aria-label="Tamaño de página"
          value={size}
          onChange={(event) => onSize(Number(event.target.value))}
        >
          <option value={25}>25</option>
          <option value={50}>50</option>
          <option value={100}>100</option>
        </select>
      </label>
      <button
        className="btn sm"
        aria-label="Página anterior"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >Anterior</button>
      <button
        className="btn sm"
        aria-label="Página siguiente"
        disabled={end >= total}
        onClick={() => onPage(page + 1)}
      >Siguiente</button>
    </div>
  </>;
}
