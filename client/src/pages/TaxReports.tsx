import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Printer } from 'lucide-react';
import { getToken, qs } from '../lib/api';
import { downloadText, fdate, money, monthStart, num, toCSV, today } from '../lib/format';
import { useAuth } from '../lib/auth';
import { DateRangePicker, Loading, PageHeader, useFetch } from '../components/ui';

export function FiscalExcelExport({ kind, period }: { kind: '606' | '607'; period: string }) {
  const [loading, setLoading] = useState(false);
  const download = async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/reports/fiscal/${kind}/export?period=${encodeURIComponent(period)}`, {
        headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
      });
      if (!response.ok) throw new Error('No se pudo generar el archivo Excel / DGII.');
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = `${kind}_${period}.csv`;
      anchor.click();
      URL.revokeObjectURL(href);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'No se pudo descargar el archivo.');
    } finally {
      setLoading(false);
    }
  };
  return <button className="btn" onClick={download} disabled={loading}><Download size={15} /> {loading ? 'Generando…' : 'Descargar Formato Excel / DGII'}</button>;
}

function Range({ from, to, setFrom, setTo }: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void }) {
  return <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />;
}
const usePeriod = () => {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  return { from, to, setFrom, setTo };
};
const Sub = ({ text }: { text: string }) => <><Link to="/reportes?cat=Fiscales">Reportes fiscales</Link> · {text}</>;
const Row = ({ label, value, strong, indent }: { label: string; value: number; strong?: boolean; indent?: boolean }) => (
  <tr><td style={{ paddingLeft: indent ? 34 : 14, fontWeight: strong ? 700 : 400 }}>{label}</td><td className="num" style={{ fontWeight: strong ? 700 : 400 }}>{money(value)}</td></tr>
);

export function It1Report() {
  const p = usePeriod();
  const { data: d } = useFetch<any>(`/reports/it1${qs({ from: p.from, to: p.to })}`);
  return (
    <>
      <PageHeader title="Reporte IT-1" sub={<Sub text="Declaración jurada y pago del ITBIS" />}
        actions={<><Range {...p} /><button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button></>} />
      {!d ? <Loading /> : (
        <div className="grid g2" style={{ alignItems: 'start' }}>
          <div className="card">
            <div className="card-head"><h3>I. Ingresos por operaciones</h3></div>
            <table className="table"><tbody>
              <Row label="Total de operaciones del período" value={d.sales.total} strong />
              <Row label="Ingresos por operaciones exentas o no facturables" value={d.sales.exempt} indent />
              <Row label="Operaciones gravadas al 18%" value={d.sales.taxed18} indent />
              <Row label="Operaciones gravadas al 16%" value={d.sales.taxed16} indent />
              <Row label="Operaciones gravadas al 0%" value={d.sales.taxed0} indent />
            </tbody></table>
          </div>
          <div className="card">
            <div className="card-head"><h3>II. Liquidación</h3></div>
            <table className="table"><tbody>
              <Row label="ITBIS facturado 18%" value={d.sales.itbis18} indent />
              <Row label="ITBIS facturado 16%" value={d.sales.itbis16} indent />
              <Row label="Total ITBIS facturado" value={d.itbis_charged} strong />
              <Row label="(−) ITBIS pagado en compras deducible (Anexo A)" value={d.itbis_paid} indent />
              <Row label="(−) ITBIS retenido por terceros" value={d.itbis_withheld_by_clients} indent />
              <Row label={d.balance >= 0 ? 'Impuesto a pagar' : 'Saldo a favor'} value={Math.abs(d.balance)} strong />
              <Row label="(+) ITBIS retenido a proveedores" value={d.itbis_withheld_made} indent />
            </tbody>
            <tfoot><tr><td>Total a pagar</td><td className="num" style={{ color: d.to_pay ? 'var(--red)' : 'var(--green)' }}>{money(d.to_pay)}</td></tr></tfoot></table>
            <div className="card-pad muted small">Valores calculados desde tus documentos del período. Verifica proporcionalidad, saldos a favor anteriores y compensaciones antes de presentarlo en la Oficina Virtual de la DGII.</div>
          </div>
        </div>
      )}
    </>
  );
}

export function Ir17Report() {
  const p = usePeriod();
  const { data: d } = useFetch<any>(`/reports/ir17${qs({ from: p.from, to: p.to })}`);
  return (
    <>
      <PageHeader title="Reporte IR-17" sub={<Sub text="Retenciones y retribuciones complementarias" />}
        actions={<><Range {...p} /><button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button></>} />
      {!d ? <Loading /> : !d.rows.length ? <div className="card empty">No hay retenciones a proveedores en el período.</div> : (
        <div className="card">
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Concepto</th><th>Tipo</th><th className="num">Tasa</th><th className="num">Proveedores</th><th className="num">Monto sujeto</th><th className="num">Retenido</th></tr></thead>
            <tbody>
              {d.rows.map((r: any, i: number) => (
                <tr key={i}><td>{r.name}</td><td>{r.type}</td><td className="num">{r.percentage != null ? `${r.percentage}%` : '—'}</td>
                  <td className="num">{r.providers ?? '—'}</td><td className="num">{r.base != null ? money(r.base) : '—'}</td><td className="num">{money(r.amount)}</td></tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={5}>Total retenciones de ISR</td><td className="num">{money(d.isr_total)}</td></tr>
              <tr><td colSpan={5}>Total retenciones de ITBIS (se pagan con el IT-1)</td><td className="num">{money(d.itbis_total)}</td></tr>
            </tfoot>
          </table></div>
        </div>
      )}
    </>
  );
}

export function TaxesRetentionsReport() {
  const p = usePeriod();
  const { data: d } = useFetch<any>(`/reports/taxes-retentions${qs({ from: p.from, to: p.to })}`);
  const Tbl = ({ title, rows, ret }: { title: string; rows: any[]; ret?: boolean }) => (
    <div className="card">
      <div className="card-head"><h3>{title}</h3></div>
      {!rows.length ? <div className="empty small">Sin movimientos.</div> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{ret ? 'Retención' : 'Impuesto'}</th><th className="num">Tasa</th><th className="num">Base</th><th className="num">Valor</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}><td>{r.name}</td><td className="num">{r.rate ?? r.percentage}%</td><td className="num">{money(r.base)}</td><td className="num">{money(r.amount)}</td></tr>)}</tbody>
            <tfoot><tr><td colSpan={3}>Total</td><td className="num">{money(rows.reduce((s, r) => s + r.amount, 0))}</td></tr></tfoot>
          </table>
        </div>
      )}
    </div>
  );
  return (
    <>
      <PageHeader title="Impuestos y retenciones" sub={<Sub text="Impuestos y retenciones asociados a tus ventas y compras" />}
        actions={<><Range {...p} /><button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button></>} />
      {!d ? <Loading /> : (
        <div className="grid g2" style={{ alignItems: 'start' }}>
          <Tbl title="Impuestos en ventas" rows={d.sales} />
          <Tbl title="Impuestos en compras" rows={d.purchases} />
          <Tbl title="Retenciones que te practicaron tus clientes" rows={d.retentions_by_clients} ret />
          <Tbl title="Retenciones practicadas a proveedores" rows={d.retentions_made} ret />
        </div>
      )}
    </>
  );
}

export function TaxDetailReport() {
  const p = usePeriod();
  const [side, setSide] = useState('sales');
  const { data } = useFetch<any[]>(`/reports/taxes-detail${qs({ from: p.from, to: p.to, side })}`);
  const cols = [
    { key: 'date', label: 'Fecha' }, { key: 'number', label: 'Documento' }, { key: 'contact_name', label: side === 'sales' ? 'Cliente' : 'Proveedor' },
    { key: 'tax_name', label: 'Impuesto' }, { key: 'rate', label: 'Tasa' }, { key: 'base', label: 'Base' }, { key: 'amount', label: 'Impuesto' },
  ];
  return (
    <>
      <PageHeader title="Reporte detallado de impuestos" sub={<Sub text="Impuestos generados por cada transacción" />}
        actions={<>
          <div className="seg"><button className={side === 'sales' ? 'active' : ''} onClick={() => setSide('sales')}>Ventas</button><button className={side === 'purchases' ? 'active' : ''} onClick={() => setSide('purchases')}>Compras</button></div>
          <Range {...p} />
          <button className="btn" disabled={!data?.length} onClick={() => downloadText(`impuestos_${side}_${p.from}_${p.to}.csv`, toCSV(data || [], cols), 'text/csv')}><Download size={15} /> CSV</button>
        </>} />
      <div className="card">
        {!data ? <Loading /> : !data.length ? <div className="empty">Sin transacciones en el período.</div> : (
          <div className="table-wrap"><table className="table">
            <thead><tr>{cols.map((c) => <th key={c.key} className={['rate', 'base', 'amount'].includes(c.key) ? 'num' : ''}>{c.label}</th>)}</tr></thead>
            <tbody>
              {data.map((r, i) => (
                <tr key={i}><td className="nowrap">{fdate(r.date)}</td><td>{r.number}</td><td>{r.contact_name}</td><td>{r.tax_name}</td>
                  <td className="num">{num(r.rate)}%</td><td className="num">{money(r.base)}</td><td className="num">{money(r.amount)}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={6}>Total impuestos</td><td className="num">{money(data.reduce((s, r) => s + r.amount, 0))}</td></tr></tfoot>
          </table></div>
        )}
      </div>
    </>
  );
}

export function RetentionLetters() {
  const p = usePeriod();
  const { company } = useAuth();
  const { data } = useFetch<any>(`/reports/retention-letters${qs({ from: p.from, to: p.to })}`);
  const [only, setOnly] = useState<number | null>(null);
  const providers = (data?.providers || []).filter((x: any) => !only || x.contact_id === only);
  return (
    <>
      <PageHeader title="Cartas de retención" sub={<Sub text="Constancias de retención para tus proveedores" />}
        actions={<>
          {data?.providers?.length > 1 && (
            <select className="input" style={{ width: 220 }} value={only || ''} onChange={(e) => setOnly(Number(e.target.value) || null)} aria-label="Proveedor">
              <option value="">Todos los proveedores</option>
              {data.providers.map((x: any) => <option key={x.contact_id} value={x.contact_id}>{x.name}</option>)}
            </select>
          )}
          <Range {...p} /><button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
        </>} />
      {!data ? <Loading /> : !providers.length ? <div className="card empty">No hay retenciones a proveedores en el período.</div> : providers.map((x: any) => (
        <div key={x.contact_id} className="paper" style={{ marginBottom: 20, pageBreakAfter: 'always' }}>
          <div className="doc-head">
            <div><h2>{company?.name}</h2><div className="muted small">RNC {company?.rnc || '—'}<br />{company?.address}</div></div>
            <div className="doc-title"><div className="muted small" style={{ fontWeight: 600 }}>CONSTANCIA DE RETENCIÓN</div><div className="small">Período {fdate(p.from)} al {fdate(p.to)}</div></div>
          </div>
          <p style={{ margin: '24px 0' }}>
            Por medio de la presente hacemos constar que a <b>{x.name}</b>{x.identification ? `, ${x.id_type} ${x.identification},` : ''} le fueron
            retenidos los siguientes valores, los cuales fueron o serán declarados y pagados a la Dirección General de Impuestos Internos (DGII).
          </p>
          <table className="table">
            <thead><tr><th>Fecha</th><th>NCF</th><th>Concepto</th><th className="num">Base</th><th className="num">Retenido</th></tr></thead>
            <tbody>{x.items.map((r: any, i: number) => <tr key={i}><td>{fdate(r.date)}</td><td>{r.ncf}</td><td>{r.retention}</td><td className="num">{money(r.base)}</td><td className="num">{money(r.amount)}</td></tr>)}</tbody>
            <tfoot><tr><td colSpan={4}>Total retenido</td><td className="num">{money(x.total)}</td></tr></tfoot>
          </table>
          <div className="row" style={{ marginTop: 64 }}><div className="center small" style={{ borderTop: '1px solid var(--ink)', paddingTop: 6, width: 260 }}>Firma y sello autorizado</div></div>
        </div>
      ))}
    </>
  );
}
