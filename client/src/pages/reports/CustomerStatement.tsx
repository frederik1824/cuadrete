import { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Combo, DateRangePicker, ErrorBox, Loading, PageHeader, useFetch } from '../../components/ui';
import { api, qs } from '../../lib/api';
import { downloadText, fdate, money, monthStart, toCSV, today } from '../../lib/format';
import { useAuth } from '../../lib/auth';
import { docTypeLabel } from './labels';
import './salesReports.css';

type Contact = { id: number; name: string; identification?: string; email?: string; phone?: string };
type StatementRow = {
  date: string; kind: string; number?: string; description?: string;
  charge: number; credit: number; balance: number;
};
type Statement = {
  contact: Contact; from: string; to: string; opening_balance: number; rows: StatementRow[];
  totals: { charges: number; credits: number }; closing_balance: number;
};

export function CustomerStatement() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const contactId = Number(searchParams.get('contact_id')) || null;
  const { data: contacts, loading: contactsLoading, error: contactsError } = useFetch<Contact[]>('/contacts?type=client');
  const { data, loading, error } = useFetch<Statement>(
    contactId ? `/reports/customer-statement${qs({ contact_id: contactId, from, to })}` : null,
  );
  const { company } = useAuth();
  const csv = () => {
    if (!data) return;
    const columns = [
      { key: 'date', label: 'Fecha' }, { key: 'kind', label: 'Tipo' },
      { key: 'number', label: 'Número' }, { key: 'description', label: 'Descripción' },
      { key: 'charge', label: 'Cargo' }, { key: 'credit', label: 'Abono' },
      { key: 'balance', label: 'Balance' },
    ];
    downloadText(`estado_cuenta_${contactId}_${from}_${to}.csv`, toCSV(data.rows.map((row) => ({ ...row, kind: docTypeLabel(row.kind) })), columns), 'text/csv');
  };

  return (
    <section className="sales-statement">
      <PageHeader title="Estado de cuenta del cliente" sub="Cargos, abonos y saldo del período." actions={
        <div className="row wrap no-print sales-statement-actions">
          <button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
          <button className="btn" onClick={csv} disabled={!data?.rows.length}><Download size={15} /> CSV</button>
        </div>
      } />
      <div className="card card-pad sales-statement-controls no-print">
        <div className="sales-statement-field">
          <label htmlFor="statement-contact">Cliente</label>
          {contactsLoading ? <div className="muted small">Cargando clientes…</div> : (
            <Combo
              items={contacts || []}
              value={contactId}
              onChange={(contact) => setSearchParams(contact ? { contact_id: String(contact.id) } : {})}
              label={(contact) => contact.name}
              meta={(contact) => contact.identification || ''}
              ariaLabel="Buscar cliente"
              placeholder="Buscar cliente…"
              className="sales-statement-combo"
            />
          )}
        </div>
        <div className="sales-statement-field" style={{ minWidth: 'auto' }}>
          <label>Período</label>
          <DateRangePicker
            from={from}
            to={to}
            onFromChange={setFrom}
            onToChange={setTo}
            fromId="statement-from"
            toId="statement-to"
          />
        </div>
      </div>
      <ErrorBox error={contactsError || error} />
      {contactsLoading && <Loading />}
      {!contactsLoading && !contacts?.length && <div className="empty">No hay clientes para seleccionar.</div>}
      {contactId && loading && !data && <Loading />}
      {!contactId && !!contacts?.length && <div className="empty">Selecciona un cliente para consultar su estado de cuenta.</div>}
      {data && (
        <div className="card sales-statement-paper">
          <header className="sales-statement-heading">
            <div>
              <h2>{company?.name || 'Empresa'}</h2>
              <div className="muted small">{company?.rnc ? `RNC ${company.rnc} · ` : ''}{company?.address || ''}</div>
              <div className="muted small">{[company?.phone, company?.email].filter(Boolean).join(' · ')}</div>
            </div>
            <div className="sales-statement-period">
              <h3>Estado de cuenta</h3>
              <div>Período: {fdate(data.from)} – {fdate(data.to)}</div>
            </div>
          </header>
          <div className="sales-statement-client">
            <b>{data.contact.name}</b>
            <span>{data.contact.identification || '—'}</span>
            <span>{data.contact.phone || '—'}</span>
            <span>{data.contact.email || '—'}</span>
          </div>
          {!data.rows.length ? <div className="empty">No hay movimientos para este período.</div> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Fecha</th><th>Tipo</th><th>Número</th><th>Descripción</th>
                  <th className="num">Cargo</th><th className="num">Abono</th><th className="num">Balance</th></tr></thead>
                <tbody>
                  <tr><td colSpan={6}>Saldo inicial</td><td className="num">{money(data.opening_balance)}</td></tr>
                  {data.rows.map((row, index) => (
                    <tr key={`${row.kind}-${row.number || ''}-${index}`}>
                      <td>{fdate(row.date)}</td><td>{docTypeLabel(row.kind)}</td><td>{row.number || '—'}</td>
                      <td>{row.description || '—'}</td><td className="num">{money(row.charge)}</td>
                      <td className="num">{money(row.credit)}</td><td className="num">{money(row.balance)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><td colSpan={4}>Totales del período</td><td className="num">{money(data.totals.charges)}</td>
                    <td className="num">{money(data.totals.credits)}</td><td className="num">{money(data.closing_balance)}</td></tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
