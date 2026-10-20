type Reason = { text: string };

export default function HealthReasons({ reasons }: { reasons: Reason[] }) {
  return <section className="card ai-card ai-health-section">
    <h2>Por qué está en este estado</h2>
    {reasons.length ? <>
      <p className="ai-health-primary-reason">{reasons[0].text}</p>
      {reasons.length > 1 && <ul>{reasons.slice(1).map((reason, index) => (
        <li key={`${reason.text}-${index}`}>{reason.text}</li>
      ))}</ul>}
    </> : <p>No hay razones disponibles. Se requiere una evaluación de salud.</p>}
  </section>;
}
