import { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, qs } from '../../lib/api';
import { downloadText, money, toCSV, today } from '../../lib/format';
import { DateRangePicker, ErrorBox, Loading, PageHeader } from '../../components/ui';
import '../../pages/reports/ledgerReports.css';

type BankAccount = { id: number; name: string };
type FlowRow = {
  period: string; opening: number; collections: number; other_income: number; supplier_payments: number;
  expenses: number; other_outflows: number; net: number; closing: number;
};

export function CashFlow() {
  const [from, setFrom] = useState(`${today().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today());
  const [accountId, setAccountId] = useState('');
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [rows, setRows] = useState<FlowRow[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get<BankAccount[]>('/bank-accounts').then(setAccounts).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get<FlowRow[]>(`/reports/cash-flow${qs({ from, to, account_id: accountId })}`)
      .then((data) => { if (active) setRows(data); })
      .catch((e: Error) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [from, to, accountId]);

  const totals = useMemo(() => (rows || []).reduce((sum, row) => ({
    collections: sum.collections + row.collections, other_income: sum.other_income + row.other_income,
    supplier_payments: sum.supplier_payments + row.supplier_payments, expenses: sum.expenses + row.expenses,
    other_outflows: sum.other_outflows + row.other_outflows, net: sum.net + row.net,
  }), { collections: 0, other_income: 0, supplier_payments: 0, expenses: 0, other_outflows: 0, net: 0 }), [rows]);
  const csv = () => downloadText('flujo-de-caja.csv', toCSV(rows || [], [
    { key: 'period', label: 'Mes' }, { key: 'opening', label: 'Saldo inicial' },
    { key: 'collections', label: 'Cobros' }, { key: 'other_income', label: 'Otros ingresos' },
    { key: 'supplier_payments', label: 'Pagos a proveedores' }, { key: 'expenses', label: 'Gastos' },
    { key: 'other_outflows', label: 'Otros egresos' }, { key: 'net', label: 'Neto' },
    { key: 'closing', label: 'Saldo final' },
  ]), 'text/csv');

  return <>
    <PageHeader title="Flujo de caja" sub="Movimientos de caja y bancos agrupados por mes."
      actions={<div className="ledger-actions"><button className="btn" onClick={() => window.print()}>Imprimir</button><button className="btn" onClick={csv}>CSV</button></div>} />
    <div className="card card-pad ledger-filters">
      <div className="ledger-filter-field">
        <span className="ledger-filter-label">Período</span>
        <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
      </div>
      <label>Cuenta<select className="input" aria-label="Cuenta de caja o banco" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
        <option value="">Todas las cuentas</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
      </select></label>
    </div>
    {error ? <ErrorBox error={error} /> : loading ? <Loading /> : !rows?.length ? <div className="card empty">Sin movimientos en el período.</div> : <>
      <div className="card card-pad ledger-chart"><div className="ledger-chart-inner"><ResponsiveContainer>
        <BarChart data={rows}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="period" /><YAxis /><Tooltip formatter={(value: number) => money(value)} />
          <Bar dataKey="collections" name="Cobros" fill="var(--brand)" /><Bar dataKey="supplier_payments" name="Pagos a proveedores" fill="var(--primary)" />
        </BarChart>
      </ResponsiveContainer></div></div>
      <div className="card table-wrap"><table className="table"><thead><tr>
        <th>Mes</th><th className="num">Saldo inicial</th><th className="num">Cobros</th><th className="num">Otros ingresos</th>
        <th className="num">Pagos a proveedores</th><th className="num">Gastos</th><th className="num">Otros egresos</th><th className="num">Neto</th><th className="num">Saldo final</th>
      </tr></thead><tbody>{rows.map((row) => <tr key={row.period}><td>{row.period}</td><td className="num">{money(row.opening)}</td>
        <td className="num">{money(row.collections)}</td><td className="num">{money(row.other_income)}</td><td className="num">{money(row.supplier_payments)}</td>
        <td className="num">{money(row.expenses)}</td><td className="num">{money(row.other_outflows)}</td><td className="num">{money(row.net)}</td><td className="num">{money(row.closing)}</td></tr>)}</tbody>
      <tfoot><tr><td>Totales</td><td className="num">—</td><td className="num">{money(totals.collections)}</td><td className="num">{money(totals.other_income)}</td>
        <td className="num">{money(totals.supplier_payments)}</td><td className="num">{money(totals.expenses)}</td><td className="num">{money(totals.other_outflows)}</td><td className="num">{money(totals.net)}</td><td className="num">{money(rows.at(-1)?.closing || 0)}</td></tr></tfoot></table></div>
    </>}
  </>;
}
