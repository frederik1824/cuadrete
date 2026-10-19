import { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { getToken } from '../../lib/api';
import { money, today, toCSV } from '../../lib/format';
import { ErrorBox, Loading, PageHeader, useFetch } from '../../components/ui';
import './exportReports.css';

type Summary = {
  period: { from: string; to: string };
  sales_net: number; itbis_charged: number; purchases: number; itbis_paid: number;
  retentions_withheld_by_clients: number; retentions_made: number; receivables: number; payables: number;
  bank_unreconciled_count: number; drafts_count: number; voided_count: number;
  docs_without_ncf_count: number; period_closed: boolean | null;
};

export function AccountantReport() {
  const currentMonth = today().slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const [error, setError] = useState('');
  const from = `${month}-01`;
  const to = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).toISOString().slice(0, 10);
  const { data, loading, error: fetchError } = useFetch<Summary>(`/reports/accountant-summary?from=${from}&to=${to}`);
  const query = `from=${from}&to=${to}`;

  const download = async (path: string, filename: string) => {
    setError('');
    try {
      const response = await fetch(`/api${path}`, { headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {} });
      if (!response.ok) throw new Error('No se pudo descargar el archivo.');
      const contentType = response.headers.get('Content-Type') || '';
      let blob: Blob;
      if (contentType.includes('application/json')) {
        const rows = await response.json();
        const list = Array.isArray(rows) ? rows : [rows];
        const keys = Array.from(new Set(list.flatMap((row) => Object.keys(row || {}))));
        blob = new Blob([toCSV(list, keys.map((key) => ({ key, label: key })))], { type: 'text/csv;charset=utf-8' });
      } else {
        blob = await response.blob();
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo descargar el archivo.');
    }
  };
  const items = data ? [
    ['Borradores pendientes', data.drafts_count, data.drafts_count === 0],
    ['Movimientos sin conciliar', data.bank_unreconciled_count, data.bank_unreconciled_count === 0],
    ['Documentos fiscales sin NCF', data.docs_without_ncf_count, data.docs_without_ncf_count === 0],
    ['Período contable', data.period_closed === null ? 'Sin registro' : data.period_closed ? 'Cerrado' : 'Abierto', data.period_closed === true],
    ['Documentos anulados (informativo)', data.voided_count, true],
  ] as [string, number | string, boolean][] : [];

  return <>
    <PageHeader title="Informe para el contador" sub="Resumen y archivos del período" actions={<>
      <label className="export-month no-print">Mes<input className="input" type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label>
      <button className="btn no-print" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
    </>} />
    {fetchError && <ErrorBox error={fetchError} />}{error && <ErrorBox error={error} />}
    {loading && !data ? <Loading /> : data && <>
      <div className="export-kpis">
        {([
          ['Ventas netas', data.sales_net], ['ITBIS cobrado', data.itbis_charged], ['Compras', data.purchases],
          ['ITBIS pagado', data.itbis_paid], ['Retenciones de clientes', data.retentions_withheld_by_clients],
          ['Retenciones realizadas', data.retentions_made], ['Cuentas por cobrar', data.receivables], ['Cuentas por pagar', data.payables],
        ] as [string, number][]).map(([label, value]) => <article className="card export-kpi" key={label}><span>{label}</span><strong>{money(value)}</strong></article>)}
      </div>
      <section className="card export-card">
        <div className="card-head"><h3>Verificación del período</h3></div>
        <ul className="export-checklist">{items.map(([label, value, ok]) => <li key={label}>
          <span className={`export-light ${ok ? 'is-ok' : 'is-alert'}`} aria-label={ok ? 'Correcto' : 'Revisar'} />
          <span>{label}</span><strong>{value}</strong>
        </li>)}</ul>
      </section>
      <section className="card export-card no-print">
        <div className="card-head"><h3>Descargas del período</h3></div>
        <div className="export-downloads">
          <button className="btn" onClick={() => download(`/reports/fiscal/606/export?period=${month.replace('-', '')}`, `606_${month.replace('-', '')}.csv`)}><Download size={15} /> 606</button>
          <button className="btn" onClick={() => download(`/reports/fiscal/607/export?period=${month.replace('-', '')}`, `607_${month.replace('-', '')}.csv`)}><Download size={15} /> 607</button>
          <button className="btn" onClick={() => download(`/reports/dgii-608?${query}`, `608_${month.replace('-', '')}.csv`)}><Download size={15} /> 608</button>
          <button className="btn" onClick={() => download(`/accounting/trial-balance?${query}`, `balanza_${month}.csv`)}><Download size={15} /> Balanza de comprobación</button>
          <button className="btn" onClick={() => download(`/accounting/journal?${query}`, `libro_diario_${month}.csv`)}><Download size={15} /> Libro diario</button>
          <button className="btn" onClick={() => download(`/reports/export/invoices?${query}`, `facturas_${from}_${to}.csv`)}><Download size={15} /> Facturas</button>
        </div>
      </section>
    </>}
  </>;
}
