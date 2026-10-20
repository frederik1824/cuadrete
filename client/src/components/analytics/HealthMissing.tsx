export default function HealthMissing({ items }: { items: string[] }) {
  return <section className="card ai-card ai-health-section">
    <h2>Qué le falta</h2>
    {items.length ? <ul className="ai-health-checklist">{items.map((item) => (
      <li key={item}><span aria-hidden="true">○</span>{item}</li>
    ))}</ul> : <p>No se identificaron pendientes de configuración o activación.</p>}
  </section>;
}
