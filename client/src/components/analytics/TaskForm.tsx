import { FormEvent, useState } from 'react';
import { api } from '../../lib/api';
import { taskKindLabels } from '../../lib/retention';

export default function TaskForm({ companyId, onCreated }: { companyId: number; onCreated: () => void }) {
  const [kind, setKind] = useState('contact');
  const [dueAt, setDueAt] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      await api.post('/platform/retention/tasks', { company_id: companyId, kind, due_at: dueAt, note });
      setNote('');
      setDueAt('');
      onCreated();
    } catch (failure: any) {
      setError(failure.message || 'No se pudo crear la tarea.');
    }
  }

  return <form className="ai-fu-form" onSubmit={submit}>
    <label>Tipo
      <select className="input" value={kind} onChange={(event) => setKind(event.target.value)}>
        {Object.entries(taskKindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>
    <label>Fecha límite
      <input className="input" type="date" value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
    </label>
    <label className="ai-fu-wide">Nota (sin datos sensibles)
      <input className="input" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
    </label>
    <button className="btn" type="submit">Crear tarea</button>
    {error && <p className="ai-fu-error" role="alert">{error}</p>}
  </form>;
}
