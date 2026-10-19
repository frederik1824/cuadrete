import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Play, Plus, Repeat, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { fdate, money, PAYMENT_METHODS, today } from '../lib/format';
import { calcTotals, Line, newLine, taxIdsOf } from '../lib/docs';
import TaxPicker from '../components/TaxPicker';
import { Combo, Empty, ErrorBox, Field, Loading, PageHeader, useConfirm, useFetch, useToast } from '../components/ui';
import { AnimatedMoney } from '../components/AnimatedMoney';

type Kind = 'invoice' | 'payment_out';
const BASE: Record<Kind, string> = { invoice: '/ingresos/recurrentes', payment_out: '/gastos/pagos-recurrentes' };
const TITLE: Record<Kind, [string, string]> = {
  invoice: ['Facturas recurrentes', 'Programa y gestiona la creación de facturas de venta que haces a tus clientes frecuentes.'],
  payment_out: ['Pagos recurrentes', 'Programa los gastos que se repiten, como alquileres, servicios o suscripciones.'],
};
const UNITS: [string, string][] = [['day', 'Día(s)'], ['week', 'Semana(s)'], ['month', 'Mes(es)'], ['year', 'Año(s)']];

export function RecurringList({ kind }: { kind: Kind }) {
  const nav = useNavigate();
  const { data } = useFetch<any[]>(`/recurring?kind=${kind}`);
  const [title, sub] = TITLE[kind];
  return (
    <>
      <PageHeader title={title} sub={sub}
        actions={<button className="btn primary" onClick={() => nav(`${BASE[kind]}/nueva`)}><Plus size={16} /> {kind === 'invoice' ? 'Nueva factura recurrente' : 'Nuevo pago recurrente'}</button>} />
      <div className="card">
        {!data ? <Loading /> : !data.length ? (
          <Empty icon={<Repeat size={44} />} title={kind === 'invoice' ? '¡Aún no tienes facturas recurrentes!' : '¡Aún no tienes pagos recurrentes!'}
            text="Se generarán automáticamente en cada fecha programada."
            action={<button className="btn primary" onClick={() => nav(`${BASE[kind]}/nueva`)}><Plus size={16} /> Crear</button>} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{kind === 'invoice' ? 'Cliente' : 'Concepto'}</th><th>Frecuencia</th><th>Próxima</th><th>Vigencia hasta</th><th className="num">Generados</th><th className="num">Valor</th><th>Estado</th></tr></thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.id} className="click" onClick={() => nav(`${BASE[kind]}/${r.id}`)}>
                    <td><b>{r.name || r.contact_name || r.account_name}</b>{r.name && r.contact_name && <div className="muted small">{r.contact_name}</div>}</td>
                    <td>{r.frequency_label}</td><td>{r.active ? fdate(r.next_date) : '—'}</td><td>{r.end_date ? fdate(r.end_date) : 'Indefinida'}</td>
                    <td className="num">{r.generated}</td><td className="num mono font-semibold"><AnimatedMoney value={r.total} /></td>
                    <td>{r.last_error ? <span className="badge red" title={r.last_error}>Con error</span> : r.active ? <span className="badge green">Activa</span> : <span className="badge gray">Finalizada</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

export function RecurringForm({ kind }: { kind: Kind }) {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const isInv = kind === 'invoice';
  const { data: contacts } = useFetch<any[]>(`/contacts?type=${isInv ? 'client' : 'provider'}`);
  const { data: items } = useFetch<any[]>(isInv ? '/items' : null);
  const { data: taxes } = useFetch<any[]>('/taxes');
  const { data: templates } = useFetch<any[]>('/number-templates');
  const { data: accounts } = useFetch<any[]>('/bank-accounts');
  const { data: categories } = useFetch<any[]>(isInv ? null : '/expense-categories');
  const { data: existing, reload } = useFetch<any>(id ? `/recurring/${id}` : null);
  const [f, setF] = useState<any>({ kind, frequency_unit: 'month', frequency_every: 1, start_date: today(), generate_as: 'open', payment_term_days: 0, active: 1, data: {} });
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const [plines, setPlines] = useState<{ category_id: number | null; description: string; amount: string }[]>([{ category_id: null, description: '', amount: '' }]);
  const [error, setError] = useState('');
  const set = (k: string, v: unknown) => setF((p: any) => ({ ...p, [k]: v }));

  useEffect(() => {
    if (!existing) return;
    setF(existing);
    if (isInv) setLines((existing.data.lines || []).map((l: any) => newLine(l)));
    else setPlines((existing.data.lines || []).map((l: any) => ({ ...l, amount: String(l.amount) })));
  }, [existing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!id && templates && isInv) {
      const t = templates.find((x) => x.doc_type === 'invoice' && x.is_default && x.active);
      if (t) setF((p: any) => (p.template_id ? p : { ...p, template_id: t.id }));
    }
    if (!id && accounts?.length && !isInv) setF((p: any) => (p.account_id ? p : { ...p, account_id: accounts[0].id }));
  }, [templates, accounts]); // eslint-disable-line react-hooks/exhaustive-deps

  const totals = calcTotals(lines, taxes || []);
  const ptotal = plines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const updLine = (key: number, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const save = async () => {
    setError('');
    const data = isInv
      ? { ...f.data, lines: lines.filter((l) => l.item_id || l.description).map(({ key, ...l }) => l) }
      : { ...f.data, lines: plines.filter((l) => l.category_id).map((l) => ({ ...l, amount: Number(l.amount) })) };
    try {
      const r = id ? await api.put(`/recurring/${id}`, { ...f, data }) : await api.post('/recurring', { ...f, data });
      toast(r.history?.length ? `Guardado · ${r.history.length} documento(s) generado(s)` : 'Recurrencia guardada');
      nav(`${BASE[kind]}/${r.id}`, { replace: true });
      if (id) reload();
    } catch (e: any) { setError(e.message); window.scrollTo({ top: 0 }); }
  };
  const runNow = async () => {
    try { const r = await api.post(`/recurring/${id}/run`); toast('Documento generado'); nav(isInv ? `/ingresos/facturas/${r.id}` : `/gastos/pagos/${r.id}`); }
    catch (e: any) { toast(e.message, 'error'); }
  };
  const del = async () => {
    if (!(await confirm('¿Eliminar esta recurrencia? Los documentos ya generados se conservan.'))) return;
    await api.del(`/recurring/${id}`); toast('Recurrencia eliminada'); nav(BASE[kind]);
  };
  if (id && !existing) return <Loading />;

  return (
    <>
      <PageHeader title={id ? (isInv ? 'Factura recurrente' : 'Pago recurrente') : isInv ? 'Nueva factura recurrente' : 'Nuevo pago recurrente'}
        sub={<><Link to={BASE[kind]}>{TITLE[kind][0]}</Link>{existing && ` · Próxima: ${existing.active ? fdate(existing.next_date) : 'finalizada'}`}</>}
        actions={id ? <>
          <button className="btn danger" onClick={del}><Trash2 size={15} /> Eliminar</button>
          <button className="btn" onClick={runNow}><Play size={15} /> Generar ahora</button>
        </> : undefined} />
      {error && <div className="alert error" style={{ marginBottom: 16 }}>{error}</div>}
      {existing?.last_error && <div className="alert warn" style={{ marginBottom: 16 }}>Último intento con error: {existing.last_error}</div>}

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div className="grid g4">
          <Field label="Nombre de referencia"><input className="input" value={f.name || ''} onChange={(e) => set('name', e.target.value)} placeholder={isInv ? 'Ej. Iguala mensual' : 'Ej. Alquiler oficina'} /></Field>
          <Field label={isInv ? 'Cliente *' : 'Proveedor (opcional)'}>
            {contacts ? <Combo items={contacts} value={f.contact_id} onChange={(c) => setF((p: any) => ({ ...p, contact_id: c?.id ?? null, payment_term_days: c?.payment_term_days ?? p.payment_term_days }))} label={(c) => c.name} /> : <input className="input" disabled />}
          </Field>
          {isInv ? (
            <Field label="Numeración">
              <select className="input" value={f.template_id || ''} onChange={(e) => set('template_id', Number(e.target.value))}>
                {(templates || []).filter((t) => t.doc_type === 'invoice' && t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
          ) : (
            <Field label="Cuenta bancaria *">
              <select className="input" value={f.account_id || ''} onChange={(e) => set('account_id', Number(e.target.value))}>
                {(accounts || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          )}
          {isInv ? (
            <Field label="Generar como">
              <select className="input" value={f.generate_as} onChange={(e) => set('generate_as', e.target.value)}>
                <option value="open">Factura emitida</option><option value="draft">Borrador (revisar antes de emitir)</option>
              </select>
            </Field>
          ) : (
            <Field label="Método de pago">
              <select className="input" value={f.data.method || 'transfer'} onChange={(e) => set('data', { ...f.data, method: e.target.value })}>
                {Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
          )}
          <Field label="Fecha de inicio *"><input className="input" type="date" value={f.start_date} onChange={(e) => set('start_date', e.target.value)} /></Field>
          <Field label="Vigencia hasta" hint="Vacío = indefinida"><input className="input" type="date" value={f.end_date || ''} onChange={(e) => set('end_date', e.target.value || null)} /></Field>
          <Field label="Frecuencia">
            <div className="row" style={{ gap: 6 }}>
              <span className="small">Cada</span>
              <input className="input num" style={{ width: 70 }} type="number" min={1} value={f.frequency_every} onChange={(e) => set('frequency_every', Number(e.target.value))} />
              <select className="input" value={f.frequency_unit} onChange={(e) => set('frequency_unit', e.target.value)}>{UNITS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </div>
          </Field>
          {isInv && <Field label="Plazo de pago (días)"><input className="input num" type="number" min={0} value={f.payment_term_days} onChange={(e) => set('payment_term_days', Number(e.target.value))} /></Field>}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="table-wrap">
          {isInv ? (
            <table className="table doc-lines">
              <thead><tr><th style={{ width: '30%' }}>Producto/servicio</th><th>Descripción</th><th className="num">Cantidad</th><th className="num">Precio</th><th className="num">Desc. %</th><th>Impuesto</th><th /></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key}>
                    <td><Combo items={(items || []).filter((i) => !i.has_variants)} value={l.item_id} label={(i) => i.name}
                      onChange={(it) => updLine(l.key, it ? { item_id: it.id, description: it.name, price: it.price, tax_id: it.tax_id, tax_ids: taxIdsOf(it) } : { item_id: null })} /></td>
                    <td><input className="input sm" value={l.description} onChange={(e) => updLine(l.key, { description: e.target.value })} /></td>
                    <td><input className="input sm num" type="number" min={0} step="any" value={l.quantity} onChange={(e) => updLine(l.key, { quantity: Number(e.target.value) })} /></td>
                    <td><input className="input sm num" type="number" min={0} step="any" value={l.price} onChange={(e) => updLine(l.key, { price: Number(e.target.value) })} /></td>
                    <td><input className="input sm num" type="number" min={0} max={100} value={l.discount_pct} onChange={(e) => updLine(l.key, { discount_pct: Number(e.target.value) })} /></td>
                    <td style={{ minWidth: 150 }}><TaxPicker small taxes={taxes || []} value={l.tax_ids || []} onChange={(ids) => updLine(l.key, { tax_ids: ids, tax_id: ids[0] || null })} /></td>
                    <td><button className="btn ghost icon sm" aria-label="Quitar" disabled={lines.length === 1} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}><Trash2 size={15} /></button></td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={5}>Total por factura (con impuestos)</td><td className="num mono font-bold" colSpan={2}><AnimatedMoney value={totals.total} /></td></tr></tfoot>
            </table>
          ) : (
            <table className="table doc-lines">
              <thead><tr><th>Categoría de gasto</th><th>Descripción</th><th className="num" style={{ width: 160 }}>Monto</th><th /></tr></thead>
              <tbody>
                {plines.map((l, i) => {
                  const upd = (p: any) => setPlines(plines.map((x, j) => (j === i ? { ...x, ...p } : x)));
                  return (
                    <tr key={i}>
                      <td><select className="input sm" value={l.category_id || ''} onChange={(e) => upd({ category_id: Number(e.target.value) || null })}>
                        <option value="">Selecciona…</option>{(categories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></td>
                      <td><input className="input sm" value={l.description} onChange={(e) => upd({ description: e.target.value })} /></td>
                      <td><input className="input sm num" type="number" min={0} step="any" value={l.amount} onChange={(e) => upd({ amount: e.target.value })} /></td>
                      <td><button className="btn ghost icon sm" aria-label="Quitar" disabled={plines.length === 1} onClick={() => setPlines(plines.filter((_, j) => j !== i))}><Trash2 size={15} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><td colSpan={2}>Total por pago</td><td className="num mono font-bold"><AnimatedMoney value={ptotal} /></td><td /></tr></tfoot>
            </table>
          )}
        </div>
        <div style={{ padding: 14 }}>
          <button className="btn sm" onClick={() => (isInv ? setLines([...lines, newLine()]) : setPlines([...plines, { category_id: null, description: '', amount: '' }]))}><Plus size={15} /> Agregar línea</button>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <Field label={isInv ? 'Notas de la factura' : 'Observaciones'}>
          <textarea className="input" value={f.data.notes || ''} onChange={(e) => set('data', { ...f.data, notes: e.target.value })} />
        </Field>
        {id && <label className="check" style={{ marginTop: 12 }}><input type="checkbox" checked={!!f.active} onChange={(e) => set('active', e.target.checked ? 1 : 0)} /> Activa</label>}
      </div>

      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 24 }}>
        <button className="btn" onClick={() => nav(BASE[kind])}>Cancelar</button>
        <button className="btn primary" onClick={save}>Guardar</button>
      </div>

      {existing?.history?.length > 0 && (
        <div className="card">
          <div className="card-head"><h3>Documentos generados</h3></div>
          <table className="table">
            <tbody>
              {existing.history.map((h: any) => (
                <tr key={h.id} className="click" onClick={() => nav(isInv ? `/ingresos/facturas/${h.id}` : `/gastos/pagos/${h.id}`)}>
                  <td>{h.number || 'Borrador'}</td><td>{fdate(h.date)}</td><td className="num">{money(h.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dialog}
    </>
  );
}
