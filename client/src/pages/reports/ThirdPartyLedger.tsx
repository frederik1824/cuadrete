import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../../lib/api';
import { downloadText, fdate, money, toCSV, today } from '../../lib/format';
import { Combo, DateRangePicker, ErrorBox, Loading, PageHeader } from '../../components/ui';
import '../../pages/reports/ledgerReports.css';

type Contact = { id: number; name: string; identification?: string };
type Account = { id: number; code: string; name: string };
type LedgerData = {
  contact: Contact; opening_balance: number; closing_balance: number;
  totals: { debit: number; credit: number };
  rows: Array<{ date: string; entry_number: string | null; description: string; account_code: string; account_name: string; debit: number; credit: number; balance: number }>;
};

export function ThirdPartyLedger() {
  const [searchParams] = useSearchParams();
  const [contactId, setContactId] = useState<number | null>(Number(searchParams.get('contact_id')) || null);
  const [accountId, setAccountId] = useState('');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [from, setFrom] = useState(`${today().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today());
  const [data, setData] = useState<LedgerData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    Promise.all([api.get<Contact[]>('/contacts'), api.get<Account[]>('/accounting/accounts')])
      .then(([contactRows, accountRows]) => { setContacts(contactRows); setAccounts(accountRows.filter((row: any) => !row.is_group)); })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!contactId) { setData(null); return; }
    let active = true;
    setLoading(true);
    setError('');
    api.get<LedgerData>(`/reports/ledger-by-third-party${qs({ contact_id: contactId, account_id: accountId, from, to })}`)
      .then((result) => { if (active) setData(result); })
      .catch((e: Error) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [contactId, accountId, from, to]);

  const csv = () => downloadText('auxiliar-por-tercero.csv', toCSV(data?.rows || [], [
    { key: 'date', label: 'Fecha' }, { key: 'entry_number', label: 'Asiento' }, { key: 'description', label: 'Descripción' },
    { key: 'account_code', label: 'Código cuenta' }, { key: 'account_name', label: 'Cuenta' },
    { key: 'debit', label: 'Débito' }, { key: 'credit', label: 'Crédito' }, { key: 'balance', label: 'Saldo' },
  ]), 'text/csv');

  return <>
    <PageHeader title="Auxiliar por tercero" sub="Consulta los movimientos contables y el saldo corrido de un cliente o proveedor."
      actions={<div className="ledger-actions"><button className="btn" onClick={() => window.print()}>Imprimir</button><button className="btn" onClick={csv} disabled={!data}>CSV</button></div>} />
    <div className="card card-pad ledger-filters">
      <label>Tercero<Combo items={contacts} value={contactId} onChange={(contact) => setContactId(contact?.id ?? null)}
        label={(contact) => contact.name} meta={(contact) => contact.identification || ''} ariaLabel="Seleccionar tercero" placeholder="Buscar tercero…" /></label>
      <label>Cuenta<select className="input" aria-label="Cuenta contable" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
        <option value="">Todas las cuentas</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
      </select></label>
      <div className="ledger-filter-field">
        <span className="ledger-filter-label">Período</span>
        <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
      </div>
    </div>
    {error ? <ErrorBox error={error} /> : loading ? <Loading /> : !contactId ? <div className="card empty">Selecciona un tercero para ver su auxiliar.</div> : !data?.rows.length ? <div className="card empty">Sin movimientos para este tercero en el período.</div> : <>
      <div className="card card-pad ledger-summary"><strong>{data.contact.name}</strong><span>Saldo inicial: {money(data.opening_balance)}</span><span>Débitos: {money(data.totals.debit)}</span><span>Créditos: {money(data.totals.credit)}</span><span>Saldo final: {money(data.closing_balance)}</span></div>
      <div className="card table-wrap"><table className="table"><thead><tr><th>Fecha</th><th>Asiento</th><th>Descripción</th><th>Cuenta</th><th className="num">Débito</th><th className="num">Crédito</th><th className="num">Saldo</th></tr></thead>
        <tbody>{data.rows.map((row, index) => <tr key={`${row.entry_number}-${index}`}><td>{fdate(row.date)}</td><td>{row.entry_number || '—'}</td>
          <td>{row.description || '—'}</td><td>{row.account_code} · {row.account_name}</td><td className="num">{money(row.debit)}</td><td className="num">{money(row.credit)}</td><td className="num">{money(row.balance)}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={4}>Totales</td><td className="num">{money(data.totals.debit)}</td><td className="num">{money(data.totals.credit)}</td><td className="num">{money(data.closing_balance)}</td></tr></tfoot>
      </table></div>
    </>}
  </>;
}
