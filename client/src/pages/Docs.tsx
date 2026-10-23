import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Ban, CheckCircle2, ChevronDown, Clock, Copy, FileSpreadsheet, FileText,
  Filter, Link2, MoreHorizontal, Pencil, Plus, Printer, Trash2, TrendingUp, Undo2, Wallet,
} from 'lucide-react';
import { api, qs } from '../lib/api';
import { DOC_LABELS, EXPENSE_TYPES, fdate, fdatetime, formatRnc, invoiceReturnState, money, num, PAYMENT_METHODS, today } from '../lib/format';
import { apiBase, kindOf } from '../lib/docs';
import { useAuth } from '../lib/auth';
import {
  DateRangePicker, Empty, ErrorBox, Loading, Modal, PageHeader, SearchInput, StatusBadge, useConfirm, useDebounced, useFetch, useToast,
} from '../components/ui';
import { AnimatedMoney } from '../components/AnimatedMoney';
import { PaymentModal } from './Payments';
import { EcfPanel, useQr } from '../components/Ecf';
import { copyShareLink, DocEvents, SendDocActions } from '../components/SendDoc';
import { ApplyAdvanceButton } from './Advances';
import { EcfInboxModal } from '../components/EcfInboxModal';
import { ReturnModal } from '../components/ReturnModal';
import { useCan } from '../lib/permissions';
import { DataTable, DataColumn } from '../components/DataTable';
import { avatarClass, initials } from '../lib/initials.mjs';

const STATUS_TABS: Record<string, [string, string][]> = {
  invoice: [['', 'Todas'], ['open', 'Por cobrar'], ['overdue', 'Vencidas'], ['closed', 'Cobradas'], ['returned', 'Devueltas'], ['draft', 'Borradores'], ['void', 'Anuladas']],
  bill: [['', 'Todas'], ['open', 'Por pagar'], ['overdue', 'Vencidas'], ['closed', 'Pagadas'], ['void', 'Anuladas']],
  quote: [['', 'Todas'], ['open', 'Pendientes'], ['closed', 'Facturadas'], ['void', 'Anuladas']],
  order: [['', 'Todas'], ['open', 'Pendientes'], ['closed', 'Facturadas'], ['void', 'Anuladas']],
  purchase_order: [['', 'Todas'], ['open', 'Pendientes'], ['closed', 'Facturadas'], ['void', 'Anuladas']],
  credit_note: [['', 'Todas'], ['closed', 'Aplicadas'], ['void', 'Anuladas']],
  remission: [['', 'Todos'], ['open', 'Sin facturar'], ['closed', 'Facturados'], ['void', 'Anulados']],
  minor_expense: [['', 'Todos'], ['closed', 'Pagados'], ['void', 'Anulados']],
  debit_note: [['', 'Todas'], ['closed', 'Aplicadas'], ['void', 'Anuladas']],
  sales_debit_note: [['', 'Todas'], ['open', 'Por cobrar'], ['overdue', 'Vencidas'], ['closed', 'Cobradas'], ['void', 'Anuladas']],
};

export function DocList({ type }: { type: string }) {
  const can = useCan(); const writable = can(type === 'bill' || type === 'purchase_order' || type === 'minor_expense' || type === 'debit_note' ? 'purchases' : 'sales', 'write');
  const nav = useNavigate();
  const label = DOC_LABELS[type];
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const sizeValue = Number(params.get('size')) || 25;
  const size = [25, 50, 100].includes(sizeValue) ? sizeValue : 25;
  const sort = params.get('sort') || '';
  const dir = params.get('dir') === 'asc' ? 'asc' : 'desc';
  const status = params.get('status') || '';
  const q = params.get('q') || '';
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const [searchText, setSearchText] = useState(q);
  const [ecfInboxOpen, setEcfInboxOpen] = useState(false);
  const debouncedSearch = useDebounced(searchText);
  const [rows, setRows] = useState<any[] | null>(null);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<any>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const updateParams = (changes: Record<string, string | number | null>, resetPage = false) => {
    const next = new URLSearchParams(params);
    if (resetPage) next.delete('page');
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    setParams(next);
  };
  useEffect(() => setSearchText(q), [q]);
  useEffect(() => {
    if (searchText === debouncedSearch && debouncedSearch !== q) {
      updateParams({ q: debouncedSearch }, true);
    }
  }, [debouncedSearch, searchText, q]);
  const filterQuery = qs({ q, status, from, to });
  const reload = () => setReloadKey((key) => key + 1);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      api.getPage<any>(`${apiBase(type)}${qs({ limit: size, offset: (page - 1) * size, sort, dir, q, status, from, to })}`),
      api.get<any>(`${apiBase(type)}/summary${filterQuery}`),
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
  }, [type, page, size, sort, dir, q, status, from, to, reloadKey]);
  const isPayable = type === 'invoice' || type === 'bill' || type === 'sales_debit_note';
  const sum = (key: string) => Number(summary?.[key] || 0);
  const overdueCount = sum('overdue_count');
  const openCount = sum('open_count');
  const closedCount = sum('closed_count');
  const columns: DataColumn<any>[] = [
    {
      key: 'number', label: 'Número', className: 'nowrap', sortable: true,
      render: (d) => <>
        <div className="mono font-semibold doc-number">{d.ncf || d.number || 'Borrador'}</div>
        {d.ncf && d.number && d.number !== d.ncf && <div className="muted small mono">Int. {d.number}</div>}
      </>,
    },
    {
      key: 'contact_name', label: kindOf(type) === 'sales' ? 'Cliente' : 'Proveedor', sortable: true,
      render: (d) => <>
        <span className={avatarClass(d.contact_name)} aria-hidden="true">{initials(d.contact_name)}</span>
        <div className="doc-contact">{d.contact_name}</div>
        {d.contact_identification && <div className="muted small mono">{d.contact_identification}</div>}
      </>,
    },
    { key: 'date', label: 'Fecha', className: 'nowrap mono', sortable: true, render: (d) => fdate(d.date) },
  ];
  if (type !== 'credit_note' && type !== 'debit_note') {
    columns.push({ key: 'due_date', label: type === 'quote' ? 'Válida hasta' : 'Vencimiento', className: 'nowrap mono', sortable: true, render: (d) => fdate(d.due_date) });
  }
  columns.push({ key: 'total', label: 'Total', className: 'num mono font-semibold', sortable: true, render: (d) => money(d.total) });
  if (isPayable) {
    columns.push({ key: 'paid', label: type === 'bill' ? 'Pagado' : 'Cobrado', className: 'num mono', render: (d) => <span className={d.paid > 0 ? 'doc-paid' : undefined}>{money(d.paid)}</span> });
    columns.push({ key: 'balance', label: `Por ${type === 'bill' ? 'pagar' : 'cobrar'}`, className: 'num mono', sortable: true, render: (d) => <span className={d.balance > 0 ? 'doc-balance' : undefined}>{money(d.status === 'void' ? 0 : d.balance)}</span> });
  }
  columns.push({ key: 'status', label: 'Estado', render: (d) => <StatusBadge status={d.status} due={d.due_date} type={type} credited={d.credit_total} total={d.total} /> });
  const footer = <tr className="datatable-total-row">
    <td colSpan={type === 'credit_note' || type === 'debit_note' ? 3 : 4} className="muted">{total} documento(s) listado(s)</td>
    <td className="num mono font-semibold"><AnimatedMoney value={sum('total')} /></td>
    {isPayable && <td className="num mono doc-paid"><AnimatedMoney value={sum('paid')} /></td>}
    {isPayable && <td className="num mono doc-balance"><AnimatedMoney value={sum('balance')} /></td>}
    <td />
  </tr>;

  return (
    <>
      <PageHeader
        title={label.many}
        actions={
          <div className="row wrap">
            {type === 'bill' && (
              <button className="btn outline" onClick={() => setEcfInboxOpen(true)}>
                <FileText size={16} /> Bandeja e-CF
              </button>
            )}
            {writable && <button className="btn primary" data-tour="doc-new" onClick={() => nav(`${label.path}/nueva`)}>
              <Plus size={16} /> Nueva {label.one.toLowerCase()}
            </button>}
          </div>
        }
      />

      <div className="doc-kpis-bar">
        {isPayable ? (
          <>
            <div className="card doc-kpi-card doc-kpi-neutral">
              <div className="doc-kpi-label">{type === 'invoice' ? 'Total Facturado' : type === 'sales_debit_note' ? 'Total en Notas Débito' : 'Total en Compras'}</div>
              <div className="doc-kpi-value mono"><AnimatedMoney value={sum('total')} /></div>
              <div className="doc-kpi-sub muted">{sum('count')} documento(s) vigentes</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-paid">
              <div className="doc-kpi-label">{type === 'bill' ? 'Total Pagado' : 'Cobrado Recibido'}</div>
              <div className="doc-kpi-value mono doc-kpi-paid-value"><AnimatedMoney value={sum('paid')} /></div>
              <div className="doc-kpi-sub muted">Liquidado en tesorería</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-balance">
              <div className="doc-kpi-label">{type === 'bill' ? 'Cuentas por Pagar' : 'Balance por Cobrar'}</div>
              <div className="doc-kpi-value mono doc-kpi-balance-value"><AnimatedMoney value={sum('balance')} /></div>
              <div className="doc-kpi-sub muted">{openCount} comprobante(s) abiertos</div>
            </div>
            <div className={`card doc-kpi-card ${overdueCount > 0 ? 'doc-kpi-overdue' : 'doc-kpi-neutral'}`}>
              <div className="doc-kpi-label">{type === 'bill' ? 'Vencidos a Proveedores' : 'Comprobantes Vencidos'}</div>
              <div className={`doc-kpi-value mono ${overdueCount > 0 ? 'doc-kpi-overdue-value' : ''}`}>{overdueCount}</div>
              <div className="doc-kpi-sub muted">{overdueCount > 0 ? 'Requiere seguimiento' : 'Al día'}</div>
            </div>
          </>
        ) : type === 'credit_note' ? (
          <>
            <div className="card doc-kpi-card doc-kpi-neutral">
              <div className="doc-kpi-label">Total Acreditado</div>
              <div className="doc-kpi-value mono"><AnimatedMoney value={sum('total')} /></div>
              <div className="doc-kpi-sub muted">{sum('count')} nota(s) de crédito activas</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-paid">
              <div className="doc-kpi-label">Notas Aplicadas</div>
              <div className="doc-kpi-value mono doc-kpi-paid-value">{closedCount}</div>
              <div className="doc-kpi-sub muted">Acreditadas a facturas de clientes</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-conversion">
              <div className="doc-kpi-label">Efectividad de Emisión</div>
              <div className="doc-kpi-value mono doc-kpi-conversion-value">{sum('count') > 0 ? `${Math.round((closedCount / sum('count')) * 100)}%` : '100%'}</div>
              <div className="doc-kpi-sub muted">Comprobantes válidos sin anular</div>
            </div>
          </>
        ) : type === 'remission' ? (
          <>
            <div className="card doc-kpi-card doc-kpi-neutral">
              <div className="doc-kpi-label">Total Conduces Emitidos</div>
              <div className="doc-kpi-value mono">{sum('count')}</div>
              <div className="doc-kpi-sub muted">Guías de despacho despachadas</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-paid">
              <div className="doc-kpi-label">Conduces Facturados</div>
              <div className="doc-kpi-value mono doc-kpi-paid-value">{closedCount}</div>
              <div className="doc-kpi-sub muted">Mercancía ya liquidada en factura</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-conversion">
              <div className="doc-kpi-label">Pendientes de Facturación</div>
              <div className="doc-kpi-value mono doc-kpi-conversion-value">{openCount}</div>
              <div className="doc-kpi-sub muted">Mercancía entregada pendiente de cobro</div>
            </div>
          </>
        ) : type === 'quote' ? (
          <>
            <div className="card doc-kpi-card doc-kpi-neutral">
              <div className="doc-kpi-label">Volumen Cotizado</div>
              <div className="doc-kpi-value mono"><AnimatedMoney value={sum('total')} /></div>
              <div className="doc-kpi-sub muted">{sum('count')} cotizaciones emitidas</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-paid">
              <div className="doc-kpi-label">Aceptadas y Facturadas</div>
              <div className="doc-kpi-value mono doc-kpi-paid-value">{closedCount}</div>
              <div className="doc-kpi-sub muted">Conversiones a ventas efectivas</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-conversion">
              <div className="doc-kpi-label">Cotizaciones Abiertas</div>
              <div className="doc-kpi-value mono doc-kpi-conversion-value">{openCount}</div>
              <div className="doc-kpi-sub muted">En seguimiento y negociación</div>
            </div>
          </>
        ) : type === 'order' ? (
          <>
            <div className="card doc-kpi-card doc-kpi-neutral">
              <div className="doc-kpi-label">Volumen en Órdenes</div>
              <div className="doc-kpi-value mono"><AnimatedMoney value={sum('total')} /></div>
              <div className="doc-kpi-sub muted">{sum('count')} pedidos registrados</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-paid">
              <div className="doc-kpi-label">Completadas y Facturadas</div>
              <div className="doc-kpi-value mono doc-kpi-paid-value">{closedCount}</div>
              <div className="doc-kpi-sub muted">Despachadas con factura</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-conversion">
              <div className="doc-kpi-label">Pendientes de Facturación</div>
              <div className="doc-kpi-value mono doc-kpi-conversion-value">{openCount}</div>
              <div className="doc-kpi-sub muted">Abiertas para despacho comercial</div>
            </div>
          </>
        ) : (
          <>
            <div className="card doc-kpi-card doc-kpi-neutral">
              <div className="doc-kpi-label">Volumen Total</div>
              <div className="doc-kpi-value mono"><AnimatedMoney value={sum('total')} /></div>
              <div className="doc-kpi-sub muted">{sum('count')} operaciones activas</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-paid">
              <div className="doc-kpi-label">Completados / Facturados</div>
              <div className="doc-kpi-value mono doc-kpi-paid-value">{closedCount}</div>
              <div className="doc-kpi-sub muted">Convertidos a factura</div>
            </div>
            <div className="card doc-kpi-card doc-kpi-conversion">
              <div className="doc-kpi-label">Pendientes de Conversión</div>
              <div className="doc-kpi-value mono doc-kpi-conversion-value">{openCount}</div>
              <div className="doc-kpi-sub muted">Abiertos en trámite</div>
            </div>
          </>
        )}
      </div>
      <div className="card" data-tour="docs-list">
        <div className="card-head doc-list-head">
          <div className="tabs doc-list-tabs">
            {STATUS_TABS[type].map(([v, l]) => <button key={v} className={status === v ? 'active' : ''} onClick={() => updateParams({ status: v }, true)}>{l}</button>)}
          </div>
          <div className="row wrap doc-filter-actions">
            <DateRangePicker
              from={from}
              to={to}
              onFromChange={(v) => updateParams({ from: v }, true)}
              onToChange={(v) => updateParams({ to: v }, true)}
              onClear={() => updateParams({ from: '', to: '' }, true)}
              fromAriaLabel="Fecha desde"
              toAriaLabel="Fecha hasta"
            />
            <SearchInput value={searchText} onChange={setSearchText} placeholder={`Número, NCF o ${['bill', 'minor_expense', 'purchase_order', 'debit_note'].includes(type) ? 'proveedor' : 'cliente'}`} />
          </div>
        </div>
        <ErrorBox error={error} />
        {loading && !rows ? <Loading /> : !loading && !rows?.length ? (
          <Empty icon={<FileText size={44} />} title={`No hay ${label.many.toLowerCase()}`} text="Cuando crees documentos aparecerán aquí."
            action={writable ? <button className="btn primary" onClick={() => nav(`${label.path}/nueva`)}><Plus size={16} /> Crear</button> : undefined} />
        ) : (
          <>
            <DataTable
              rows={rows || []}
              columns={columns}
              total={total}
              page={page}
              size={size}
              sort={sort}
              dir={dir}
              loading={loading}
              onPage={(nextPage) => updateParams({ page: nextPage })}
              onSize={(nextSize) => updateParams({ size: nextSize }, true)}
              onSort={(key) => updateParams({ sort: key, dir: sort === key && dir === 'asc' ? 'desc' : 'asc' }, true)}
              onRowClick={(d) => nav(`${label.path}/${d.id}`)}
              footer={footer}
            />
          </>
        )}
      </div>
      {type === 'bill' && (
        <EcfInboxModal
          isOpen={ecfInboxOpen}
          onClose={() => setEcfInboxOpen(false)}
          onSuccess={() => {
            setEcfInboxOpen(false);
            reload();
          }}
        />
      )}
    </>
  );
}

export function DocView({ type }: { type: string }) {
  const can = useCan();
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { company } = useAuth();
  const { confirm, dialog } = useConfirm();
  const label = DOC_LABELS[type];
  const kind = kindOf(type);
  const writable = can(kind === 'purchases' ? 'purchases' : 'sales', 'write');
  const { data: d, error, reload } = useFetch<any>(`${apiBase(type)}/${id}`);
  const { data: ps } = useFetch<any>('/print-settings');
  const events = useFetch<any[]>(kind === 'sales' ? `/sales/${type}/${id}/events` : null);
  const qr = useQr(d?.timbre_url);
  const [pay, setPay] = useState(false);
  const [returning, setReturning] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const clickOut = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', clickOut);
    window.addEventListener('keydown', keyHandler);
    return () => {
      document.removeEventListener('mousedown', clickOut);
      window.removeEventListener('keydown', keyHandler);
    };
  }, [moreOpen]);

  if (error) return <ErrorBox error={error} />;
  if (!d) return <Loading />;

  const isOpen = d.status === 'open';
  const editable = d.status !== 'void' && (!d.ecf_status || d.ecf_status === 'pending') && type !== 'minor_expense'
    && (d.paid === 0 || type === 'quote' || type === 'order' || type === 'purchase_order');
  const doVoid = async () => {
    try { await api.post(`${apiBase(type)}/${d.id}/void`, { reason }); toast('Documento anulado'); setVoiding(false); reload(); }
    catch (e: any) { toast(e.message, 'error'); }
  };
  const del = async () => {
    if (!(await confirm(`¿Eliminar ${label.one.toLowerCase()} ${d.number || ''}?`))) return;
    try { await api.del(`${apiBase(type)}/${d.id}`); toast('Documento eliminado'); nav(label.path); } catch (e: any) { toast(e.message, 'error'); }
  };
  const convertTo = type === 'quote' || type === 'order' || type === 'remission' ? 'invoice' : type === 'purchase_order' ? 'bill' : null;
  const FISCAL_TITLES: Record<string, string> = {
    B03: 'Nota de débito', E33: 'Nota de débito electrónica',
    B01: 'Factura de crédito fiscal', B02: 'Factura de consumo', B14: 'Factura de régimen especial', B15: 'Factura gubernamental',
    E31: 'Factura de crédito fiscal electrónica', E32: 'Factura de consumo electrónica', E44: 'Régimen especial electrónica',
    E45: 'Gubernamental electrónica', E34: 'Nota de crédito electrónica', B04: 'Nota de crédito', B13: 'Comprobante de gastos menores',
  };
  const fiscalTitle = (d.number && FISCAL_TITLES[d.number.slice(0, 3)]) || label.one;
  // Impuestos agrupados por nombre (líneas con varios impuestos)
  const lineTaxList = (l: any): { name: string; amount: number; type?: string }[] => {
    if (l.taxes) { try { return JSON.parse(l.taxes); } catch { /* */ } }
    return l.tax_amount ? [{ name: `ITBIS ${l.tax_rate}%`, amount: l.tax_amount, type: 'ITBIS' }] : [];
  };
  const taxGroups: Record<string, number> = {};
  for (const l of d.lines) for (const t of lineTaxList(l)) if (t.amount) taxGroups[t.name] = (taxGroups[t.name] || 0) + t.amount;

  return (
    <>
      <div className="page-head no-print">
        <div>
          <div className="small"><Link to={label.path}>{label.many}</Link></div>
          <h1 className="row">{label.one} {d.number || '(borrador)'} <StatusBadge status={d.status} due={d.due_date} type={type} credited={d.credit_total} total={d.total} /></h1>
        </div>
        <div className="row wrap">
          {kind === 'sales' && d.status !== 'draft' ? (
            <SendDocActions type={type} doc={d} onSent={events.reload} hideLink />
          ) : (
            <button className="btn" onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
          )}

          <div style={{ position: 'relative' }} ref={moreRef}>
            <button
              className="btn"
              onClick={() => setMoreOpen(!moreOpen)}
              aria-haspopup="menu"
              aria-expanded={moreOpen}
            >
              <MoreHorizontal size={15} /> Más acciones <ChevronDown size={14} />
            </button>
            {moreOpen && (
              <div className="menu" role="menu" style={{ minWidth: 220 }}>
                {kind === 'sales' && d.status !== 'draft' && (
                  <button role="menuitem" onClick={() => { setMoreOpen(false); window.print(); }}>
                    <Printer size={15} /> Imprimir
                  </button>
                )}
                {kind === 'sales' && d.status !== 'draft' && (
                  <button role="menuitem" onClick={async () => { setMoreOpen(false); await copyShareLink(type, d.id, toast, events.reload); }}>
                    <Link2 size={15} /> Copiar enlace
                  </button>
                )}
                {writable && editable && d.status !== 'closed' && (
                  <button role="menuitem" onClick={() => { setMoreOpen(false); nav(`${label.path}/${d.id}/editar`); }}>
                    <Pencil size={15} /> Editar
                  </button>
                )}
                {writable && type === 'invoice' && isOpen && (
                  <button role="menuitem" onClick={() => { setMoreOpen(false); nav(`/ingresos/notas-credito/nueva?from=invoice:${d.id}`); }}>
                    <Copy size={15} /> Nota de crédito
                  </button>
                )}
                {writable && type === 'invoice' && (d.status === 'open' || d.status === 'closed') && (
                  <button role="menuitem" onClick={() => { setMoreOpen(false); nav(`/ingresos/notas-debito/nueva?from=invoice:${d.id}`); }}>
                    <Copy size={15} /> Nota de débito
                  </button>
                )}
                {writable && type === 'bill' && isOpen && (
                  <button role="menuitem" onClick={() => { setMoreOpen(false); nav(`/gastos/notas-debito/nueva?from=bill:${d.id}`); }}>
                    <Copy size={15} /> Nota débito
                  </button>
                )}
                {writable && (type === 'invoice' || type === 'sales_debit_note' || type === 'bill') && isOpen && (
                  <ApplyAdvanceButton
                    direction={type === 'bill' ? 'out' : 'in'}
                    doc={d}
                    onApplied={reload}
                    asMenuItem
                    onTrigger={() => setMoreOpen(false)}
                  />
                )}
                <div className="menu-sep" />
                {writable && d.status !== 'void' && type !== 'credit_note' && type !== 'debit_note' && d.status !== 'draft' && (
                  <button role="menuitem" className="danger" onClick={() => { setMoreOpen(false); setVoiding(true); }}>
                    <Ban size={15} /> Anular documento
                  </button>
                )}
                {writable && (type === 'credit_note' || type === 'debit_note') && d.status !== 'void' && (
                  <button role="menuitem" className="danger" onClick={() => { setMoreOpen(false); setVoiding(true); }}>
                    <Ban size={15} /> Anular documento
                  </button>
                )}
                {writable && (d.status === 'draft' || ((type === 'quote' || type === 'order' || type === 'purchase_order') && d.status !== 'closed')) && (
                  <button role="menuitem" className="danger" onClick={() => { setMoreOpen(false); del(); }}>
                    <Trash2 size={15} /> Eliminar
                  </button>
                )}
              </div>
            )}
          </div>

          {writable && convertTo && isOpen && (
            <button className="btn primary" onClick={() => nav(`${DOC_LABELS[convertTo].path}/nueva?from=${type}:${d.id}`)}>
              <FileText size={15} /> Convertir en factura
            </button>
          )}
          {writable && (type === 'invoice' || type === 'sales_debit_note' || type === 'bill') && isOpen && (
            <button className="btn primary" data-tour="doc-payment" onClick={() => setPay(true)}>
              <Wallet size={15} /> {type === 'bill' ? 'Registrar pago' : 'Registrar cobro'}
            </button>
          )}
          {writable && type === 'invoice' && (d.status === 'open' || d.status === 'closed') && (
            <button className="btn" data-tour="doc-return" onClick={() => setReturning(true)}>
              <Undo2 size={15} /> Devolución
            </button>
          )}
          {writable && d.status === 'draft' && (
            <button className="btn primary" onClick={() => nav(`${label.path}/${d.id}/editar`)}>
              Emitir factura
            </button>
          )}
        </div>
      </div>

      {(type === 'invoice' || type === 'sales_debit_note' || type === 'bill') && d.status !== 'void' && d.status !== 'draft' && (
        <div className="grid g3 no-print" style={{ marginBottom: 20 }} data-tour="doc-actions">
          <div className="card card-pad doc-kpi-card">
            <div className="small muted font-semibold">Total del comprobante</div>
            <div className="doc-kpi-val mono"><AnimatedMoney value={d.total} /></div>
            <div className="doc-kpi-sub muted">{d.lines?.length || 0} {d.lines?.length === 1 ? 'ítem facturado' : 'ítems facturados'}</div>
          </div>
          <div className="card card-pad doc-kpi-card doc-kpi-paid">
            <div className="small font-semibold" style={{ color: 'var(--green)' }}>{type === 'bill' ? 'Total Pagado' : 'Total Cobrado'}</div>
            <div className="doc-kpi-val mono" style={{ color: 'var(--green)' }}><AnimatedMoney value={d.paid} /></div>
            <div className="doc-kpi-sub muted">
              {d.total > 0 ? `${Math.min(100, Math.round((d.paid / d.total) * 100))}% liquidado` : '—'}
            </div>
          </div>
          <div className="card card-pad doc-kpi-card doc-kpi-balance">
            <div className="small font-semibold" style={{ color: d.balance > 0 ? '#b45309' : 'var(--muted)' }}>Balance Pendiente</div>
            <div className="doc-kpi-val mono" style={{ color: d.balance > 0 ? '#d97706' : 'var(--ink)' }}><AnimatedMoney value={d.balance} /></div>
            <div className="doc-kpi-sub muted">
              {d.balance > 0 ? (d.due_date && d.due_date < today() ? 'Documento vencido' : 'Pendiente de cobro') : 'Totalmente saldado'}
            </div>
          </div>
        </div>
      )}

      {d.ecf_status && d.status !== 'void' && d.status !== 'draft' && <EcfPanel doc={d} onChange={reload} />}

      <div className={`paper tpl-${ps?.template || 'classic'}`} style={{ ['--doc' as any]: ps?.color || '#002D5D', fontSize: ps?.font_size || 13 }}>
        <div className="doc-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            {kind === 'sales' && ps?.show_logo !== false && company?.logo && (
              <img src={company.logo} alt={company.name} className="doc-company-logo" />
            )}
            <h2 className="doc-company-name">{kind === 'sales' ? company?.name : d.contact_name}</h2>
            <div className="doc-company-info">
              {kind === 'sales' ? (
                <>
                  {company?.rnc && <div><span className="doc-rnc-pill">RNC <b>{formatRnc(company.rnc)}</b></span></div>}
                  {company?.address && <div>{company.address}{company.city ? `, ${company.city}` : ''}</div>}
                  <div>{[company?.phone, company?.email].filter(Boolean).join(' · ')}</div>
                </>
              ) : (
                <>
                  {d.contact_identification && <div><span className="doc-rnc-pill">{d.contact_id_type} <b>{formatRnc(d.contact_identification)}</b></span></div>}
                  {d.contact_address && <div>{d.contact_address}{d.contact_city ? `, ${d.contact_city}` : ''}</div>}
                </>
              )}
            </div>
          </div>
          <div className="doc-fiscal-box">
            <div className="doc-fiscal-tag">{fiscalTitle}</div>
            <div className="doc-ncf-title mono">{type === 'bill' && d.ncf ? `NCF ${d.ncf}` : d.number || 'BORRADOR'}</div>
            {d.number && /^[BE]\d/.test(d.number) && d.template_valid_until && type !== 'credit_note' && (
              <div className="doc-validity">Válido hasta: <b className="mono">{fdate(d.template_valid_until)}</b></div>
            )}
            {type === 'bill' && <div className="doc-internal-ref">Registro interno: <span className="mono">{d.number}</span></div>}
            {type !== 'quote' && <div className="small muted" style={{ marginTop: 2 }}>{d.is_fiscal === 1 ? 'Comprobante fiscal' : 'Documento interno · no es comprobante fiscal'}</div>}
            <div className="doc-stamp-wrap">
              {d.status === 'void' ? (
                <span className="stamp-void">ANULADA</span>
              ) : invoiceReturnState({ status: d.status, type, credited: d.credit_total, total: d.total }) === 'full' ? (
                <span className="stamp-paid">DEVUELTA</span>
              ) : d.status === 'closed' ? (
                <span className="stamp-paid">{type === 'bill' ? 'PAGADA' : 'COBRADA'}</span>
              ) : d.status === 'open' ? (
                <span className="stamp-open">PENDIENTE</span>
              ) : (
                <span className="stamp-draft">BORRADOR</span>
              )}
              {invoiceReturnState({ status: d.status, type, credited: d.credit_total, total: d.total }) === 'partial' && (
                <div className="small muted" style={{ marginTop: 3 }}>DEVOLUCIÓN PARCIAL · {money(d.credit_total)}</div>
              )}
            </div>
          </div>
        </div>

        <div className="doc-meta-cards">
          <div className="doc-meta-card">
            <div className="doc-meta-card-title">{kind === 'sales' ? 'Cliente facturado' : 'Proveedor'}</div>
            <div className="doc-meta-contact-name">{d.contact_name}</div>
            {d.contact_identification && (
              <div style={{ marginTop: 4 }}>
                <span className="doc-rnc-badge">{d.contact_id_type}: {formatRnc(d.contact_identification)}</span>
              </div>
            )}
            {d.contact_address && <div className="muted small" style={{ marginTop: 4 }}>{d.contact_address}{d.contact_city ? `, ${d.contact_city}` : ''}</div>}
            {d.contact_phone && <div className="muted small">{d.contact_phone}</div>}
          </div>
          <div className="doc-meta-card">
            <div className="doc-meta-card-title">Términos y Condiciones</div>
            <div className="doc-meta-details-grid">
              <span className="muted">Emisión:</span> <span className="mono font-semibold">{fdate(d.date)}</span>
              {d.due_date && type !== 'credit_note' && type !== 'debit_note' && (
                <><span className="muted">{type === 'quote' ? 'Válida hasta:' : 'Vencimiento:'}</span> <span className="mono font-semibold">{fdate(d.due_date)}</span></>
              )}
              {type === 'invoice' && (
                <><span className="muted">Condición:</span> <span>{d.payment_method === 'cash' ? 'Contado' : 'Crédito'}</span></>
              )}
              {d.related_number && (type === 'credit_note' || type === 'debit_note' || type === 'sales_debit_note') && (
                <><span className="muted">NCF afectado:</span> <span className="mono font-semibold">{d.related_ncf || d.related_number}</span></>
              )}
              {type === 'invoice' && d.remissions?.length > 0 && (
                <><span className="muted">Conduces asociados:</span><span className="mono font-semibold">{d.remissions.map((r: any) => r.number).join(', ')}</span></>
              )}
              {type === 'bill' && d.expense_type && (
                <><span className="muted">Tipo gasto:</span> <span>{EXPENSE_TYPES[d.expense_type]}</span></>
              )}
              {d.seller && <><span className="muted">Vendedor:</span> <span>{d.seller}</span></>}
              {d.warehouse_name && type !== 'quote' && type !== 'order' && (
                <><span className="muted">Almacén:</span> <span>{d.warehouse_name}</span></>
              )}
              {d.cost_center_name && (
                <><span className="muted">C. Costo:</span> <span>{d.cost_center_name}</span></>
              )}
            </div>
          </div>
        </div>

        <div className="table-wrap"><table className="table">
          <thead><tr><th>Descripción</th><th className="num">Cant.</th><th className="num">Precio</th>{ps?.show_discount !== false && <th className="num">Desc.</th>}<th className="num">Impuestos</th><th className="num">Total</th></tr></thead>
          <tbody>
            {d.lines.map((l: any) => (
              <tr key={l.id}>
                <td>
                  <div style={{ fontWeight: 600 }}>{l.item_name || l.category_name || l.description}</div>
                  {ps?.show_reference !== false && l.item_reference && <div className="muted small">Ref. {l.item_reference}</div>}
                  {(l.item_name || l.category_name) && l.description && l.description !== l.item_name && <div className="muted small">{l.description}</div>}
                </td>
                <td className="num mono">{num(l.quantity)}</td>
                <td className="num mono">{money(l.price)}</td>
                {ps?.show_discount !== false && <td className="num mono">{l.discount_pct ? `${num(l.discount_pct)}%` : '—'}</td>}
                <td className="num mono" title={lineTaxList(l).map((t) => `${t.name}: ${money(t.amount)}`).join('\n')}>
                  {l.tax_amount ? money(l.tax_amount) : lineTaxList(l).length || l.tax_id ? 'Exento' : '—'}
                </td>
                <td className="num mono" style={{ fontWeight: 700 }}>{money(l.total)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>

        <div className="row wrap" style={{ alignItems: 'flex-start', marginTop: 24, gap: 32 }}>
          <div className="grow small" style={{ whiteSpace: 'pre-wrap', minWidth: 260 }}>
            {d.notes && <><div style={{ fontWeight: 700, color: 'var(--ink)', marginBottom: 4 }}>Notas</div><div className="muted" style={{ marginBottom: 12 }}>{d.notes}</div></>}
            {d.terms && <><div style={{ fontWeight: 700, color: 'var(--ink)', marginBottom: 4 }}>Términos y condiciones</div><div className="muted">{d.terms}</div></>}
            {!d.terms && kind === 'sales' && company?.invoice_terms && <div className="muted">{company.invoice_terms}</div>}
            {d.void_reason && <div style={{ color: 'var(--red)', marginTop: 12, fontWeight: 600 }}>Motivo de anulación: {d.void_reason}</div>}
            {d.footer && <div style={{ marginTop: 14, paddingTop: 10, borderTop: '1px dashed var(--line)', color: 'var(--muted)' }}>{d.footer}</div>}
          </div>
          <div className="totals doc-totals-box">
            <div className="row"><span className="muted">Subtotal</span><span className="mono"><AnimatedMoney value={d.subtotal} /></span></div>
            {d.discount > 0 && <div className="row discount-row"><span className="muted">Descuento</span><span className="mono"><AnimatedMoney value={d.discount} prefix="− " /></span></div>}
            {Object.entries(taxGroups).map(([k, v]) => <div className="row" key={k}><span className="muted">{k}</span><span className="mono"><AnimatedMoney value={v} /></span></div>)}
            <div className="row grand"><span>Total</span><span className="mono"><AnimatedMoney value={d.total} /></span></div>
            {d.retentions?.length > 0
              ? d.retentions.map((r: any) => <div className="row" key={r.id}><span className="muted">{r.name}</span><span className="mono"><AnimatedMoney value={r.amount} prefix="− " /></span></div>)
              : <>
                {d.itbis_withheld > 0 && <div className="row"><span className="muted">ITBIS retenido</span><span className="mono"><AnimatedMoney value={d.itbis_withheld} prefix="− " /></span></div>}
                {d.isr_withheld > 0 && <div className="row"><span className="muted">ISR retenido</span><span className="mono"><AnimatedMoney value={d.isr_withheld} prefix="− " /></span></div>}
              </>}
            {(d.itbis_withheld > 0 || d.isr_withheld > 0) && <div className="row" style={{ fontWeight: 700 }}><span className="muted">{kind === 'sales' ? 'Neto a cobrar' : 'Neto a pagar'}</span><span className="mono"><AnimatedMoney value={d.total - (d.itbis_withheld || 0) - (d.isr_withheld || 0)} /></span></div>}
          </div>
        </div>
        {qr && (
          <div className="row" style={{ marginTop: 20, gap: 14 }}>
            <img src={qr} alt="Código QR del comprobante" width={110} height={110} />
            <div className="small">
              <div>Código de seguridad: <b className="mono">{d.ecf_security_code}</b></div>
              <div>Fecha de firma digital: {fdatetime(d.ecf_signed_at)}</div>
              <div className="muted">Escanea para verificar el comprobante en la DGII.</div>
            </div>
          </div>
        )}
        {kind === 'sales' && ps?.show_signatures && (
          <div className="row" style={{ marginTop: 56, gap: 48 }}>
            {['Entregado por', 'Recibido conforme'].map((t) => (
              <div key={t} className="grow center small" style={{ borderTop: '1px solid var(--ink)', paddingTop: 6 }}>{t}</div>
            ))}
          </div>
        )}
      </div>

      {(d.payments?.length > 0 || d.credit_notes?.length > 0 || d.debit_notes?.length > 0) && (
        <div className="card no-print" style={{ maxWidth: 860, margin: '16px auto 0' }}>
          <div className="card-head"><h3>Pagos y notas aplicadas</h3></div>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Documento</th><th>Fecha</th><th>Detalle</th><th className="num">Monto</th><th>Estado</th></tr></thead>
            <tbody>
              {d.payments.map((p: any) => (
                <tr key={`p${p.kind || ''}${p.application_id || p.id}`} className="click" onClick={() => nav(`${kind === 'sales' ? '/ingresos' : '/gastos'}/pagos/${p.id}`)}>
                  <td>{p.number}</td><td>{fdate(p.date)}</td><td>{p.kind === 'advance' ? 'Anticipo aplicado' : PAYMENT_METHODS[p.method]} · {p.account_name}</td>
                  <td className="num">{money(p.amount)}</td><td>{p.status === 'void' ? <span className="badge gray">Anulado</span> : <span className="badge green">Aplicado</span>}</td>
                </tr>
              ))}
              {[...(d.credit_notes || []).map((n: any) => ({ ...n, t: type === 'invoice' ? 'credit_note' : 'debit_note' })),
                ...(d.debit_notes || []).map((n: any) => ({ ...n, t: type === 'invoice' ? 'sales_debit_note' : 'debit_note' }))].map((n: any) => (
                <tr key={`n${n.id}`} className="click" onClick={() => nav(`${DOC_LABELS[n.t].path}/${n.id}`)}>
                  <td>{n.number}</td><td>{fdate(n.date)}</td><td>{n.t === 'sales_debit_note' ? 'Nota de débito (cargo adicional)' : DOC_LABELS[n.t].one}</td>
                  <td className="num">{money(n.total)}</td><td>{n.status === 'void' ? <span className="badge gray">Anulada</span> : <span className="badge green">Aplicada</span>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}

      {returning && <ReturnModal invoiceId={d.id} onClose={() => setReturning(false)} onDone={reload} />}
      {pay && (
        <PaymentModal direction={type === 'bill' ? 'out' : 'in'} contactId={d.contact_id} docId={d.id}
          onClose={() => setPay(false)} onSaved={() => { setPay(false); reload(); }} />
      )}
      {voiding && (
        <Modal title={`Anular ${label.one.toLowerCase()}`} onClose={() => setVoiding(false)}
          footer={<><button className="btn" onClick={() => setVoiding(false)}>Cancelar</button><button className="btn danger" onClick={doVoid}>Anular documento</button></>}>
          <div className="stack">
            <p style={{ margin: 0 }}>El documento quedará anulado y se revertirán sus efectos en inventario. {d.number?.startsWith('B') && 'El NCF se reportará como anulado en el formato 608.'}</p>
            <label className="field">Motivo<input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej. Error en los datos del cliente" /></label>
          </div>
        </Modal>
      )}
      <DocEvents events={events.data} />
      {dialog}
    </>
  );
}
