import { useEffect, useState } from 'react';
import { Download, Link2, Mail, MessageCircle, Globe, ExternalLink, Copy } from 'lucide-react';
import { api, getToken } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fdate, fdatetime, money } from '../lib/format';
import { Field, Modal, useToast } from './ui';

const DOC_NAMES: Record<string, string> = {
  invoice: 'factura', quote: 'cotización', order: 'orden de venta', credit_note: 'nota de crédito',
  remission: 'conduce', sales_debit_note: 'nota de débito',
};

/** Descarga el PDF con la sesión actual. */
async function downloadPdf(type: string, id: number, name: string) {
  const res = await fetch(`/api/sales/${type}/${id}/pdf?download=1`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'No se pudo generar el PDF.');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = `${name}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Teléfono dominicano en formato internacional para wa.me. */
function waPhone(phone?: string | null) {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10 && /^8[024]9/.test(d)) return `1${d}`;
  return d;
}

function greeting(d: any, company: string, link?: string) {
  const name = DOC_NAMES[d.doc_type] || 'documento';
  const pending = d.doc_type === 'invoice' && d.balance > 0 ? ` Saldo pendiente: ${money(d.balance)}${d.due_date ? `, vence el ${fdate(d.due_date)}` : ''}.` : '';
  return `Hola ${d.contact_name || ''}, le compartimos su ${name} ${d.number || ''} por ${money(d.total)}.${pending}${link ? `\n\nPuede verla aquí: ${link}` : ''}\n\nGracias,\n${company}`;
}

export async function copyShareLink(type: string, docId: number, toast: (s: string, k?: 'ok' | 'error') => void, onSent?: () => void) {
  try {
    const res = (await api.post(`/sales/${type}/${docId}/share`, { base: window.location.origin, channel: 'share' })) as { url: string };
    await navigator.clipboard.writeText(res.url);
    toast('Enlace copiado al portapapeles');
    onSent?.();
  } catch (e: any) {
    toast(e.message, 'error');
  }
}

/** Ruta base del documento: el cajero usa /pos/sales/:id (no tiene acceso a /sales). */
const docBase = (type: string, id: number, pos?: boolean) => (pos ? `/pos/sales/${id}` : `/sales/${type}/${id}`);

export function SendDocActions({ type, doc, onSent, hideLink, pos }: { type: string; doc: any; onSent?: () => void; hideLink?: boolean; pos?: boolean }) {
  const toast = useToast();
  const { company } = useAuth();
  const [email, setEmail] = useState(false);
  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (doc.status === 'draft') return null;
  const fileName = `${DOC_NAMES[type] || 'documento'} ${doc.number || doc.id}`;

  const pdf = async () => {
    setBusy(true);
    try { await downloadPdf(type, doc.id, fileName); } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };

  const copyLink = async () => {
    await copyShareLink(type, doc.id, toast, onSent);
  };

  const openPortal = async () => {
    setBusy(true);
    try {
      const res = await api.post<any>(`${docBase(type, doc.id, pos)}/share`, { base: window.location.origin, channel: 'share' });
      if (res?.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
        onSent?.();
      } else {
        toast('No se pudo generar el enlace del portal.', 'error');
      }
    } catch (e: any) {
      toast(e.message || 'Error al abrir portal', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {!pos && <button className="btn" disabled={busy} onClick={pdf}><Download size={15} /> PDF</button>}
      <button className="btn" onClick={() => setEmail(true)}><Mail size={15} /> Correo</button>
      <button
        type="button"
        className="btn btn-whatsapp"
        onClick={() => setWhatsappOpen(true)}
        title={doc.contact_phone ? `Enviar por WhatsApp a ${doc.contact_phone}` : 'Enviar por WhatsApp'}
      >
        <MessageCircle size={15} /> WhatsApp
      </button>
      <button
        type="button"
        className="btn"
        onClick={openPortal}
        disabled={busy}
        title="Abrir portal digital y estado de cuenta interactivo"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
      >
        <Globe size={15} /> Portal Digital
      </button>
      <button
        type="button"
        className="btn ghost icon sm"
        onClick={copyLink}
        disabled={busy}
        aria-label="Copiar enlace"
        title="Copiar enlace público del portal"
      >
        <Link2 size={16} />
      </button>
      {email && <EmailModal type={type} doc={doc} pos={pos} onClose={() => setEmail(false)} onSent={() => { setEmail(false); onSent?.(); }} />}
      {whatsappOpen && (
        <WhatsAppModal
          type={type}
          doc={doc}
          pos={pos}
          onClose={() => setWhatsappOpen(false)}
          onSent={() => {
            setWhatsappOpen(false);
            onSent?.();
          }}
        />
      )}
    </>
  );
}

export function WhatsAppModal({
  type,
  doc,
  pos,
  onClose,
  onSent,
}: {
  type: string;
  doc: any;
  pos?: boolean;
  onClose: () => void;
  onSent?: () => void;
}) {
  const toast = useToast();
  const { company } = useAuth();
  const [phone, setPhone] = useState(() => doc.contact_phone || '');
  const [savePhone, setSavePhone] = useState(false);
  const [template, setTemplate] = useState<'standard' | 'reminder' | 'receipt'>(
    doc.balance > 0 && doc.status === 'open' ? 'reminder' : doc.balance === 0 ? 'receipt' : 'standard'
  );
  const [busy, setBusy] = useState(false);
  const [publicUrl, setPublicUrl] = useState<string | null>(null);

  const share = async (channel?: string, to?: string) =>
    (await api.post(`${docBase(type, doc.id, pos)}/share`, { base: window.location.origin, channel, to })).url as string;

  // Cargar enlace público para compartir
  useEffect(() => {
    let active = true;
    share('whatsapp')
      .then((url) => {
        if (active && url) {
          const full = url.startsWith('http') ? url : window.location.origin + url;
          setPublicUrl(full);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [type, doc.id, pos]);

  const name = DOC_NAMES[type] || 'documento';
  const docNumber = doc.ncf || doc.number || `#${doc.id}`;
  const companyName = company?.name || 'CUÁDRATE';

  const buildMessage = () => {
    const linkText = publicUrl ? `\n\nPuede ver su factura digital, descargar su PDF oficial o reportar su comprobante de pago aquí:\n${publicUrl}` : '';
    if (template === 'reminder' && doc.balance > 0) {
      return `Hola ${doc.contact_name || ''}, le saludamos de ${companyName}. Le recordamos cordialmente que su ${name} ${docNumber} por valor de ${money(doc.total)} tiene un balance pendiente de ${money(doc.balance)}${doc.due_date ? ` con fecha límite el ${fdate(doc.due_date)}` : ''}.${linkText}\n\nQuedamos a su disposición para cualquier consulta. ¡Gracias!`;
    }
    if (template === 'receipt' || doc.balance === 0) {
      return `Hola ${doc.contact_name || ''}, le confirmamos el cobro de su ${name} ${docNumber} de ${companyName} por un total de ${money(doc.total)}. Su cuenta se encuentra al día.${linkText}\n\n¡Muchas gracias por su preferencia!`;
    }
    return `Hola ${doc.contact_name || ''}, le compartimos su ${name} ${docNumber} de ${companyName} por un total de ${money(doc.total)}.${linkText}\n\nGracias por su compra.`;
  };

  const messageText = buildMessage();

  const handleSend = async () => {
    setBusy(true);
    try {
      const cleanPhone = waPhone(phone);
      if (!cleanPhone && phone.trim()) {
        toast('El número ingresado no es válido.', 'error');
        setBusy(false);
        return;
      }

      // Guardar teléfono en el contacto si se marcó la opción
      if (savePhone && phone.trim() && doc.contact_id) {
        api.put(`/contacts/${doc.contact_id}`, { phone: phone.trim() }).catch(() => {});
      }

      const encoded = encodeURIComponent(messageText);
      const target = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
      window.open(target, '_blank');
      toast('Abriendo chat de WhatsApp...');
      onSent?.();
      onClose();
    } catch (e: any) {
      toast(e.message || 'Error al abrir WhatsApp', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <MessageCircle size={20} className="wa-modal-icon" />
          <span>Enviar por WhatsApp</span>
        </div>
      }
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="button" className="btn btn-whatsapp" disabled={busy} onClick={handleSend}>
            <MessageCircle size={16} /> Abrir en WhatsApp
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        <Field label="Número de WhatsApp del cliente" hint="Ej: 809-555-0101 o 829-555-0202">
          <input
            className="input"
            type="tel"
            autoFocus={!phone}
            value={phone}
            placeholder="809-000-0000"
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>

        {doc.contact_id && !doc.contact_phone && (
          <label className="check" style={{ fontSize: 13, color: 'var(--muted)' }}>
            <input
              type="checkbox"
              checked={savePhone}
              onChange={(e) => setSavePhone(e.target.checked)}
            />
            Guardar este número en los datos de {doc.contact_name}
          </label>
        )}

        <div className="wa-template-tabs">
          <button
            type="button"
            className={`wa-template-btn ${template === 'standard' ? 'is-active' : ''}`}
            onClick={() => setTemplate('standard')}
          >
            <span>Factura emitida</span>
          </button>
          {doc.balance > 0 && (
            <button
              type="button"
              className={`wa-template-btn ${template === 'reminder' ? 'is-active' : ''}`}
              onClick={() => setTemplate('reminder')}
            >
              <span>Recordatorio de cobro</span>
            </button>
          )}
          <button
            type="button"
            className={`wa-template-btn ${template === 'receipt' ? 'is-active' : ''}`}
            onClick={() => setTemplate('receipt')}
          >
            <span>Confirmación de pago</span>
          </button>
        </div>

        {/* Acceso directo interactivo al Portal Digital */}
        <div className="wa-portal-panel" style={{
          borderRadius: 8,
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <span className="wa-portal-title">
              <Globe size={15} /> Enlace al Portal Digital del Cliente:
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              {publicUrl && (
                <button
                  type="button"
                  className="btn sm wa-portal-copy"
                  onClick={async () => {
                    await navigator.clipboard.writeText(publicUrl);
                    toast('Enlace copiado al portapapeles');
                  }}
                >
                  <Copy size={13} /> Copiar
                </button>
              )}
              {publicUrl && (
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn sm wa-portal-open"
                  style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  <ExternalLink size={13} /> Abrir Portal Web ↗
                </a>
              )}
            </div>
          </div>
          <div className="wa-portal-url" style={{
            fontSize: 12,
            fontFamily: 'monospace',
            padding: '6px 10px',
            borderRadius: 6,
            wordBreak: 'break-all'
          }}>
            {publicUrl || 'Generando enlace público seguro…'}
          </div>
        </div>

        <Field label="Mensaje a enviar (vista previa)">
          <textarea
            className="input"
            rows={5}
            readOnly
            value={messageText}
            style={{ fontSize: 12.5, lineHeight: 1.5, background: 'var(--surface-2)', resize: 'vertical' }}
          />
        </Field>
      </div>
    </Modal>
  );
}

function EmailModal({ type, doc, pos, onClose, onSent }: { type: string; doc: any; pos?: boolean; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const { company } = useAuth();
  const name = DOC_NAMES[type] || 'documento';
  const [f, setF] = useState({
    to: doc.contact_email || '', cc: '',
    subject: `${name[0].toUpperCase()}${name.slice(1)} ${doc.number || ''} de ${company?.name || ''}`.trim(),
    message: greeting(doc, company?.name || ''),
  });
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const send = async () => {
    setBusy(true);
    try {
      await api.post(`${docBase(type, doc.id, pos)}/email`, f);
      toast('Correo enviado');
      onSent();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Enviar ${name} por correo`} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={busy || !f.to.trim()} onClick={send}><Mail size={15} /> {busy ? 'Enviando…' : 'Enviar'}</button>
      </>}>
      <div className="stack">
        <Field label="Para" hint="Separa varios correos con coma"><input className="input" type="email" multiple autoFocus value={f.to} onChange={set('to')} /></Field>
        <Field label="CC"><input className="input" type="email" multiple value={f.cc} onChange={set('cc')} /></Field>
        <Field label="Asunto"><input className="input" value={f.subject} onChange={set('subject')} /></Field>
        <Field label="Mensaje"><textarea className="input" rows={7} value={f.message} onChange={set('message')} /></Field>
        <div className="muted small">Se adjunta el PDF del documento.</div>
      </div>
    </Modal>
  );
}

const EVENT_LABELS: Record<string, string> = {
  email: 'Enviado por correo', whatsapp: 'Compartido por WhatsApp', share: 'Enlace copiado',
  payment_reported: 'Pago reportado por el cliente',
  payment_report_accepted: 'Reporte de pago aceptado',
  payment_report_rejected: 'Reporte de pago rechazado',
};

/** Historial de envíos del documento. */
export function DocEvents({ events }: { events: any[] | null }) {
  if (!events?.length) return null;
  return (
    <div className="card no-print" style={{ maxWidth: 860, margin: '16px auto 0' }}>
      <div className="card-head"><h3>Envíos</h3></div>
      <div className="table-wrap"><table className="table">
        <tbody>
          {events.map((e, i) => (
            <tr key={i}>
              <td className="nowrap">{fdatetime(e.created_at)}</td>
              <td>{EVENT_LABELS[e.event] || e.event}{e.detail ? ` · ${e.detail}` : ''}</td>
              <td className="muted">{e.user_name}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </div>
  );
}
