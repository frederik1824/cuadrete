import { useState } from 'react';
import { api } from '../../lib/api';
import { ErrorBox, Loading, useFetch } from '../ui';
import { templateLabels, type RetentionTemplate } from '../../lib/retention';

type Payload = { variables: string[]; templates: RetentionTemplate[] };

function TemplateForm({ template, onSaved }: { template: RetentionTemplate; onSaved: () => void }) {
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [active, setActive] = useState(Boolean(template.active));
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  async function save() {
    setMessage('');
    try {
      await api.put(`/platform/retention/templates/${template.key}`, { subject, body, active });
      setFailed(false);
      setMessage('Plantilla guardada.');
      onSaved();
    } catch (failure: any) {
      setFailed(true);
      setMessage(failure.message || 'No se pudo guardar.');
    }
  }

  return <article className="ai-fu-template">
    <h4>{templateLabels[template.key] || template.key}</h4>
    <label>Asunto
      <input className="input" maxLength={120} value={subject} onChange={(event) => setSubject(event.target.value)} />
    </label>
    <label>Mensaje
      <textarea className="input" rows={6} maxLength={2000} value={body}
        onChange={(event) => setBody(event.target.value)} />
    </label>
    <label className="ai-fu-confirm">
      <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
      Plantilla activa
    </label>
    <button className="btn sm" type="button" onClick={save}>Guardar plantilla</button>
    {message && <p className={failed ? 'ai-fu-error' : 'ai-fu-ok'} role={failed ? 'alert' : 'status'}>{message}</p>}
  </article>;
}

export default function TemplatesEditor() {
  const templates = useFetch<Payload>('/platform/retention/templates');
  if (templates.loading && !templates.data) return <Loading />;
  if (templates.error || !templates.data) {
    return <ErrorBox error={templates.error || 'No se pudieron cargar las plantillas.'} />;
  }
  return <section className="card ai-card ai-health-section">
    <h2>Plantillas de mensajes</h2>
    <p className="ai-fu-hint">
      Variables disponibles: {templates.data.variables.map((name) => `{{${name}}}`).join(', ')}. No se permiten enlaces.
    </p>
    {templates.data.templates.map((template) => <TemplateForm key={template.key} template={template}
      onSaved={templates.reload} />)}
  </section>;
}
