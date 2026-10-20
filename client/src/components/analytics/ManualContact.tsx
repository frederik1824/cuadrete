import { useState } from 'react';
import { api } from '../../lib/api';
import { templateLabels, type ContactSummary, type MessagePreview } from '../../lib/retention';

type Props = { companyId: number; summary: ContactSummary; onSent: () => void };

export default function ManualContact({ companyId, summary, onSent }: Props) {
  const [template, setTemplate] = useState('follow_up');
  const [preview, setPreview] = useState<MessagePreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const base = `/platform/retention/companies/${companyId}`;

  async function showPreview() {
    setError('');
    setNotice('');
    setConfirmed(false);
    try {
      setPreview(await api.post<MessagePreview>(`${base}/preview`, { template_key: template }));
    } catch (failure: any) {
      setError(failure.message || 'No se pudo preparar el mensaje.');
    }
  }

  async function send() {
    setError('');
    try {
      await api.post(`${base}/send`, { template_key: template });
      setPreview(null);
      setNotice('Mensaje enviado. Quedó registrado en el historial de contactos.');
      onSent();
    } catch (failure: any) {
      setError(failure.message || 'No se pudo enviar el mensaje.');
    }
  }

  return <div className="ai-fu-contact">
    <p className="ai-fu-hint">
      Los mensajes se envían uno a uno y solo cuando tú lo confirmas.
      Cada mensaje incluye un enlace para darse de baja.
    </p>
    <div className="ai-fu-row">
      <select className="input" aria-label="Plantilla" value={template}
        onChange={(event) => { setTemplate(event.target.value); setPreview(null); }}>
        {Object.entries(templateLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <button className="btn" type="button" onClick={showPreview}>Ver mensaje</button>
    </div>
    {notice && <p className="ai-fu-ok" role="status">{notice}</p>}
    {error && <p className="ai-fu-error" role="alert">{error}</p>}
    {preview && <article className="ai-fu-preview">
      <h4>{preview.subject}</h4>
      {preview.paragraphs.map((text, index) => <p key={index}>{text}</p>)}
      <small>Destinatario: {preview.recipient
        ? `${preview.recipient.name} (${preview.recipient.email})` : 'sin contacto'}</small>
      {preview.blocked_reason
        ? <p className="ai-fu-error" role="alert">{preview.blocked_reason}</p>
        : <label className="ai-fu-confirm">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          Revisé el mensaje y quiero enviarlo ahora.
        </label>}
      <button className="btn primary" type="button" disabled={!confirmed || Boolean(preview.blocked_reason)}
        onClick={send}>Enviar mensaje</button>
    </article>}
    {!summary.can_contact && !preview && <p className="ai-fu-hint">
      {summary.opt_out
        ? 'La empresa pidió no recibir mensajes de seguimiento.'
        : 'Se alcanzó el máximo de contactos en 90 días.'}
    </p>}
  </div>;
}
