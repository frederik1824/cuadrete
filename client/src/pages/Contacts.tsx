import { FormEvent, KeyboardEvent, useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Pencil, Plus, Users } from 'lucide-react';
import { api, qs } from '../lib/api';
import { fdate, money } from '../lib/format';
import { useCan } from '../lib/permissions';
import {
  Empty, ErrorBox, Field, Loading, Modal, PageHeader, SearchInput, StatusBadge, useConfirm, useDebounced, useFetch, useToast,
} from '../components/ui';
import { DataColumn, DataTable } from '../components/DataTable';
import MoreOptions from '../components/MoreOptions';
import { useUiMode } from '../lib/mode';
import { avatarClass, initials } from '../lib/initials.mjs';

const PROVINCES = [
  'Distrito Nacional', 'Azua', 'Bahoruco', 'Barahona', 'Dajabón', 'Duarte', 'El Seibo', 'Elías Piña', 'Espaillat', 'Hato Mayor',
  'Hermanas Mirabal', 'Independencia', 'La Altagracia', 'La Romana', 'La Vega', 'María Trinidad Sánchez', 'Monseñor Nouel',
  'Monte Cristi', 'Monte Plata', 'Pedernales', 'Peravia', 'Puerto Plata', 'Samaná', 'San Cristóbal', 'San José de Ocoa',
  'San Juan', 'San Pedro de Macorís', 'Sánchez Ramírez', 'Santiago', 'Santiago Rodríguez', 'Santo Domingo', 'Valverde',
];

export function ContactFormModal({ contact, defaults, onClose, onSaved }: {
  contact?: any; defaults?: any; onClose: () => void; onSaved: (c: any) => void;
}) {
  const toast = useToast();
  const { isSimple } = useUiMode();
  const [f, setF] = useState<any>(contact || { is_client: 1, is_provider: 0, id_type: 'RNC', payment_term_days: 0, ...defaults });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupResult, setLookupResult] = useState<{ valid: boolean; text: string } | null>(null);
  const { data: templates } = useFetch<any[]>('/number-templates');
  const { data: priceLists } = useFetch<any[]>('/price-lists');
  const set = (k: string, v: unknown) => setF((p: any) => ({ ...p, [k]: v }));
  const lookupIdentification = async (force = false) => {
    const identification = String(f.identification || '').trim();
    if (!identification || lookupBusy || (!force && String(f.name || '').trim())) return;
    setLookupBusy(true); setLookupResult(null);
    try {
      const result = await api.get<any>(`/dgii/rnc/${encodeURIComponent(identification)}`);
      const label = f.id_type === 'Cédula' ? 'Cédula válida' : 'RNC válido';
      setLookupResult({ valid: true, text: result.name ? `${label} · ${result.status}` : `${label} · sin coincidencia local` });
      const name = result.commercial_name || result.name;
      if (name && (force || !String(f.name || '').trim())) set('name', name);
    } catch (e: any) {
      setLookupResult({ valid: false, text: e.message || 'No se pudo validar la identificación.' });
    } finally { setLookupBusy(false); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.is_client && !f.is_provider) return setError('Marca si es cliente, proveedor o ambos.');
    if (f.identification && f.id_type === 'RNC' && !/^\d{9}$/.test(f.identification.replace(/\D/g, '')))
      return setError('El RNC debe tener 9 dígitos.');
    if (f.identification && f.id_type === 'Cédula' && !/^\d{11}$/.test(f.identification.replace(/\D/g, '')))
      return setError('La cédula debe tener 11 dígitos.');
    setBusy(true);
    try {
      const saved = contact ? await api.put(`/contacts/${contact.id}`, f) : await api.post('/contacts', f);
      toast(`${f.is_provider && !f.is_client ? 'Proveedor' : 'Cliente'} ${contact ? 'actualizado' : 'creado'}`);
      onSaved(saved);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`${contact ? 'Editar' : 'Nuevo'} ${f.is_provider && !f.is_client ? 'proveedor' : 'cliente'}`} onClose={onClose} size="lg"
      footer={<><button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" form="contact-form" disabled={busy}>Guardar</button></>}>
      <form id="contact-form" onSubmit={submit} className="stack">
        <ErrorBox error={error} />
        <div className="row">
          <label className="check"><input type="checkbox" checked={!!f.is_client} onChange={(e) => set('is_client', e.target.checked ? 1 : 0)} /> Cliente</label>
          <label className="check"><input type="checkbox" checked={!!f.is_provider} onChange={(e) => set('is_provider', e.target.checked ? 1 : 0)} /> Proveedor</label>
        </div>
        <div className="grid g3">
          <Field label="Nombre o razón social *" className="span2"><input className="input" required value={f.name || ''} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Tipo de identificación">
            <select className="input" value={f.id_type || 'RNC'} onChange={(e) => { set('id_type', e.target.value); setLookupResult(null); }}>
              <option>RNC</option><option>Cédula</option><option>Pasaporte</option>
            </select>
          </Field>
          <Field label="Número de identificación">
            <div className="row wrap">
              <input className="input grow" data-tour="contact-identification" value={f.identification || ''} onChange={(e) => { set('identification', e.target.value); setLookupResult(null); }}
                onBlur={() => lookupIdentification()} onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') { e.preventDefault(); lookupIdentification(); } }} />
              {f.id_type !== 'Pasaporte' && <button className="btn sm" type="button" disabled={lookupBusy || !f.identification} onClick={() => lookupIdentification(true)}>{lookupBusy ? 'Consultando…' : 'Consultar'}</button>}
            </div>
            {lookupResult && (
              <div className="small" style={{ marginTop: 5 }}>
                <span className={`badge ${lookupResult.valid ? 'success' : 'danger'}`} style={{ fontSize: 11, fontWeight: 600 }}>
                  {lookupResult.text}
                </span>
              </div>
            )}
          </Field>
          <Field label="Correo"><input className="input" type="email" value={f.email || ''} onChange={(e) => set('email', e.target.value)} /></Field>
          <Field label="Teléfono"><input className="input" value={f.phone || ''} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="Teléfono 2"><input className="input" value={f.phone2 || ''} onChange={(e) => set('phone2', e.target.value)} /></Field>
          <Field label="Celular"><input className="input" value={f.mobile || ''} onChange={(e) => set('mobile', e.target.value)} /></Field>
          <Field label="Dirección" className="span2"><input className="input" value={f.address || ''} onChange={(e) => set('address', e.target.value)} /></Field>
          <Field label="Municipio / Provincia">
            <select className="input" value={f.city || ''} onChange={(e) => set('city', e.target.value)}>
              <option value="">Seleccionar</option>
              {f.city && !PROVINCES.includes(f.city) && <option>{f.city}</option>}
              {PROVINCES.map((p) => <option key={p}>{p}</option>)}
            </select>
          </Field>
          {!isSimple && <Field label="Plazo de pago">
            <select className="input" value={f.payment_term_days ?? 0} onChange={(e) => set('payment_term_days', Number(e.target.value))}>
              {[0, 8, 15, 30, 45, 60, 90].map((d) => <option key={d} value={d}>{d === 0 ? 'De contado' : `${d} días`}</option>)}
            </select>
          </Field>}
          {!isSimple && <Field label="Límite de crédito"><input className="input num" type="number" min={0} value={f.credit_limit ?? ''} onChange={(e) => set('credit_limit', e.target.value === '' ? null : Number(e.target.value))} /></Field>}
          {!isSimple && !!f.is_client && (
            <Field label="Comprobante predeterminado">
              <select className="input" value={f.default_template_id ?? ''} onChange={(e) => set('default_template_id', e.target.value ? Number(e.target.value) : null)}>
                <option value="">Automático</option>
                {(templates || []).filter((t) => t.doc_type === 'invoice').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
          )}
          {!isSimple && !!f.is_client && (priceLists?.length || 0) > 1 && (
            <Field label="Lista de precios">
              <select className="input" value={f.price_list_id ?? ''} onChange={(e) => set('price_list_id', e.target.value ? Number(e.target.value) : null)}>
                <option value="">General</option>
                {(priceLists || []).filter((l) => !l.is_default).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
          )}
          {!isSimple && <Field label="Notas" className="span2"><input className="input" value={f.notes || ''} onChange={(e) => set('notes', e.target.value)} /></Field>}
        </div>
        {isSimple && <MoreOptions defaultOpen={!!contact && !!(contact.payment_term_days || contact.credit_limit || contact.default_template_id || contact.price_list_id || contact.notes)}>
          <div className="grid g3">
            <Field label="Plazo de pago"><select className="input" value={f.payment_term_days ?? 0} onChange={(e) => set('payment_term_days', Number(e.target.value))}>{[0, 8, 15, 30, 45, 60, 90].map((d) => <option key={d} value={d}>{d === 0 ? 'De contado' : `${d} días`}</option>)}</select></Field>
            <Field label="Límite de crédito"><input className="input num" type="number" min={0} value={f.credit_limit ?? ''} onChange={(e) => set('credit_limit', e.target.value === '' ? null : Number(e.target.value))} /></Field>
            {!!f.is_client && <Field label="Comprobante predeterminado"><select className="input" value={f.default_template_id ?? ''} onChange={(e) => set('default_template_id', e.target.value ? Number(e.target.value) : null)}><option value="">Automático</option>{(templates || []).filter((t) => t.doc_type === 'invoice').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>}
            {!!f.is_client && (priceLists?.length || 0) > 1 && <Field label="Lista de precios"><select className="input" value={f.price_list_id ?? ''} onChange={(e) => set('price_list_id', e.target.value ? Number(e.target.value) : null)}><option value="">General</option>{(priceLists || []).filter((l) => !l.is_default).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>}
            <Field label="Notas" className="span2"><input className="input" value={f.notes || ''} onChange={(e) => set('notes', e.target.value)} /></Field>
          </div>
        </MoreOptions>}
      </form>
    </Modal>
  );
}

function getInitials(name: string): string {
  if (!name) return '??';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function ContactsList() {
  const can = useCan(); const writable = can('contacts', 'write');
  const nav = useNavigate();
  const [edit, setEdit] = useState<any>(null);
  const [sp, setSp] = useSearchParams();
  const page = Math.max(1, Number(sp.get('page')) || 1);
  const requestedSize = Number(sp.get('size')) || 25;
  const size = [25, 50, 100].includes(requestedSize) ? requestedSize : 25;
  const sort = sp.get('sort') || '';
  const dir = sp.get('dir') === 'asc' ? 'asc' : 'desc';
  const type = sp.get('type') || '';
  const q = sp.get('q') || '';
  const [searchText, setSearchText] = useState(q);
  const debouncedSearch = useDebounced(searchText);
  const [rows, setRows] = useState<any[] | null>(null);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<any>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const updateParams = (changes: Record<string, string | number | null>, resetPage = false) => {
    const next = new URLSearchParams(sp);
    if (resetPage) next.delete('page');
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    setSp(next);
  };

  useEffect(() => {
    if (!sp.get('nuevo')) return;
    if (writable) setEdit({});
    const next = new URLSearchParams(sp);
    next.delete('nuevo');
    setSp(next, { replace: true });
  }, [sp, writable, setSp]);

  useEffect(() => setSearchText(q), [q]);
  useEffect(() => {
    if (searchText === debouncedSearch && debouncedSearch !== q) {
      updateParams({ q: debouncedSearch }, true);
    }
  }, [debouncedSearch, searchText, q]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      api.getPage<any>(`/contacts${qs({ limit: size, offset: (page - 1) * size, sort, dir, type, q })}`),
      api.get<any>(`/contacts/summary${qs({ type, q })}`),
    ]).then(([result, totals]) => {
      if (!active) return;
      setRows(result.rows);
      setTotal(result.total);
      setSummary(totals);
    }).catch((reason) => {
      if (active) setError(reason);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [page, size, sort, dir, type, q, reloadKey]);

  const reload = () => setReloadKey((key) => key + 1);
  const receivable = Number(summary?.receivable || 0);
  const payable = Number(summary?.payable || 0);
  const columns: DataColumn<any>[] = [
    {
      key: 'name', label: 'Nombre', className: 'contact-name-cell', sortable: true,
      render: (contact) => <div className="contact-identity">
        <div className="avatar-chip">{getInitials(contact.name)}</div>
        <span className={avatarClass(contact.name)} aria-hidden="true">{initials(contact.name)}</span>
        <div className="contact-identity-copy">
          <div className="contact-name">{contact.name}</div>
          <div className="muted small contact-secondary">{contact.email || contact.city || '—'}</div>
        </div>
      </div>,
    },
    {
      key: 'identification', label: 'Identificación Fiscal', sortable: true,
      render: (contact) => contact.identification ? <div className="contact-identification">
        <span className="badge-tag contact-id-type">{contact.id_type || 'RNC'}</span>
        <span className="mono contact-id-number">{contact.identification}</span>
      </div> : <span className="muted">—</span>,
    },
    {
      key: 'phone', label: 'Teléfono',
      render: (contact) => contact.phone || contact.mobile
        ? <span className="mono contact-phone">{contact.phone || contact.mobile}</span>
        : <span className="muted">—</span>,
    },
    {
      key: 'roles', label: 'Rol',
      render: (contact) => <div className="row wrap contact-roles">
        {!!contact.is_client && <span className="badge contact-role-client">Cliente</span>}
        {!!contact.is_provider && <span className="badge contact-role-provider">Proveedor</span>}
      </div>,
    },
    {
      key: 'receivable', label: 'Por cobrar', className: 'num', sortable: true,
      render: (contact) => contact.receivable
        ? <span className="mono contact-receivable">{money(contact.receivable)}</span>
        : <span className="muted">—</span>,
    },
    {
      key: 'payable', label: 'Por pagar', className: 'num', sortable: true,
      render: (contact) => contact.payable
        ? <span className="mono contact-payable">{money(contact.payable)}</span>
        : <span className="muted">—</span>,
    },
  ];

  return (
    <>
      <PageHeader title="Clientes" sub="Tus clientes y proveedores en un solo lugar"
        actions={writable ? <button className="btn primary" data-tour="contact-new" onClick={() => setEdit({})}><Plus size={16} /> Nuevo cliente</button> : undefined} />

      <div className="doc-kpis-bar contacts-kpis">
        <div className="card doc-kpi-card contact-kpi-total">
          <div className="doc-kpi-label">Total</div>
          <div className="doc-kpi-value mono">{summary?.count || 0}</div>
          <div className="doc-kpi-sub muted">{summary?.clients || 0} clientes · {summary?.providers || 0} proveedores</div>
        </div>
        <div className={`card doc-kpi-card ${receivable > 0 ? 'contact-kpi-receivable' : 'contact-kpi-clear'}`}>
          <div className="doc-kpi-label">Cuentas por Cobrar</div>
          <div className="doc-kpi-value mono contact-kpi-receivable-value">{money(receivable)}</div>
          <div className="doc-kpi-sub muted">Saldo pendiente de clientes</div>
        </div>
        <div className={`card doc-kpi-card ${payable > 0 ? 'contact-kpi-payable' : 'contact-kpi-neutral'}`}>
          <div className="doc-kpi-label">Cuentas por Pagar</div>
          <div className="doc-kpi-value mono contact-kpi-payable-value">{money(payable)}</div>
          <div className="doc-kpi-sub muted">Compromisos con proveedores</div>
        </div>
      </div>

      <div className="card" data-tour="contacts-list">
        <div className="card-head">
          <div className="tabs contacts-tabs">
            {[['', 'Todos'], ['client', 'Clientes'], ['provider', 'Proveedores']].map(([v, l]) => (
              <button key={v} className={type === v ? 'active' : ''} onClick={() => updateParams({ type: v }, true)}>{l}</button>
            ))}
          </div>
          <SearchInput value={searchText} onChange={setSearchText} placeholder="Buscar por nombre, RNC o correo" />
        </div>
        <ErrorBox error={error} />
        {loading && !rows ? <Loading /> : !loading && !rows?.length ? (
          <Empty icon={<Users size={44} />} title="No hay clientes" text="Crea tu primer cliente o proveedor."
            action={writable ? <button className="btn primary" onClick={() => setEdit({})}><Plus size={16} /> Nuevo cliente</button> : undefined} />
        ) : (
          <DataTable rows={rows || []} columns={columns} total={total} page={page} size={size}
            sort={sort} dir={dir} loading={loading}
            onPage={(nextPage) => updateParams({ page: nextPage })}
            onSize={(nextSize) => updateParams({ size: nextSize }, true)}
            onSort={(key) => updateParams({ sort: key, dir: sort === key && dir === 'asc' ? 'desc' : 'asc' }, true)}
            onRowClick={(contact) => nav(`/contactos/${contact.id}`)} />
        )}
      </div>
      {writable && edit && <ContactFormModal contact={edit.id ? edit : undefined} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </>
  );
}

export function ContactDetail() {
  const can = useCan(); const writable = can('contacts','write');
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data: c, reload, error } = useFetch<any>(`/contacts/${id}`);
  const { data: inv } = useFetch<any[]>(`/sales/invoice?contact_id=${id}`);
  const { data: bills } = useFetch<any[]>(`/purchases/bill?contact_id=${id}`);
  const [edit, setEdit] = useState(false);
  if (error) return <ErrorBox error={error} />;
  if (!c) return <Loading />;
  const del = async () => {
    if (!(await confirm(`¿Eliminar a "${c.name}"?`))) return;
    try { await api.del(`/contacts/${c.id}`); toast(c.is_provider && !c.is_client ? 'Proveedor eliminado' : 'Cliente eliminado'); nav('/contactos'); } catch (e: any) { toast(e.message, 'error'); }
  };
  const receivable = (inv || []).filter((d) => d.status === 'open').reduce((s, d) => s + d.balance, 0);
  const payable = (bills || []).filter((d) => d.status === 'open').reduce((s, d) => s + d.balance, 0);
  return (
    <>
      <div className="card card-pad" style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <div className="avatar-chip" style={{ width: 52, height: 52, borderRadius: 12, fontSize: 18 }}>
              {getInitials(c.name)}
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <h1 style={{ margin: 0, fontSize: 22, fontWeight: 750, color: 'var(--brand)' }}>{c.name}</h1>
                <div className="row" style={{ gap: 6 }}>
                  {!!c.is_client && <span className="badge" style={{ background: '#E6F0F8', color: '#003666', border: '1px solid #BAE6FD', fontSize: 11 }}>Cliente</span>}
                  {!!c.is_provider && <span className="badge" style={{ background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A', fontSize: 11 }}>Proveedor</span>}
                </div>
              </div>
              <div className="row wrap muted small" style={{ marginTop: 6, gap: 12 }}>
                {c.identification && (
                  <span className="badge-tag" style={{ fontWeight: 600 }}>{c.id_type || 'RNC'}: <span className="mono">{c.identification}</span></span>
                )}
                {c.email && <span>{c.email}</span>}
                {(c.phone || c.mobile) && <span>Tel: <span className="mono">{c.phone || c.mobile}</span></span>}
                {(c.address || c.city) && <span>{[c.address, c.city].filter(Boolean).join(', ')}</span>}
              </div>
            </div>
          </div>
          <div className="row wrap">
            {writable && <button className="btn danger" onClick={del}>Eliminar</button>}
            {writable && <button className="btn" onClick={() => setEdit(true)}><Pencil size={15} /> Editar</button>}
            {writable && !!c.is_client && <button className="btn primary" onClick={() => nav(`/ingresos/facturas/nueva?contact=${c.id}`)}><Plus size={16} /> Nueva factura</button>}
          </div>
        </div>
      </div>

      <div className="doc-kpis-bar" style={{ marginBottom: 20 }}>
        <div className="card doc-kpi-card" style={{ borderLeftColor: receivable > 0 ? '#DC2626' : '#10B981' }}>
          <div className="doc-kpi-label">Saldo por Cobrar</div>
          <div className="doc-kpi-value mono" style={{ color: receivable > 0 ? '#DC2626' : '#10B981' }}>{money(receivable)}</div>
          <div className="doc-kpi-sub muted">Facturas de venta abiertas</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: payable > 0 ? '#D97706' : '#64748B' }}>
          <div className="doc-kpi-label">Saldo por Pagar</div>
          <div className="doc-kpi-value mono" style={{ color: payable > 0 ? '#D97706' : 'inherit' }}>{money(payable)}</div>
          <div className="doc-kpi-sub muted">Facturas de proveedor pendientes</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--c-brand-500, var(--identity-teal))' }}>
          <div className="doc-kpi-label">Condición Comercial</div>
          <div className="doc-kpi-value" style={{ fontSize: 18 }}>{c.payment_term_days ? `${c.payment_term_days} días` : 'De contado'}</div>
          <div className="doc-kpi-sub muted">{c.credit_limit ? `Límite: ${money(c.credit_limit)}` : 'Sin límite de crédito establecido'}</div>
        </div>
      </div>

      {!!c.is_client && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="card-head">
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Facturas de venta</h3>
            <span className="badge-tag mono">{inv?.length || 0} documentos</span>
          </div>
          <DocMiniTable rows={inv || []} base="/ingresos/facturas" type="invoice" />
        </div>
      )}
      {!!c.is_provider && (
        <div className="card">
          <div className="card-head">
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Facturas de compras y gastos</h3>
            <span className="badge-tag mono">{bills?.length || 0} documentos</span>
          </div>
          <DocMiniTable rows={bills || []} base="/gastos/facturas" type="bill" />
        </div>
      )}
      {writable && edit && <ContactFormModal contact={c} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
      {dialog}
    </>
  );
}

function DocMiniTable({ rows, base, type }: { rows: any[]; base: string; type: string }) {
  const nav = useNavigate();
  if (!rows.length) return <div className="empty small">Sin documentos registrados.</div>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Documento / NCF</th><th>Fecha</th><th>Vencimiento</th><th className="num">Total</th><th className="num">Saldo Pendiente</th><th>Estado</th></tr></thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id} className="click" onClick={() => nav(`${base}/${d.id}`)}>
              <td>
                <div style={{ fontWeight: 650, color: 'var(--ink)' }}>{d.number || 'Borrador'}</div>
                {d.ncf ? <div className="badge-tag mono" style={{ fontSize: 11, marginTop: 2 }}>{d.ncf}</div> : null}
              </td>
              <td>{fdate(d.date)}</td>
              <td>{fdate(d.due_date)}</td>
              <td className="num"><span className="mono font-semibold">{money(d.total)}</span></td>
              <td className="num"><span className="mono" style={{ fontWeight: 650, color: d.balance > 0 ? '#DC2626' : 'inherit' }}>{money(d.status === 'void' ? 0 : d.balance)}</span></td>
              <td><StatusBadge status={d.status} due={d.due_date} type={type} credited={d.credit_total} total={d.total} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
