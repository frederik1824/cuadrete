import { useState } from 'react';
import { Download, Link2, Mail, MessageCircle } from 'lucide-react';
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
  const [busy, setBusy] = useState(false);
  if (doc.status === 'draft') return null;
  const fileName = `${DOC_NAMES[type] || 'documento'} ${doc.number || doc.id}`;

  const share = async (channel?: string, to?: string) =>
    (await api.post(`${docBase(type, doc.id, pos)}/share`, { base: window.location.origin, channel, to })).url as string;

  const pdf = async () => {
    setBusy(true);
    try { await downloadPdf(type, doc.id, fileName); } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const whatsapp = async () => {
    const w = window.open('', '_blank');
    try {
      const phone = waPhone(doc.contact_phone);
      const url = await share('whatsapp', phone || undefined);
      const text = encodeURIComponent(greeting(doc, company?.name || '', url));
      const target = `https://wa.me/${phone}?text=${text}`;
      if (w) w.location.href = target; else window.location.href = target;
      onSent?.();
    } catch (e: any) { w?.close(); toast(e.message, 'error'); }
  };
  const copyLink = async () => {
    await copyShareLink(type, doc.id, toast, onSent);
  };

  return (
    <>
      {!pos && <button className="btn" disabled={busy} onClick={pdf}><Download size={15} /> PDF</button>}
      <button className="btn" onClick={() => setEmail(true)}><Mail size={15} /> Enviar</button>
      <button className="btn" onClick={whatsapp} title={doc.contact_phone ? `WhatsApp a ${doc.contact_phone}` : 'El cliente no tiene teléfono; elige el chat en WhatsApp'}>
        <MessageCircle size={15} /> WhatsApp
      </button>
      {!hideLink && <button className="btn ghost icon" onClick={copyLink} aria-label="Copiar enlace" title="Copiar enlace público"><Link2 size={16} /></button>}
      {email && <EmailModal type={type} doc={doc} pos={pos} onClose={() => setEmail(false)} onSent={() => { setEmail(false); onSent?.(); }} />}
    </>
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

const EVENT_LABELS: Record<string, string> = { email: 'Enviado por correo', whatsapp: 'Compartido por WhatsApp', share: 'Enlace copiado' };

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
