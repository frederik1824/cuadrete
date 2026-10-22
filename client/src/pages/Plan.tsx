import { FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  FileCheck,
  HelpCircle,
  Landmark,
  Layers,
  Receipt,
  Sparkles,
  TrendingUp,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import { api, getToken } from '../lib/api';
import { useToast } from '../components/ui';

type PlanSummary = {
  plan: { id: number; name: string; code: string };
  status: string;
  cycle: { start: string; end: string | null };
  usage: { invoices: number; amount: number };
  limits: { max_invoices: number | null; max_amount: number | null };
  percent: { invoices: number; amount: number };
  required_plan: { id?: number; code: string; name: string; price_usd?: number | null } | null;
  grace_until?: string | null;
  next_cycle_start: string | null;
  price_usd: number | null;
  message: string;
  user_count: number;
  max_users: number | null;
};

type PlanOption = {
  id: number;
  code: string;
  name: string;
  max_invoices: number | null;
  max_amount: number | null;
  max_users: number | null;
  price_usd: number | null;
};

const formatMoney = (value: number) =>
  new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP', maximumFractionDigits: 0 }).format(value);

const dateLabel = (value?: string | null) => {
  if (!value) return '—';
  return new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
};

const statusConfig: Record<string, { label: string; badgeClass: string; desc: string }> = {
  active: { label: 'Suscripción activa', badgeClass: 'green', desc: 'Tu cuenta está en regla y cuenta con todos los servicios habilitados.' },
  warning: { label: 'Consumo cercano al límite', badgeClass: 'amber', desc: 'Has utilizado más del 80% de los comprobantes o del monto de tu plan actual.' },
  exceeded: { label: 'En período de gracia', badgeClass: 'amber', desc: 'Has superado el límite de tu plan. Actualiza tu plan para evitar pausas en la emisión.' },
  readonly: { label: 'Solo lectura', badgeClass: 'red', desc: 'La emisión de comprobantes está pausada por límite excedido. Regulariza tu suscripción.' },
  suspended: { label: 'Cuenta suspendida', badgeClass: 'red', desc: 'Comunícate con soporte para reactivar tu cuenta.' },
  canceled: { label: 'Suscripción cancelada', badgeClass: 'gray', desc: 'Tu suscripción ha concluido.' },
};

const PLAN_DESCRIPTIONS: Record<string, string> = {
  free: 'Ideal para comenzar y probar todas las funcionalidades básicas del ERP.',
  basic: 'Perfecto para pequeños comercios, profesionales y consultores en crecimiento.',
  pro: 'Diseñado para empresas con flujo activo de facturación y equipo comercial.',
  advanced: 'Capacidad empresarial robusta sin límites de emisión de comprobantes.',
  custom: 'Solución corporativa personalizada a la medida de grandes corporaciones.',
};

export default function PlanPage() {
  const toast = useToast();
  const paymentFormRef = useRef<HTMLDivElement>(null);

  const [summary, setSummary] = useState<PlanSummary | null>(null);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [error, setError] = useState('');
  const [methods, setMethods] = useState<Record<string, string>>({});
  const [payments, setPayments] = useState<any[]>([]);
  const [payError, setPayError] = useState('');
  const [payMessage, setPayMessage] = useState('');
  const [payBusy, setPayBusy] = useState(false);
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [proofPreview, setProofPreview] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api.get('/subscription'),
      api.get('/subscription/plans'),
      api.get('/subscription/payment-methods'),
      api.get('/subscription/payments'),
    ])
      .then(([current, options, paymentMethods, history]) => {
        setSummary(current);
        setPlans(options);
        setMethods(paymentMethods || {});
        setPayments(history || []);
        if (current?.required_plan?.id) {
          setSelectedPlanId(current.required_plan.id);
        } else if (current?.plan?.id) {
          setSelectedPlanId(current.plan.id);
        }
      })
      .catch(() => setError('No pudimos cargar la información de tu plan. Intenta de nuevo.'));
  }, []);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(label);
      toast(`Copiado: ${label}`);
      setTimeout(() => setCopiedKey(null), 2500);
    } catch {
      toast('No se pudo copiar automáticamente', 'error');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setProofPreview(null);
      return;
    }
    if (file.size > 1024 * 1024) {
      setPayError('El archivo excede el tamaño máximo permitido de 1 MB.');
      e.target.value = '';
      setProofPreview(null);
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setPayError('Solo se permiten imágenes en formato PNG, JPEG o WEBP.');
      e.target.value = '';
      setProofPreview(null);
      return;
    }
    setPayError('');
    const reader = new FileReader();
    reader.onload = () => setProofPreview(String(reader.result));
    reader.readAsDataURL(file);
  };

  const reportPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPayError('');
    setPayMessage('');
    setPayBusy(true);

    const currentSummary = summary;
    if (!currentSummary) {
      setPayBusy(false);
      return;
    }

    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get('proof') as File;

    if (!file || file.size > 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setPayError('Selecciona una imagen PNG, JPEG o WEBP de hasta 1 MB.');
      setPayBusy(false);
      return;
    }

    const proof = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('No pudimos leer el comprobante.'));
      reader.readAsDataURL(file);
    }).catch((err) => {
      setPayError(err.message);
      return '';
    });

    if (!proof) {
      setPayBusy(false);
      return;
    }

    try {
      await api.post('/subscription/payments', {
        amount_usd: Number(data.get('amount_usd')),
        paid_at: data.get('paid_at'),
        reference: data.get('reference'),
        proof,
        plan_id: selectedPlanId || currentSummary.plan.id,
      });
      setPayMessage('¡Comprobante enviado con éxito! Nuestro equipo revisará el pago para validar tu pago.');
      toast('Comprobante de pago registrado');
      const history = await api.get('/subscription/payments');
      setPayments(history);
      form.reset();
      setProofPreview(null);
    } catch (err: any) {
      setPayError(err.message);
      toast(err.message, 'error');
    } finally {
      setPayBusy(false);
    }
  };

  const downloadReceipt = async (id: number) => {
    const token = getToken();
    const response = await fetch(`/api/subscription/payments/${id}/receipt.pdf`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      toast('No pudimos descargar el recibo en este momento', 'error');
      return;
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `recibo-pago-${id}.pdf`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const scrollToPayment = (plan: PlanOption) => {
    setSelectedPlanId(plan.id);
    if (paymentFormRef.current) {
      paymentFormRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  };

  if (error) {
    return (
      <div className="page plan-page">
        <div className="alert danger" role="alert">
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="page plan-page">
        <div className="loading" role="status" style={{ minHeight: 320, display: 'grid', placeItems: 'center' }}>
          Cargando detalles de tu suscripción…
        </div>
      </div>
    );
  }

  const currentStatus = statusConfig[summary.status] || {
    label: summary.status,
    badgeClass: 'blue',
    desc: 'Estado actual de la cuenta.',
  };

  const targetPlan = plans.find((p) => p.id === selectedPlanId)
    || plans.find((p) => p.code === summary.required_plan?.code)
    || plans.find((p) => p.code === summary.plan.code);

  const remainingInvoices = summary.limits.max_invoices != null
    ? Math.max(0, summary.limits.max_invoices - summary.usage.invoices)
    : null;

  const remainingAmount = summary.limits.max_amount != null
    ? Math.max(0, summary.limits.max_amount - summary.usage.amount)
    : null;

  const userCapPercent = summary.max_users ? Math.round((summary.user_count / summary.max_users) * 100) : 0;

  return (
    <div className="page plan-page">
      {/* 1. Header con presentación ejecutiva */}
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h1>Mi Suscripción y Plan</h1>
          <p className="muted">Monitorea el consumo acumulado de tu empresa, límites de facturación y administra tu nivel de servicio.</p>
        </div>
        <div className="row" style={{ gap: 10 }}>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              if (paymentFormRef.current) paymentFormRef.current.scrollIntoView({ behavior: 'smooth' });
            }}
          >
            <CreditCard size={16} /> Reportar pago
          </button>
        </div>
      </div>

      {/* 2. Banner de Alerta si hay mensaje crítico o período de gracia */}
      {summary.message && (
        <div className={`plan-alert-banner ${summary.status === 'readonly' || summary.status === 'suspended' ? 'is-danger' : 'is-warning'}`} role="status">
          <div className="plan-alert-icon">
            <AlertTriangle size={20} />
          </div>
          <div className="plan-alert-content">
            <strong>Atención a tu suscripción</strong>
            <p>{summary.message}</p>
          </div>
          {summary.required_plan && (
            <button
              type="button"
              className="btn sm"
              style={{ background: 'var(--card)', color: 'var(--ink)' }}
              onClick={() => {
                const req = plans.find((p) => p.code === summary.required_plan?.code);
                if (req) scrollToPayment(req);
              }}
            >
              Ver plan {summary.required_plan.name} →
            </button>
          )}
        </div>
      )}

      {/* 3. Tarjeta Hero del Plan Actual */}
      <section className="card plan-hero-card">
        <div className="plan-hero-main">
          <div className="plan-hero-eyebrow">
            <span className="plan-hero-badge">
              <Sparkles size={14} /> Plan actual de tu empresa
            </span>
            <div className={`plan-status-pill ${currentStatus.badgeClass}`}>
              <span className="plan-pulse-dot" />
              <span>{currentStatus.label}</span>
            </div>
          </div>

          <h2 className="plan-hero-title">{summary.plan.name}</h2>
          <p className="muted small" style={{ margin: '4px 0 16px', maxWidth: 560 }}>
            {PLAN_DESCRIPTIONS[summary.plan.code] || 'Plan configurado para las operaciones activas de tu negocio.'}
          </p>

          <div className="plan-timeline-chips">
            <div className="plan-timeline-chip" title="El conteo de facturas y monto es acumulado y no se reinicia">
              <Calendar size={15} />
              <span>Consumo acumulado desde <b>{dateLabel(summary.cycle.start)}</b> · sin reinicio mensual</span>
            </div>
          </div>
        </div>

        <div className="plan-hero-pricing">
          <div className="plan-hero-price-box">
            <div className="plan-hero-price-amount">
              {summary.price_usd == null
                ? 'A convenir'
                : summary.price_usd === 0
                ? 'Gratis'
                : `$${summary.price_usd} USD`}
            </div>
            <span className="muted small">{summary.price_usd === 0 ? 'Sin costo mensual' : 'Facturado mensualmente'}</span>
          </div>

          <button
            type="button"
            className="btn sm ghost"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={() => {
              const el = document.getElementById('catalogo-planes');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }}
          >
            Cambiar de plan <ArrowRight size={14} />
          </button>
        </div>
      </section>

      {/* 4. Tablero de Medidores y Consumo (KPIs) */}
      <div className="plan-meters-grid">
        {/* Medidor 1: Facturas y Comprobantes */}
        <div className="card card-pad plan-meter-card">
          <div className="plan-meter-head">
            <div className="plan-meter-icon" style={{ background: '#E0F2FE', color: '#0284C7' }}>
              <Receipt size={18} />
            </div>
            <div>
              <span className="muted small">Facturas y tickets POS</span>
              <div className="plan-meter-number mono">
                {summary.usage.invoices.toLocaleString('es-DO')}
                <small className="muted" style={{ fontWeight: 400, fontSize: 13 }}>
                  {' '}/ {summary.limits.max_invoices == null ? 'Ilimitadas' : summary.limits.max_invoices.toLocaleString('es-DO')}
                </small>
              </div>
            </div>
          </div>

          <div className="plan-meter-bar-track">
            <div
              className={`plan-meter-bar-fill ${summary.percent.invoices >= 90 ? 'is-danger' : summary.percent.invoices >= 75 ? 'is-warning' : 'is-normal'}`}
              style={{ width: `${Math.min(100, Math.max(0, summary.percent.invoices))}%` }}
            />
          </div>

          <div className="plan-meter-footer">
            <span className="plan-meter-tag">{summary.percent.invoices}% consumido</span>
            <span className="muted small">
              {remainingInvoices != null ? `${remainingInvoices.toLocaleString('es-DO')} restantes` : 'Sin tope'}
            </span>
          </div>
        </div>

        {/* Medidor 2: Monto Total Facturado */}
        <div className="card card-pad plan-meter-card">
          <div className="plan-meter-head">
            <div className="plan-meter-icon" style={{ background: '#D1FAE5', color: '#059669' }}>
              <TrendingUp size={18} />
            </div>
            <div>
              <span className="muted small">Monto facturado acumulado</span>
              <div className="plan-meter-number mono">
                {formatMoney(summary.usage.amount)}
              </div>
            </div>
          </div>

          <div className="plan-meter-bar-track">
            <div
              className={`plan-meter-bar-fill ${summary.percent.amount >= 90 ? 'is-danger' : summary.percent.amount >= 75 ? 'is-warning' : 'is-normal'}`}
              style={{ width: `${Math.min(100, Math.max(0, summary.percent.amount))}%` }}
            />
          </div>

          <div className="plan-meter-footer">
            <span className="plan-meter-tag">{summary.percent.amount}% del límite</span>
            <span className="muted small">
              {summary.limits.max_amount != null
                ? `Límite: ${formatMoney(summary.limits.max_amount)}`
                : 'Monto ilimitado'}
            </span>
          </div>
        </div>

        {/* Medidor 3: Usuarios del Equipo */}
        <div className="card card-pad plan-meter-card">
          <div className="plan-meter-head">
            <div className="plan-meter-icon" style={{ background: '#EDE9FE', color: '#7C3AED' }}>
              <Users size={18} />
            </div>
            <div>
              <span className="muted small">Usuarios y accesos activos</span>
              <div className="plan-meter-number mono">
                {summary.user_count}
                <small className="muted" style={{ fontWeight: 400, fontSize: 13 }}>
                  {' '}/ {summary.max_users == null ? 'Ilimitados' : `${summary.max_users} usuarios`}
                </small>
              </div>
            </div>
          </div>

          <div className="plan-meter-bar-track">
            <div
              className={`plan-meter-bar-fill ${summary.max_users && userCapPercent >= 100 ? 'is-danger' : 'is-normal'}`}
              style={{ width: `${summary.max_users ? Math.min(100, userCapPercent) : 15}%` }}
            />
          </div>

          <div className="plan-meter-footer">
            <span className="plan-meter-tag">
              {summary.max_users ? `${summary.user_count} de ${summary.max_users} asientos` : 'Sin restricción'}
            </span>
            <Link to="/configuracion?tab=usuarios" className="small" style={{ fontWeight: 500 }}>
              Gestionar equipo →
            </Link>
          </div>
        </div>
      </div>

      {/* 5. Catálogo de Planes Disponibles */}
      <section className="card card-pad stack" id="catalogo-planes" style={{ marginTop: 6 }}>
        <div className="row between wrap" style={{ gap: 12, borderBottom: '1px solid var(--line)', paddingBottom: 16 }}>
          <div>
            <h2 style={{ margin: 0 }}>Planes y Niveles de Servicio</h2>
            <p className="muted small" style={{ margin: '4px 0 0' }}>
              Compara las prestaciones de cada plan y selecciona el más conveniente según el volumen de tu negocio.
            </p>
          </div>

          {/* Selector de Vista: Tarjetas o Tabla */}
          <div className="seg">
            <button
              type="button"
              className={viewMode === 'cards' ? 'active' : ''}
              onClick={() => setViewMode('cards')}
            >
              Tarjetas
            </button>
            <button
              type="button"
              className={viewMode === 'table' ? 'active' : ''}
              onClick={() => setViewMode('table')}
            >
              Tabla comparativa
            </button>
          </div>
        </div>

        {viewMode === 'cards' ? (
          <div className="plan-cards-grid">
            {plans.map((p) => {
              const isCurrent = p.code === summary.plan.code;
              const isRequired = summary.required_plan?.code === p.code && !isCurrent;
              const isSelected = selectedPlanId === p.id;

              return (
                <div
                  key={p.id}
                  className={`plan-pricing-card ${isCurrent ? 'is-current' : ''} ${isRequired ? 'is-required' : ''} ${isSelected ? 'is-selected' : ''}`}
                >
                  {isCurrent && (
                    <div className="plan-card-ribbon current">
                      <Check size={12} /> Tu plan actual
                    </div>
                  )}
                  {isRequired && (
                    <div className="plan-card-ribbon required">
                      <Sparkles size={12} /> Sugerido por consumo
                    </div>
                  )}

                  <div className="plan-card-head">
                    <h3>{p.name}</h3>
                    <p className="muted small" style={{ minHeight: 38, lineHeight: 1.4 }}>
                      {PLAN_DESCRIPTIONS[p.code] || 'Nivel de servicio empresarial.'}
                    </p>
                    <div className="plan-card-price">
                      {p.price_usd == null ? (
                        <span className="price-val">A convenir</span>
                      ) : p.price_usd === 0 ? (
                        <>
                          <span className="price-val">Gratis</span>
                          <span className="price-period">/ mes</span>
                        </>
                      ) : (
                        <>
                          <span className="price-val">${p.price_usd}</span>
                          <span className="price-currency">USD</span>
                          <span className="price-period">/ mes</span>
                        </>
                      )}
                    </div>
                  </div>

                  <ul className="plan-card-features">
                    <li>
                      <CheckCircle2 size={15} color="#059669" />
                      <span>{p.max_invoices == null ? 'Facturas y tickets ilimitados' : `Hasta ${p.max_invoices.toLocaleString('es-DO')} facturas acumuladas`}</span>
                    </li>
                    <li>
                      <CheckCircle2 size={15} color="#059669" />
                      <span>{p.max_amount == null ? 'Ventas sin límite de monto' : `Hasta ${formatMoney(p.max_amount)} en monto acumulado en ventas`}</span>
                    </li>
                    <li>
                      <CheckCircle2 size={15} color="#059669" />
                      <span>{p.max_users == null ? 'Usuarios ilimitados' : `Hasta ${p.max_users} usuarios del equipo`}</span>
                    </li>
                    <li>
                      <CheckCircle2 size={15} color="#059669" />
                      <span>Asistente de habilitación e-CF (beta)</span>
                    </li>
                    <li>
                      <CheckCircle2 size={15} color="#059669" />
                      <span>Punto de Venta (POS) y Caja</span>
                    </li>
                    <li>
                      <CheckCircle2 size={15} color="#059669" />
                      <span>Reportes 606 y 607</span>
                    </li>
                  </ul>

                  <div className="plan-card-action">
                    {isCurrent ? (
                      <button type="button" className="btn full" disabled style={{ opacity: 0.85 }}>
                        Plan actual
                      </button>
                    ) : p.code === 'custom' ? (
                      <Link to="/ayuda/nuevo" className="btn ghost full">
                        Contactar a ventas
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className={`btn full ${isRequired || isSelected ? 'primary' : ''}`}
                        onClick={() => scrollToPayment(p)}
                      >
                        {isSelected ? '✓ Plan seleccionado' : 'Elegir este plan'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Plan</th>
                  <th>Facturas (acumuladas)</th>
                  <th>Monto máximo ventas</th>
                  <th>Usuarios permitidos</th>
                  <th>Precio mensual</th>
                  <th style={{ textAlign: 'right' }}>Acción</th>
                </tr>
              </thead>
              <tbody>
                {plans.map((p) => {
                  const isCurrent = p.code === summary.plan.code;
                  return (
                    <tr key={p.id} style={isCurrent ? { background: 'rgba(2, 132, 199, 0.04)' } : undefined}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <b>{p.name}</b>
                          {isCurrent && <span className="badge green small">Actual</span>}
                          {summary.required_plan?.code === p.code && !isCurrent && (
                            <span className="badge amber small">Requerido</span>
                          )}
                        </div>
                      </td>
                      <td className="mono">{p.max_invoices == null ? 'Sin límite' : p.max_invoices.toLocaleString('es-DO')}</td>
                      <td className="mono">{p.max_amount == null ? 'A convenir' : formatMoney(p.max_amount)}</td>
                      <td className="mono">{p.max_users == null ? 'Sin límite' : p.max_users}</td>
                      <td>
                        <b>{p.price_usd == null ? 'A convenir' : p.price_usd === 0 ? 'Gratis' : `${p.price_usd} USD`}</b>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {isCurrent ? (
                          <span className="muted small font-medium">Activo</span>
                        ) : p.code === 'custom' ? (
                          <Link to="/ayuda/nuevo" className="btn sm ghost">Contactar</Link>
                        ) : (
                          <button type="button" className="btn sm primary" onClick={() => scrollToPayment(p)}>
                            Seleccionar
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 6. Sección de Instrucciones de Pago y Formulario de Comprobante */}
      <div className="plan-billing-grid" ref={paymentFormRef}>
        {/* Columna Izquierda: Información Bancaria Oficial */}
        <section className="card card-pad stack">
          <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
            <div className="plan-bank-avatar">
              <Landmark size={22} />
            </div>
            <div>
              <h2 style={{ margin: 0 }}>Transferencia Bancaria</h2>
              <p className="muted small" style={{ margin: '4px 0 0' }}>
                Realiza el pago a través de banca en línea y adjunta el comprobante a la derecha.
              </p>
            </div>
          </div>

          {Object.values(methods).filter(Boolean).length === 0 ? (
            <div className="alert info" role="status">
              Los medios bancarios están en configuración para tu cuenta. Si requieres asistencia inmediata, puedes{' '}
              <Link to="/ayuda/nuevo">escribir a soporte</Link>.
            </div>
          ) : (
            <div className="plan-bank-passbook">
              <div className="plan-bank-header">
                <div>
                  <span className="plan-bank-label">Entidad Bancaria</span>
                  <div className="plan-bank-name">{methods.bank_name || 'Banco de Reservas'}</div>
                </div>
                <span className="badge blue small">Cuenta de pago</span>
              </div>

              <div className="plan-bank-field-group">
                <div className="plan-bank-data-row">
                  <div>
                    <span className="plan-bank-label">Número de cuenta</span>
                    <div className="plan-bank-value mono">{methods.account_number || '—'}</div>
                  </div>
                  {methods.account_number && (
                    <button
                      type="button"
                      className="btn sm ghost plan-copy-btn"
                      onClick={() => copyText(methods.account_number, 'Número de cuenta')}
                      title="Copiar número de cuenta"
                    >
                      {copiedKey === 'Número de cuenta' ? <Check size={14} color="#059669" /> : <Copy size={14} />}
                      <span>{copiedKey === 'Número de cuenta' ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  )}
                </div>

                <div className="grid g2" style={{ gap: 12 }}>
                  <div>
                    <span className="plan-bank-label">Tipo de cuenta</span>
                    <div className="plan-bank-value">{methods.account_type || 'Corriente'}</div>
                  </div>
                  <div>
                    <span className="plan-bank-label">Moneda</span>
                    <div className="plan-bank-value">{methods.currency || 'DOP / USD'}</div>
                  </div>
                </div>

                <div className="grid g2" style={{ gap: 12 }}>
                  <div>
                    <span className="plan-bank-label">Titular</span>
                    <div className="plan-bank-value">{methods.account_holder || 'DEVSDESIGN SRL'}</div>
                  </div>
                  <div className="plan-bank-data-row">
                    <div>
                      <span className="plan-bank-label">RNC</span>
                      <div className="plan-bank-value mono">{methods.rnc || '—'}</div>
                    </div>
                    {methods.rnc && (
                      <button
                        type="button"
                        className="btn sm ghost plan-copy-btn"
                        onClick={() => copyText(methods.rnc, 'RNC')}
                        title="Copiar RNC"
                      >
                        {copiedKey === 'RNC' ? <Check size={14} color="#059669" /> : <Copy size={14} />}
                      </button>
                    )}
                  </div>
                </div>

                {methods.suggested_reference && (
                  <div className="plan-bank-data-row" style={{ background: 'var(--surface-2)', padding: '10px 12px', borderRadius: 'var(--radius-sm)' }}>
                    <div>
                      <span className="plan-bank-label">Referencia sugerida</span>
                      <div className="plan-bank-value mono" style={{ fontSize: 13 }}>{methods.suggested_reference}</div>
                    </div>
                    <button
                      type="button"
                      className="btn sm ghost plan-copy-btn"
                      onClick={() => copyText(methods.suggested_reference, 'Referencia')}
                    >
                      {copiedKey === 'Referencia' ? <Check size={14} color="#059669" /> : <Copy size={14} />}
                      <span>{copiedKey === 'Referencia' ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="small muted" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
            <HelpCircle size={15} />
            <span>¿Tienes dudas sobre los pagos o requieres factura gubernamental con NCF? <Link to="/ayuda/nuevo">Contáctanos</Link>.</span>
          </div>
        </section>

        {/* Columna Derecha: Reportar Pago */}
        <section className="card card-pad stack">
          <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
            <div className="plan-bank-avatar" style={{ background: 'var(--plan-bank-icon-bg)', color: 'var(--plan-bank-icon-ink)' }}>
              <CreditCard size={22} />
            </div>
            <div>
              <h2 style={{ margin: 0 }}>Reportar Pago Realizado</h2>
              <p className="muted small" style={{ margin: '4px 0 0' }}>
                Completa los datos del comprobante emitido por tu banco.
              </p>
            </div>
          </div>

          {targetPlan && (
            <div className="plan-target-callout">
              <div>
                <span className="muted small">Plan a renovar o contratar:</span>
                <div style={{ fontWeight: 600, color: 'var(--brand)' }}>{targetPlan.name}</div>
              </div>
              <div className="mono font-semibold" style={{ fontSize: 15 }}>
                {targetPlan.price_usd != null ? `$${targetPlan.price_usd} USD` : 'A convenir'}
              </div>
            </div>
          )}

          <form onSubmit={reportPayment} className="stack" style={{ gap: 14 }}>
            <div className="grid g2">
              <label className="field">
                <span className="field-label">Monto transferido (USD) *</span>
                <input
                  className="input num"
                  name="amount_usd"
                  type="number"
                  min="0.01"
                  step="0.01"
                  defaultValue={targetPlan?.price_usd || ''}
                  key={targetPlan?.price_usd || 'def'}
                  required
                  placeholder="0.00"
                />
              </label>

              <label className="field">
                <span className="field-label">Fecha del comprobante *</span>
                <input
                  className="input"
                  name="paid_at"
                  type="date"
                  defaultValue={new Date().toISOString().slice(0, 10)}
                  required
                />
              </label>
            </div>

            <label className="field">
              <span className="field-label">Número de referencia bancaria *</span>
              <input
                className="input"
                name="reference"
                maxLength={120}
                required
                placeholder="Ej. BHD-982149021 o Aprobación #12345"
              />
            </label>

            <label className="field">
              <span className="field-label">Comprobante de pago (PNG, JPEG, WEBP · Máx 1 MB) *</span>
              <div className="plan-file-dropzone">
                <input
                  type="file"
                  name="proof"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFileChange}
                  required
                  className="plan-file-input"
                />
                <div className="plan-file-prompt">
                  <Upload size={22} className="muted" />
                  <div>
                    <span style={{ fontWeight: 600, color: 'var(--brand)' }}>Haz clic para adjuntar comprobante</span>
                    <div className="muted small">PNG, JPEG o WEBP de hasta 1 MB</div>
                  </div>
                </div>
              </div>
            </label>

            {proofPreview && (
              <div className="plan-proof-preview-box">
                <img src={proofPreview} alt="Vista previa del comprobante" className="plan-proof-img" />
                <span className="small muted">Comprobante listo para enviar</span>
              </div>
            )}

            {payError && (
              <div className="alert danger" role="alert">
                <AlertCircle size={16} />
                <span>{payError}</span>
              </div>
            )}

            {payMessage && (
              <div className="alert success" role="status">
                <CheckCircle2 size={16} />
                <span>{payMessage}</span>
              </div>
            )}

            <button type="submit" className="btn primary" disabled={payBusy} style={{ height: 44, justifyContent: 'center' }}>
              <FileCheck size={17} />
              <span>{payBusy ? 'Enviando comprobante…' : 'Enviar reporte de pago'}</span>
            </button>
          </form>
        </section>
      </div>

      {/* 7. Historial de Pagos y Recibos */}
      <section className="card card-pad stack" style={{ marginTop: 6 }}>
        <div className="row between wrap" style={{ gap: 12 }}>
          <div>
            <h2 style={{ margin: 0 }}>Historial de Pagos y Facturación</h2>
            <p className="muted small" style={{ margin: '4px 0 0' }}>
              Comprobantes enviados y recibos descargables en formato PDF.
            </p>
          </div>
        </div>

        {payments.length === 0 ? (
          <div className="plan-empty-history">
            <Receipt size={40} className="muted" style={{ opacity: 0.6 }} />
            <p className="muted" style={{ margin: '8px 0 0' }}>
              Aún no tienes pagos registrados. Al reportar una transferencia aparecerá aquí para seguimiento.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Referencia</th>
                  <th>Monto USD</th>
                  <th>Estado</th>
                  <th>Detalle / Nota</th>
                  <th style={{ textAlign: 'right' }}>Recibo</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => {
                  const isApproved = p.status === 'approved';
                  const isPending = p.status === 'pending' || p.status === 'submitted';
                  const isRejected = p.status === 'rejected';

                  return (
                    <tr key={p.id}>
                      <td>{dateLabel(String(p.paid_at).slice(0, 10))}</td>
                      <td className="mono">{p.reference || '—'}</td>
                      <td>
                        <span className="badge blue mono" style={{ fontSize: 13 }}>
                          ${p.amount_usd} USD
                        </span>
                      </td>
                      <td>
                        <span
                          className={`badge ${isApproved ? 'green' : isPending ? 'amber' : isRejected ? 'red' : 'gray'}`}
                        >
                          {isApproved ? 'Aprobado' : isPending ? 'En revisión' : isRejected ? 'Rechazado' : p.status}
                        </span>
                      </td>
                      <td className="muted small">{p.note || '—'}</td>
                      <td style={{ textAlign: 'right' }}>
                        {p.receipt_number ? (
                          <button
                            type="button"
                            className="btn sm ghost"
                            onClick={() => downloadReceipt(p.id)}
                            title={`Descargar recibo ${p.receipt_number}`}
                          >
                            <Download size={14} /> Recibo #{p.receipt_number}
                          </button>
                        ) : (
                          <span className="muted small">Pendiente</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
