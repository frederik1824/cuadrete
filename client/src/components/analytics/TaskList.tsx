import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { formatDay, taskKindLabels, type RetentionTask } from '../../lib/retention';

export default function TaskList({ tasks, showCompany = false, onChange }: {
  tasks: RetentionTask[]; showCompany?: boolean; onChange: () => void;
}) {
  const [error, setError] = useState('');

  async function close(task: RetentionTask, status: 'done' | 'dismissed') {
    setError('');
    try {
      await api.post(`/platform/retention/tasks/${task.id}/close`, { status });
      onChange();
    } catch (failure: any) {
      setError(failure.message || 'No se pudo cerrar la tarea.');
    }
  }

  if (!tasks.length) return <p className="ai-fu-empty">No hay tareas en este estado.</p>;
  return <>
    {error && <p className="ai-fu-error" role="alert">{error}</p>}
    <ul className="ai-fu-tasks">{tasks.map((task) => <li key={task.id}>
      <div>
        <strong>{taskKindLabels[task.kind] || task.kind}</strong>
        {showCompany && <> · <Link to={`/plataforma/inteligencia/empresas/${task.company_id}`}>
          {task.company_name}
        </Link></>}
        <small>Fecha límite: {formatDay(task.due_at)}</small>
        {task.note && <p>{task.note}</p>}
      </div>
      {task.status === 'open' && <div className="ai-fu-actions">
        <button className="btn sm" type="button" onClick={() => close(task, 'done')}>Marcar hecha</button>
        <button className="btn sm ghost" type="button" onClick={() => close(task, 'dismissed')}>Descartar</button>
      </div>}
    </li>)}</ul>
  </>;
}
