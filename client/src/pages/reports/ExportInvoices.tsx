import { useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { getToken } from '../../lib/api';
import { money, monthStart, today } from '../../lib/format';
import { DateRangePicker, ErrorBox, Loading, PageHeader, useFetch } from '../../components/ui';
import './exportReports.css';

type Invoice = { id: number; number: string; total: number; status: string; contact_name: string };

export function ExportInvoices() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [status, setStatus] = useState('');
  const [contactId, setContactId] = useState('');
  const [busy, setBusy] = useState(false);
  const contacts = useFetch<any[]>('/contacts?type=client');
  const query = new URLSearchParams({ from, to, ...(status ? { status } : {}), ...(contactId ? { contact_id: contactId } : {}) });
  const result = useFetch<Invoice[]>(`/sales/invoice?${query.toString()}`);
  const rows = (result.data || []).filter((row) => status || !['void', 'draft'].includes(row.status));
  const total = useMemo(() => rows.reduce((sum, row) => sum + Number(row.total || 0), 0), [rows]);

  const download = async () => {
    setBusy(true);
    try {
      const response = await fetch(`/api/reports/export/invoices?${query.toString()}`, {
        headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
      });
      if (!response.ok) throw new Error('No se pudo descargar el CSV.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `facturas_${from}_${to}.csv`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'No se pudo descargar el archivo.');
    } finally {
      setBusy(false);
    }
  };

  return <>
    <PageHeader title="Exportar facturas" sub="Para trabajar · CSV compatible con Excel" actions={<button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>} />
    <section className="card export-card">
      <div className="export-filters no-print">
        <div className="export-filter-range">
          <span className="export-filter-label">Período</span>
          <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
        </div>
        <label>Estado<select className="input" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">Activas y cerradas</option><option value="draft">Borradores</option><option value="void">Anuladas</option>
        </select></label>
        <label>Cliente<select className="input" value={contactId} onChange={(event) => setContactId(event.target.value)}>
          <option value="">Todos los clientes</option>{(contacts.data || []).map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
        </select></label>
      </div>
      {contacts.error && <ErrorBox error={contacts.error} />}
      {result.error && <ErrorBox error={result.error} />}
      {result.loading && !result.data ? <Loading /> : !result.error && !rows.length ? <div className="empty">No hay facturas para estos filtros.</div> : <>
        <div className="export-preview"><span>{rows.length} facturas</span><strong>{money(total)}</strong></div>
        <button className="btn primary no-print" onClick={download} disabled={busy || result.loading}><Download size={15} /> {busy ? 'Generando…' : 'Descargar CSV'}</button>
      </>}
    </section>
  </>;
}
