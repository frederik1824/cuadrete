import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Ban, Bell, CheckCircle2, ChevronDown, Clock, Copy, Download, FileSpreadsheet, FileText,
  Filter, Link2, MessageCircle, MoreHorizontal, PackageCheck, Pencil, Plus, Printer, Receipt, Search, Trash2, TrendingUp, Truck, Undo2, Wallet,
} from 'lucide-react';
import { api, getToken, qs } from '../lib/api';
import {
  DOC_LABELS, downloadText, EXPENSE_TYPES, fdate, fdatetime, formatRnc,
  invoiceReturnState, money, num, PAYMENT_METHODS, today, toCSV,
} from '../lib/format';
import { apiBase, kindOf } from '../lib/docs';
import { useAuth } from '../lib/auth';
import {
  DateRangePicker, Empty, EducationalEmptyState, ErrorBox, Loading, Modal, PageHeader, SearchInput, StatusBadge, TableSkeleton, useConfirm, useDebounced, useFetch, useToast,
} from '../components/ui';
import { AnimatedMoney } from '../components/AnimatedMoney';
import { PaymentModal } from './Payments';
import { EcfPanel, useQr } from '../components/Ecf';
import { copyShareLink, DocEvents, SendDocActions, WhatsAppModal } from '../components/SendDoc';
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

function OverdueCollectionModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { data: company } = useFetch<any>('/company');
  const { data: bankAccounts } = useFetch<any[]>('/bank-accounts');
  const [invoices, setInvoices] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tone, setTone] = useState<'amigable' | 'formal' | 'urgente'>('formal');
  const [activeContactId, setActiveContactId] = useState<number | null>(null);

  useEffect(() => {
    api.getPage<any>('/sales/invoice?status=overdue&limit=100').then((res) => {
      const list = res.rows || [];
      setInvoices(list);
      if (list.length > 0 && list[0].contact_id) {
        setActiveContactId(list[0].contact_id);
      }
    }).catch((e: any) => setError(e.message)).finally(() => setLoading(false));
  }, []);

  const groups: Array<{
    contact_id: number;
    contact_name: string;
    contact_identification?: string;
    contact_phone?: string;
    contact_email?: string;
    invoices: any[];
    total_balance: number;
    max_days: number;
  }> = [];

  if (invoices) {
    const map = new Map<number, any>();
    for (const inv of invoices) {
      const cid = inv.contact_id || 0;
      let g = map.get(cid);
      const days = Math.max(0, Math.floor((new Date().getTime() - new Date(inv.due_date).getTime()) / (1000 * 60 * 60 * 24)));
      if (!g) {
        g = {
          contact_id: cid,
          contact_name: inv.contact_name || 'Cliente sin nombre',
          contact_identification: inv.contact_identification,
          contact_phone: inv.contact_phone,
          contact_email: inv.contact_email,
          invoices: [],
          total_balance: 0,
          max_days: 0,
        };
        map.set(cid, g);
        groups.push(g);
      }
      g.invoices.push({ ...inv, days });
      g.total_balance += (inv.balance || 0);
      if (days > g.max_days) g.max_days = days;
    }
  }

  const activeGroup = groups.find(g => g.contact_id === activeContactId) || groups[0];

  const buildReminderMessage = (g: any) => {
    if (!g) return '';
    const compName = company?.name || 'Rubi';
    const totalStr = money(g.total_balance);
    const invList = g.invoices.map((i: any) => `• Factura ${i.number}${i.ncf ? ` (${i.ncf})` : ''} - Vencida: ${fdate(i.due_date)} - Saldo: ${money(i.balance)} (${i.days} días de atraso)`).join('\n');

    let accountsStr = '';
    if (bankAccounts?.length) {
      const accts = bankAccounts.filter((a: any) => a.active !== false).slice(0, 3)
        .map((a: any) => `• ${a.name}: ${a.number || 'Consulte con administración'}`).join('\n');
      accountsStr = `\n\nPuede realizar su pago por transferencia bancaria a:\n${accts}\n\nFavor enviar su comprobante por este medio.`;
    }

    if (tone === 'amigable') {
      return `¡Hola, estimado(a) ${g.contact_name}! Le saludamos cordialmente de ${compName}.\n\nLe contactamos amablemente para recordarle que presenta un balance vencido por ${totalStr} correspondiente a:\n${invList}${accountsStr}\n\nQuedamos a su disposición para cualquier consulta. ¡Muchas gracias!`;
    } else if (tone === 'urgente') {
      return `AVISO URGENTE DE COBRO - ${compName}\n\nEstimado(a) ${g.contact_name} (RNC/Cédula: ${g.contact_identification || 'N/A'}),\n\nLe notificamos formalmente que sus comprobantes superan los ${g.max_days} días de mora por un total pendiente de ${totalStr}:\n${invList}\n\nLe solicitamos regularizar su saldo en las próximas 24-48 horas hábiles para evitar la suspensión de despacho y trámites comerciales adicionales.${accountsStr}\n\nDepartamento de Cobros y Tesorería - ${compName}`;
    } else {
      return `ESTADO DE CUENTA Y AVISO DE VENCIMIENTO\n\nEstimado(a) ${g.contact_name},\n\nPor medio de la presente le notificamos que en nuestros registros contables figura un balance vencido por ${totalStr} a favor de ${compName}:\n${invList}${accountsStr}\n\nLe agradecemos tramitar este pago a la mayor brevedad posible.\n\nAtentamente,\nDepartamento de Crédito y Cobros\n${compName}`;
    }
  };

  const copyMessage = (g: any) => {
    const text = buildReminderMessage(g);
    navigator.clipboard.writeText(text);
    toast('Mensaje copiado al portapapeles');
  };

  const sendWhatsApp = (g: any) => {
    const text = buildReminderMessage(g);
    const phone = (g.contact_phone || '').replace(/\D/g, '');
    const url = phone ? `https://wa.me/${phone.startsWith('1') ? phone : `1${phone}`}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  };

  const printCollectionNotice = (g: any) => {
    const compName = company?.name || 'Rubi';
    const rnc = company?.rnc ? `RNC: ${formatRnc(company.rnc)}` : '';
    const text = buildReminderMessage(g).replace(/\n/g, '<br/>');
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`
      <html>
        <head>
          <title>Aviso de Cobro - ${g.contact_name}</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 40px; color: #1e293b; line-height: 1.6; }
            .header { border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 24px; display: flex; justify-content: space-between; }
            .title { font-size: 20px; font-weight: bold; color: #0f172a; }
            .card { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 18px; margin-bottom: 20px; white-space: pre-line; }
            .footer { margin-top: 40px; border-top: 1px solid #e2e8f0; padding-top: 12px; font-size: 12px; color: #64748b; }
            @media print { body { padding: 0; } }
          </style>
        </head>
        <body>
          <div class="header">
            <div>
              <div class="title">${compName}</div>
              <div>${rnc}</div>
            </div>
            <div style="text-align: right;">
              <div><strong>Fecha de emisión:</strong> ${fdate(today())}</div>
              <div><strong>Aviso de Cobro Consolidado</strong></div>
            </div>
          </div>
          <div class="card">${text}</div>
          <div class="footer">
            Documento emitido electrónicamente por el sistema contable Rubi.
          </div>
          <script>window.print();</script>
        </body>
      </html>
    `);
    w.document.close();
  };

  return (
    <Modal
      title="Gestor de Cobro Masivo a Clientes Morosos"
      size="xl"
      onClose={onClose}
      footer={<button className="btn" onClick={onClose}>Cerrar</button>}
    >
      <div className="stack" style={{ gap: 16 }}>
        <ErrorBox error={error} />
        <div style={{ background: 'var(--surface-2, #F8FAFC)', border: '1px solid var(--line, #E2E8F0)', borderRadius: 8, padding: '12px 16px', fontSize: 13, color: 'var(--slate-600)', lineHeight: 1.5 }}>
          Gestiona y envía recordatorios de cobro a clientes con comprobantes vencidos. Selecciona el tono del comunicado (amigable, formal o urgente) con inclusión automática de cuentas bancarias de la empresa para transferencias.
        </div>

        {loading ? <TableSkeleton rows={4} cols={5} /> : !groups.length ? (
          <div className="empty" style={{ padding: 24, textAlign: 'center' }}>
            <CheckCircle2 size={36} style={{ color: 'var(--green)', margin: '0 auto 8px' }} />
            <div style={{ fontWeight: 600 }}>¡Cartera al día!</div>
            <div className="muted small">No hay clientes con comprobantes fiscales o comerciales vencidos.</div>
          </div>
        ) : (
          <div className="grid g2" style={{ gap: 20, alignItems: 'flex-start' }}>
            {/* Lista de clientes morosos */}
            <div className="stack" style={{ gap: 10 }}>
              <div className="row justify-between" style={{ alignItems: 'center' }}>
                <span className="section-title" style={{ margin: 0 }}>Clientes con Facturas Vencidas ({groups.length})</span>
                <span className="mono font-semibold" style={{ color: 'var(--red)', fontSize: 14 }}>
                  {money(groups.reduce((s, g) => s + g.total_balance, 0))}
                </span>
              </div>
              <div className="stack" style={{ gap: 6, maxHeight: 400, overflowY: 'auto', paddingRight: 4 }}>
                {groups.map((g) => {
                  const isSelected = g.contact_id === activeGroup?.contact_id;
                  return (
                    <div
                      key={g.contact_id}
                      className="card"
                      style={{
                        padding: '10px 14px',
                        cursor: 'pointer',
                        borderColor: isSelected ? 'var(--brand)' : 'var(--line)',
                        background: isSelected ? '#EFF6FF' : 'var(--surface-2, #F8FAFC)',
                        transition: 'all 0.15s ease',
                      }}
                      onClick={() => setActiveContactId(g.contact_id)}
                    >
                      <div className="row justify-between" style={{ alignItems: 'center', marginBottom: 4 }}>
                        <strong style={{ color: isSelected ? 'var(--brand)' : 'var(--slate-900)', fontSize: 14 }}>{g.contact_name}</strong>
                        <span className="badge-tag mono font-semibold" style={{ background: '#FEE2E2', color: 'var(--red)' }}>
                          {money(g.total_balance)}
                        </span>
                      </div>
                      <div className="row justify-between muted small">
                        <span>{g.invoices.length} factura(s) · Hasta {g.max_days} días de mora</span>
                        <span>{g.contact_phone || 'Sin tel'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Panel de Comunicación / Vista Previa */}
            {activeGroup && (
              <div className="stack" style={{ gap: 12 }}>
                <div className="row justify-between" style={{ alignItems: 'center' }}>
                  <span className="section-title" style={{ margin: 0 }}>Plantilla de Notificación</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {(['amigable', 'formal', 'urgente'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`btn sm ${tone === t ? 'primary' : 'ghost'}`}
                        style={{ padding: '2px 8px', fontSize: 11, textTransform: 'capitalize' }}
                        onClick={() => setTone(t)}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="card" style={{ padding: 12, background: 'var(--card)', border: '1px solid var(--line)' }}>
                  <div className="muted small" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between' }}>
                    <span>Destinatario: <strong>{activeGroup.contact_name}</strong></span>
                    <span>{activeGroup.contact_phone || 'Sin teléfono registrado'}</span>
                  </div>
                  <textarea
                    className="input mono"
                    rows={12}
                    style={{ fontSize: 12, lineHeight: 1.5, background: 'var(--surface-2, #F8FAFC)' }}
                    readOnly
                    value={buildReminderMessage(activeGroup)}
                  />
                </div>

                <div className="row wrap" style={{ gap: 8, justifyContent: 'flex-end' }}>
                  <button type="button" className="btn" style={{ gap: 6 }} onClick={() => printCollectionNotice(activeGroup)}>
                    <Printer size={15} /> Imprimir Aviso
                  </button>
                  <button type="button" className="btn" style={{ gap: 6 }} onClick={() => copyMessage(activeGroup)}>
                    <Copy size={15} /> Copiar Mensaje
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    style={{ gap: 6, background: '#25D366', borderColor: '#25D366', color: 'var(--on-brand)' }}
                    onClick={() => sendWhatsApp(activeGroup)}
                  >
                    <MessageCircle size={15} /> Enviar WhatsApp
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function DocList({ type }: { type: string }) {
  const can = useCan(); const writable = can(type === 'bill' || type === 'purchase_order' || type === 'minor_expense' || type === 'debit_note' ? 'purchases' : 'sales', 'write');
  const nav = useNavigate();
  const toast = useToast();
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
  const [whatsappDoc, setWhatsappDoc] = useState<any | null>(null);
  const [overdueModalOpen, setOverdueModalOpen] = useState(false);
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
  const summaryQuery = qs({ q, from, to });
  const reload = () => setReloadKey((key) => key + 1);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      api.getPage<any>(`${apiBase(type)}${qs({ limit: size, offset: (page - 1) * size, sort, dir, q, status, from, to })}`),
      api.get<any>(`${apiBase(type)}/summary${summaryQuery}`),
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
        <div className="mono font-semibold doc-number">{d.ncf || d.number || 'Borrador'} {d.opening_batch_id && <span className="badge gray">Saldo inicial</span>}</div>
        {d.opening_batch_id && <Link onClick={e => e.stopPropagation()} to={`/contabilidad/saldos-iniciales/${d.opening_batch_id}`}>Ver lote de apertura</Link>}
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
  if (kindOf(type) === 'sales') {
    columns.push({
      key: 'actions',
      label: '',
      className: 'nowrap text-right',
      render: (d) => d.status !== 'draft' ? (
        <div className="row end" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="btn ghost icon sm btn-whatsapp-row"
            title={d.contact_phone ? `Enviar WhatsApp a ${d.contact_phone}` : 'Compartir por WhatsApp'}
            aria-label="Compartir por WhatsApp"
            onClick={() => setWhatsappDoc(d)}
          >
            <MessageCircle size={15} />
          </button>
        </div>
      ) : null,
    });
  }
  const footer = <tr className="datatable-total-row">
    <td colSpan={type === 'credit_note' || type === 'debit_note' ? 3 : 4} className="muted">{total} documento(s) listado(s)</td>
    <td className="num mono font-semibold"><AnimatedMoney value={sum('total')} /></td>
    {isPayable && <td className="num mono doc-paid"><AnimatedMoney value={sum('paid')} /></td>}
    {isPayable && <td className="num mono doc-balance"><AnimatedMoney value={sum('balance')} /></td>}
    <td />
  </tr>;

  const exportDocsCSV = () => {
    if (!rows || !rows.length) return;
    const isPurchase = ['bill', 'minor_expense', 'purchase_order', 'debit_note'].includes(type);
    const cols = [
      { key: 'number', label: 'Número' },
      { key: 'ncf', label: 'NCF' },
      { key: 'date', label: 'Fecha' },
      { key: 'due_date', label: 'Vencimiento' },
      { key: 'contact_name', label: isPurchase ? 'Proveedor' : 'Cliente' },
      { key: 'contact_identification', label: 'RNC/Cédula' },
      { key: 'status', label: 'Estado' },
      { key: 'total', label: 'Total' },
      { key: 'paid', label: 'Pagado/Cobrado' },
      { key: 'balance', label: 'Saldo Pendiente' },
    ];
    downloadText(`${type}_${status || 'todos'}_${today()}.csv`, toCSV(rows, cols), 'text/csv');
    toast(`Listado de ${label.many.toLowerCase()} exportado a CSV`);
  };

  return (
    <>
      <PageHeader
        title={label.many}
        actions={
          <div className="row wrap" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn"
              onClick={exportDocsCSV}
              disabled={!rows?.length}
              title={`Exportar listado de ${label.many.toLowerCase()} a CSV`}
            >
              <Download size={15} /> Exportar CSV
            </button>
            {type === 'invoice' && (
              <button
                type="button"
                className="btn"
                style={{
                  background: overdueCount > 0 ? '#FEF2F2' : undefined,
                  borderColor: overdueCount > 0 ? '#FCA5A5' : undefined,
                  color: overdueCount > 0 ? 'var(--red)' : undefined,
                  fontWeight: 600,
                }}
                onClick={() => setOverdueModalOpen(true)}
                title="Notificación y cobro a clientes con facturas vencidas"
              >
                <Bell size={15} /> Cobro a Morosos {overdueCount > 0 && <span className="badge-tag mono font-semibold" style={{ background: '#DC2626', color: 'var(--on-brand)', marginLeft: 4, padding: '1px 6px', borderRadius: 10, fontSize: 11 }}>{overdueCount}</span>}
              </button>
            )}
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
          <div className="segmented-filter-chips doc-list-tabs" role="tablist" aria-label="Filtro por estado">
            {STATUS_TABS[type].map(([v, l]) => {
              const count = (() => {
                if (!summary) return null;
                if (v === '') return summary.count ?? null;
                if (v === 'open') return summary.open_count ?? null;
                if (v === 'overdue') return summary.overdue_count ?? null;
                if (v === 'closed') return summary.closed_count ?? null;
                if (status === v) return total;
                return null;
              })();
              const tone = v === 'overdue' ? 'danger' : v === 'open' ? 'warning' : v === 'closed' ? 'success' : 'neutral';
              const isActive = status === v;
              return (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`filter-chip ${isActive ? 'is-active' : ''} ${v ? `chip-${v}` : 'chip-all'}`}
                  onClick={() => updateParams({ status: v }, true)}
                >
                  <span className="filter-chip-label">{l}</span>
                  {count !== null && count !== undefined && (
                    <span className={`filter-chip-badge badge-${tone}`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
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
        {loading && !rows ? <TableSkeleton rows={6} cols={6} /> : !loading && !rows?.length ? (
          searchText ? (
            <Empty icon={<Search size={44} />} title="Sin resultados de búsqueda" text={`No se encontraron ${label.many.toLowerCase()} que coincidan con "${searchText}".`}
              action={<button className="btn secondary" onClick={() => setSearchText('')}>Limpiar búsqueda</button>} />
          ) : (
            <EducationalEmptyState
              title={`Comienza a gestionar tus ${label.many.toLowerCase()}`}
              subtitle={`Aún no tienes registros de ${label.many.toLowerCase()}. Crea el primero en segundos con nuestro flujo optimizado.`}
              icon={<FileText size={32} />}
              badgeText={`Primeros pasos con ${label.one}`}
              steps={[
                { step: 1, title: kindOf(type) === 'sales' ? 'Elige o crea el cliente' : 'Elige el proveedor', desc: 'Busca un contacto existente o regístralo al instante con su RNC o Cédula.' },
                { step: 2, title: 'Carga productos o servicios', desc: 'Indica cantidades, precios acordados, descuentos e ITBIS correspondiente.' },
                { step: 3, title: 'Emite y da seguimiento', desc: 'Genera el documento numerado, compártelo por WhatsApp o procesa su cobro.' }
              ]}
              action={writable ? (
                <button className="btn primary" onClick={() => nav(`${label.path}/nueva`)} style={{ padding: '10px 20px', fontWeight: 700 }}>
                  <Plus size={16} /> Crear primera {label.one.toLowerCase()}
                </button>
              ) : undefined}
              proTip={type === 'invoice'
                ? 'Puedes habilitar e-CF para emitir facturación electrónica autorizada por la DGII en milisegundos.'
                : 'Cada documento afecta automáticamente tu contabilidad y kardex de almacén sin doble digitación.'}
            />
          )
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
      {whatsappDoc && (
        <WhatsAppModal
          type={type}
          doc={whatsappDoc}
          onClose={() => setWhatsappDoc(null)}
          onSent={() => {
            setWhatsappDoc(null);
            reload();
          }}
        />
      )}
      {overdueModalOpen && <OverdueCollectionModal onClose={() => setOverdueModalOpen(false)} />}
    </>
  );
}

function printDocThermalTicket(d: any, company: any, ps: any) {
  const is58 = (ps?.ticket_width || '80mm') === '58mm';
  const widthMm = is58 ? '58mm' : '80mm';
  const bodyWidth = is58 ? '48mm' : '72mm';
  const fontSize = ps?.ticket_font_size || 12;
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  doc.open();

  const linesHtml = (d.lines || []).map((l: any) => `
    <tr><td colspan="2"><b>${l.description || l.item_name || 'Artículo'}</b></td></tr>
    <tr><td style="color:#4B5563;">${num(l.quantity)} x ${money(l.price)}</td><td style="text-align:right;">${money(l.total)}</td></tr>
  `).join('');

  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>Ticket POS - ${d.number || 'Doc'}</title><style>
    @page { size: ${widthMm} auto; margin: ${is58 ? '2mm' : '3mm'}; }
    body { width: ${bodyWidth}; margin: 0 auto; font: ${fontSize}px/1.35 'SF Mono', Menlo, Consolas, 'Courier New', monospace; color: var(--ink); }
    h1 { font-size: ${fontSize + 2}px; margin: 0 0 4px; text-align: center; }
    .c { text-align: center; } .r { text-align: right; }
    hr { border: 0; border-top: 1px dashed var(--ink); margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; font-size: inherit; }
    td { vertical-align: top; padding: 2px 0; }
    .b { font-weight: 700; }
    .big { font-size: ${fontSize + 3}px; }
    .policy { font-size: 0.85em; text-align: center; margin: 8px 0; white-space: pre-line; }
    .cut { border-top: 1px dashed var(--ink); margin-top: 12px; padding-top: 4px; text-align: center; font-size: 10px; }
  </style></head><body>
    ${ps?.ticket_show_logo !== false && company?.logo ? `<div class="c"><img src="${company.logo}" style="max-height:44px;max-width:120px;filter:grayscale(100%);"></div>` : ''}
    <h1>${company?.name || 'EMPRESA DEMO, SRL'}</h1>
    <div class="c">RNC: ${formatRnc(company?.rnc || '')}<br>${company?.address || ''}<br>Tel: ${company?.phone || ''}</div>
    <hr>
    <div class="c b">${d.is_fiscal === 1 ? 'COMPROBANTE FISCAL' : 'FACTURA'}</div>
    <div>NCF: <b>${d.number || 'BORRADOR'}</b></div>
    <div>Fecha: ${fdate(d.date)}</div>
    <div>Cliente: ${d.contact_name || 'Consumidor Final'}</div>
    ${d.contact_identification ? `<div>RNC/Céd: ${formatRnc(d.contact_identification)}</div>` : ''}
    ${ps?.ticket_show_seller !== false && d.user_name ? `<div>Vendedor: ${d.user_name}</div>` : ''}
    <hr>
    <table>${linesHtml}</table>
    <hr>
    <table>
      <tr><td>Subtotal</td><td class="r">${money(d.subtotal)}</td></tr>
      ${d.discount ? `<tr><td>Descuento</td><td class="r">-${money(d.discount)}</td></tr>` : ''}
      ${ps?.ticket_show_taxes !== false ? `<tr><td>ITBIS / Impuestos</td><td class="r">${money(d.tax)}</td></tr>` : ''}
      <tr class="b big"><td>TOTAL</td><td class="r">${money(d.total)}</td></tr>
    </table>
    ${ps?.ticket_footer_msg ? `<hr><div class="c b">${ps.ticket_footer_msg}</div>` : ''}
    ${ps?.ticket_policy ? `<div class="policy">${ps.ticket_policy}</div>` : ''}
    ${ps?.ticket_auto_cut !== false ? '<div class="cut">--- CORTE DE PAPEL ---</div>' : ''}
  </body></html>`);
  doc.close();
  setTimeout(() => { iframe.contentWindow?.focus(); iframe.contentWindow?.print(); setTimeout(() => iframe.remove(), 1000); }, 250);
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
  const reports = useFetch<any[]>(type === 'invoice' && kind === 'sales' ? `/sales/invoice/${id}/payment-reports` : null);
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
          <h1 className="row">{label.one} {d.number || '(borrador)'} {d.opening_batch_id && <span className="badge gray">Saldo inicial</span>} <StatusBadge status={d.status} due={d.due_date} type={type} credited={d.credit_total} total={d.total} /></h1>
        </div>
        <div className="row wrap doc-detail-actions">
          {kind === 'sales' && d.status !== 'draft' ? (
            <SendDocActions type={type} doc={d} onSent={events.reload} />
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
                    <Printer size={15} /> Imprimir Factura (Carta)
                  </button>
                )}
                {kind === 'sales' && d.status !== 'draft' && (
                  <button role="menuitem" onClick={() => { setMoreOpen(false); printDocThermalTicket(d, company, ps); }}>
                    <Receipt size={15} /> Imprimir Ticket POS ({ps?.ticket_width || '80mm'})
                  </button>
                )}
                {kind === 'sales' && d.status !== 'draft' && (
                  <button role="menuitem" onClick={async () => { setMoreOpen(false); await copyShareLink(type, d.id, toast, events.reload); }}>
                    <Link2 size={15} /> Copiar enlace
                  </button>
                )}
                {writable && !d.opening_batch_id && editable && d.status !== 'closed' && (
                  <button role="menuitem" onClick={() => { setMoreOpen(false); nav(`${label.path}/${d.id}/editar`); }}>
                    <Pencil size={15} /> Editar
                  </button>
                )}
                {writable && !d.opening_batch_id && type === 'invoice' && isOpen && (
                  <button role="menuitem" onClick={() => { setMoreOpen(false); nav(`/ingresos/notas-credito/nueva?from=invoice:${d.id}`); }}>
                    <Copy size={15} /> Nota de crédito
                  </button>
                )}
                {writable && !d.opening_batch_id && type === 'invoice' && (d.status === 'open' || d.status === 'closed') && (
                  <button role="menuitem" onClick={() => { setMoreOpen(false); nav(`/ingresos/notas-debito/nueva?from=invoice:${d.id}`); }}>
                    <Copy size={15} /> Nota de débito
                  </button>
                )}
                {writable && !d.opening_batch_id && type === 'bill' && isOpen && (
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
                {writable && !d.opening_batch_id && d.status !== 'void' && type !== 'credit_note' && type !== 'debit_note' && d.status !== 'draft' && (
                  <button role="menuitem" className="danger" onClick={() => { setMoreOpen(false); setVoiding(true); }}>
                    <Ban size={15} /> Anular documento
                  </button>
                )}
                {writable && !d.opening_batch_id && (type === 'credit_note' || type === 'debit_note') && d.status !== 'void' && (
                  <button role="menuitem" className="danger" onClick={() => { setMoreOpen(false); setVoiding(true); }}>
                    <Ban size={15} /> Anular documento
                  </button>
                )}
                {writable && !d.opening_batch_id && (d.status === 'draft' || ((type === 'quote' || type === 'order' || type === 'purchase_order') && d.status !== 'closed')) && (
                  <button role="menuitem" className="danger" onClick={() => { setMoreOpen(false); del(); }}>
                    <Trash2 size={15} /> Eliminar
                  </button>
                )}
              </div>
            )}
          </div>

          {d.opening_batch_id && <Link className="btn" to={`/contabilidad/saldos-iniciales/${d.opening_batch_id}`}>Ver lote de apertura</Link>}
          {writable && isOpen && (
            <>
              {type === 'quote' && (
                <>
                  <button className="btn" onClick={() => nav(`/ingresos/conduces/nueva?from=quote:${d.id}`)} title="Generar conduce para despachar mercancía">
                    <Truck size={15} /> Generar Conduce
                  </button>
                  <button className="btn" onClick={() => nav(`/ingresos/ordenes/nueva?from=quote:${d.id}`)} title="Generar orden de venta">
                    <PackageCheck size={15} /> Orden de venta
                  </button>
                  <button className="btn primary" onClick={() => nav(`/ingresos/facturas/nueva?from=quote:${d.id}`)}>
                    <FileText size={15} /> Convertir en factura
                  </button>
                </>
              )}
              {type === 'order' && (
                <>
                  <button className="btn" onClick={() => nav(`/ingresos/conduces/nueva?from=order:${d.id}`)} title="Generar conduce de despacho">
                    <Truck size={15} /> Generar Conduce
                  </button>
                  <button className="btn primary" onClick={() => nav(`/ingresos/facturas/nueva?from=order:${d.id}`)}>
                    <FileText size={15} /> Facturar orden
                  </button>
                </>
              )}
              {type === 'remission' && (
                <button className="btn primary" onClick={() => nav(`/ingresos/facturas/nueva?from=remission:${d.id}`)}>
                  <FileText size={15} /> Facturar Conduce
                </button>
              )}
              {type === 'purchase_order' && (
                <button className="btn primary" onClick={() => nav(`/gastos/facturas/nueva?from=purchase_order:${d.id}`)}>
                  <FileText size={15} /> Convertir en factura
                </button>
              )}
            </>
          )}
          {writable && (type === 'invoice' || type === 'sales_debit_note' || type === 'bill') && isOpen && (
            <button className="btn primary" data-tour="doc-payment" onClick={() => setPay(true)}>
              <Wallet size={15} /> {type === 'bill' ? 'Registrar pago' : 'Registrar cobro'}
            </button>
          )}
          {writable && !d.opening_batch_id && type === 'invoice' && (d.status === 'open' || d.status === 'closed') && (
            <button className="btn" data-tour="doc-return" onClick={() => setReturning(true)}>
              <Undo2 size={15} /> Devolución
            </button>
          )}
          {writable && !d.opening_batch_id && d.status === 'draft' && (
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
            <div className="small font-semibold doc-kpi-paid-label">{type === 'bill' ? 'Total Pagado' : 'Total Cobrado'}</div>
            <div className="doc-kpi-val mono doc-kpi-paid-value"><AnimatedMoney value={d.paid} /></div>
            <div className="doc-kpi-sub muted">
              {d.total > 0 ? `${Math.min(100, Math.round((d.paid / d.total) * 100))}% liquidado` : '—'}
            </div>
          </div>
          <div className="card card-pad doc-kpi-card doc-kpi-balance">
            <div className={`small font-semibold ${d.balance > 0 ? 'doc-kpi-balance-label' : 'muted'}`}>Balance Pendiente</div>
            <div className={`doc-kpi-val mono ${d.balance > 0 ? 'doc-kpi-balance-value' : ''}`}><AnimatedMoney value={d.balance} /></div>
            <div className="doc-kpi-sub muted">
              {d.balance > 0 ? (d.due_date && d.due_date < today() ? 'Documento vencido' : 'Pendiente de cobro') : 'Totalmente saldado'}
            </div>
          </div>
        </div>
      )}

      {d.ecf_status && d.status !== 'void' && d.status !== 'draft' && <EcfPanel doc={d} onChange={reload} />}

      {type === 'invoice' && !!reports.data?.length && (
        <section className="card payment-reports no-print" aria-labelledby="payment-reports-title">
          <div className="payment-reports-head">
            <h2 id="payment-reports-title">Pagos reportados por el cliente</h2>
            {d.pending_payment_reports > 0 && <span className="badge gray">{d.pending_payment_reports} pendiente(s)</span>}
          </div>
          <div className="payment-reports-list">
            {reports.data.map((report) => <PaymentReportCard key={report.id} report={report} docId={id} writable={writable}
              onResolve={async (decision) => {
                const action = decision === 'accept' ? 'aceptar' : 'rechazar';
                if (!await confirm(`¿Confirmas ${action} el reporte ${report.reference}?`)) return;
                try {
                  await api.post(`/sales/invoice/${id}/payment-reports/${report.id}/${decision}`);
                  toast('Reporte actualizado.');
                  await Promise.all([reports.reload(), reload(), events.reload()]);
                } catch (e: any) { toast(e.message || 'No se pudo actualizar el reporte.', 'error'); }
              }} />)}
          </div>
        </section>
      )}

      {kind === 'sales' && (type === 'quote' || type === 'order' || type === 'remission' || type === 'invoice') && (
        <div className="card no-print doc-commercial-flow">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, flexWrap: 'wrap' }}>
              <span className="doc-flow-title">
                Flujo Comercial:
              </span>

              {/* Paso 1: Cotización */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="doc-flow-step" style={{
                  '--flow-bg': type === 'quote' ? 'var(--brand)' : d.source_id ? 'var(--flow-complete-bg)' : 'var(--flow-inactive-bg)',
                  '--flow-ink': type === 'quote' ? 'var(--on-brand)' : d.source_id ? 'var(--flow-complete-ink)' : 'var(--muted)'
                } as CSSProperties}>
                  1. Cotización {type === 'quote' ? `(${d.number || 'Actual'})` : ''}
                </span>
                <span className="muted" aria-hidden="true">›</span>
              </div>

              {/* Paso 2: Conduce de Despacho */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="doc-flow-step" style={{
                  '--flow-bg': type === 'remission' ? 'var(--brand)' : d.remissions?.length ? 'var(--flow-complete-bg)' : 'var(--flow-inactive-bg)',
                  '--flow-ink': type === 'remission' ? 'var(--on-brand)' : d.remissions?.length ? 'var(--flow-complete-ink)' : 'var(--muted)'
                } as CSSProperties}>
                  2. Despacho / Conduce {type === 'remission' ? `(${d.number || 'Actual'})` : d.remissions?.length ? `(${d.remissions.length})` : ''}
                </span>
                <span className="muted" aria-hidden="true">›</span>
              </div>

              {/* Paso 3: Factura Fiscal */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="doc-flow-step" style={{
                  '--flow-bg': type === 'invoice' ? 'var(--brand)' : d.related_id && d.status === 'closed' ? 'var(--flow-complete-bg)' : 'var(--flow-inactive-bg)',
                  '--flow-ink': type === 'invoice' ? 'var(--on-brand)' : d.related_id && d.status === 'closed' ? 'var(--flow-complete-ink)' : 'var(--muted)'
                } as CSSProperties}>
                  3. Facturación {type === 'invoice' ? `(${d.ncf || d.number || 'Actual'})` : d.related_number ? `(${d.related_number})` : ''}
                </span>
              </div>
            </div>

            {d.remissions?.length > 0 && (
              <div style={{ fontSize: 12, color: 'var(--green)', fontWeight: 600 }}>
                Despachado mediante: {d.remissions.map((r: any) => <Link key={r.id} to={`/ingresos/conduces/${r.id}`} style={{ textDecoration: 'underline', marginLeft: 4 }}>{r.number}</Link>)}
              </div>
            )}

            {d.related_id && type === 'remission' && (
              <div style={{ fontSize: 12, color: 'var(--blue)', fontWeight: 600 }}>
                Facturado en: <Link to={`/ingresos/facturas/${d.related_id}`} style={{ textDecoration: 'underline' }}>{d.related_number || `#${d.related_id}`}</Link>
              </div>
            )}
          </div>
        </div>
      )}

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

function PaymentReportCard({ report, docId, writable, onResolve }: { report: any; docId?: string; writable: boolean; onResolve: (decision: 'accept' | 'reject') => void }) {
  const [receiptUrl, setReceiptUrl] = useState('');
  const [receiptError, setReceiptError] = useState(false);
  useEffect(() => {
    let live = true;
    let objectUrl = '';
    if (!report.has_receipt) return;
    const token = getToken();
    fetch(`/api/sales/invoice/${docId}/payment-reports/${report.id}/receipt`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).then((response) => {
      if (!response.ok) throw new Error('No se pudo cargar el comprobante.');
      return response.blob();
    }).then((blob) => {
      objectUrl = URL.createObjectURL(blob);
      if (live) setReceiptUrl(objectUrl);
      else URL.revokeObjectURL(objectUrl);
    }).catch(() => { if (live) setReceiptError(true); });
    return () => { live = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [report.id, docId, report.has_receipt]);
  const statusLabel = report.status === 'pending' ? 'Pendiente' : report.status === 'accepted' ? 'Aceptado' : 'Rechazado';
  return (
    <article className="payment-report-row">
      <div className="payment-report-main">
        <div className="payment-report-title"><strong>{money(report.amount)}</strong><span className={`payment-report-status status-${report.status}`}>{statusLabel}</span></div>
        <dl className="payment-report-details">
          <div><dt>Banco</dt><dd>{report.bank_name || '—'}</dd></div>
          <div><dt>Referencia</dt><dd>{report.reference}</dd></div>
          <div><dt>Fecha</dt><dd>{fdate(report.date)}</dd></div>
          {report.notes && <div className="payment-report-notes"><dt>Notas</dt><dd>{report.notes}</dd></div>}
        </dl>
        {report.has_receipt && (receiptUrl ? <a className="payment-report-receipt" href={receiptUrl} target="_blank" rel="noreferrer"><img src={receiptUrl} alt={`Comprobante del reporte ${report.reference}`} />Ver comprobante</a>
          : <span className="muted small">{receiptError ? 'No se pudo cargar el comprobante.' : 'Cargando comprobante…'}</span>)}
      </div>
      {writable && report.status === 'pending' && <div className="payment-report-actions">
        <button className="btn" onClick={() => onResolve('reject')}>Rechazar</button>
        <button className="btn primary" onClick={() => onResolve('accept')}>Aceptar</button>
      </div>}
      {report.status === 'accepted' && <p className="payment-report-help">Registra el cobro desde Pagos para aplicarlo a la factura.</p>}
    </article>
  );
}
