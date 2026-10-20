import { useState } from 'react';
import { ErrorBox, Loading, useFetch } from '../ui';
import { taskStatusLabels, type RetentionTask } from '../../lib/retention';
import TaskList from './TaskList';
import TemplatesEditor from './TemplatesEditor';

export default function TasksBoard() {
  const [status, setStatus] = useState('open');
  const tasks = useFetch<{ tasks: RetentionTask[] }>(`/platform/retention/tasks?status=${status}`);
  return <>
    <section className="card ai-card ai-health-section">
      <h2>Tareas de seguimiento</h2>
      <p className="ai-fu-hint">
        Tareas manuales para dar seguimiento a las empresas. No se envía nada automáticamente.
      </p>
      <div className="ai-fu-row" role="group" aria-label="Estado de las tareas">
        {Object.entries(taskStatusLabels).map(([key, label]) => <button key={key} type="button"
          className={`btn sm ${status === key ? 'primary' : ''}`} aria-pressed={status === key}
          onClick={() => setStatus(key)}>{label}</button>)}
      </div>
      {tasks.loading && !tasks.data && <Loading />}
      {tasks.error && <ErrorBox error={tasks.error} />}
      {tasks.data && <TaskList tasks={tasks.data.tasks} showCompany onChange={tasks.reload} />}
    </section>
    <TemplatesEditor />
  </>;
}
