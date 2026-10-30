import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, X, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { fdate, money } from '../lib/format';
import { useCan } from '../lib/permissions';
import { ErrorBox, Loading, Modal, useToast } from './ui';

export function CustomerPaymentReports({ onApproveSuccess }: { onApproveSuccess?: () => void }) {
  const toast = useToast();
  const can = useCan();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('pending');
  const [revision, setRevision] = useState(0);
  const [review, setReview] = useState<{ row: any; accept: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setLoading(true);
    api.get(`/payment-reports?status=${status}`).then((data: any) => {
      if (live) { setRows(data.rows); setError(''); }
    }).catch((e) => { if (live) { setError(e.message); toast(e.message, 'error'); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [status, revision]);
  const resolve = async () => {
    if (!review) return;
    setBusy(true);
    try {
      await api.post(`/sales/invoice/${review.row.doc_id}/payment-reports/${review.row.id}/${review.accept ? 'accept' : 'reject'}`, { reason });
      toast('Reporte resuelto. Los cobros y saldos no cambiaron.');
      setReview(null); setReason(''); setRevision((v) => v + 1); onApproveSuccess?.();
    } catch (e: any) { toast(e.message, 'error'); }
    finally { setBusy(false); }
  };
  return <section className="card module-page">
    <div className="row wrap" style={{ gap: 12, justifyContent: 'space-between' }}>
      <div><h2>Pagos reportados</h2><p className="muted">Aceptar o rechazar solo revisa el reporte. Registra el cobro por separado cuando corresponda.</p></div>
      <label>Estado <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="pending">Pendientes</option><option value="accepted">Aceptados</option><option value="rejected">Rechazados</option><option value="all">Todos</option>
      </select></label>
      <button className="btn" onClick={() => setRevision((v) => v + 1)}><RefreshCw size={16} /> Actualizar</button>
    </div>
    <ErrorBox error={error} />
    {loading ? <Loading /> : rows.length === 0 ? <p className="muted">No hay reportes con este estado.</p> : <div className="table-wrap">
      <table><thead><tr><th>Cliente / factura</th><th>Fecha</th><th>Monto reportado</th><th>Referencia</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>
        {rows.map((row) => <tr key={row.id}>
          <td>{row.contact_name}<br /><Link to={`/ingresos/facturas/${row.doc_id}`}>{row.doc_number || '—'}</Link></td>
          <td>{fdate(row.date)}</td><td>{money(row.amount)}</td><td>{row.reference || '—'}</td>
          <td>{({ pending: 'Pendiente', accepted: 'Aceptado', rejected: 'Rechazado' } as Record<string, string>)[row.status]}<div className="muted small">{row.rejection_reason || ''}</div></td>
          <td><div className="row wrap" style={{ gap: 8 }}>
            {!!row.has_receipt && <button className="btn sm" onClick={() => api.get(`/payment-reports/${row.id}`).then((r: any) => setReceipt(r.receipt_img)).catch((e) => toast(e.message, 'error'))}>Ver comprobante</button>}
            {row.status === 'pending' && can('sales', 'write') && <>
              <button className="btn sm" onClick={() => { setReason(''); setReview({ row, accept: true }); }}><Check size={14} /> Aceptar</button>
              <button className="btn sm" onClick={() => { setReason(''); setReview({ row, accept: false }); }}><X size={14} /> Rechazar</button>
            </>}
          </div></td>
        </tr>)}
      </tbody></table>
    </div>}
    {review && <Modal title={review.accept ? 'Aceptar reporte' : 'Rechazar reporte'} onClose={() => !busy && setReview(null)}>
      <p>Reporte de {money(review.row.amount)} para {review.row.doc_number}. Esta acción no registra un cobro ni modifica el saldo.</p>
      {!review.accept && <label>Motivo<textarea className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
      <div className="row wrap"><button className="btn" disabled={busy} onClick={() => setReview(null)}>Cancelar</button><button className="btn primary" disabled={busy || (!review.accept && !reason.trim())} onClick={resolve}>{busy ? 'Guardando…' : 'Confirmar'}</button></div>
    </Modal>}
    {receipt && <Modal title="Comprobante reportado" onClose={() => setReceipt(null)}><img src={receipt} alt="Comprobante enviado por el cliente" style={{ maxWidth: '100%', height: 'auto' }} /></Modal>}
  </section>;
}
