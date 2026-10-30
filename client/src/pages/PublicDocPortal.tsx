import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  FileText, Download, CheckCircle2, AlertCircle, Clock, Send,
  Building2, Phone, Mail, MapPin, QrCode, CreditCard, ChevronRight, UploadCloud, Sparkles
} from 'lucide-react';

function money(v: number | string | null | undefined): string {
  const n = Number(v) || 0;
  return `RD$ ${n.toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fdate(d: string | null | undefined): string {
  if (!d) return '—';
  try {
    const [y, m, day] = d.slice(0, 10).split('-');
    return `${day}/${m}/${y}`;
  } catch {
    return d;
  }
}

export function PublicDocPortal() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal para reportar pago
  const [reportOpen, setReportOpen] = useState(false);
  const [reportAmount, setReportAmount] = useState('');
  const [reportBank, setReportBank] = useState('Banco Popular Dominicano');
  const [reportRef, setReportRef] = useState('');
  const [reportDate, setReportDate] = useState(new Date().toISOString().slice(0, 10));
  const [reportNotes, setReportNotes] = useState('');
  const [reportImg, setReportImg] = useState<string | null>(null);
  const [submittingReport, setSubmittingReport] = useState(false);
  const [reportSuccess, setReportSuccess] = useState(false);
  const [reportError, setReportError] = useState('');

  // Estado de cuenta
  const [statementOpen, setStatementOpen] = useState(false);
  const [statement, setStatement] = useState<any | null>(null);
  const [loadingStatement, setLoadingStatement] = useState(false);

  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex'; document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    fetch(`/api/public/portal/docs/${token}`)
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || 'El documento solicitado no está disponible o el enlace ha caducado.');
        }
        return res.json();
      })
      .then((d) => {
        setData(d);
        setReportAmount(String(d.doc.balance > 0 ? d.doc.balance : d.doc.total));
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [token]);

  const loadStatement = () => {
    if (statement || loadingStatement) {
      setStatementOpen(!statementOpen);
      return;
    }
    setLoadingStatement(true);
    fetch(`/api/public/portal/docs/${token}/statement`)
      .then((r) => r.json())
      .then((s) => {
        setStatement(s);
        setStatementOpen(true);
      })
      .catch(() => {})
      .finally(() => setLoadingStatement(false));
  };

  const handleReportPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportRef.trim()) return;
    setReportError('');
    setSubmittingReport(true);
    try {
      const res = await fetch(`/api/public/portal/docs/${token}/payment-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: Number(reportAmount),
          bank_name: reportBank,
          reference: reportRef,
          date: reportDate,
          notes: reportNotes,
          receipt_img: reportImg,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Error al reportar el pago.');
      }
      setReportSuccess(true);
      setTimeout(() => {
        setReportOpen(false);
        setReportSuccess(false);
        // Recargar datos
        fetch(`/api/public/portal/docs/${token}`).then((r) => r.json()).then(setData);
      }, 2000);
    } catch (err: any) {
      setReportError(err.message || 'No se pudo reportar el pago.');
    } finally {
      setSubmittingReport(false);
    }
  };

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ textAlign: 'center', padding: 24 }}>
          <div className="spinner" style={{ width: 44, height: 44, border: '4px solid var(--line)', borderTopColor: 'var(--brand)', borderRadius: '50%', margin: '0 auto 16px', animation: 'spin 0.8s linear infinite' }} />
          <p style={{ color: 'var(--muted)', fontSize: 15, fontWeight: 500 }}>Cargando portal de factura…</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', padding: 16, fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ maxWidth: 460, width: '100%', background: 'var(--surface)', borderRadius: 12, padding: 32, textAlign: 'center', boxShadow: '0 4px 20px rgba(0,0,0,0.06)', border: '1px solid var(--line)' }}>
          <AlertCircle size={48} style={{ color: 'var(--red)', margin: '0 auto 16px' }} />
          <h2 style={{ fontSize: 20, color: 'var(--ink)', marginBottom: 8, fontWeight: 700 }}>Enlace no disponible</h2>
          <p style={{ color: 'var(--muted)', fontSize: 14, lineHeight: 1.5, marginBottom: 24 }}>{error || 'No se pudo acceder al documento solicitado.'}</p>
          <a href="/" style={{ display: 'inline-flex', padding: '10px 20px', background: 'var(--ink)', color: 'var(--on-brand)', borderRadius: 8, textDecoration: 'none', fontSize: 14, fontWeight: 600 }}>
            Volver al inicio
          </a>
        </div>
      </div>
    );
  }

  const { doc, company, contact, customer_reports } = data;
  const isPaid = doc.status === 'closed' || doc.balance <= 0.005;
  const isOverdue = !isPaid && doc.due_date && new Date(doc.due_date).getTime() < Date.now();

  return (
    <div className="public-doc-portal" style={{ minHeight: '100vh', background: 'var(--surface-2)', color: 'var(--ink)', fontFamily: 'system-ui, -apple-system, sans-serif', padding: '24px 16px 48px' }}>
      <div style={{ maxWidth: 900, margin: '0 auto' }}>
        
        {/* Barra superior de acciones */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {company.logo ? (
              <img src={company.logo} alt={company.name} style={{ maxHeight: 38, maxWidth: 140, objectFit: 'contain' }} />
            ) : (
              <div style={{ background: 'var(--blue)', color: 'var(--on-brand)', fontWeight: 800, padding: '6px 12px', borderRadius: 6, fontSize: 16 }}>
                {company.name?.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div>
              <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--ink)' }}>{company.name}</div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>RNC: {company.rnc || '—'}</div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <a
              href={`/api/public/docs/${token}.pdf`}
              download
              target="_blank"
              rel="noreferrer"
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 16px', background: 'var(--surface)',
                border: '1px solid var(--line-2)', borderRadius: 8, color: 'var(--ink)', fontSize: 13, fontWeight: 600, textDecoration: 'none',
                boxShadow: '0 1px 2px rgba(0,0,0,0.05)', cursor: 'pointer'
              }}
            >
              <Download size={15} /> Descargar PDF Oficial
            </a>

            {!isPaid && (
              <button
                type="button"
                onClick={() => {
                  setReportAmount(String(doc.balance > 0 ? doc.balance : ''));
                  setReportOpen(true);
                }}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 18px', background: 'var(--green)',
                  border: 'none', borderRadius: 8, color: 'var(--on-brand)', fontSize: 13, fontWeight: 600,
                  boxShadow: '0 2px 4px rgba(22,163,74,0.25)', cursor: 'pointer'
                }}
              >
                <CreditCard size={15} /> Reportar Transferencia
              </button>
            )}

            <button
              type="button"
              onClick={loadStatement}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 14px', background: 'var(--surface)',
                border: '1px solid var(--line-2)', borderRadius: 8, color: 'var(--blue)', fontSize: 13, fontWeight: 600,
                boxShadow: '0 1px 2px rgba(0,0,0,0.05)', cursor: 'pointer'
              }}
            >
              <FileText size={15} /> {statementOpen ? 'Ocultar Estado de Cuenta' : 'Ver Estado de Cuenta'}
            </button>
          </div>
        </div>

        {/* Sección Estado de Cuenta Expandible */}
        {statementOpen && statement && (
          <div style={{ background: 'var(--surface)', borderRadius: 12, border: '1px solid var(--blue-border)', padding: 20, marginBottom: 20, boxShadow: '0 4px 12px rgba(2,132,199,0.08)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, color: 'var(--blue)', fontWeight: 700 }}>Estado de Cuenta del Cliente</h3>
                <div style={{ fontSize: 12, color: 'var(--muted)' }}>Todas las facturas pendientes registradas con {company.name}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>Deuda Total Acumulada: </span>
                <span style={{ fontSize: 17, fontWeight: 700, color: 'var(--red)' }}>{money(statement.total_balance)}</span>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--line)', color: 'var(--muted)', textAlign: 'left' }}>
                    <th style={{ padding: '8px 6px' }}>Factura / NCF</th>
                    <th style={{ padding: '8px 6px' }}>Emisión</th>
                    <th style={{ padding: '8px 6px' }}>Vencimiento</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right' }}>Total</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right' }}>Saldo Pendiente</th>
                    <th style={{ padding: '8px 6px', textAlign: 'center' }}>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {statement.invoices?.map((inv: any) => (
                    <tr key={inv.id} style={{ borderBottom: '1px solid var(--surface-2)', background: inv.id === doc.id ? 'var(--blue-bg)' : 'transparent' }}>
                      <td style={{ padding: '8px 6px', fontWeight: 600 }}>{inv.ncf || inv.number} {inv.id === doc.id && <span style={{ fontSize: 10, color: 'var(--blue)' }}>(Esta factura)</span>}</td>
                      <td style={{ padding: '8px 6px', color: 'var(--muted)' }}>{fdate(inv.date)}</td>
                      <td style={{ padding: '8px 6px', color: 'var(--muted)' }}>{fdate(inv.due_date)}</td>
                      <td style={{ padding: '8px 6px', textAlign: 'right' }}>{money(inv.total)}</td>
                      <td style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 700, color: 'var(--red)' }}>{money(inv.balance)}</td>
                      <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                        {inv.days_overdue > 0 ? (
                          <span style={{ background: 'var(--red-bg)', color: 'var(--red)', fontSize: 11, padding: '2px 8px', borderRadius: 10, fontWeight: 600 }}>Vencida ({inv.days_overdue}d)</span>
                        ) : (
                          <span style={{ background: 'var(--amber-bg)', color: 'var(--amber)', fontSize: 11, padding: '2px 8px', borderRadius: 10, fontWeight: 600 }}>Por vencer</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Notificaciones y estado de pagos reportados */}
        {customer_reports && customer_reports.length > 0 && (
          <div style={{ marginBottom: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {customer_reports.map((rep: any) => {
              const isAccepted = rep.status === 'accepted';
              const isRejected = rep.status === 'rejected';
              const bg = isAccepted ? 'var(--green-bg)' : isRejected ? 'var(--red-bg)' : 'var(--amber-bg)';
              const border = isAccepted ? 'var(--green-border)' : isRejected ? 'var(--red-border)' : 'var(--amber)';
              const color = isAccepted ? 'var(--green)' : isRejected ? 'var(--red)' : 'var(--amber)';

              return (
                <div key={rep.id || rep.reference} style={{ background: bg, border: `1px solid ${border}`, borderRadius: 10, padding: '12px 16px', display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                  {isAccepted ? (
                    <CheckCircle2 size={20} style={{ color, flexShrink: 0, marginTop: 2 }} />
                  ) : isRejected ? (
                    <AlertCircle size={20} style={{ color, flexShrink: 0, marginTop: 2 }} />
                  ) : (
                    <Clock size={20} style={{ color, flexShrink: 0, marginTop: 2 }} />
                  )}
                  <div style={{ fontSize: 13, color: 'var(--ink)' }}>
                    <div style={{ fontWeight: 600, color, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span>
                        {isAccepted ? 'Pago aprobado y aplicado a la factura' : isRejected ? 'Pago no conciliado / rechazado' : 'Pago reportado en proceso de verificación'}
                      </span>
                      <span style={{ fontSize: 11, background: 'var(--surface-2)', padding: '1px 6px', borderRadius: 4 }}>
                        Ref: {rep.reference}
                      </span>
                    </div>
                    <div style={{ marginTop: 3, color: 'var(--ink-2)' }}>
                      Monto: <strong>RD$ {Number(rep.amount).toLocaleString('es-DO', { minimumFractionDigits: 2 })}</strong> · Banco: {rep.bank_name || 'Transferencia'} · Fecha: {rep.date}
                    </div>
                    {isRejected && rep.rejection_reason && (
                      <div style={{ marginTop: 4, color: 'var(--red)', fontSize: 12, fontWeight: 500 }}>
                        Motivo del rechazo: "{rep.rejection_reason}"
                      </div>
                    )}
                    {!isAccepted && !isRejected && (
                      <div style={{ marginTop: 3, color: 'var(--muted)', fontSize: 12 }}>
                        Nuestro departamento de cobros verificará la acreditación y actualizará el balance automáticamente.
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Tarjeta Principal de la Factura (Factura Digital Interactiva) */}
        <div style={{ background: 'var(--surface)', borderRadius: 16, border: '1px solid var(--line)', boxShadow: '0 8px 30px rgba(0,0,0,0.06)', overflow: 'hidden' }}>
          
          {/* Encabezado con Estado Fiscal */}
          <div style={{ padding: '24px 28px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16, background: 'var(--surface-2)' }}>
            <div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--blue)', marginBottom: 4 }}>
                <FileText size={14} /> Documento Tributario Dominicano
              </div>
              <h1 style={{ margin: '0 0 6px', fontSize: 24, fontWeight: 800, color: 'var(--ink)' }}>
                {doc.ncf || doc.number || 'Factura'}
              </h1>
              <div style={{ fontSize: 13, color: 'var(--muted)' }}>
                Fecha de emisión: <strong>{fdate(doc.date)}</strong> · Vence: <strong>{fdate(doc.due_date)}</strong>
              </div>
            </div>

            <div style={{ textAlign: 'right' }}>
              <div style={{ marginBottom: 6 }}>
                {isPaid ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 14px', borderRadius: 20, background: 'var(--green-bg)', color: 'var(--green)', fontWeight: 700, fontSize: 13 }}>
                    <CheckCircle2 size={15} /> PAGADA EN SU TOTALIDAD
                  </span>
                ) : isOverdue ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 14px', borderRadius: 20, background: 'var(--red-bg)', color: 'var(--red)', fontWeight: 700, fontSize: 13 }}>
                    <AlertCircle size={15} /> PENDIENTE DE PAGO (VENCIDA)
                  </span>
                ) : (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 14px', borderRadius: 20, background: 'var(--amber-bg)', color: 'var(--amber)', fontWeight: 700, fontSize: 13 }}>
                    <Clock size={15} /> PENDIENTE DE PAGO
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>Saldo por pagar: <strong style={{ color: isPaid ? 'var(--green)' : 'var(--red)', fontSize: 15 }}>{money(doc.balance)}</strong></div>
            </div>
          </div>

          {/* Información del Cliente y Emisor */}
          <div style={{ padding: '20px 28px', borderBottom: '1px solid var(--line)', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20, fontSize: 13 }}>
            <div>
              <div style={{ textTransform: 'uppercase', fontSize: 11, fontWeight: 700, color: 'var(--muted)', marginBottom: 6 }}>Facturado a</div>
              <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)', marginBottom: 2 }}>{contact.name}</div>
              {contact.identification && <div style={{ color: 'var(--ink-2)' }}>{contact.id_type || 'RNC/ID'}: <strong className="mono">{contact.identification}</strong></div>}
              {contact.address && <div style={{ color: 'var(--muted)' }}>{contact.address}</div>}
              {contact.phone && <div style={{ color: 'var(--muted)' }}>Tel: {contact.phone}</div>}
            </div>

            <div>
              <div style={{ textTransform: 'uppercase', fontSize: 11, fontWeight: 700, color: 'var(--muted)', marginBottom: 6 }}>Emisor</div>
              <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)', marginBottom: 2 }}>{company.name}</div>
              <div style={{ color: 'var(--ink-2)' }}>RNC: <strong className="mono">{company.rnc}</strong></div>
              {company.address && <div style={{ color: 'var(--muted)' }}>{company.address}</div>}
              {company.phone && <div style={{ color: 'var(--muted)' }}>Tel: {company.phone}</div>}
              {company.email && <div style={{ color: 'var(--muted)' }}>Email: {company.email}</div>}
            </div>
          </div>

          {/* Tabla de Productos / Servicios */}
          <div style={{ overflowX: 'auto', padding: '0 28px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', margin: '16px 0', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--line)', color: 'var(--ink-2)', textAlign: 'left' }}>
                  <th style={{ padding: '10px 8px', width: '45%' }}>Descripción / Producto</th>
                  <th style={{ padding: '10px 8px', textAlign: 'center', width: '15%' }}>Cantidad</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right', width: '20%' }}>Precio Unitario</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right', width: '20%' }}>Monto Total</th>
                </tr>
              </thead>
              <tbody>
                {doc.lines?.map((line: any, idx: number) => {
                  const lineTotal = (line.quantity || 1) * (line.price || 0) * (1 - (line.discount_pct || 0) / 100);
                  return (
                    <tr key={line.id || idx} style={{ borderBottom: '1px solid var(--surface-2)' }}>
                      <td style={{ padding: '12px 8px' }}>
                        <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{line.item_name || line.description}</div>
                        {line.item_reference && <div style={{ fontSize: 11, color: 'var(--muted)' }}>SKU: {line.item_reference}</div>}
                        {line.discount_pct > 0 && <span style={{ fontSize: 11, color: 'var(--green)', fontWeight: 600 }}>Desc: {line.discount_pct}%</span>}
                      </td>
                      <td style={{ padding: '12px 8px', textAlign: 'center', color: 'var(--ink-2)', fontWeight: 600 }}>
                        {line.quantity} {line.unit || ''}
                      </td>
                      <td style={{ padding: '12px 8px', textAlign: 'right', color: 'var(--ink-2)' }}>
                        {money(line.price)}
                      </td>
                      <td style={{ padding: '12px 8px', textAlign: 'right', fontWeight: 700, color: 'var(--ink)' }}>
                        {money(lineTotal)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Bloque de Totales */}
          <div style={{ padding: '20px 28px', background: 'var(--bg)', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'flex-end' }}>
            <div style={{ width: '100%', maxWidth: 320 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 13, color: 'var(--ink-2)' }}>
                <span>Subtotal:</span>
                <span>{money(doc.subtotal)}</span>
              </div>
              {doc.discount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 13, color: 'var(--green)' }}>
                  <span>Descuentos:</span>
                  <span>- {money(doc.discount)}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 13, color: 'var(--ink-2)' }}>
                <span>ITBIS / Impuestos:</span>
                <span>{money(doc.total - doc.subtotal + (doc.discount || 0))}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0 6px', fontSize: 18, fontWeight: 800, color: 'var(--ink)', borderTop: '2px solid var(--line)', marginTop: 6 }}>
                <span>Total Facturado:</span>
                <span>{money(doc.total)}</span>
              </div>
              {doc.paid > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 13, color: 'var(--green)' }}>
                  <span>Monto Pagado:</span>
                  <span>- {money(doc.paid)}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontSize: 15, fontWeight: 800, color: isPaid ? 'var(--green)' : 'var(--red)' }}>
                <span>Balance Pendiente:</span>
                <span>{money(doc.balance)}</span>
              </div>
            </div>
          </div>

          {/* Notas y Términos */}
          {(doc.terms || doc.notes) && (
            <div style={{ padding: '16px 28px', borderTop: '1px solid var(--line)', background: 'var(--surface)', fontSize: 12, color: 'var(--muted)' }}>
              {doc.notes && <div><strong>Notas:</strong> {doc.notes}</div>}
              {doc.terms && <div style={{ marginTop: 4 }}><strong>Términos y condiciones:</strong> {doc.terms}</div>}
            </div>
          )}
        </div>

        {/* Pie de página con verificación */}
        <div style={{ textAlign: 'center', marginTop: 32, fontSize: 12, color: 'var(--muted)' }}>
          Documento fiscal emitido de conformidad con las disposiciones de la DGII · Powered by <strong style={{ color: 'var(--muted)' }}>CUÁDRATE</strong>
        </div>
      </div>

      {/* Modal para reportar pago por transferencia */}
      {reportOpen && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(15,23,42,0.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div className="public-report-dialog" style={{ background: 'var(--surface)', borderRadius: 14, maxWidth: 480, width: '100%', padding: 24, boxShadow: '0 20px 40px rgba(0,0,0,0.2)' }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 18, color: 'var(--ink)', fontWeight: 700 }}>Reportar Pago por Transferencia</h3>
            <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--muted)' }}>
              Ingresa los datos del comprobante de transferencia bancaria para que el departamento de cobros valide tu pago.
            </p>

            {reportSuccess ? (
              <div style={{ textAlign: 'center', padding: '24px 0' }}>
                <CheckCircle2 size={44} style={{ color: 'var(--green)', margin: '0 auto 12px' }} />
                <h4 style={{ margin: '0 0 6px', fontSize: 16, color: 'var(--green)', fontWeight: 700 }}>¡Pago reportado con éxito!</h4>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>Estaremos confirmando tu comprobante a la brevedad.</p>
              </div>
            ) : (
              <form onSubmit={handleReportPayment} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>Monto Pagado (RD$) *</label>
                  <input
                    type="number"
                    step="any"
                    required
                    style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 14 }}
                    value={reportAmount}
                    onChange={(e) => setReportAmount(e.target.value)}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>Banco Destino *</label>
                  <select
                    style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13, background: 'var(--surface)' }}
                    value={reportBank}
                    onChange={(e) => setReportBank(e.target.value)}
                  >
                    <option>Banco Popular Dominicano</option>
                    <option>Banreservas (Banco de Reservas)</option>
                    <option>Banco BHD</option>
                    <option>Banco Santa Cruz</option>
                    <option>Scotiabank República Dominicana</option>
                    <option>Asociación Popular de Ahorros y Préstamos (APAP)</option>
                    <option>Otro Banco / Transferencia ACH</option>
                  </select>
                </div>

                <div className="public-report-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>No. de Confirmación / Referencia *</label>
                    <input
                      required
                      placeholder="Ej. 9845210"
                      style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                      value={reportRef}
                      onChange={(e) => setReportRef(e.target.value)}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>Fecha de Pago *</label>
                    <input
                      type="date"
                      required
                      style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                      value={reportDate}
                      onChange={(e) => setReportDate(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>Foto / Captura del Comprobante (Opcional)</label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ fontSize: 12 }}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setReportError('El comprobante debe ser PNG, JPG o WEBP.'); e.target.value = ''; return; }
                        if (file.size > 1.5 * 1024 * 1024) { setReportError('El comprobante no puede superar 1.5 MB.'); e.target.value = ''; return; }
                        setReportError('');
                        const reader = new FileReader();
                        reader.onload = () => setReportImg(reader.result as string);
                        reader.readAsDataURL(file);
                      }
                    }}
                  />
                  {reportError && <div role="alert" className="public-report-error">{reportError}</div>}
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 12 }}>
                  <button
                    type="button"
                    onClick={() => setReportOpen(false)}
                    style={{ padding: '8px 16px', borderRadius: 6, border: '1px solid var(--line-2)', background: 'var(--surface)', cursor: 'pointer', fontSize: 13 }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={submittingReport}
                    style={{ padding: '8px 18px', borderRadius: 6, border: 'none', background: 'var(--green)', color: 'var(--on-brand)', fontWeight: 600, cursor: 'pointer', fontSize: 13 }}
                  >
                    {submittingReport ? 'Enviando…' : 'Enviar Comprobante'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default PublicDocPortal;
