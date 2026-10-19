import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, Printer } from 'lucide-react';
import { qs } from '../../lib/api';
import { downloadText, money, today, toCSV } from '../../lib/format';
import { ErrorBox, Loading, PageHeader, useFetch } from '../../components/ui';
import './adminReports.css';

type AnnualRow = { month: number; label: string; sales: number; purchases: number; itbis_sales: number; itbis_purchases: number; collected: number; paid: number; result: number };
type AnnualData = { year: number; rows: AnnualRow[]; totals: Omit<AnnualRow, 'month' | 'label'> };
const columns = [
  { key: 'label', label: 'Mes' }, { key: 'sales', label: 'Ventas netas' }, { key: 'purchases', label: 'Compras' },
  { key: 'itbis_sales', label: 'ITBIS ventas' }, { key: 'itbis_purchases', label: 'ITBIS compras' },
  { key: 'collected', label: 'Cobrado' }, { key: 'paid', label: 'Pagado' }, { key: 'result', label: 'Resultado' },
];

export function AnnualReport() {
  const [year, setYear] = useState(Number(today().slice(0, 4)));
  const { data, loading, error } = useFetch<AnnualData>(`/reports/annual${qs({ year })}`);
  const rows = data?.rows || [];
  const csv = () => downloadText(`reporte-anual-${year}.csv`, toCSV(rows, columns), 'text/csv');
  return <>
    <PageHeader title="Reporte anual" sub={<><Link to="/reportes">Reportes</Link> · Resumen administrativo por mes</>}
      actions={<>
        <label className="admin-filter">Año<select className="input" value={year} onChange={(event) => setYear(Number(event.target.value))}>
          {Array.from({ length: 8 }, (_, index) => Number(today().slice(0, 4)) - index).map((item) => <option key={item} value={item}>{item}</option>)}
        </select></label>
        <button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
        <button className="btn" onClick={csv} disabled={!rows.length}><Download size={15} /> CSV</button>
      </>} />
    <ErrorBox error={error} />
    {loading && !data ? <Loading /> : <>
      <div className="card card-pad admin-chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" /><YAxis /><Tooltip formatter={(value: number) => money(value)} />
            <Bar dataKey="sales" name="Ventas" fill="var(--brand)" />
            <Bar dataKey="purchases" name="Compras" fill="var(--c-brand-300, var(--line))" />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="card admin-table-gap">
        {!rows.length ? <div className="empty">No hay datos para este año.</div> : <div className="table-wrap"><table className="table">
          <thead><tr>{columns.map((column) => <th key={column.key} className={column.key === 'label' ? '' : 'num'}>{column.label}</th>)}</tr></thead>
          <tbody>{rows.map((row) => <tr key={row.month}><td>{row.label}</td>{columns.slice(1).map((column) => <td key={column.key} className="num">{money(row[column.key as keyof AnnualRow] as number)}</td>)}</tr>)}</tbody>
          {data?.totals && <tfoot><tr><td>Total</td>{columns.slice(1).map((column) => <td key={column.key} className="num">{money(data.totals[column.key as keyof typeof data.totals])}</td>)}</tr></tfoot>}
        </table></div>}
      </div>
    </>}
  </>;
}
