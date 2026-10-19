import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Printer } from 'lucide-react';
import { qs } from '../../lib/api';
import { downloadText, fdate, money, monthStart, toCSV, today } from '../../lib/format';
import { DateRangePicker, ErrorBox, Loading, PageHeader, useFetch } from '../../components/ui';
import './adminReports.css';

type Transaction = {
  date: string;
  type: string;
  label: string;
  number: string | null;
  contact_name: string;
  amount: number;
  status: string;
};

const types = [
  ['invoice', 'Facturas de venta'], ['credit_note', 'Notas de crédito'],
  ['sales_debit_note', 'Notas de débito de venta'], ['bill', 'Facturas de compra'],
  ['minor_expense', 'Gastos menores'], ['purchase_debit_note', 'Notas de crédito de proveedor'],
  ['payment_in', 'Cobros recibidos'], ['payment_out', 'Pagos realizados'],
];

export function Transactions() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [type, setType] = useState('');
  const { data, loading, error } = useFetch<Transaction[]>(`/reports/transactions${qs({ from, to, type })}`);
  const rows = data || [];
  const counted = rows.filter((row) => row.status !== 'void');
  const total = counted.reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const csv = () => downloadText('transacciones.csv', toCSV(rows, [
    { key: 'date', label: 'Fecha' }, { key: 'type', label: 'Tipo' }, { key: 'label', label: 'Descripción' },
    { key: 'number', label: 'Número' }, { key: 'contact_name', label: 'Tercero' },
    { key: 'amount', label: 'Monto' }, { key: 'status', label: 'Estado' },
  ]), 'text/csv');

  return <>
    <PageHeader title="Transacciones" sub={<><Link to="/reportes">Reportes</Link> · Movimientos del negocio</>}
      actions={<>
        <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
        <select className="input no-print" style={{ width: 'auto', minWidth: 180 }} aria-label="Tipo" value={type} onChange={(event) => setType(event.target.value)}>
          <option value="">Todos los tipos</option>{types.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
        <button className="btn" onClick={csv} disabled={!rows.length}><Download size={15} /> CSV</button>
      </>} />
    <ErrorBox error={error} />
    <div className="card">
      {loading && !data ? <Loading /> : !rows.length ? <div className="empty">No hay transacciones para este período.</div> : <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Fecha</th><th>Tipo</th><th>Número</th><th>Tercero</th><th>Estado</th><th className="num">Monto</th></tr></thead>
          <tbody>{rows.map((row, index) => <tr key={`${row.type}-${row.number}-${index}`} className={row.status === 'void' ? 'admin-void' : ''}>
            <td>{fdate(row.date)}</td><td>{row.label}</td><td>{row.number || '—'}</td><td>{row.contact_name}</td>
            <td>{row.status === 'void' ? 'Anulado' : row.status}</td><td className="num">{money(row.amount)}</td>
          </tr>)}</tbody>
          <tfoot><tr><td colSpan={5}>Total (excluye anulados)</td><td className="num">{money(total)}</td></tr></tfoot>
        </table>
      </div>}
    </div>
  </>;
}
