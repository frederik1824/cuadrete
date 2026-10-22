import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Circle,
  FileText,
  Receipt,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';
import { api } from '../lib/api';
import { Loading, PageHeader } from '../components/ui';

const steps = [
  {
    key: 'company',
    title: 'Datos de la empresa y logo',
    detail: 'Valida el RNC, razón social, dirección, teléfono, régimen fiscal y logotipo corporativo.',
    to: '/configuracion?tab=empresa',
    action: 'Revisar empresa',
    icon: Building2,
    color: '#0284C7',
    bg: '#E0F2FE',
  },
  {
    key: 'numbering',
    title: 'Secuencias y comprobantes NCF',
    detail: 'Configura los tipos de NCF autorizados por DGII (B01, B02, B14, B15), sus secuencias y vencimientos.',
    to: '/configuracion?tab=numeraciones',
    action: 'Configurar NCF',
    icon: Receipt,
    color: 'var(--identity-teal)',
    bg: '#E0F2FE',
  },
  {
    key: 'import',
    title: 'Importación inicial de datos',
    detail: 'Carga tu catálogo de clientes, productos, servicios, existencias por almacén o saldos iniciales.',
    to: '/configuracion/importar',
    action: 'Abrir importador',
    icon: Upload,
    color: '#059669',
    bg: '#D1FAE5',
  },
  {
    key: 'team',
    title: 'Crear los usuarios de tu equipo',
    detail: 'Agrega usuarios, asígnales perfiles de permisos y habilita acceso seguro a tu empresa.',
    to: '/configuracion?tab=usuarios',
    action: 'Administrar usuarios',
    icon: Users,
    color: '#7C3AED',
    bg: '#EDE9FE',
  },
  {
    key: 'invoice',
    title: 'Emitir tu primera factura comercial',
    detail: 'Genera tu primera factura de venta con comprobante fiscal y cálculo automático de ITBIS.',
    to: '/ingresos/facturas/nueva',
    action: 'Crear factura',
    icon: FileText,
    color: '#D97706',
    bg: '#FEF3C7',
  },
];

export default function Onboarding() {
  const [state, setState] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/import-center/onboarding').then(setState).catch((e: any) => setError(e.message));
  }, []);

  async function update(key: string, value: boolean) {
    const next = { ...state, steps: { ...(state.steps || {}), [key]: value } };
    setState(next);
    try {
      setState(await api.put('/import-center/onboarding', next));
    } catch (e: any) {
      setError(e.message);
    }
  }

  if (!state) return <Loading />;

  const completedCount = steps.filter((s) => Boolean(state.steps?.[s.key])).length;
  const progressPercent = Math.round((completedCount / steps.length) * 100);
  const isAllCompleted = completedCount === steps.length;

  return (
    <>
      <PageHeader
        title="Primeros Pasos en CUÁDRATE"
        sub="Completa esta guía de configuración inicial para dejar tu empresa 100% operativa y lista para facturar."
      />

      <div className="stack" style={{ gap: 20 }}>
        {/* Banner de progreso */}
        <section className="card card-pad onboarding-progress-banner">
          <div className="onboarding-progress-head">
            <div className="onboarding-progress-info">
              <span className="onboarding-progress-badge">
                <Sparkles size={14} /> Guía de configuración
              </span>
              <h2>Progreso de Inicialización</h2>
              <p className="muted small">
                {isAllCompleted
                  ? '¡Excelente trabajo! Has completado todas las etapas de configuración recomendadas.'
                  : `Has completado ${completedCount} de ${steps.length} pasos esenciales.`}
              </p>
            </div>
            <div className="onboarding-progress-stat">
              <span className="onboarding-percent-value">{progressPercent}%</span>
              <span className="muted small">Completado</span>
            </div>
          </div>

          <div className="onboarding-progress-track">
            <div
              className="onboarding-progress-fill"
              style={{ width: `${progressPercent}%` }}
              role="progressbar"
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            />
          </div>
        </section>

        {error && <div className="alert error" role="alert">{error}</div>}

        {/* Lista de Pasos */}
        <div className="stack onboarding-steps-list" data-tour="first-steps" style={{ gap: 14 }}>
          {steps.map((step, index) => {
            const isDone = Boolean(state.steps?.[step.key]);
            const Icon = step.icon;
            return (
              <article
                key={step.key}
                className={`card onboarding-step-card ${isDone ? 'is-completed' : ''}`}
              >
                <div className="onboarding-step-main">
                  <div className="onboarding-step-icon" style={{ background: isDone ? '#D1FAE5' : step.bg, color: isDone ? '#059669' : step.color }}>
                    {isDone ? <CheckCircle2 size={24} /> : <Icon size={22} />}
                  </div>

                  <div className="onboarding-step-body">
                    <div className="onboarding-step-title-row">
                      <span className="onboarding-step-number">Paso {index + 1}</span>
                      <h3>{step.title}</h3>
                      {isDone && <span className="badge green">Listo</span>}
                    </div>
                    <p className="onboarding-step-detail">{step.detail}</p>
                  </div>
                </div>

                <div className="onboarding-step-actions">
                  <Link className="btn sm onboarding-action-link" to={step.to}>
                    {step.action} <ArrowRight size={14} />
                  </Link>

                  <button
                    type="button"
                    className={`btn sm ${isDone ? 'primary' : 'ghost'} onboarding-toggle-btn`}
                    onClick={() => update(step.key, !isDone)}
                    title={isDone ? 'Marcar como pendiente' : 'Marcar como completado'}
                  >
                    {isDone ? (
                      <>
                        <CheckCircle2 size={16} /> Listo
                      </>
                    ) : (
                      <>
                        <Circle size={16} /> Marcar listo
                      </>
                    )}
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        {/* Footer actions */}
        <div className="onboarding-footer-bar">
          <button
            className="btn ghost sm"
            type="button"
            onClick={async () => {
              const next = { ...state, dismissed: true };
              setState(next);
              try {
                setState(await api.put('/import-center/onboarding', next));
              } catch (e: any) {
                setError(e.message);
              }
            }}
          >
            Ocultar guía de primeros pasos
          </button>
          {isAllCompleted && (
            <div className="onboarding-all-done-pill">
              <CheckCircle2 size={16} /> ¡Tu empresa está 100% lista para trabajar!
            </div>
          )}
        </div>
      </div>
    </>
  );
}
