import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download, PenLine, RefreshCw, Send } from 'lucide-react';
import { api, getToken } from '../lib/api';
import { fdatetime } from '../lib/format';
import { useToast } from './ui';

export const ECF_STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'Sin firmar', tone: 'gray' },
  signed: { label: 'Firmado, sin enviar', tone: 'blue' },
  sent: { label: 'En proceso DGII', tone: 'amber' },
  accepted: { label: 'Aceptado', tone: 'green' },
  conditional: { label: 'Aceptado condicional', tone: 'amber' },
  rejected: { label: 'Rechazado', tone: 'red' },
};

export function useQr(text?: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!text) { setSrc(null); return; }
    QRCode.toDataURL(text, { margin: 1, width: 220 }).then(setSrc).catch(() => setSrc(null));
  }, [text]);
  return src;
}

/** Panel de acciones del comprobante electrónico (no se imprime). */
export function EcfPanel({ doc, onChange }: { doc: any; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const st = ECF_STATUS[doc.ecf_status] || ECF_STATUS.pending;
  const act = async (action: string, ok: string) => {
    setBusy(action);
    try { await api.post(`/ecf/${doc.id}/${action}`); toast(ok); onChange(); } catch (e: any) { toast(e.message, 'error'); onChange(); } finally { setBusy(''); }
  };
  const download = async () => {
    const res = await fetch(`/api/ecf/${doc.id}/xml`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) return toast((await res.json().catch(() => ({}))).error || 'No se pudo generar el XML', 'error');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = `${doc.number}.xml`;
    a.click();
  };
  return (
    <div className="card no-print" style={{ maxWidth: 860, margin: '0 auto 16px' }}>
      <div className="card-head">
        <div className="row">
          <h3>Comprobante fiscal electrónico</h3>
          <span className={`badge ${st.tone}`}>{st.label}</span>
        </div>
        <div className="row wrap">
          <button className="btn sm" onClick={download}><Download size={14} /> XML</button>
          {['pending', 'signed', 'rejected'].includes(doc.ecf_status) && (
            <button className="btn sm" disabled={!!busy} onClick={() => act('sign', 'Comprobante firmado')}><PenLine size={14} /> {busy === 'sign' ? 'Firmando…' : doc.ecf_status === 'pending' ? 'Firmar' : 'Volver a firmar'}</button>
          )}
          {['signed', 'rejected'].includes(doc.ecf_status) && (
            <button className="btn primary sm" disabled={!!busy} onClick={() => act('send', 'Enviado a la DGII')}><Send size={14} /> {busy === 'send' ? 'Enviando…' : 'Enviar a la DGII'}</button>
          )}
          {['sent', 'conditional'].includes(doc.ecf_status) && (
            <button className="btn sm" disabled={!!busy} onClick={() => act('check', 'Estado actualizado')}><RefreshCw size={14} /> Consultar estado</button>
          )}
        </div>
      </div>
      <div className="card-pad small">
        {doc.ecf_security_code
          ? <div className="row wrap" style={{ gap: 24 }}><span>Código de seguridad: <b className="mono">{doc.ecf_security_code}</b></span><span>Firmado: {doc.ecf_signed_at}</span>{doc.ecf_track_id && <span>TrackId: <span className="mono">{doc.ecf_track_id}</span></span>}</div>
          : <span className="muted">Firma el comprobante con tu certificado digital para generar el código de seguridad y el QR.</span>}
        {doc.ecf_events?.length > 0 && (
          <ul style={{ margin: '10px 0 0', paddingLeft: 18 }} className="muted">
            {doc.ecf_events.slice(0, 5).map((e: any, i: number) => <li key={i}>{fdatetime(e.created_at)} · <b>{e.event}</b>{e.detail ? ` — ${e.detail}` : ''}</li>)}
          </ul>
        )}
      </div>
    </div>
  );
}
