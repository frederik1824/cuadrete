import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle } from 'lucide-react';
import { api } from '../lib/api';

export type GuideStep = { key: string; title: string; detail: string; to: string; done: boolean };
export type Guide = { steps: GuideStep[]; completed: boolean };

// La guía es solo una ayuda: si el servidor no la entrega (p. ej. usuarios sin rol de administrador), no se muestra.
export function useStartGuide() {
  const [guide, setGuide] = useState<Guide | null>(null);
  useEffect(() => {
    api.get<Guide>('/start-guide').then(setGuide).catch(() => setGuide(null));
  }, []);
  return guide;
}

export function StartGuideSteps({ guide }: { guide: Guide }) {
  const pending = guide.steps.find((step) => !step.done);
  return <ol className="start-guide-steps" aria-label="Guía de inicio en 3 pasos">
    {guide.steps.map((step) => <li key={step.key} className={step.done ? 'done' : ''}>
      {step.done ? <CheckCircle2 size={18} aria-hidden="true" /> : <Circle size={18} aria-hidden="true" />}
      <div>
        <strong>{step.title}</strong>
        <span>{step.detail}</span>
      </div>
      {step === pending && <Link className="btn sm primary" to={step.to}>Empezar</Link>}
    </li>)}
  </ol>;
}

// Tarjeta independiente para el tablero Simple: se oculta sola al completarse o al descartarla.
export function StartGuideCard() {
  const guide = useStartGuide();
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    api.get<{ dismissed?: boolean }>('/import-center/onboarding')
      .then((state) => setDismissed(Boolean(state.dismissed)))
      .catch(() => setDismissed(true));
  }, []);

  async function dismiss() {
    setDismissed(true);
    try {
      await api.put('/import-center/onboarding', { dismissed: true });
    } catch { /* si falla, se vuelve a mostrar en la próxima visita */ }
  }

  if (!guide || guide.completed || dismissed !== false) return null;
  return <section className="card start-guide-card" aria-label="Guía de inicio">
    <div className="start-guide-head">
      <div>
        <h2>Empieza en 3 pasos</h2>
        <p>Así dejas tu negocio listo para operar. Puedes hacerlo a tu ritmo.</p>
      </div>
      <button className="btn sm ghost" type="button" onClick={dismiss}>Descartar</button>
    </div>
    <StartGuideSteps guide={guide} />
  </section>;
}
