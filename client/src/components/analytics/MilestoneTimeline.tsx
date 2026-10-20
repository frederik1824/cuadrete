import { milestoneLabels } from '../../lib/analytics';

type Milestone = { type: string; at: string };

export default function MilestoneTimeline({ milestones }: { milestones: Milestone[] }) {
  return <section className="card ai-card ai-health-section">
    <h2>Hitos de adopción</h2>
    {milestones.length ? <ol className="ai-health-timeline">
      {milestones.map((item, index) => <li key={`${item.type}-${item.at}-${index}`}>
        <time dateTime={item.at}>{new Date(item.at).toLocaleDateString('es-DO')}</time>
        <strong>{milestoneLabels[item.type] || 'Hito registrado'}</strong>
      </li>)}
    </ol> : <p>No hay hitos fechados disponibles.</p>}
  </section>;
}
