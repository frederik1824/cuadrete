import { RncSuggestInput } from '../components/RncSuggestInput';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle, ArrowLeft, Building2, Check, CheckCircle2, ChevronRight, Clock,
  Copy, DollarSign, Download, ExternalLink, Eye, FileText, Mail, MapPin, MessageCircle,
  Pencil, Phone, Plus, Printer, Receipt, Search, Share2, Trash2, TrendingUp, Users, Wallet,
} from 'lucide-react';
import { api, qs } from '../lib/api';
import { useDgiiLookup } from '../lib/useDgiiLookup';
import { isValidFiscalBuyer } from '../lib/fiscal-buyer';
import { downloadText, fdate, formatRnc, money, num, today, toCSV, PAYMENT_METHODS } from '../lib/format';
import { useAuth } from '../lib/auth';
import { useCan } from '../lib/permissions';
import {
  Drawer, Empty, ErrorBox, Field, Loading, Modal, PageHeader, SearchInput, StatusBadge, TableSkeleton, useConfirm, useDebounced, useFetch, useToast,
} from '../components/ui';
import { DataColumn, DataTable } from '../components/DataTable';
import MoreOptions from '../components/MoreOptions';
import { useUiMode } from '../lib/mode';
import { avatarClass, initials } from '../lib/initials.mjs';
import { WhatsAppModal } from '../components/SendDoc';

const PROVINCES = [
  'Distrito Nacional', 'Azua', 'Bahoruco', 'Barahona', 'Dajabón', 'Duarte', 'El Seibo', 'Elías Piña', 'Espaillat', 'Hato Mayor',
  'Hermanas Mirabal', 'Independencia', 'La Altagracia', 'La Romana', 'La Vega', 'María Trinidad Sánchez', 'Monseñor Nouel',
  'Monte Cristi', 'Monte Plata', 'Pedernales', 'Peravia', 'Puerto Plata', 'Samaná', 'San Cristóbal', 'San José de Ocoa',
  'San Juan', 'San Pedro de Macorís', 'Sánchez Ramírez', 'Santiago', 'Santiago Rodríguez', 'Santo Domingo', 'Valverde',
];

export function ContactFormModal({ contact, defaults, onClose, onSaved, asDrawer = false, focusField = contact ? undefined : 'identification' }: {
  contact?: any; defaults?: any; onClose: () => void; onSaved: (c: any) => void; asDrawer?: boolean; focusField?: 'identification';
}) {
  const toast = useToast();
  const { isSimple } = useUiMode();
  const [f, setF] = useState<any>(contact || { is_client: 1, is_provider: 0, id_type: 'RNC', payment_term_days: 0, ...defaults });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { data: templates } = useFetch<any[]>('/number-templates');
  const { data: priceLists } = useFetch<any[]>('/price-lists');
  const set = (k: string, v: unknown) => setF((p: any) => ({ ...p, [k]: v }));
  const identificationInput = useRef<HTMLInputElement>(null);
  const fillLookupName = useCallback((name: string) => {
    setF((current: any) => String(current.name || '').trim() ? current : { ...current, name });
  }, []);
  const { enrichment, lookupBusy, lookupResult, setLookupResult, lastLookup, lookupIdentification } =
    useDgiiLookup(f.identification, f.id_type, fillLookupName);
  const normalizePlace = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const suggestedProvince = enrichment && (PROVINCES.find((p) => normalizePlace(p) === normalizePlace(enrichment.state))
    || PROVINCES.find((p) => normalizePlace(p) === normalizePlace(enrichment.city))) || '';
  const suggestedAddress = enrichment ? [enrichment.address,
    enrichment.city && normalizePlace(enrichment.city) !== normalizePlace(suggestedProvince || enrichment.state) ? enrichment.city : ''].filter(Boolean).join(', ') : '';
  const suggestedPhone = enrichment?.phone || '';
  useEffect(() => {
    if (!enrichment) return;
    setF((current: any) => ({ ...current,
      address: String(current.address || '').trim() ? current.address : suggestedAddress,
      city: String(current.city || '').trim() ? current.city : suggestedProvince,
      phone: String(current.phone || '').trim() ? current.phone : (suggestedPhone || current.phone) }));
  }, [enrichment, suggestedAddress, suggestedProvince, suggestedPhone]);
  const addressConflict = enrichment && ((suggestedAddress && String(f.address || '').trim() && f.address !== suggestedAddress)
    || (suggestedProvince && String(f.city || '').trim() && f.city !== suggestedProvince)
    || (suggestedPhone && String(f.phone || '').trim() && f.phone !== suggestedPhone));
  // El nombre que viene de la DGII no se edita; cambiar la identificación lo desbloquea.
  const nameLocked = !!lookupResult?.dgiiName && String(f.name || '').trim() === lookupResult.dgiiName;
  useEffect(() => {
    if (focusField !== 'identification') return;
    // Modal aplica su foco predeterminado a los 30 ms; luego enfocamos el campo solicitado.
    const timer = setTimeout(() => identificationInput.current?.focus(), 40);
    return () => clearTimeout(timer);
  }, [focusField]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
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
  const title = `${contact ? 'Editar' : 'Nuevo'} ${f.is_provider && !f.is_client ? 'proveedor' : 'cliente'}`;
  const footer = (
    <>
      <button type="button" className="btn" onClick={onClose}>Cancelar</button>
      <button type="submit" className="btn primary" form="contact-form" disabled={busy}>Guardar</button>
    </>
  );

  const formElement = (
    <form id="contact-form" onSubmit={submit} className="stack">
        <ErrorBox error={error} />
        <div className="row">
          <label className="check"><input type="checkbox" checked={!!f.is_client} onChange={(e) => set('is_client', e.target.checked ? 1 : 0)} /> Cliente</label>
          <label className="check"><input type="checkbox" checked={!!f.is_provider} onChange={(e) => set('is_provider', e.target.checked ? 1 : 0)} /> Proveedor</label>
        </div>
        <div className="grid g3">
          <Field label="Tipo de identificación">
            <select className="input" value={f.id_type || 'RNC'} onChange={(e) => { set('id_type', e.target.value); setLookupResult(null); }}>
              <option>RNC</option><option>Cédula</option><option>Pasaporte</option>
            </select>
          </Field>
          <Field label="Número de identificación" className="span2">
            <div className="row wrap">
              <RncSuggestInput idType={f.id_type || 'RNC'} onPick={({ rnc, name }) => {
                setF((current: any) => ({ ...current, identification: rnc, name: String(current.name || '').trim() ? current.name : name }));
                setLookupResult(null);
              }} ref={identificationInput} className="input grow" data-tour="contact-identification" value={f.identification || ''} onChange={(e) => { set('identification', e.target.value); setLookupResult(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
              <span className="small muted" aria-live="polite">{lookupBusy ? 'Buscando en la DGII…' : ''}</span>
              {f.id_type !== 'Pasaporte' && lastLookup.current && <button className="btn sm" type="button" disabled={lookupBusy || !isValidFiscalBuyer(f)} onClick={() => lookupIdentification(String(f.identification || '').replace(/\D/g, ''), f.id_type)}>Volver a consultar</button>}
            </div>
            {f.id_type !== 'Pasaporte' && <div className="small muted">Escribe el RNC o la cédula y completamos los datos de la DGII.</div>}
            {lookupResult && (
              <div className="small" style={{ marginTop: 5 }}>
                <span className={`badge ${lookupResult.valid ? 'success' : 'danger'}`} style={{ fontSize: 11, fontWeight: 600 }}>
                  {lookupResult.text}
                </span>
                {enrichment && <div className="small muted">Datos completados con DevsDesign</div>}
                {addressConflict && <div className="small row wrap">
                  <span>Dirección sugerida: {[suggestedAddress, suggestedProvince].filter(Boolean).join(', ')}{suggestedPhone ? ` · Teléfono sugerido: ${suggestedPhone}` : ''}</span>
                  <button type="button" className="btn sm" onClick={() => setF((current: any) => ({ ...current,
                    address: suggestedAddress || current.address, city: suggestedProvince || current.city, phone: suggestedPhone || current.phone }))}>Usar</button>
                </div>}
                {lookupResult.dgiiName && lookupResult.dgiiName !== String(f.name || '').trim() && <button type="button" className="btn sm" onClick={() => set('name', lookupResult.dgiiName)}>Usar nombre de la DGII</button>}
              </div>
            )}
          </Field>
        </div>
        <div className="grid g3">
          <Field label="Nombre o razón social *" className="span2" hint={nameLocked ? 'Nombre según la DGII. Cambia el RNC para editarlo.' : undefined}><input className={`input${nameLocked ? ' locked' : ''}`} required readOnly={nameLocked} aria-readonly={nameLocked} value={f.name || ''} onChange={(e) => set('name', e.target.value)} /></Field>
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
            <Field label="Días de gracia de mora" hint="Tolerancia tras el vencimiento">
              <input
                className="input num"
                type="number"
                min={0}
                placeholder="0 días"
                value={f.grace_days ?? ''}
                onChange={(e) => set('grace_days', e.target.value === '' ? 0 : Number(e.target.value))}
              />
            </Field>
          )}
          {!isSimple && !!f.is_client && (
            <div className="span2" style={{ marginTop: 2 }}>
              <label className="check" style={{ fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={!!f.block_on_overdue}
                  onChange={(e) => set('block_on_overdue', e.target.checked ? 1 : 0)}
                />
                <span><strong>Bloquear ventas a crédito</strong> si el cliente tiene facturas vencidas</span>
              </label>
            </div>
          )}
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
  );

  if (asDrawer) {
    return (
      <Drawer title={title} onClose={onClose} width={520} footer={footer}>
        {formElement}
      </Drawer>
    );
  }

  return (
    <Modal title={title} onClose={onClose} size="lg" footer={footer}>
      {formElement}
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
  const toast = useToast();
  const [edit, setEdit] = useState<any>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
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

  const copyIdentification = (e: React.MouseEvent, contact: any) => {
    e.stopPropagation();
    if (!contact.identification) return;
    navigator.clipboard?.writeText(contact.identification);
    setCopiedId(contact.id);
    setTimeout(() => setCopiedId(null), 1500);
    toast(`Identificación ${contact.identification} copiada al portapapeles`);
  };

  const getWhatsAppUrl = (phone?: string, name?: string) => {
    if (!phone) return null;
    const digits = phone.replace(/\D/g, '');
    if (!digits) return null;
    const num = digits.length === 10 ? `1${digits}` : digits;
    const text = encodeURIComponent(`Hola ${name || ''}, le contactamos de Cuádrate ERP.`);
    return `https://wa.me/${num}?text=${text}`;
  };

  const columns: DataColumn<any>[] = [
    {
      key: 'name', label: 'Contacto / Razón Social', className: 'contact-name-cell', sortable: true,
      render: (contact) => (
        <div className="contact-identity">
          <div className="avatar-chip">{getInitials(contact.name)}</div>
          <span className={avatarClass(contact.name)} aria-hidden="true">{initials(contact.name)}</span>
          <div className="contact-identity-copy">
            <div className="row" style={{ gap: 6, alignItems: 'center' }}>
              <span className="contact-name" style={{ fontWeight: 650 }}>{contact.name}</span>
              {contact.active === 0 && (
                <span className="badge red" style={{ fontSize: 10, padding: '1px 6px' }}>Inactivo</span>
              )}
            </div>
            <div className="row wrap" style={{ gap: 6, alignItems: 'center', marginTop: 2 }}>
              <span className="muted small contact-secondary">
                {contact.email || contact.city || '—'}
              </span>
              {contact.price_list_name && (
                <span className="badge-tag contact-price-list-tag">
                  {contact.price_list_name}
                </span>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'identification', label: 'Identificación Fiscal', sortable: true,
      render: (contact) => contact.identification ? (
        <div className="contact-identification" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className="badge-tag contact-id-type">{contact.id_type || 'RNC'}</span>
          <span className="mono contact-id-number">{formatRnc(contact.identification)}</span>
          <button
            type="button"
            className="btn ghost icon sm btn-copy-chip"
            style={{ width: 22, height: 22, padding: 0 }}
            title="Copiar identificación"
            onClick={(e) => copyIdentification(e, contact)}
          >
            {copiedId === contact.id ? <Check size={12} color="var(--green)" /> : <Copy size={12} />}
          </button>
        </div>
      ) : <span className="muted">—</span>,
    },
    {
      key: 'phone', label: 'Teléfono / WhatsApp',
      render: (contact) => {
        const phone = contact.phone || contact.mobile;
        const waUrl = getWhatsAppUrl(phone, contact.name);
        return phone ? (
          <div className="row" style={{ gap: 6, alignItems: 'center' }}>
            <span className="mono contact-phone">{phone}</span>
            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn ghost icon sm contact-wa-btn"
                title={`Escribir a ${contact.name} por WhatsApp`}
                style={{ width: 24, height: 24, padding: 0, color: 'var(--green)', borderRadius: 4 }}
                onClick={(e) => e.stopPropagation()}
              >
                <MessageCircle size={14} />
              </a>
            )}
          </div>
        ) : <span className="muted">—</span>;
      },
    },
    {
      key: 'roles', label: 'Rol y Términos',
      render: (contact) => (
        <div className="row wrap" style={{ gap: 4, alignItems: 'center' }}>
          {!!contact.is_client && <span className="badge contact-role-client">Cliente</span>}
          {!!contact.is_provider && <span className="badge contact-role-provider">Proveedor</span>}
          {contact.payment_term_days ? (
            <span className="badge gray" style={{ fontSize: 10, padding: '1px 5px' }} title={`Término de pago: ${contact.payment_term_days} días`}>
              {contact.payment_term_days}d
            </span>
          ) : (
            <span className="badge gray" style={{ fontSize: 10, padding: '1px 5px' }} title="Pago de contado">
              Contado
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'receivable', label: 'Estado Financiero', className: 'num', sortable: true,
      render: (contact) => {
        const rec = Number(contact.receivable || 0);
        const pay = Number(contact.payable || 0);
        if (rec > 0) {
          const limit = Number(contact.credit_limit || 0);
          const isOver = limit > 0 && rec > limit;
          return (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
              <span className="mono contact-receivable" style={{ color: isOver ? 'var(--red)' : 'var(--amber)', fontWeight: 700 }}>
                {money(rec)}
              </span>
              {limit > 0 && (
                <span className="muted small" style={{ fontSize: 10, color: isOver ? 'var(--red)' : undefined }}>
                  {isOver ? 'Límite superado' : `Límite: ${money(limit)}`}
                </span>
              )}
            </div>
          );
        }
        if (pay > 0) {
          return (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
              <span className="mono contact-payable" style={{ color: 'var(--blue)', fontWeight: 650 }}>
                {money(pay)}
              </span>
              <span className="muted small" style={{ fontSize: 10 }}>Por pagar</span>
            </div>
          );
        }
        if (contact.is_client) {
          return (
            <span className="badge green" style={{ fontSize: 11, padding: '2px 8px' }}>
              Al día
            </span>
          );
        }
        return <span className="muted">—</span>;
      },
    },
    {
      key: 'actions', label: 'Acciones', className: 'num contact-actions-cell',
      render: (contact) => (
        <div className="row" style={{ gap: 4, justifyContent: 'flex-end', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
          {Number(contact.is_client) > 0 && (
            <button
              type="button"
              className="btn ghost icon sm"
              title={`Crear factura para ${contact.name}`}
              onClick={() => nav(`/ingresos/facturas/nueva?contact_id=${contact.id}`)}
            >
              <FileText size={15} />
            </button>
          )}
          {Number(contact.is_client) > 0 && Number(contact.receivable || 0) > 0 && (
            <button
              type="button"
              className="btn ghost icon sm"
              title={`Registrar cobro de ${contact.name}`}
              style={{ color: 'var(--green)' }}
              onClick={() => nav(`/ingresos/pagos?nuevo=1&contact_id=${contact.id}`)}
            >
              <Wallet size={15} />
            </button>
          )}
          {writable && (
            <button
              type="button"
              className="btn ghost icon sm"
              title="Editar contacto"
              onClick={() => setEdit(contact)}
            >
              <Pencil size={15} />
            </button>
          )}
          <button
            type="button"
            className="btn ghost icon sm"
            title="Ver perfil completo"
            onClick={() => nav(`/contactos/${contact.id}`)}
          >
            <Eye size={15} />
          </button>
        </div>
      ),
    },
  ];

  const exportContactsCSV = () => {
    if (!rows || !rows.length) return;
    const cols = [
      { key: 'name', label: 'Nombre' },
      { key: 'id_type', label: 'Tipo ID' },
      { key: 'identification', label: 'Identificación' },
      { key: 'phone', label: 'Teléfono' },
      { key: 'mobile', label: 'Celular' },
      { key: 'email', label: 'Correo' },
      { key: 'city', label: 'Ciudad' },
      { key: 'payment_term_days', label: 'Días Crédito' },
      { key: 'credit_limit', label: 'Límite Crédito' },
      { key: 'receivable', label: 'Por cobrar' },
      { key: 'payable', label: 'Por pagar' },
    ];
    downloadText(`contactos_${type || 'todos'}_${today()}.csv`, toCSV(rows, cols), 'text/csv');
    toast('Listado de contactos exportado en CSV');
  };

  return (
    <>
      <PageHeader
        title="Directorio de Contactos"
        sub="Clientes, proveedores y estado de cuentas en un solo lugar"
        actions={
          <div className="row wrap" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn"
              onClick={exportContactsCSV}
              disabled={!rows?.length}
              title="Exportar listado de contactos a CSV"
            >
              <Download size={15} /> Exportar CSV
            </button>
            {writable && (
              <button className="btn primary" data-tour="contact-new" onClick={() => setEdit({})}>
                <Plus size={16} /> Nuevo contacto
              </button>
            )}
          </div>
        }
      />

      <div className="doc-kpis-bar contacts-kpis">
        <div
          className={`card doc-kpi-card contact-kpi-clickable ${type === '' ? 'active' : ''}`}
          onClick={() => updateParams({ type: '' }, true)}
          role="button"
          tabIndex={0}
          title="Ver todos los contactos"
        >
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <span className="doc-kpi-label">Directorio Completo</span>
            <Users size={18} className="muted" />
          </div>
          <div className="doc-kpi-value mono">{summary?.count || 0}</div>
          <div className="doc-kpi-sub muted">{summary?.clients || 0} clientes · {summary?.providers || 0} proveedores</div>
        </div>

        <div
          className={`card doc-kpi-card contact-kpi-clickable ${receivable > 0 ? 'contact-kpi-receivable' : 'contact-kpi-clear'} ${type === 'receivable' ? 'active' : ''}`}
          onClick={() => updateParams({ type: 'receivable' }, true)}
          role="button"
          tabIndex={0}
          title="Filtrar solo clientes con facturas pendientes por cobrar"
        >
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <span className="doc-kpi-label">Cuentas por Cobrar</span>
            <TrendingUp size={18} style={{ color: receivable > 0 ? 'var(--amber)' : 'var(--green)' }} />
          </div>
          <div className="doc-kpi-value mono contact-kpi-receivable-value">{money(receivable)}</div>
          <div className="doc-kpi-sub muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>{summary?.clients_with_debt || 0} clientes con saldo</span>
            {type === 'receivable' && <span className="badge-tag contact-filter-receivable">Filtrado</span>}
          </div>
        </div>

        <div
          className={`card doc-kpi-card contact-kpi-clickable ${payable > 0 ? 'contact-kpi-payable' : 'contact-kpi-neutral'} ${type === 'payable' ? 'active' : ''}`}
          onClick={() => updateParams({ type: 'payable' }, true)}
          role="button"
          tabIndex={0}
          title="Filtrar facturas de compra pendientes de pago a proveedores"
        >
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <span className="doc-kpi-label">Cuentas por Pagar</span>
            <Building2 size={18} style={{ color: payable > 0 ? 'var(--blue)' : 'var(--muted)' }} />
          </div>
          <div className="doc-kpi-value mono contact-kpi-payable-value">{money(payable)}</div>
          <div className="doc-kpi-sub muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>{summary?.providers_with_debt || 0} proveedores pendientes</span>
            {type === 'payable' && <span className="badge-tag contact-filter-payable">Filtrado</span>}
          </div>
        </div>
      </div>

      <div className="card" data-tour="contacts-list">
        <div className="card-head" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <div className="tabs contacts-tabs" style={{ margin: 0 }}>
            {[
              ['', `Todos (${summary?.count || 0})`],
              ['client', `Clientes (${summary?.clients || 0})`],
              ['provider', `Proveedores (${summary?.providers || 0})`],
              ['receivable', `Con saldo (${summary?.clients_with_debt || 0})`],
              ['payable', `Por pagar (${summary?.providers_with_debt || 0})`],
            ].map(([v, l]) => (
              <button key={v} type="button" className={type === v ? 'active' : ''} onClick={() => updateParams({ type: v }, true)}>{l}</button>
            ))}
          </div>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <SearchInput value={searchText} onChange={setSearchText} placeholder="Buscar por nombre, RNC o teléfono" />
            {(type || q) && (
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => { setSearchText(''); updateParams({ type: '', q: '' }, true); }}
                title="Limpiar todos los filtros"
              >
                Limpiar filtros
              </button>
            )}
          </div>
        </div>
        <ErrorBox error={error} />
        {loading && !rows ? <TableSkeleton rows={6} cols={6} /> : !loading && !rows?.length ? (
          <Empty icon={<Users size={44} />} title="No hay contactos" text={q || type ? "No encontramos contactos que coincidan con los filtros aplicados." : "Crea tu primer cliente o proveedor."}
            action={writable ? <button className="btn primary" onClick={() => setEdit({})}><Plus size={16} /> Nuevo contacto</button> : undefined} />
        ) : (
          <DataTable className="contacts-data-table" rows={rows || []} columns={columns} total={total} page={page} size={size}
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
  const can = useCan();
  const writable = can('contacts', 'write');
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();

  // Contact info
  const { data: c, reload, error } = useFetch<any>(`/contacts/${id}`);

  // Invoices (sales)
  const { data: inv, reload: reloadInv } = useFetch<any[]>(`/sales/invoice?contact_id=${id}`);

  // Bills (purchases)
  const { data: bills } = useFetch<any[]>(`/purchases/bill?contact_id=${id}`);

  // Quotes (cotizaciones)
  const { data: quotes } = useFetch<any[]>(`/sales/quote?contact_id=${id}`);

  // Payments in (cobros)
  const { data: paymentsIn } = useFetch<any[]>(`/payments/in?contact_id=${id}`);

  // Catalogs for ficha comercial
  const { data: templates } = useFetch<any[]>('/number-templates');
  const { data: priceLists } = useFetch<any[]>('/price-lists');

  // Modals & tabs
  const [edit, setEdit] = useState(false);
  const [showStatement, setShowStatement] = useState(false);
  const [agingBracket, setAgingBracket] = useState<string | null>(null);
  const [whatsappDoc, setWhatsappDoc] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState<'invoices' | 'payments' | 'quotes' | 'bills' | 'profile'>('invoices');

  // Filters for invoices tab
  const [invoiceFilter, setInvoiceFilter] = useState<'all' | 'open' | 'overdue' | 'closed'>('all');
  const [invoiceSearch, setInvoiceSearch] = useState('');

  if (error) return <ErrorBox error={error} />;
  if (!c) return <Loading />;

  const del = async () => {
    if (!(await confirm(`¿Eliminar a "${c.name}"?`))) return;
    try {
      await api.del(`/contacts/${c.id}`);
      toast(c.is_provider && !c.is_client ? 'Proveedor eliminado' : 'Cliente eliminado');
      nav('/contactos');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const todayStr = today();
  const allInvoices = inv || [];
  const openInvoices = allInvoices.filter((d) => d.status === 'open');
  const overdueInvoices = openInvoices.filter((d) => d.due_date && d.due_date < todayStr);
  const closedInvoices = allInvoices.filter((d) => d.status === 'closed');
  const receivable = openInvoices.reduce((s, d) => s + (d.balance || 0), 0);
  const totalSales = allInvoices.filter((d) => d.status !== 'void').reduce((s, d) => s + (d.total || 0), 0);
  const salesCount = allInvoices.filter((d) => d.status !== 'void').length;
  const avgTicket = salesCount > 0 ? totalSales / salesCount : 0;
  const totalCollected = (paymentsIn || []).filter((p) => p.status !== 'void').reduce((s, p) => s + (p.amount || 0), 0);
  const payable = (bills || []).filter((d) => d.status === 'open').reduce((s, d) => s + (d.balance || 0), 0);
  const creditLimit = c.credit_limit || 0;
  const availableCredit = creditLimit > 0 ? Math.max(0, creditLimit - receivable) : null;

  // Cálculo de tramos de antigüedad de saldos (Aging)
  const agingBrackets = {
    current: openInvoices.filter((d) => !d.due_date || d.due_date >= todayStr),
    d1_30: openInvoices.filter((d) => {
      if (!d.due_date || d.due_date >= todayStr) return false;
      const diff = Math.floor((new Date(todayStr).getTime() - new Date(d.due_date).getTime()) / 86400000);
      return diff >= 1 && diff <= 30;
    }),
    d31_60: openInvoices.filter((d) => {
      if (!d.due_date || d.due_date >= todayStr) return false;
      const diff = Math.floor((new Date(todayStr).getTime() - new Date(d.due_date).getTime()) / 86400000);
      return diff > 30 && diff <= 60;
    }),
    d60plus: openInvoices.filter((d) => {
      if (!d.due_date || d.due_date >= todayStr) return false;
      const diff = Math.floor((new Date(todayStr).getTime() - new Date(d.due_date).getTime()) / 86400000);
      return diff > 60;
    }),
  };

  const sumCurrent = agingBrackets.current.reduce((s, d) => s + (d.balance || 0), 0);
  const sum1_30 = agingBrackets.d1_30.reduce((s, d) => s + (d.balance || 0), 0);
  const sum31_60 = agingBrackets.d31_60.reduce((s, d) => s + (d.balance || 0), 0);
  const sum60plus = agingBrackets.d60plus.reduce((s, d) => s + (d.balance || 0), 0);

  // Filtered invoices for the invoices tab
  const filteredInvoices = allInvoices.filter((d) => {
    if (agingBracket) {
      if (agingBracket === 'current' && !agingBrackets.current.some((x) => x.id === d.id)) return false;
      if (agingBracket === 'd1_30' && !agingBrackets.d1_30.some((x) => x.id === d.id)) return false;
      if (agingBracket === 'd31_60' && !agingBrackets.d31_60.some((x) => x.id === d.id)) return false;
      if (agingBracket === 'd60plus' && !agingBrackets.d60plus.some((x) => x.id === d.id)) return false;
    }
    if (invoiceFilter === 'open' && d.status !== 'open') return false;
    if (invoiceFilter === 'overdue' && !(d.status === 'open' && d.due_date && d.due_date < todayStr)) return false;
    if (invoiceFilter === 'closed' && d.status !== 'closed') return false;
    if (invoiceSearch) {
      const q = invoiceSearch.toLowerCase().trim();
      const numMatch = (d.number || '').toLowerCase().includes(q);
      const ncfMatch = (d.ncf || '').toLowerCase().includes(q);
      const dateMatch = (d.date || '').includes(q);
      if (!numMatch && !ncfMatch && !dateMatch) return false;
    }
    return true;
  });

  const exportInvoicesCSV = () => {
    if (!filteredInvoices.length) return;
    const cols = [
      { key: 'number', label: 'Número' },
      { key: 'ncf', label: 'NCF' },
      { key: 'date', label: 'Fecha' },
      { key: 'due_date', label: 'Vencimiento' },
      { key: 'status', label: 'Estado' },
      { key: 'total', label: 'Total' },
      { key: 'paid', label: 'Cobrado' },
      { key: 'balance', label: 'Saldo Pendiente' },
    ];
    downloadText(`facturas_${c.name.replace(/\s+/g, '_')}_${today()}.csv`, toCSV(filteredInvoices, cols), 'text/csv');
    toast('Facturas del cliente exportadas a CSV');
  };

  const rawPhone = c.mobile || c.phone || '';
  const cleanPhone = rawPhone.replace(/\D/g, '');
  const waNumber = cleanPhone.length === 10 ? `1${cleanPhone}` : cleanPhone;

  const defaultTemplate = templates?.find((t) => t.id === c.default_template_id);
  const defaultPriceList = priceLists?.find((p) => p.id === c.price_list_id);

  return (
    <>
      {/* 1. Miga de pan (Breadcrumb) */}
      <nav className="breadcrumb-nav" aria-label="Ruta de navegación">
        <button
          type="button"
          className="breadcrumb-back-btn"
          onClick={() => nav('/contactos')}
          aria-label="Volver al listado de clientes"
        >
          <ArrowLeft size={15} />
          <span>Contactos</span>
        </button>
        <ChevronRight size={14} className="breadcrumb-separator" />
        <span className="breadcrumb-current" title={c.name}>{c.name}</span>
      </nav>

      {/* 2. Tarjeta Principal de Perfil del Cliente */}
      <div className="contact-profile-card">
        <div className="contact-profile-header">
          <div className="contact-profile-main">
            <div className={`contact-avatar-box avatar-chip ${avatarClass(c.name)}`}>
              {initials(c.name)}
            </div>
            <div className="contact-profile-info">
              <div className="contact-title-row">
                <h1 className="contact-detail-title">{c.name}</h1>
                <div className="row" style={{ gap: 6 }}>
                  {!!c.is_client && <span className="contact-role-badge client">Cliente</span>}
                  {!!c.is_provider && <span className="contact-role-badge provider">Proveedor</span>}
                  {c.active !== 0 ? (
                    <span className="contact-status-badge active" title="Contacto activo para facturación">
                      <span className="contact-status-dot" /> Activo
                    </span>
                  ) : (
                    <span className="contact-status-badge inactive" title="Contacto inactivo">
                      <span className="contact-status-dot" /> Inactivo
                    </span>
                  )}
                </div>
              </div>

              {/* Metadatos y Accesos Rápidos */}
              <div className="contact-meta-row">
                {c.identification && (
                  <span className="contact-meta-item" title="Identificación Fiscal">
                    <Building2 size={13} />
                    <span>{c.id_type || 'RNC'}: <strong className="mono">{formatRnc(c.identification) || c.identification}</strong></span>
                    <button
                      type="button"
                      className="btn-copy-chip"
                      onClick={() => {
                        navigator.clipboard.writeText(c.identification);
                        toast('Identificación copiada al portapapeles');
                      }}
                      title="Copiar identificación"
                      aria-label="Copiar RNC o cédula"
                    >
                      <Copy size={12} />
                    </button>
                  </span>
                )}

                {cleanPhone && (
                  <a
                    href={`https://wa.me/${waNumber}`}
                    target="_blank"
                    rel="noreferrer"
                    className="contact-meta-item contact-meta-link whatsapp"
                    title={`Conversar por WhatsApp con ${c.name}`}
                  >
                    <MessageCircle size={14} />
                    <span>WhatsApp</span>
                  </a>
                )}

                {(c.phone || c.mobile) && (
                  <a
                    href={`tel:${c.phone || c.mobile}`}
                    className="contact-meta-item contact-meta-link"
                    title={`Llamar al ${c.phone || c.mobile}`}
                  >
                    <Phone size={13} />
                    <span className="mono">{c.phone || c.mobile}</span>
                  </a>
                )}

                {c.email && (
                  <a
                    href={`mailto:${c.email}`}
                    className="contact-meta-item contact-meta-link"
                    title={`Enviar correo a ${c.email}`}
                  >
                    <Mail size={13} />
                    <span>{c.email}</span>
                  </a>
                )}

                {(c.address || c.city) && (
                  <span className="contact-meta-item" title="Dirección física o fiscal">
                    <MapPin size={13} />
                    <span>{[c.address, c.city].filter(Boolean).join(', ')}</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Acciones principales de cabecera */}
          <div className="contact-header-actions">
            {writable && !!c.is_client && (
              <button
                type="button"
                className="btn primary"
                onClick={() => nav(`/ingresos/facturas/nueva?contact=${c.id}`)}
              >
                <Plus size={16} /> Nueva factura
              </button>
            )}
            {writable && !!c.is_client && (
              <button
                type="button"
                className="btn"
                onClick={() => nav(`/ingresos/pagos?nuevo=1&contact=${c.id}`)}
                title="Registrar cobro o recibo de caja para este cliente"
              >
                <DollarSign size={15} /> Registrar cobro
              </button>
            )}
            {!!c.is_client && (
              <button
                type="button"
                className="btn"
                onClick={() => setShowStatement(true)}
                title="Generar Estado de Cuenta en PDF o WhatsApp"
              >
                <FileText size={15} /> Estado de cuenta
              </button>
            )}
            {writable && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => setEdit(true)}
              >
                <Pencil size={15} /> Editar
              </button>
            )}
            {writable && (
              <button
                type="button"
                className="btn ghost danger"
                onClick={del}
                title="Eliminar contacto"
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 3. Barra de Métricas y KPIs Ejecutivos (4 Cards) */}
      <div className="contact-kpi-grid">
        {/* KPI 1: Saldo por Cobrar */}
        <div className={`contact-kpi-card receivable ${receivable === 0 ? 'zero' : ''}`}>
          <div className="contact-kpi-label">Saldo por Cobrar</div>
          <div className={`contact-kpi-val mono ${receivable > 0 ? 'receivable-danger' : 'receivable-ok'}`}>
            {money(receivable)}
          </div>
          <div className="contact-kpi-sub">
            <span>{openInvoices.length} factura(s) abierta(s)</span>
            {overdueInvoices.length > 0 ? (
              <span className="contact-kpi-tag tag-danger">
                <AlertCircle size={11} /> {overdueInvoices.length} vencida(s)
              </span>
            ) : receivable === 0 ? (
              <span className="contact-kpi-tag tag-success">
                <CheckCircle2 size={11} /> Al día
              </span>
            ) : (
              <span className="contact-kpi-tag tag-warning">
                <Clock size={11} /> Vigente
              </span>
            )}
          </div>
        </div>

        {/* KPI 2: Ventas Históricas */}
        <div className="contact-kpi-card sales">
          <div className="contact-kpi-label">Total Facturado Histórico</div>
          <div className="contact-kpi-val mono">{money(totalSales)}</div>
          <div className="contact-kpi-sub">
            <span>{salesCount} factura(s) emitida(s)</span>
            <span className="muted small">Prom: {money(avgTicket)}</span>
          </div>
        </div>

        {/* KPI 3: Cobros Recaudados / Saldo por Pagar */}
        {c.is_provider && !c.is_client ? (
          <div className="contact-kpi-card receivable">
            <div className="contact-kpi-label">Saldo por Pagar (Proveedor)</div>
            <div className="contact-kpi-val mono" style={{ color: payable > 0 ? 'var(--amber)' : 'inherit' }}>
              {money(payable)}
            </div>
            <div className="contact-kpi-sub">
              <span>{(bills || []).filter((d) => d.status === 'open').length} factura(s) proveedor</span>
              <span className="contact-kpi-tag tag-warning">Gasto / Proveedor</span>
            </div>
          </div>
        ) : (
          <div className="contact-kpi-card collected">
            <div className="contact-kpi-label">Cobros Recaudados</div>
            <div className="contact-kpi-val mono" style={{ color: 'var(--green)' }}>
              {money(totalCollected)}
            </div>
            <div className="contact-kpi-sub">
              <span>{(paymentsIn || []).length} recibo(s) de caja</span>
              <span className="contact-kpi-tag tag-success">
                <Wallet size={11} /> Recaudado
              </span>
            </div>
          </div>
        )}

        {/* KPI 4: Condición Comercial & Crédito */}
        <div className="contact-kpi-card terms">
          <div className="contact-kpi-label">Condición Comercial</div>
          <div className="contact-kpi-val" style={{ fontSize: 18, color: 'var(--ink)' }}>
            {c.payment_term_days ? `${c.payment_term_days} días de crédito` : 'Venta de contado'}
          </div>
          <div className="contact-kpi-sub">
            <span>{creditLimit > 0 ? `Límite: ${money(creditLimit)}` : 'Sin límite prefijado'}</span>
            {availableCredit !== null ? (
              <span className="contact-kpi-tag tag-success">Disp: {money(availableCredit)}</span>
            ) : (
              <span className="contact-kpi-tag tag-warning">Crédito libre</span>
            )}
          </div>
        </div>
      </div>

      {/* Widget Interactivo de Antigüedad de Saldos (Aging) */}
      {receivable > 0 && (
        <div className="contact-aging-widget">
          <div className="contact-aging-header">
            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              <Clock size={16} style={{ color: 'var(--brand)' }} />
              <span style={{ fontWeight: 700, fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--muted)' }}>
                Antigüedad de Saldos por Cobrar (Aging)
              </span>
            </div>
            {agingBracket && (
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => setAgingBracket(null)}
                style={{ fontSize: 12 }}
              >
                Limpiar filtro de antigüedad (Ver todas)
              </button>
            )}
          </div>

          <div className="contact-aging-bar">
            {sumCurrent > 0 && (
              <div
                className="contact-aging-segment current"
                style={{ width: `${(sumCurrent / receivable) * 100}%` }}
                title={`Al día: ${money(sumCurrent)}`}
              />
            )}
            {sum1_30 > 0 && (
              <div
                className="contact-aging-segment d1_30"
                style={{ width: `${(sum1_30 / receivable) * 100}%` }}
                title={`1 a 30 días: ${money(sum1_30)}`}
              />
            )}
            {sum31_60 > 0 && (
              <div
                className="contact-aging-segment d31_60"
                style={{ width: `${(sum31_60 / receivable) * 100}%` }}
                title={`31 a 60 días: ${money(sum31_60)}`}
              />
            )}
            {sum60plus > 0 && (
              <div
                className="contact-aging-segment d60plus"
                style={{ width: `${(sum60plus / receivable) * 100}%` }}
                title={`Más de 60 días: ${money(sum60plus)}`}
              />
            )}
          </div>

          <div className="contact-aging-cards">
            <div
              className={`contact-aging-card ${agingBracket === 'current' ? 'is-active' : ''}`}
              onClick={() => setAgingBracket(agingBracket === 'current' ? null : 'current')}
            >
              <div className="contact-aging-card-title">
                <span className="aging-dot current" /> Al día (vigente)
              </div>
              <div className="contact-aging-card-amount mono" style={{ color: 'var(--green)' }}>
                {money(sumCurrent)}
              </div>
              <div className="contact-aging-card-count">{agingBrackets.current.length} factura(s)</div>
            </div>

            <div
              className={`contact-aging-card ${agingBracket === 'd1_30' ? 'is-active' : ''}`}
              onClick={() => setAgingBracket(agingBracket === 'd1_30' ? null : 'd1_30')}
            >
              <div className="contact-aging-card-title">
                <span className="aging-dot d1_30" /> 1 a 30 días
              </div>
              <div className="contact-aging-card-amount mono" style={{ color: 'var(--amber)' }}>
                {money(sum1_30)}
              </div>
              <div className="contact-aging-card-count">{agingBrackets.d1_30.length} factura(s)</div>
            </div>

            <div
              className={`contact-aging-card ${agingBracket === 'd31_60' ? 'is-active' : ''}`}
              onClick={() => setAgingBracket(agingBracket === 'd31_60' ? null : 'd31_60')}
            >
              <div className="contact-aging-card-title">
                <span className="aging-dot d31_60" /> 31 a 60 días
              </div>
              <div className="contact-aging-card-amount mono" style={{ color: 'var(--amber)' }}>
                {money(sum31_60)}
              </div>
              <div className="contact-aging-card-count">{agingBrackets.d31_60.length} factura(s)</div>
            </div>

            <div
              className={`contact-aging-card ${agingBracket === 'd60plus' ? 'is-active' : ''}`}
              onClick={() => setAgingBracket(agingBracket === 'd60plus' ? null : 'd60plus')}
            >
              <div className="contact-aging-card-title">
                <span className="aging-dot d60plus" /> +60 días (en mora)
              </div>
              <div className="contact-aging-card-amount mono" style={{ color: 'var(--red)' }}>
                {money(sum60plus)}
              </div>
              <div className="contact-aging-card-count">{agingBrackets.d60plus.length} factura(s)</div>
            </div>
          </div>
        </div>
      )}

      {/* 4. Sección de Documentos y Ficha con Pestañas */}
      <div className="contact-tabs-card">
        <div className="contact-tabs-header">
          <div className="contact-tabs-nav" role="tablist">
            {!!c.is_client && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'invoices'}
                className={activeTab === 'invoices' ? 'active' : ''}
                onClick={() => setActiveTab('invoices')}
              >
                <FileText size={15} />
                <span>Facturas de venta</span>
                <span className="contact-tab-badge">{allInvoices.length}</span>
              </button>
            )}
            {!!c.is_client && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'payments'}
                className={activeTab === 'payments' ? 'active' : ''}
                onClick={() => setActiveTab('payments')}
              >
                <Receipt size={15} />
                <span>Cobros y Recibos</span>
                <span className="contact-tab-badge">{paymentsIn?.length || 0}</span>
              </button>
            )}
            {!!c.is_client && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'quotes'}
                className={activeTab === 'quotes' ? 'active' : ''}
                onClick={() => setActiveTab('quotes')}
              >
                <FileText size={15} />
                <span>Cotizaciones</span>
                <span className="contact-tab-badge">{quotes?.length || 0}</span>
              </button>
            )}
            {!!c.is_provider && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'bills'}
                className={activeTab === 'bills' ? 'active' : ''}
                onClick={() => setActiveTab('bills')}
              >
                <FileText size={15} />
                <span>Compras y Gastos</span>
                <span className="contact-tab-badge">{bills?.length || 0}</span>
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'profile'}
              className={activeTab === 'profile' ? 'active' : ''}
              onClick={() => setActiveTab('profile')}
            >
              <Building2 size={15} />
              <span>Ficha Comercial</span>
            </button>
          </div>
        </div>

        {/* Pestaña 1: Facturas de Venta */}
        {activeTab === 'invoices' && !!c.is_client && (
          <div>
            <div className="contact-tab-controls">
              <div className="segmented-filter-chips" role="tablist" aria-label="Filtrar facturas">
                <button
                  type="button"
                  className={`filter-chip ${invoiceFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => setInvoiceFilter('all')}
                >
                  <span>Todas</span>
                  <span className="filter-chip-badge badge-neutral">{allInvoices.length}</span>
                </button>
                <button
                  type="button"
                  className={`filter-chip ${invoiceFilter === 'open' ? 'is-active' : ''}`}
                  onClick={() => setInvoiceFilter('open')}
                >
                  <span>Por cobrar</span>
                  <span className="filter-chip-badge badge-warning">{openInvoices.length}</span>
                </button>
                <button
                  type="button"
                  className={`filter-chip ${invoiceFilter === 'overdue' ? 'is-active' : ''}`}
                  onClick={() => setInvoiceFilter('overdue')}
                >
                  <span>Vencidas</span>
                  <span className="filter-chip-badge badge-danger">{overdueInvoices.length}</span>
                </button>
                <button
                  type="button"
                  className={`filter-chip ${invoiceFilter === 'closed' ? 'is-active' : ''}`}
                  onClick={() => setInvoiceFilter('closed')}
                >
                  <span>Cobradas</span>
                  <span className="filter-chip-badge badge-success">{closedInvoices.length}</span>
                </button>
              </div>

              <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={exportInvoicesCSV}
                  disabled={!filteredInvoices.length}
                  title="Descargar facturas mostradas en CSV"
                >
                  <Download size={14} /> Exportar CSV
                </button>
                <div style={{ minWidth: 220 }}>
                  <SearchInput
                    value={invoiceSearch}
                    onChange={setInvoiceSearch}
                    placeholder="Buscar factura o NCF..."
                  />
                </div>
              </div>
            </div>

            {filteredInvoices.length === 0 ? (
              <div className="empty small" style={{ padding: 40 }}>
                {allInvoices.length === 0 ? 'Sin facturas de venta emitidas para este cliente.' : 'No hay facturas que coincidan con los filtros seleccionados.'}
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Documento / NCF</th>
                      <th>Fecha</th>
                      <th>Vencimiento</th>
                      <th className="num">Total</th>
                      <th className="num">Saldo Pendiente</th>
                      <th>Estado</th>
                      <th style={{ width: 100, textAlign: 'right' }}>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredInvoices.map((d) => {
                      const isOverdue = d.status === 'open' && d.due_date && d.due_date < todayStr;
                      return (
                        <tr key={d.id} className="click" onClick={() => nav(`/ingresos/facturas/${d.id}`)}>
                          <td>
                            <div style={{ fontWeight: 650, color: 'var(--ink)' }}>{d.number || 'Borrador'}</div>
                            {d.ncf ? <div className="badge-tag mono" style={{ fontSize: 11, marginTop: 2 }}>{d.ncf}</div> : null}
                          </td>
                          <td>{fdate(d.date)}</td>
                          <td>
                            <span className={isOverdue ? 'badge-danger-text font-semibold' : ''}>
                              {fdate(d.due_date)}
                            </span>
                            {isOverdue && (
                              <span className="badge-tag mono contact-overdue-tag">
                                Vencida
                              </span>
                            )}
                          </td>
                          <td className="num">
                            <span className="mono font-semibold">{money(d.total)}</span>
                          </td>
                          <td className="num">
                            <span className="mono font-semibold" style={{ color: d.balance > 0 ? 'var(--red)' : 'inherit' }}>
                              {money(d.status === 'void' ? 0 : d.balance)}
                            </span>
                          </td>
                          <td>
                            <StatusBadge status={d.status} due={d.due_date} type="invoice" credited={d.credit_total} total={d.total} />
                          </td>
                          <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                            <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                              <button
                                type="button"
                                className="btn ghost icon sm btn-whatsapp-row"
                                onClick={() => setWhatsappDoc(d)}
                                title="Enviar factura o recordatorio por WhatsApp"
                                aria-label="Enviar por WhatsApp"
                              >
                                <MessageCircle size={15} />
                              </button>
                              <button
                                type="button"
                                className="btn ghost icon sm"
                                onClick={() => nav(`/ingresos/facturas/${d.id}`)}
                                title="Ver detalle de factura"
                                aria-label="Ver detalle"
                              >
                                <Eye size={15} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Pestaña 2: Cobros y Recibos */}
        {activeTab === 'payments' && !!c.is_client && (
          <div>
            {!paymentsIn?.length ? (
              <div className="empty small" style={{ padding: 40 }}>
                Sin cobros ni recibos de caja registrados para este cliente.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Recibo</th>
                      <th>Fecha</th>
                      <th>Caja / Cuenta Bancaria</th>
                      <th>Método de Pago</th>
                      <th className="num">Monto Cobrado</th>
                      <th>Notas / Referencia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paymentsIn.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div style={{ fontWeight: 650, color: 'var(--ink)' }}>{p.number || `#${p.id}`}</div>
                        </td>
                        <td>{fdate(p.date)}</td>
                        <td>{p.account_name || 'Caja General'}</td>
                        <td>
                          <span className="badge-tag mono">{PAYMENT_METHODS[p.method] || p.method || 'Efectivo'}</span>
                        </td>
                        <td className="num">
                          <span className="mono font-semibold" style={{ color: 'var(--green)' }}>{money(p.amount)}</span>
                        </td>
                        <td className="muted small">{p.notes || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Pestaña 3: Cotizaciones */}
        {activeTab === 'quotes' && !!c.is_client && (
          <div>
            {!quotes?.length ? (
              <div className="empty small" style={{ padding: 40 }}>
                Sin cotizaciones registradas para este cliente.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Cotización</th>
                      <th>Fecha</th>
                      <th>Vencimiento</th>
                      <th className="num">Total</th>
                      <th>Estado</th>
                      <th style={{ width: 80, textAlign: 'right' }}>Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {quotes.map((q) => (
                      <tr key={q.id} className="click" onClick={() => nav(`/ingresos/cotizaciones/${q.id}`)}>
                        <td>
                          <div style={{ fontWeight: 650, color: 'var(--ink)' }}>{q.number || `#${q.id}`}</div>
                        </td>
                        <td>{fdate(q.date)}</td>
                        <td>{fdate(q.due_date)}</td>
                        <td className="num">
                          <span className="mono font-semibold">{money(q.total)}</span>
                        </td>
                        <td>
                          <StatusBadge status={q.status} due={q.due_date} type="quote" total={q.total} />
                        </td>
                        <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="btn ghost icon sm"
                            onClick={() => nav(`/ingresos/cotizaciones/${q.id}`)}
                            title="Ver cotización"
                          >
                            <Eye size={15} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Pestaña 4: Compras y Gastos (Proveedor) */}
        {activeTab === 'bills' && !!c.is_provider && (
          <div>
            {!bills?.length ? (
              <div className="empty small" style={{ padding: 40 }}>
                Sin facturas de compras registradas para este proveedor.
              </div>
            ) : (
              <DocMiniTable rows={bills || []} base="/gastos/facturas" type="bill" />
            )}
          </div>
        )}

        {/* Pestaña 5: Ficha Comercial y Datos Completos */}
        {activeTab === 'profile' && (
          <div className="contact-info-grid">
            {/* Caja 1: Condiciones Comerciales y Fiscales */}
            <div className="contact-info-box">
              <h3 className="contact-info-box-title">
                <Building2 size={16} /> Condiciones Comerciales y Fiscales
              </h3>
              <div className="contact-info-row">
                <span className="contact-info-label">Tipo de Identificación</span>
                <span className="contact-info-value">{c.id_type || 'RNC'}</span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Número de Identificación</span>
                <span className="contact-info-value mono font-semibold">
                  {formatRnc(c.identification) || c.identification || 'No registrado'}
                </span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Comprobante Fiscal por Omisión</span>
                <span className="contact-info-value">
                  {defaultTemplate ? `${defaultTemplate.name} (${defaultTemplate.prefix || ''})` : 'Predeterminado general'}
                </span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Lista de Precios Asignada</span>
                <span className="contact-info-value">
                  {defaultPriceList ? defaultPriceList.name : 'Lista Estándar General'}
                </span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Plazo de Pago Acordado</span>
                <span className="contact-info-value">
                  {c.payment_term_days ? `${c.payment_term_days} días de crédito` : 'Venta de contado (0 días)'}
                </span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Límite de Crédito Aprobado</span>
                <span className="contact-info-value mono">
                  {c.credit_limit ? money(c.credit_limit) : 'Sin límite prefijado'}
                </span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Estado Operativo</span>
                <span className="contact-info-value">
                  {c.active !== 0 ? 'Activo para transacciones' : 'Inactivo / Bloqueado'}
                </span>
              </div>
            </div>

            {/* Caja 2: Ubicación y Contacto Directo */}
            <div className="contact-info-box">
              <h3 className="contact-info-box-title">
                <MapPin size={16} /> Datos de Contacto y Ubicación
              </h3>
              <div className="contact-info-row">
                <span className="contact-info-label">Teléfono Principal</span>
                <span className="contact-info-value mono">
                  {c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : 'No registrado'}
                </span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Teléfono Móvil / Celular</span>
                <span className="contact-info-value mono">
                  {c.mobile || c.phone2 ? (
                    <a href={`tel:${c.mobile || c.phone2}`}>{c.mobile || c.phone2}</a>
                  ) : 'No registrado'}
                </span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Correo Electrónico</span>
                <span className="contact-info-value">
                  {c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : 'No registrado'}
                </span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Dirección Fiscal</span>
                <span className="contact-info-value">{c.address || 'No registrada'}</span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Ciudad / Provincia</span>
                <span className="contact-info-value">{c.city || 'No registrada'}</span>
              </div>
              <div className="contact-info-row">
                <span className="contact-info-label">Observaciones Internas</span>
                <span className="contact-info-value" style={{ fontStyle: c.notes ? 'normal' : 'italic' }}>
                  {c.notes || 'Sin observaciones registradas'}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Modal de edición */}
      {writable && edit && (
        <ContactFormModal
          contact={c}
          onClose={() => setEdit(false)}
          onSaved={() => {
            setEdit(false);
            reload();
          }}
        />
      )}

      {/* Modal de WhatsApp para compartir factura */}
      {whatsappDoc && (
        <WhatsAppModal
          type="invoice"
          doc={whatsappDoc}
          onClose={() => setWhatsappDoc(null)}
          onSent={() => {
            reloadInv();
          }}
        />
      )}

      {/* Modal de Estado de Cuenta del Cliente */}
      {showStatement && (
        <ClientStatementModal
          contact={c}
          invoices={allInvoices}
          payments={paymentsIn || []}
          onClose={() => setShowStatement(false)}
        />
      )}

      {dialog}
    </>
  );
}

export function ClientStatementModal({
  contact,
  invoices,
  payments,
  onClose,
}: {
  contact: any;
  invoices: any[];
  payments: any[];
  onClose: () => void;
}) {
  const toast = useToast();
  const { company } = useAuth();
  const [cutoffDate, setCutoffDate] = useState(today());
  const [onlyOpen, setOnlyOpen] = useState(true);

  const todayStr = cutoffDate || today();
  const relevantInvoices = (invoices || []).filter((d) => {
    if (d.status === 'void') return false;
    if (cutoffDate && d.date > cutoffDate) return false;
    if (onlyOpen && d.status !== 'open') return false;
    return true;
  });

  const relevantPayments = (payments || []).filter((p) => {
    if (p.status === 'void') return false;
    if (cutoffDate && p.date > cutoffDate) return false;
    return true;
  });

  const totalInvoiced = relevantInvoices.reduce((s, d) => s + (d.total || 0), 0);
  const totalBalance = relevantInvoices.reduce((s, d) => s + (d.balance || 0), 0);
  const totalPaid = relevantPayments.reduce((s, p) => s + (p.amount || 0), 0);

  // Desglose de antigüedad al corte
  const aging = {
    current: relevantInvoices.filter((d) => d.status === 'open' && (!d.due_date || d.due_date >= todayStr)),
    d1_30: relevantInvoices.filter((d) => {
      if (d.status !== 'open' || !d.due_date || d.due_date >= todayStr) return false;
      const diff = Math.floor((new Date(todayStr).getTime() - new Date(d.due_date).getTime()) / 86400000);
      return diff >= 1 && diff <= 30;
    }),
    d31_60: relevantInvoices.filter((d) => {
      if (d.status !== 'open' || !d.due_date || d.due_date >= todayStr) return false;
      const diff = Math.floor((new Date(todayStr).getTime() - new Date(d.due_date).getTime()) / 86400000);
      return diff > 30 && diff <= 60;
    }),
    d60plus: relevantInvoices.filter((d) => {
      if (d.status !== 'open' || !d.due_date || d.due_date >= todayStr) return false;
      const diff = Math.floor((new Date(todayStr).getTime() - new Date(d.due_date).getTime()) / 86400000);
      return diff > 60;
    }),
  };

  const sumCurrent = aging.current.reduce((s, d) => s + (d.balance || 0), 0);
  const sum1_30 = aging.d1_30.reduce((s, d) => s + (d.balance || 0), 0);
  const sum31_60 = aging.d31_60.reduce((s, d) => s + (d.balance || 0), 0);
  const sum60plus = aging.d60plus.reduce((s, d) => s + (d.balance || 0), 0);

  const cleanPhone = (contact.mobile || contact.phone || '').replace(/\D/g, '');
  const waNumber = cleanPhone.length === 10 ? `1${cleanPhone}` : cleanPhone;

  const buildWhatsAppText = () => {
    let msg = `Hola *${contact.name}*, le saludamos de *${company?.name || 'CUÁDRATE'}*.\n\n`;
    msg += `Le compartimos su *Estado de Cuenta* con corte al ${fdate(todayStr)}:\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━\n`;
    msg += `*Saldo Total Pendiente:* ${money(totalBalance)}\n`;
    if (sum60plus > 0) msg += `Más de 60 días: ${money(sum60plus)}\n`;
    if (sum31_60 > 0) msg += `31 a 60 días: ${money(sum31_60)}\n`;
    if (sum1_30 > 0) msg += `1 a 30 días: ${money(sum1_30)}\n`;
    if (sumCurrent > 0) msg += `Al día (vigente): ${money(sumCurrent)}\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━\n\n`;

    if (relevantInvoices.length > 0) {
      msg += `*Facturas pendientes:*\n`;
      relevantInvoices.slice(0, 6).forEach((d) => {
        msg += `• ${d.number || d.ncf || 'Factura'}: ${money(d.balance)} (venc: ${fdate(d.due_date)})\n`;
      });
      if (relevantInvoices.length > 6) {
        msg += `... y ${relevantInvoices.length - 6} factura(s) más.\n`;
      }
      msg += `\n`;
    }
    msg += `Quedamos a su entera disposición para cualquier consulta. ¡Muchas gracias!`;
    return msg;
  };

  const sendWhatsApp = () => {
    const text = encodeURIComponent(buildWhatsAppText());
    if (waNumber) {
      window.open(`https://wa.me/${waNumber}?text=${text}`, '_blank');
    } else {
      window.open(`https://wa.me/?text=${text}`, '_blank');
    }
  };

  const copyText = () => {
    navigator.clipboard.writeText(buildWhatsAppText());
    toast('Resumen del estado de cuenta copiado al portapapeles');
  };

  return (
    <Modal
      title={`Estado de Cuenta · ${contact.name}`}
      size="xl"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={copyText} title="Copiar texto del estado de cuenta">
            <Copy size={15} /> Copiar texto
          </button>
          <button type="button" className="btn btn-whatsapp" onClick={sendWhatsApp} title="Compartir estado de cuenta por WhatsApp">
            <MessageCircle size={15} /> Enviar WhatsApp
          </button>
          <button type="button" className="btn primary" onClick={() => window.print()} title="Imprimir o guardar como PDF">
            <Printer size={15} /> Imprimir / PDF
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 20 }}>
        {/* Controles de visualización */}
        <div
          className="row wrap no-print"
          style={{
            justifyContent: 'space-between',
            alignItems: 'center',
            background: 'var(--surface-subtle)',
            padding: '12px 16px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--line)',
          }}
        >
          <div className="row wrap" style={{ gap: 14, alignItems: 'center' }}>
            <Field label="Fecha de corte">
              <input type="date" className="input sm" value={cutoffDate} onChange={(e) => setCutoffDate(e.target.value)} />
            </Field>
            <label className="check" style={{ marginTop: 14 }}>
              <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
              <span>Solo facturas con saldo pendiente</span>
            </label>
          </div>
          <div className="muted small">
            Emitido el: {fdate(today())}
          </div>
        </div>

        {/* Hoja de Estado de Cuenta imprimible */}
        <div className="statement-paper">
          <div className="statement-header">
            <div className="statement-company">
              {company?.logo && (
                <img src={company.logo} alt={company.name} style={{ height: 44, marginBottom: 8, objectFit: 'contain' }} />
              )}
              <h2>{company?.name || 'CUÁDRATE'}</h2>
              {company?.rnc && <div className="muted small font-semibold">RNC: {formatRnc(company.rnc)}</div>}
              {company?.address && <div className="muted small">{company.address}</div>}
              {(company?.phone || company?.email) && (
                <div className="muted small">{[company.phone, company.email].filter(Boolean).join(' · ')}</div>
              )}
            </div>
            <div className="statement-title-box">
              <h1>Estado de Cuenta</h1>
              <div className="mono font-semibold" style={{ fontSize: 13, marginTop: 4 }}>
                Corte al: {fdate(todayStr)}
              </div>
            </div>
          </div>

          <div className="statement-grid-info">
            <div className="statement-info-box">
              <h4>Cliente</h4>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink)' }}>{contact.name}</div>
              {contact.identification && (
                <div className="muted small" style={{ marginTop: 2 }}>
                  {contact.id_type || 'RNC'}: <strong className="mono">{formatRnc(contact.identification)}</strong>
                </div>
              )}
              {(contact.phone || contact.mobile) && (
                <div className="muted small">Tel: {contact.phone || contact.mobile}</div>
              )}
              {contact.email && <div className="muted small">{contact.email}</div>}
              {contact.address && <div className="muted small">{contact.address}</div>}
            </div>

            <div className="statement-info-box">
              <h4>Condiciones Comerciales</h4>
              <div className="muted small">
                Plazo de crédito: <strong>{contact.payment_term_days ? `${contact.payment_term_days} días` : 'De contado'}</strong>
              </div>
              <div className="muted small">
                Límite aprobado: <strong>{contact.credit_limit ? money(contact.credit_limit) : 'Sin límite prefijado'}</strong>
              </div>
              <div className="muted small">
                Crédito disponible:{' '}
                <strong>
                  {contact.credit_limit ? money(Math.max(0, contact.credit_limit - totalBalance)) : 'Flexible'}
                </strong>
              </div>
            </div>
          </div>

          <div className="statement-kpi-summary">
            <div className="statement-kpi-box">
              <div className="label">Total Facturado</div>
              <div className="val mono">{money(totalInvoiced)}</div>
            </div>
            <div className="statement-kpi-box">
              <div className="label">Total Pagos Aplicados</div>
              <div className="val mono" style={{ color: 'var(--green)' }}>{money(totalPaid)}</div>
            </div>
            <div className="statement-kpi-box highlight">
              <div className="label">Saldo Pendiente al Corte</div>
              <div className="val mono" style={{ color: totalBalance > 0 ? 'var(--red)' : 'var(--green)' }}>
                {money(totalBalance)}
              </div>
            </div>
          </div>

          {/* Antigüedad de la deuda */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 8 }}>
              Distribución por Antigüedad de Saldo
            </div>
            <div className="contact-aging-report-grid">
              <div className="contact-aging-report-card current">
                <div>Al día (vigente)</div>
                <div className="mono font-semibold">{money(sumCurrent)}</div>
              </div>
              <div className="contact-aging-report-card d1_30">
                <div>1 a 30 días</div>
                <div className="mono font-semibold">{money(sum1_30)}</div>
              </div>
              <div className="contact-aging-report-card d31_60">
                <div>31 a 60 días</div>
                <div className="mono font-semibold">{money(sum31_60)}</div>
              </div>
              <div className="contact-aging-report-card d60plus">
                <div>Más de 60 días</div>
                <div className="mono font-semibold">{money(sum60plus)}</div>
              </div>
            </div>
          </div>

          {/* Tabla de Documentos */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 8 }}>
              Detalle de Facturas
            </div>
            {!relevantInvoices.length ? (
              <div className="empty small">Sin facturas pendientes de cobro para el corte seleccionado.</div>
            ) : (
              <table className="table" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>Documento / NCF</th>
                    <th>Emisión</th>
                    <th>Vencimiento</th>
                    <th>Días Mora</th>
                    <th className="num">Total</th>
                    <th className="num">Saldo Pendiente</th>
                  </tr>
                </thead>
                <tbody>
                  {relevantInvoices.map((d) => {
                    const days = d.due_date && d.due_date < todayStr ? Math.floor((new Date(todayStr).getTime() - new Date(d.due_date).getTime()) / 86400000) : 0;
                    return (
                      <tr key={d.id}>
                        <td>
                          <strong>{d.number || 'Factura'}</strong>
                          {d.ncf && <span className="mono muted small" style={{ marginLeft: 6 }}>({d.ncf})</span>}
                        </td>
                        <td>{fdate(d.date)}</td>
                        <td>{fdate(d.due_date)}</td>
                        <td>
                          {days > 0 ? (
                            <span style={{ color: 'var(--red)', fontWeight: 600 }}>{days} días</span>
                          ) : (
                            <span style={{ color: 'var(--green)' }}>Al día</span>
                          )}
                        </td>
                        <td className="num mono">{money(d.total)}</td>
                        <td className="num mono font-semibold" style={{ color: d.balance > 0 ? 'var(--red)' : 'inherit' }}>
                          {money(d.balance)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function DocMiniTable({ rows, base, type }: { rows: any[]; base: string; type: string }) {
  const nav = useNavigate();
  if (!rows.length) return <div className="empty small">Sin documentos registrados.</div>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Documento / NCF</th>
            <th>Fecha</th>
            <th>Vencimiento</th>
            <th className="num">Total</th>
            <th className="num">Saldo Pendiente</th>
            <th>Estado</th>
          </tr>
        </thead>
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
              <td className="num">
                <span className="mono" style={{ fontWeight: 650, color: d.balance > 0 ? 'var(--red)' : 'inherit' }}>
                  {money(d.status === 'void' ? 0 : d.balance)}
                </span>
              </td>
              <td>
                <StatusBadge status={d.status} due={d.due_date} type={type} credited={d.credit_total} total={d.total} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
