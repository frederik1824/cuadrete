import { useState } from 'react';
import { ErrorBox, Loading, useFetch } from '../ui';
import { formatDay, templateLabels, type ContactSummary } from '../../lib/retention';
import ManualContact from './ManualContact';
import TaskForm from './TaskForm';
import TaskList from './TaskList';

export default function FollowUpPanel({ companyId }: { companyId: number }) {
  const summary = useFetch<ContactSummary>(`/platform/retention/companies/${companyId}`);
  const [showForm, setShowForm] = useState(false);
  if (summary.loading && !summary.data) {
    return <section className="card ai-card ai-health-section"><Loading /></section>;
  }
  if (summary.error || !summary.data) return <section className="card ai-card ai-health-section">
    <ErrorBox error={summary.error || 'No se pudo cargar el seguimiento.'} />
  </section>;
  const data = summary.data;
  return <section className="card ai-card ai-health-section ai-fu">
    <h2>Seguimiento</h2>
    <div className="ai-health-chips">
      <span className="ai-chip">{data.contacts_90d} de {data.max_contacts_90d} contactos en 90 días</span>
      {data.opt_out && <span className="ai-chip ai-chip-warn">Pidió no recibir mensajes</span>}
    </div>
    <h3>Tareas abiertas</h3>
    <TaskList tasks={data.tasks} onChange={summary.reload} />
    <button className="btn sm ghost" type="button" onClick={() => setShowForm((value) => !value)}>
      {showForm ? 'Ocultar formulario' : 'Nueva tarea'}
    </button>
    {showForm && <TaskForm companyId={companyId} onCreated={() => { setShowForm(false); summary.reload(); }} />}
    <h3>Contactar por correo</h3>
    <ManualContact companyId={companyId} summary={data} onSent={summary.reload} />
    <h3>Historial de contactos</h3>
    {data.contacts.length ? <ul className="ai-fu-history">{data.contacts.map((item, index) => <li key={index}>
      {formatDay(item.sent_at)} · {templateLabels[item.template_key] || item.template_key}
    </li>)}</ul> : <p className="ai-fu-empty">Aún no se ha contactado a esta empresa.</p>}
  </section>;
}
