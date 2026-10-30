import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Ban, Download, FileText, MessageCircle, Plus, Printer, Trash2, Wallet } from 'lucide-react';
import { api, newIdempotencyKey, qs } from '../lib/api';
import { downloadText, fdate, formatRnc, money, PAYMENT_METHODS, round2, today, toCSV } from '../lib/format';
import { useAuth } from '../lib/auth';
import { useCan } from '../lib/permissions';
import {
  Combo, DateRangePicker, Empty, ErrorBox, Field, Loading, Modal, PageHeader, SearchInput, useConfirm, useDebounced, useFetch, useToast,
} from '../components/ui';
import { AnimatedMoney } from '../components/AnimatedMoney';
import { DataColumn, DataTable } from '../components/DataTable';
import MoreOptions from '../components/MoreOptions';
import { CustomerPaymentReports } from '../components/CustomerPaymentReports';
import { useUiMode } from '../lib/mode';

/**
 * Registrar un cobro (in) o pago (out). Para pagos salientes permite también gastos directos por categoría.
 */
export function PaymentModal({ direction, contactId, docId, onClose, onSaved }: {
  direction: 'in' | 'out'; contactId?: number; docId?: number; onClose: () => void; onSaved: (p: any) => void;
}) {
  const toast = useToast();
  const { isSimple } = useUiMode();
  const isIn = direction === 'in';
  const docBase = isIn ? '/sales/invoice' : '/purchases/bill';
  const { data: contacts, setData: setContacts } = useFetch<any[]>(`/contacts?type=${isIn ? 'client' : 'provider'}`);
  const { data: accounts } = useFetch<any[]>('/bank-accounts');
  const { data: categories } = useFetch<any[]>(isIn ? null : '/expense-categories');
  const [mode, setMode] = useState<'docs' | 'direct'>('docs');
  const [contact, setContact] = useState<number | null>(contactId || null);
  const { data: invoices } = useFetch<any[]>(contact && mode === 'docs' ? `${docBase}?contact_id=${contact}&status=open` : null);
  // Los cobros también saldan notas de débito
  const { data: debitNotes } = useFetch<any[]>(isIn && contact ? `/sales/sales_debit_note?contact_id=${contact}&status=open` : null);
  const docs = invoices && (!isIn || debitNotes) ? [...invoices, ...(debitNotes || [])] : null;
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [simpleDocId, setSimpleDocId] = useState<number>(docId || 0);
  const [direct, setDirect] = useState<{ category_id: number | null; description: string; amount: string }[]>([{ category_id: null, description: '', amount: '' }]);
  const [f, setF] = useState({ account_id: 0, date: today(), method: 'transfer', notes: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const idempotencyKey = useRef(newIdempotencyKey());

  useEffect(() => {
    if (accounts?.length && !f.account_id) setF((p) => ({ ...p, account_id: accounts[0].id }));
  }, [accounts]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (docs && docId) {
      const d = docs.find((x) => x.id === docId);
      if (d) setAmounts({ [d.id]: String(d.balance) });
    }
  }, [docs, docId]);
  useEffect(() => {
    if (isSimple && docs?.length && !simpleDocId) setSimpleDocId(docs[0].id);
  }, [isSimple, docs, simpleDocId]);
  useEffect(() => {
    if (!isSimple || mode !== 'docs' || !simpleDocId) return;
    const selected = docs?.find((d) => d.id === simpleDocId);
    if (selected) setAmounts((current) => current[simpleDocId] ? current : { [simpleDocId]: String(selected.balance) });
  }, [isSimple, mode, simpleDocId, docs]);

  const total = mode === 'docs'
    ? Object.values(amounts).reduce((s, v) => s + (Number(v) || 0), 0)
    : direct.reduce((s, l) => s + (Number(l.amount) || 0), 0);

  const save = async () => {
    setError('');
    const allocations = mode === 'docs'
      ? Object.entries(amounts).filter(([, v]) => Number(v) > 0).map(([id, v]) => ({ doc_id: Number(id), amount: round2(Number(v)) }))
      : direct.filter((l) => l.category_id && Number(l.amount) > 0).map((l) => ({ category_id: l.category_id, description: l.description, amount: round2(Number(l.amount)) }));
    if (!allocations.length) return setError('Indica el monto a pagar.');
    if (mode === 'docs' && !contact) return setError(`Selecciona el ${isIn ? 'cliente' : 'proveedor'}.`);
    setBusy(true);
    try {
      const p = await api.post(`/payments/${direction}`, { ...f, contact_id: contact, allocations }, { idempotencyKey: idempotencyKey.current });
      toast(`${isIn ? 'Cobro' : 'Pago'} ${p.number} registrado`);
      onSaved(p);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal title={isSimple ? (isIn ? 'Registrar cobro' : 'Registrar gasto/pago') : (isIn ? 'Registrar pago recibido' : 'Registrar pago')} size="lg" onClose={onClose}
      footer={<>
        <div className="grow mono" style={{ fontWeight: 700, fontSize: 16 }}>Total: <AnimatedMoney value={total} /></div>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Guardando…' : 'Guardar'}</button>
      </>}>
      <div className="stack">
        <ErrorBox error={error} />
        {!isIn && !docId && (
          <div className="tabs" style={{ marginBottom: 0 }}>
            <button className={mode === 'docs' ? 'active' : ''} onClick={() => setMode('docs')}>Pago a facturas de proveedor</button>
            <button className={mode === 'direct' ? 'active' : ''} onClick={() => setMode('direct')}>Gasto directo (por categoría)</button>
          </div>
        )}
        <div className="grid g2">
          <Field label={isIn ? 'Cliente' : `Proveedor${mode === 'direct' ? ' (opcional)' : ''}`}>
            {contacts ? (
              <Combo items={contacts} value={contact} onChange={(c) => { setContact(c?.id ?? null); setAmounts({}); }}
                label={(c) => c.name} meta={(c) => c.identification || ''} placeholder="Buscar…"
                onCreate={async (t) => {
                  const trimmed = t.trim();
                  if (!trimmed) return;
                  try {
                    const res = await api.post<any>('/contacts', {
                      name: trimmed,
                      is_client: isIn ? 1 : 0,
                      is_provider: isIn ? 0 : 1,
                      id_type: 'RNC',
                    });
                    setContacts((old) => [...(old || []), res]);
                    setContact(res.id);
                    toast(`${isIn ? 'Cliente' : 'Proveedor'} "${trimmed}" creado`);
                  } catch (e: any) {
                    toast(e.message, 'error');
                  }
                }} />
            ) : <input className="input" disabled />}
          </Field>
          <Field label="Cuenta bancaria o caja">
            <select className="input" value={f.account_id} onChange={(e) => setF({ ...f, account_id: Number(e.target.value) })}>
              {(accounts || []).map((a) => <option key={a.id} value={a.id}>{a.name} ({money(a.balance)})</option>)}
            </select>
          </Field>
          <Field label="Fecha"><input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Método de pago">
            <select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              {Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        </div>

        {mode === 'docs' ? (
          !contact ? <div className="alert info">Selecciona un {isIn ? 'cliente' : 'proveedor'} para ver sus facturas pendientes.</div>
            : !docs ? <Loading /> : !docs.length ? <div className="alert info">Este {isIn ? 'cliente' : 'proveedor'} no tiene facturas pendientes.</div> : isSimple ? <>
              <div className="grid g2">
                <Field label="Factura a aplicar">
                  <select className="input" value={simpleDocId || ''} onChange={(e) => { const id = Number(e.target.value); setSimpleDocId(id); const selected = docs.find((d) => d.id === id); setAmounts(selected ? { [id]: String(selected.balance) } : {}); }}>
                    {docs.map((d) => <option key={d.id} value={d.id}>{d.ncf || d.number} · saldo {money(d.balance)}</option>)}
                  </select>
                </Field>
                <Field label="Monto a aplicar"><input className="input num" type="number" min={0} max={docs.find((d) => d.id === simpleDocId)?.balance} step="any" value={amounts[simpleDocId] ?? ''} onChange={(e) => setAmounts({ [simpleDocId]: e.target.value })} /></Field>
              </div>
              <MoreOptions><div className="small muted" style={{ marginBottom: 8 }}>Aplicar el pago a varias facturas</div><AllocationTable docs={docs} amounts={amounts} setAmounts={setAmounts} /></MoreOptions>
            </> : (
              <AllocationTable docs={docs} amounts={amounts} setAmounts={setAmounts} />
            )
        ) : (
          <>
            <div className="table-wrap">
              <table className="table doc-lines">
                <thead><tr><th style={{ width: '38%' }}>Categoría de gasto</th><th>Descripción</th><th className="num" style={{ width: 140 }}>Monto</th><th style={{ width: 44 }} /></tr></thead>
                <tbody>
                  {direct.map((l, idx) => {
                    const upd = (p: any) => setDirect(direct.map((x, i) => (i === idx ? { ...x, ...p } : x)));
                    return (
                      <tr key={idx}>
                        <td><select className="input sm" value={l.category_id || ''} onChange={(e) => upd({ category_id: Number(e.target.value) || null })}>
                          <option value="">Selecciona…</option>
                          {(categories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select></td>
                        <td><input className="input sm" value={l.description} onChange={(e) => upd({ description: e.target.value })} /></td>
                        <td><input className="input sm num" type="number" min={0} step="any" value={l.amount} onChange={(e) => upd({ amount: e.target.value })} /></td>
                        <td><button className="btn ghost icon sm" aria-label="Quitar" disabled={direct.length === 1} onClick={() => setDirect(direct.filter((_, i) => i !== idx))}><Trash2 size={15} /></button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div><button className="btn sm" onClick={() => setDirect([...direct, { category_id: null, description: '', amount: '' }])}><Plus size={15} /> Agregar línea</button></div>
          </>
        )}
        {isSimple ? <MoreOptions><Field label="Referencia detallada / observaciones"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field></MoreOptions>
          : <Field label="Observaciones"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>}
      </div>
    </Modal>
  );
}

function AllocationTable({ docs, amounts, setAmounts }: { docs: any[]; amounts: Record<number, string>; setAmounts: (amounts: Record<number, string>) => void }) {
  return <div className="table-wrap">
    <table className="table">
      <thead><tr><th>Factura</th><th>Vence</th><th className="num">Total</th><th className="num">Saldo</th><th className="num" style={{ width: 160 }}>Monto a pagar</th></tr></thead>
      <tbody>{docs.map((d) => <tr key={d.id}>
        <td>{d.ncf || d.number}</td><td>{fdate(d.due_date)}</td><td className="num">{money(d.total)}</td><td className="num">{money(d.balance)}</td>
        <td><div className="row" style={{ gap: 4 }}>
          <input className="input sm num" type="number" min={0} max={d.balance} step="any" value={amounts[d.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [d.id]: e.target.value })} />
          <button className="btn ghost sm" title="Saldar" onClick={() => setAmounts({ ...amounts, [d.id]: String(d.balance) })}>Total</button>
        </div></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function PaymentsList({ direction }: { direction: 'in' | 'out' }) {
  const { isSimple } = useUiMode();
  const can = useCan(); const writable = can(direction === 'in' ? 'sales' : 'purchases', 'write');
  const nav = useNavigate();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const page = Math.max(1, Number(sp.get('page')) || 1);
  const sizeValue = Number(sp.get('size')) || 25;
  const size = [25, 50, 100].includes(sizeValue) ? sizeValue : 25;
  const sort = sp.get('sort') || '';
  const dir = sp.get('dir') === 'asc' ? 'asc' : 'desc';
  const q = sp.get('q') || '';
  const from = sp.get('from') || '';
  const to = sp.get('to') || '';
  const accountId = sp.get('account_id') || '';
  const [searchText, setSearchText] = useState(q);
  const debouncedSearch = useDebounced(searchText);
  const { data: accounts } = useFetch<any[]>('/bank-accounts');
  const isIn = direction === 'in';
  const { data: pendingReports, reload: reloadPendingReports } = useFetch<{ count: number }>(isIn ? '/payment-reports/pending-count' : null);
  const [tab, setTab] = useState<'registered' | 'reported'>(sp.get('tab') === 'reportados' ? 'reported' : 'registered');
  const [rows, setRows] = useState<any[] | null>(null);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<any>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [open, setOpen] = useState(sp.get('nuevo') === '1');
  useEffect(() => { if (sp.get('nuevo')) { if (writable) setOpen(true); setSp({}, { replace: true }); } }, [sp, writable]); // eslint-disable-line react-hooks/exhaustive-deps
  const updateParams = (changes: Record<string, string | number | null>, resetPage = false) => {
    const next = new URLSearchParams(sp);
    if (resetPage) next.delete('page');
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    setSp(next);
  };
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
    const filters = { q, from, to, account_id: accountId };
    Promise.all([
      api.getPage<any>(`/payments/${direction}${qs({ limit: size, offset: (page - 1) * size, sort, dir, ...filters })}`),
      api.get<any>(`/payments/${direction}/summary${qs(filters)}`),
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
  }, [direction, page, size, sort, dir, q, from, to, accountId, reloadKey]);
  const reload = () => setReloadKey((key) => key + 1);
  const base = direction === 'in' ? '/ingresos/pagos' : '/gastos/pagos';
  const amountTotal = Number(summary?.total || 0);
  const activeCount = Number(summary?.count || 0);
  const voidCount = Math.max(0, total - activeCount);
  const columns: DataColumn<any>[] = [
    { key: 'number', label: 'Comprobante', sortable: true, render: (p) => <div className="payment-number-cell">
      <span className="payment-number">{p.number}</span>
      {p.kind === 'advance' && <span className="badge payment-advance">Anticipo</span>}
    </div> },
    { key: 'contact_name', label: 'Beneficiario / Contacto', sortable: true, render: (p) => <span className="payment-contact">{p.contact_name || '—'}</span> },
    { key: 'date', label: 'Fecha', className: 'nowrap mono', sortable: true, render: (p) => fdate(p.date) },
    { key: 'account_name', label: 'Cuenta Destino', render: (p) => <span className="badge-tag payment-account">{p.account_name}</span> },
    { key: 'method', label: 'Método', render: (p) => <span className="muted small">{PAYMENT_METHODS[p.method] || p.method}</span> },
    { key: 'amount', label: 'Monto', className: 'num', sortable: true, render: (p) => <span className={`mono font-semibold ${p.status === 'void' ? 'payment-void-amount' : isIn ? 'payment-in-amount' : ''}`}>
      <AnimatedMoney value={p.amount} />
    </span> },
    { key: 'status', label: 'Estado', render: (p) => p.status === 'void'
      ? <span className="badge danger payment-status">Anulado</span>
      : <span className="badge success payment-status">Registrado</span> },
    {
      key: 'actions', label: '', className: 'num',
      render: (p) => (
        <button
          type="button"
          className="btn ghost icon sm"
          title="Ver o imprimir comprobante"
          onClick={(e) => {
            e.stopPropagation();
            nav(`${base}/${p.id}`);
          }}
        >
          <Printer size={15} />
        </button>
      ),
    },
  ];

  const exportPaymentsCSV = () => {
    if (!rows || !rows.length) return;
    const cols = [
      { key: 'number', label: 'Número' },
      { key: 'date', label: 'Fecha' },
      { key: 'contact_name', label: isIn ? 'Cliente' : 'Proveedor' },
      { key: 'account_name', label: 'Cuenta' },
      { key: 'method', label: 'Método' },
      { key: 'amount', label: 'Monto' },
      { key: 'status', label: 'Estado' },
    ];
    downloadText(`comprobantes_${direction}_${today()}.csv`, toCSV(rows, cols), 'text/csv');
    toast('Listado de comprobantes exportado a CSV');
  };

  return (
    <>
      <PageHeader
        title={isIn ? 'Recibos de Caja (Cobros)' : 'Comprobantes de Egreso (Pagos)'}
        sub={isIn ? 'Gestión y control de pagos recibidos de clientes' : 'Comprobantes de desembolso a proveedores y gastos'}
        actions={
          <div className="row wrap" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn"
              onClick={exportPaymentsCSV}
              disabled={!rows?.length}
              title="Exportar listado a CSV"
            >
              <Download size={15} /> Exportar CSV
            </button>
            {writable && (
              <button className="btn primary" onClick={() => setOpen(true)}>
                <Plus size={16} /> {isIn ? 'Nuevo cobro' : (isSimple ? 'Nuevo gasto' : 'Nuevo pago')}
              </button>
            )}
          </div>
        }
      />

      {isIn && (
        <div className="tabs" style={{ marginBottom: 16 }}>
          <button
            type="button"
            className={tab === 'registered' ? 'active' : ''}
            onClick={() => {
              setTab('registered');
              updateParams({ tab: null });
            }}
          >
            Recibos de Caja (Registrados)
          </button>
          <button
            type="button"
            className={tab === 'reported' ? 'active' : ''}
            onClick={() => {
              setTab('reported');
              updateParams({ tab: 'reportados' });
            }}
          >
            Reportes del Portal Digital
            {!!pendingReports?.count && pendingReports.count > 0 && (
              <span className="badge warning" style={{ marginLeft: 8, padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700 }}>
                {pendingReports.count}
              </span>
            )}
          </button>
        </div>
      )}

      {isIn && tab === 'reported' ? (
        <CustomerPaymentReports onApproveSuccess={() => { reload(); reloadPendingReports(); }} />
      ) : (
        <>
          <div className="doc-kpis-bar payments-kpis">
        <div className={`card doc-kpi-card ${isIn ? 'payment-kpi-in' : 'payment-kpi-out'}`}>
          <div className="doc-kpi-label">{isIn ? 'Total Recaudado' : 'Total Desembolsado'}</div>
          <div className={`doc-kpi-value mono ${isIn ? 'payment-kpi-in-value' : 'payment-kpi-out-value'}`}><AnimatedMoney value={amountTotal} /></div>
          <div className="doc-kpi-sub muted">{activeCount} comprobantes activos</div>
        </div>
        <div className="card doc-kpi-card payment-kpi-neutral">
          <div className="doc-kpi-label">Volumen Operativo</div>
          <div className="doc-kpi-value mono">{total.toLocaleString('es-DO')}</div>
          <div className="doc-kpi-sub muted">Comprobantes emitidos en total</div>
        </div>
        <div className={`card doc-kpi-card ${voidCount > 0 ? 'payment-kpi-void' : 'payment-kpi-in'}`}>
          <div className="doc-kpi-label">Comprobantes Anulados</div>
          <div className={`doc-kpi-value mono ${voidCount > 0 ? 'payment-kpi-void-value' : 'payment-kpi-in-value'}`}>
            {voidCount}
          </div>
          <div className="doc-kpi-sub muted">{voidCount > 0 ? 'Sin efecto contable' : '100% de transacciones válidas'}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-head doc-list-head">
          <div className="row wrap doc-filter-actions" style={{ width: '100%', justifyContent: 'space-between' }}>
            <div className="row wrap" style={{ gap: 8 }}>
              {accounts && accounts.length > 0 && (
                <select className="input" style={{ width: 'auto', minWidth: 180 }} value={accountId} onChange={(e) => updateParams({ account_id: e.target.value }, true)} aria-label="Filtrar por cuenta">
                  <option value="">Todas las cuentas</option>
                  {accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              )}
              <DateRangePicker
                from={from}
                to={to}
                onFromChange={(v) => updateParams({ from: v }, true)}
                onToChange={(v) => updateParams({ to: v }, true)}
                onClear={() => updateParams({ from: '', to: '' }, true)}
                fromAriaLabel="Fecha desde"
                toAriaLabel="Fecha hasta"
              />
            </div>
            <SearchInput value={searchText} onChange={setSearchText} placeholder={`Número o ${direction === 'in' ? 'cliente' : 'proveedor'}…`} />
          </div>
        </div>
        <ErrorBox error={error} />
        {loading && !rows ? <Loading /> : !loading && !rows?.length ? (
          <Empty icon={<Wallet size={44} />} title="Sin pagos registrados" action={writable ? <button className="btn primary" onClick={() => setOpen(true)}><Plus size={16} /> Registrar</button> : undefined} />
        ) : (
          <DataTable rows={rows || []} columns={columns} total={total} page={page} size={size}
            sort={sort} dir={dir} loading={loading}
            onPage={(nextPage) => updateParams({ page: nextPage })}
            onSize={(nextSize) => updateParams({ size: nextSize }, true)}
            onSort={(key) => updateParams({ sort: key, dir: sort === key && dir === 'asc' ? 'desc' : 'asc' }, true)}
            rowClassName={(p) => p.status === 'void' ? 'payment-row-void' : undefined}
            onRowClick={(p) => nav(`${base}/${p.id}`)} />
        )}
      </div>
        </>
      )}
      {writable && open && <PaymentModal direction={direction} onClose={() => setOpen(false)} onSaved={(p) => { setOpen(false); reload(); nav(`${base}/${p.id}`); }} />}
    </>
  );
}

export function PaymentView({ direction }: { direction: 'in' | 'out' }) {
  const can = useCan(); const writable = can(direction === 'in' ? 'sales' : 'purchases', 'write');
  const { id } = useParams();
  const toast = useToast();
  const { company } = useAuth();
  const { confirm, dialog } = useConfirm();
  const { data: p, error, reload } = useFetch<any>(`/payments/${direction}/${id}`);
  const [format, setFormat] = useState<'letter' | 'ticket'>('letter');

  if (error) return <ErrorBox error={error} />;
  if (!p) return <Loading />;
  const isIn = direction === 'in';

  const voidIt = async () => {
    if (!(await confirm('¿Anular este pago? Los documentos asociados volverán a quedar pendientes.'))) return;
    try {
      await api.post(`/payments/${direction}/${p.id}/void`);
      toast('Pago anulado');
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const printReceipt = () => {
    if (format === 'ticket') {
      document.body.classList.add('ticket-print-active');
      window.print();
      document.body.classList.remove('ticket-print-active');
    } else {
      window.print();
    }
  };

  const shareReceiptWhatsApp = () => {
    const rawPhone = p.contact_phone || p.contact_mobile || '';
    const cleanPhone = rawPhone.replace(/\D/g, '');
    const wa = cleanPhone.length === 10 ? `1${cleanPhone}` : cleanPhone;
    let text = `Estimado/a *${p.contact_name || ''}*, le confirmamos que hemos registrado su pago de *${money(p.amount)}* mediante *${PAYMENT_METHODS[p.method] || p.method}*.\n\n`;
    text += `*Recibo de Caja:* ${p.number}\n*Fecha:* ${fdate(p.date)}\n*Empresa:* ${company?.name || 'CUÁDRATE'}\n\n`;
    text += `¡Muchas gracias por su preferencia!`;
    const url = wa ? `https://wa.me/${wa}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  };

  return (
    <>
      <div className="page-head no-print">
        <div>
          <div className="small">
            <Link to={isIn ? '/ingresos/pagos' : '/gastos/pagos'}>
              ← Volver a {isIn ? 'Recibos de caja' : 'Comprobantes de egreso'}
            </Link>
          </div>
          <h1 style={{ marginTop: 4 }}>
            {isIn ? 'Recibo de Caja' : 'Comprobante de Egreso'} {p.number}
          </h1>
        </div>

        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          {/* Selector de formato Carta vs Ticket */}
          <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
            <button
              type="button"
              className={format === 'letter' ? 'active' : ''}
              onClick={() => setFormat('letter')}
            >
              Carta (8.5x11)
            </button>
            <button
              type="button"
              className={format === 'ticket' ? 'active' : ''}
              onClick={() => setFormat('ticket')}
            >
              Ticket POS (80mm)
            </button>
          </div>

          {isIn && (
            <button
              type="button"
              className="btn btn-whatsapp"
              onClick={shareReceiptWhatsApp}
              title="Compartir recibo por WhatsApp"
            >
              <MessageCircle size={15} /> WhatsApp
            </button>
          )}

          {writable && p.status !== 'void' && (
            <button type="button" className="btn danger" onClick={voidIt}>
              <Ban size={15} /> Anular comprobante
            </button>
          )}

          <button type="button" className="btn primary" onClick={printReceipt}>
            <Printer size={15} /> Imprimir {format === 'ticket' ? 'Ticket' : 'Recibo'}
          </button>
        </div>
      </div>

      {format === 'ticket' ? (
        /* Vista Formato Ticket Térmico 80mm */
        <div className="receipt-ticket-wrapper">
          <div className="receipt-ticket">
            <div className="receipt-ticket-center">
              {company?.logo && (
                <img
                  src={company.logo}
                  alt={company.name}
                  style={{ height: 36, marginBottom: 4, objectFit: 'contain' }}
                />
              )}
              <div style={{ fontWeight: 'bold', fontSize: 14 }}>{company?.name || 'CUÁDRATE'}</div>
              {company?.rnc && <div>RNC: {formatRnc(company.rnc)}</div>}
              {company?.address && <div style={{ fontSize: 11 }}>{company.address}</div>}
              {company?.phone && <div style={{ fontSize: 11 }}>Tel: {company.phone}</div>}

              <div className="receipt-ticket-divider" />
              <div style={{ fontWeight: 'bold', fontSize: 13 }}>
                {isIn ? 'RECIBO DE CAJA' : 'COMPROBANTE DE EGRESO'}
              </div>
              <div className="mono font-semibold">{p.number}</div>
              <div>Fecha: {fdate(p.date)}</div>
              <div style={{ marginTop: 2 }}>
                Estado: <strong>{p.status === 'void' ? 'ANULADO' : 'APLICADO'}</strong>
              </div>
            </div>

            <div className="receipt-ticket-divider" />
            <div>
              <strong>{isIn ? 'Recibido de:' : 'Pagado a:'}</strong>
            </div>
            <div style={{ fontWeight: 600 }}>{p.contact_name || 'Consumidor final'}</div>
            {p.contact_identification && (
              <div style={{ fontSize: 11 }}>
                ID/RNC: <span className="mono">{formatRnc(p.contact_identification)}</span>
              </div>
            )}

            <div className="receipt-ticket-divider" />
            <div>
              <strong>Concepto / Documentos:</strong>
            </div>
            {p.allocations?.map((a: any) => (
              <div key={a.id} className="receipt-ticket-row">
                <span>{a.sales_number || a.purchase_ncf || a.purchase_number || a.category_name || 'Pago'}</span>
                <span className="mono">{money(a.amount)}</span>
              </div>
            ))}

            <div className="receipt-ticket-divider" />
            <div className="receipt-ticket-row receipt-ticket-total">
              <span>TOTAL {isIn ? 'COBRADO' : 'PAGADO'}:</span>
              <span className="mono">{money(p.amount)}</span>
            </div>
            <div className="receipt-ticket-row" style={{ fontSize: 11 }}>
              <span>Método:</span>
              <span>{PAYMENT_METHODS[p.method] || p.method}</span>
            </div>
            <div className="receipt-ticket-row" style={{ fontSize: 11 }}>
              <span>Cuenta/Caja:</span>
              <span>{p.account_name}</span>
            </div>
            {p.notes && (
              <div style={{ fontSize: 11, marginTop: 4, fontStyle: 'italic' }}>
                Nota: {p.notes}
              </div>
            )}

            <div className="receipt-ticket-divider" />
            <div className="receipt-ticket-center" style={{ marginTop: 14, fontSize: 11 }}>
              <div>_________________________________</div>
              <div style={{ marginTop: 2 }}>Firma y Sello de Recibido</div>
              <div style={{ marginTop: 10, fontWeight: 'bold' }}>¡Gracias por su preferencia!</div>
            </div>
          </div>
        </div>
      ) : (
        /* Vista Formato Carta 8.5x11 Estándar */
        <div className="paper">
          <div className="doc-head">
            <div>
              {company?.logo && <img src={company.logo} alt={company.name} className="doc-company-logo" />}
              <h2 className="doc-company-name">{company?.name || 'CUÁDRATE'}</h2>
              {company?.rnc && <div className="doc-rnc-pill">RNC: {formatRnc(company.rnc)}</div>}
              <div className="doc-company-info">
                {company?.address && <div>{company.address}</div>}
                {(company?.phone || company?.email) && (
                  <div>{[company.phone, company.email].filter(Boolean).join(' · ')}</div>
                )}
              </div>
            </div>
            <div className="doc-fiscal-box">
              <div className="doc-fiscal-tag">{isIn ? 'Recibo de Caja' : 'Comprobante de Egreso'}</div>
              <div className="doc-ncf-title mono">{p.number}</div>
              <div className="doc-validity">
                Fecha de operación: <span className="mono">{fdate(p.date)}</span>
              </div>
              <div className="doc-stamp-wrap">
                {p.status === 'void' ? (
                  <span className="stamp-void">ANULADO</span>
                ) : (
                  <span className="stamp-paid">REGISTRADO</span>
                )}
              </div>
            </div>
          </div>

          <div className="doc-meta-cards">
            <div className="doc-meta-card">
              <div className="doc-meta-card-title">{isIn ? 'Recibido de:' : 'Pagado a:'}</div>
              <div className="doc-meta-contact-name">{p.contact_name || 'Sin especificar'}</div>
              {p.contact_identification && (
                <div style={{ marginTop: 4 }}>
                  <span className="doc-rnc-badge">ID: {formatRnc(p.contact_identification)}</span>
                </div>
              )}
            </div>
            <div className="doc-meta-card">
              <div className="doc-meta-card-title">Detalles de la Transacción</div>
              <div className="doc-meta-details-grid">
                <span className="muted">Cuenta:</span>
                <span style={{ fontWeight: 600 }}>{p.account_name}</span>
                <span className="muted">Método:</span>
                <span>{PAYMENT_METHODS[p.method] || p.method}</span>
                <span className="muted">Fecha:</span>
                <span className="mono">{fdate(p.date)}</span>
              </div>
            </div>
          </div>

          <div className="table-wrap" style={{ margin: '20px 0' }}>
            <table className="table doc-lines">
              <thead>
                <tr>
                  <th>Concepto / Documento Aplicado</th>
                  <th className="num">Total Documento</th>
                  <th className="num">Monto Aplicado</th>
                </tr>
              </thead>
              <tbody>
                {p.allocations.map((a: any) => (
                  <tr key={a.id}>
                    <td>
                      {a.sales_number ? (
                        <Link to={`/ingresos/facturas/${a.sales_doc_id}`} style={{ fontWeight: 600 }}>
                          Factura de venta {a.sales_number}
                        </Link>
                      ) : a.purchase_number ? (
                        <Link to={`/gastos/facturas/${a.purchase_doc_id}`} style={{ fontWeight: 600 }}>
                          Factura de compra {a.purchase_ncf || a.purchase_number}
                        </Link>
                      ) : (
                        <span>{a.category_name}{a.description ? ` · ${a.description}` : ''}</span>
                      )}
                    </td>
                    <td className="num">
                      <span className="mono">
                        {a.sales_total ? money(a.sales_total) : a.purchase_total ? money(a.purchase_total) : '—'}
                      </span>
                    </td>
                    <td className="num">
                      <span className="mono font-semibold">{money(a.amount)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
            <div className="doc-totals-box" style={{ width: 280 }}>
              <div className="row" style={{ justifyContent: 'space-between', fontSize: 16, fontWeight: 750, color: 'var(--brand)' }}>
                <span>Total Aplicado:</span>
                <span className="mono"><AnimatedMoney value={p.amount} /></span>
              </div>
            </div>
          </div>

          {p.notes && (
            <div style={{ marginTop: 24, padding: '12px 16px', background: 'var(--slate-50)', borderRadius: 'var(--radius-md)', border: '1px solid var(--line)' }}>
              <div className="muted small" style={{ fontWeight: 600, textTransform: 'uppercase', marginBottom: 4 }}>Observaciones:</div>
              <div style={{ fontSize: 13 }}>{p.notes}</div>
            </div>
          )}
        </div>
      )}
      {dialog}
    </>
  );
}
