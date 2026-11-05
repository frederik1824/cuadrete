import { FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Landmark,
  Laptop,
  Layers,
  Lock,
  LogOut,
  Mail,
  Package,
  Receipt,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TrendingUp,
  User,
  UserCheck,
  UserRound,
  Users,
  Wallet,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, ModuleKey } from '../lib/auth';
import { ErrorBox, Field, PageHeader, useToast } from '../components/ui';

const MODULE_DEFINITIONS: { key: ModuleKey; label: string; desc: string; icon: any }[] = [
  { key: 'sales', label: 'Ventas e Ingresos', desc: 'Facturas de venta, cotizaciones, conduces y pagos de clientes', icon: TrendingUp },
  { key: 'purchases', label: 'Compras y Gastos', desc: 'Facturas de proveedor, órdenes de compra y pagos a suplidores', icon: Receipt },
  { key: 'contacts', label: 'Clientes y Proveedores', desc: 'Directorio de terceros, RNC/Cédula y condiciones de crédito', icon: Users },
  { key: 'inventory', label: 'Inventario y Almacenes', desc: 'Catálogo de productos, servicios, combos, variantes y stock', icon: Package },
  { key: 'pos', label: 'Punto de Venta (POS)', desc: 'Cajas físicas, turnos de venta y facturación táctil rápida', icon: Wallet },
  { key: 'banks', label: 'Tesorería y Bancos', desc: 'Cuentas bancarias, cajas chicas, transferencias y conciliación', icon: Landmark },
  { key: 'accounting', label: 'Contabilidad General', desc: 'Catálogo de cuentas contables, asientos de diario y cierre anual', icon: FileText },
  { key: 'fixed_assets', label: 'Activos Fijos', desc: 'Registro de bienes, depreciación acumulada y bajas de activos', icon: Layers },
  { key: 'reports', label: 'Centro de Reportes', desc: 'Formatos fiscales DGII 606/607/608, estado de resultados y balances', icon: BarChart2Icon },
  { key: 'ecf', label: 'Facturación Electrónica', desc: 'Emisor electrónico DGII, certificados digitales y comprobantes e-CF', icon: Sparkles },
  { key: 'settings', label: 'Configuración del Sistema', desc: 'Parámetros de empresa, comprobantes NCF, usuarios y perfiles', icon: Shield },
  { key: 'projects', label: 'Proyectos', desc: 'Proyectos, presupuestos y avance (si el módulo está contratado)', icon: Layers },
  { key: 'apu', label: 'Análisis de precios (APU)', desc: 'Análisis de precios unitarios y cuadrillas (si el módulo está contratado)', icon: Layers },
  { key: 'hospitality', label: 'Restaurante y bar', desc: 'Mesas, pedidos, comandas y cobro de cuentas (si el módulo está contratado)', icon: Layers },
];

function BarChart2Icon(props: any) {
  return <TrendingUp {...props} />;
}

export default function Profile() {
  const { user, company, updateUser } = useAuth();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<'info' | 'security' | 'permissions'>('info');

  // Formulario de datos personales
  const [name, setName] = useState(user?.name || '');
  const [savingDetails, setSavingDetails] = useState(false);

  // Formulario de contraseña
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  // Estados de retroalimentación
  const [error, setError] = useState('');
  const [closingSessions, setClosingSessions] = useState(false);

  // Validaciones de contraseña en tiempo real
  const pwdChecks = useMemo(() => {
    const hasLength = newPassword.length >= 8;
    const isDistinctEmail = !user?.email || newPassword.toLowerCase() !== user.email.toLowerCase();
    const isDistinctName = !user?.name || newPassword.toLowerCase() !== user.name.trim().toLowerCase();
    const matchesConfirm = newPassword.length > 0 && newPassword === confirmPassword;

    return {
      hasLength,
      isDistinct: isDistinctEmail && isDistinctName,
      matchesConfirm,
      isValid: hasLength && isDistinctEmail && isDistinctName && matchesConfirm,
    };
  }, [newPassword, confirmPassword, user?.email, user?.name]);

  async function saveDetails(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSavingDetails(true);
    try {
      const result = await api.put('/auth/profile', { name });
      updateUser({ name: result.name });
      toast('Tus datos fueron actualizados correctamente');
    } catch (e: any) {
      setError(e.message);
      toast(e.message, 'error');
    } finally {
      setSavingDetails(false);
    }
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    if (!pwdChecks.isValid) return;

    setError('');
    setSavingPassword(true);
    try {
      await api.post('/auth/change-password', {
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast('Contraseña actualizada con éxito. La sesión actual sigue activa.');
    } catch (e: any) {
      setError(e.message);
      toast(e.message, 'error');
    } finally {
      setSavingPassword(false);
    }
  }

  async function closeOtherSessions() {
    setError('');
    setClosingSessions(true);
    try {
      await api.post('/auth/sessions/close-others');
      toast('Todas las demás sesiones activas han sido cerradas');
    } catch (e: any) {
      setError(e.message);
      toast(e.message, 'error');
    } finally {
      setClosingSessions(false);
    }
  }

  const userInitial = (user?.name || 'U').trim().slice(0, 1).toUpperCase();
  const isAdmin = user?.role === 'admin';
  const roleLabel = isAdmin ? 'Administrador' : user?.profile?.name || (user?.role === 'cashier' ? 'Cajero' : 'Usuario');

  return (
    <div className="page profile-page">
      {/* 1. Header con presentación ejecutiva */}
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h1>Mi Perfil de Usuario</h1>
          <p className="muted">Administra tu información personal, credenciales de acceso y preferencias de seguridad.</p>
        </div>
      </div>

      {isAdmin && <p><Link to="/resena">Mi reseña</Link></p>}

      <ErrorBox error={error} />

      {/* 2. Tarjeta Hero de Identidad de Cuenta */}
      <section className="card profile-hero-card">
        <div className="profile-hero-main">
          <div className="profile-hero-avatar-wrap">
            <div className="profile-hero-avatar">
              {userInitial}
            </div>
            {isAdmin && (
              <span className="profile-hero-badge-corner" title="Usuario Administrador">
                <Sparkles size={13} color="#FFFFFF" />
              </span>
            )}
          </div>

          <div className="profile-hero-details">
            <div className="profile-hero-title-row">
              <h2 className="profile-hero-name">{user?.name || 'Usuario'}</h2>
              <span className={`badge ${isAdmin ? 'green' : 'blue'}`}>
                <UserCheck size={13} /> {roleLabel}
              </span>
              {user?.email_verified_at && (
                <span className="badge-tag" style={{ background: '#E0F2FE', color: '#0369A1', borderColor: '#BAE6FD' }}>
                  <BadgeCheck size={13} color="#0284C7" /> Verificado
                </span>
              )}
            </div>

            <div className="profile-hero-meta-row">
              <div className="profile-hero-meta-item">
                <Mail size={14} className="muted" />
                <span>{user?.email}</span>
              </div>
              <div className="profile-hero-meta-item">
                <Building2 size={14} className="muted" />
                <span>{company?.name || 'Tu empresa'} {company?.rnc ? `(RNC ${company.rnc})` : ''}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="profile-hero-security-pill">
          <div className="profile-hero-sec-icon" style={{ background: user?.mfa_enabled ? '#D1FAE5' : '#FEF3C7', color: user?.mfa_enabled ? '#059669' : '#D97706' }}>
            {user?.mfa_enabled ? <ShieldCheck size={20} /> : <ShieldAlert size={20} />}
          </div>
          <div>
            <span className="muted small" style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Autenticación 2FA</span>
            <div style={{ fontWeight: 700, fontSize: 13, color: user?.mfa_enabled ? '#065F46' : '#92400E' }}>
              {user?.mfa_enabled ? 'Protegida (Activada)' : 'No activada'}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Selector de Pestañas (Tabs) */}
      <div className="seg profile-tabs-nav">
        <button
          type="button"
          className={activeTab === 'info' ? 'active' : ''}
          onClick={() => setActiveTab('info')}
        >
          <UserRound size={15} /> Información Personal
        </button>
        <button
          type="button"
          className={activeTab === 'security' ? 'active' : ''}
          onClick={() => setActiveTab('security')}
        >
          <KeyRound size={15} /> Seguridad y Credenciales
        </button>
        <button
          type="button"
          className={activeTab === 'permissions' ? 'active' : ''}
          onClick={() => setActiveTab('permissions')}
        >
          <Shield size={15} /> Permisos de Acceso
        </button>
      </div>

      {/* TAB 1: Información Personal */}
      {activeTab === 'info' && (
        <section className="card card-pad stack profile-content-card">
          <div className="profile-section-head">
            <div className="profile-icon-box" style={{ background: '#E0F2FE', color: '#0284C7' }}>
              <UserRound size={20} />
            </div>
            <div>
              <h2 style={{ margin: 0 }}>Datos de tu Cuenta</h2>
              <p className="muted small" style={{ margin: '3px 0 0' }}>
                Tu nombre será visible en los comprobantes, auditorías y firmas de las operaciones que realices.
              </p>
            </div>
          </div>

          <form onSubmit={saveDetails} className="stack" style={{ gap: 18, marginTop: 10 }}>
            <div className="grid g2" style={{ gap: 18 }}>
              <Field label="Nombre completo *">
                <input
                  className="input"
                  autoComplete="name"
                  required
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Tu nombre y apellido"
                />
              </Field>

              <Field label="Correo electrónico (Identificador)">
                <div style={{ position: 'relative' }}>
                  <input
                    className="input"
                    value={user?.email || ''}
                    readOnly
                    style={{ background: 'var(--surface-2)', color: 'var(--slate-600)', cursor: 'not-allowed', paddingRight: 36 }}
                  />
                  <div style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', display: 'grid', placeItems: 'center' }}>
                    <Lock size={15} color="var(--slate-400)" />
                  </div>
                </div>
                <span className="muted small" style={{ marginTop: 4, display: 'block', fontSize: 11.5 }}>
                  Por políticas de seguridad empresarial, el correo no puede modificarse de forma directa.
                </span>
              </Field>
            </div>

            <div className="grid g2" style={{ gap: 18 }}>
              <Field label="Empresa u Organización asociada">
                <input
                  className="input"
                  value={company?.name || 'CUÁDRATE'}
                  readOnly
                  style={{ background: 'var(--surface-2)', color: 'var(--slate-600)', cursor: 'not-allowed' }}
                />
              </Field>

              <Field label="Rol y Nivel de Privilegios">
                <input
                  className="input"
                  value={roleLabel}
                  readOnly
                  style={{ background: 'var(--surface-2)', color: 'var(--slate-600)', cursor: 'not-allowed' }}
                />
              </Field>
            </div>

            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn primary" disabled={savingDetails || name.trim() === user?.name} style={{ height: 42 }}>
                <Check size={16} />
                <span>{savingDetails ? 'Guardando cambios…' : 'Guardar cambios'}</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* TAB 2: Seguridad y Credenciales */}
      {activeTab === 'security' && (
        <div className="stack" style={{ gap: 20 }}>
          {/* Tarjeta 1: Verificación en Dos Pasos (2FA) */}
          <section className="card card-pad profile-content-card">
            <div className="row between wrap" style={{ gap: 16, alignItems: 'center' }}>
              <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
                <div className="profile-icon-box" style={{ background: user?.mfa_enabled ? '#D1FAE5' : '#FEF3C7', color: user?.mfa_enabled ? '#059669' : '#D97706' }}>
                  {user?.mfa_enabled ? <ShieldCheck size={22} /> : <ShieldAlert size={22} />}
                </div>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <h2 style={{ margin: 0 }}>Verificación en Dos Pasos (2FA / TOTP)</h2>
                    <span className={`badge ${user?.mfa_enabled ? 'green' : 'amber'} small`}>
                      {user?.mfa_enabled ? 'Activada' : 'Recomendado activar'}
                    </span>
                  </div>
                  <p className="muted small" style={{ margin: '4px 0 0', maxWidth: 620, lineHeight: 1.45 }}>
                    {user?.mfa_enabled
                      ? 'Tu cuenta está asegurada con un factor adicional de autenticación. Cada inicio de sesión requerirá un código de seis dígitos de tu aplicación autenticadora.'
                      : 'Añade una capa extra de protección a tu cuenta vinculando Google Authenticator, Authy o Microsoft Authenticator mediante código QR.'}
                  </p>
                </div>
              </div>

              <div className="row" style={{ gap: 10 }}>
                <Link to="/seguridad/2fa" className={`btn ${user?.mfa_enabled ? 'ghost' : 'primary'}`}>
                  <Shield size={16} />
                  <span>{user?.mfa_enabled ? 'Ver configuración 2FA' : 'Activar 2FA ahora'}</span>
                </Link>
              </div>
            </div>
          </section>

          {/* Tarjeta 2: Cambio de Contraseña */}
          <section className="card card-pad stack profile-content-card">
            <div className="profile-section-head">
              <div className="profile-icon-box" style={{ background: '#EDE9FE', color: '#7C3AED' }}>
                <KeyRound size={20} />
              </div>
              <div>
                <h2 style={{ margin: 0 }}>Actualizar Contraseña</h2>
                <p className="muted small" style={{ margin: '3px 0 0' }}>
                  Utiliza una contraseña única y segura que no utilices en otros servicios.
                </p>
              </div>
            </div>

            <form onSubmit={changePassword} className="stack" style={{ gap: 16, marginTop: 10, maxWidth: 680 }}>
              <Field label="Contraseña actual *">
                <div style={{ position: 'relative' }}>
                  <input
                    className="input"
                    type={showCurrentPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    placeholder="Escribe tu contraseña actual"
                    style={{ paddingRight: 40 }}
                  />
                  <button
                    type="button"
                    className="btn ghost icon sm profile-pwd-toggle"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    title={showCurrentPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                  >
                    {showCurrentPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </Field>

              <div className="grid g2" style={{ gap: 16 }}>
                <Field label="Nueva contraseña *">
                  <div style={{ position: 'relative' }}>
                    <input
                      className="input"
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      minLength={8}
                      required
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      placeholder="Mínimo 8 caracteres"
                      style={{ paddingRight: 40 }}
                    />
                    <button
                      type="button"
                      className="btn ghost icon sm profile-pwd-toggle"
                      onClick={() => setShowNewPassword(!showNewPassword)}
                      title={showNewPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                    >
                      {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </Field>

                <Field label="Confirmar nueva contraseña *">
                  <div style={{ position: 'relative' }}>
                    <input
                      className="input"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      minLength={8}
                      required
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      placeholder="Repite la contraseña"
                      style={{ paddingRight: 40 }}
                    />
                    <button
                      type="button"
                      className="btn ghost icon sm profile-pwd-toggle"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      title={showConfirmPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                    >
                      {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </Field>
              </div>

              {/* Lista de Requisitos de Contraseña */}
              <div className="profile-pwd-checklist">
                <div className={`profile-pwd-check-item ${pwdChecks.hasLength ? 'is-valid' : ''}`}>
                  <CheckCircle2 size={14} />
                  <span>Mínimo 8 caracteres de longitud</span>
                </div>
                <div className={`profile-pwd-check-item ${pwdChecks.isDistinct ? 'is-valid' : ''}`}>
                  <CheckCircle2 size={14} />
                  <span>Distinta de tu correo y de tu nombre</span>
                </div>
                <div className={`profile-pwd-check-item ${pwdChecks.matchesConfirm ? 'is-valid' : ''}`}>
                  <CheckCircle2 size={14} />
                  <span>Ambas contraseñas coinciden</span>
                </div>
              </div>

              <div className="row" style={{ marginTop: 4 }}>
                <button
                  type="submit"
                  className="btn primary"
                  disabled={savingPassword || !pwdChecks.isValid || !currentPassword}
                  style={{ height: 42 }}
                >
                  <Lock size={15} />
                  <span>{savingPassword ? 'Actualizando contraseña…' : 'Actualizar contraseña'}</span>
                </button>
              </div>
            </form>
          </section>

          {/* Tarjeta 3: Sesiones y Dispositivos Activos */}
          <section className="card card-pad stack profile-content-card">
            <div className="row between wrap" style={{ gap: 14, alignItems: 'center' }}>
              <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
                <div className="profile-icon-box" style={{ background: 'var(--surface-2)', color: '#475569' }}>
                  <Laptop size={22} />
                </div>
                <div>
                  <h2 style={{ margin: 0 }}>Sesiones Activas</h2>
                  <p className="muted small" style={{ margin: '3px 0 0' }}>
                    Control de navegadores y dispositivos conectados a tu cuenta.
                  </p>
                </div>
              </div>

              <button
                type="button"
                className="btn ghost"
                onClick={closeOtherSessions}
                disabled={closingSessions}
              >
                <LogOut size={15} />
                <span>{closingSessions ? 'Cerrando sesiones…' : 'Cerrar las demás sesiones'}</span>
              </button>
            </div>

            <div className="profile-session-item">
              <div className="profile-session-main">
                <div className="profile-session-icon">
                  <Laptop size={18} />
                </div>
                <div>
                  <div style={{ fontWeight: 650, fontSize: 13.5, color: 'var(--ink)' }}>
                    Navegador actual en este dispositivo
                  </div>
                  <div className="muted small">
                    Sesión activa · Token seguro en almacenamiento local
                  </div>
                </div>
              </div>
              <span className="badge green small">
                <span className="plan-pulse-dot" /> En uso ahora
              </span>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Permisos y Privilegios */}
      {activeTab === 'permissions' && (
        <section className="card card-pad stack profile-content-card">
          <div className="profile-section-head">
            <div className="profile-icon-box" style={{ background: 'var(--profile-icon-bg)', color: 'var(--profile-icon-ink)' }}>
              <Shield size={20} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 style={{ margin: 0 }}>Nivel de Acceso y Privilegios</h2>
                <span className="badge blue small">{roleLabel}</span>
              </div>
              <p className="muted small" style={{ margin: '3px 0 0' }}>
                {isAdmin
                  ? 'Como Administrador de la empresa, tienes acceso total de lectura y escritura sobre todos los módulos operativos.'
                  : 'Este es el resumen de módulos a los que tu perfil tiene autorización en la empresa.'}
              </p>
            </div>
          </div>

          <div className="profile-perm-grid">
            {MODULE_DEFINITIONS.map((mod) => {
              const Icon = mod.icon;
              const level = isAdmin ? 'write' : user?.permissions?.[mod.key] || 'none';
              const isWrite = level === 'write';
              const isRead = level === 'read';

              return (
                <div key={mod.key} className="profile-perm-card">
                  <div className="profile-perm-top">
                    <div className="profile-perm-icon" style={{ background: isWrite ? '#E0F2FE' : isRead ? '#F1F5F9' : '#F8FAFC', color: isWrite ? '#0284C7' : '#64748B' }}>
                      <Icon size={18} />
                    </div>
                    <span
                      className={`badge small ${isWrite ? 'green' : isRead ? 'blue' : 'gray'}`}
                      style={{ fontSize: 11, fontWeight: 600 }}
                    >
                      {isWrite ? 'Lectura y Escritura' : isRead ? 'Solo Lectura' : 'Sin Acceso'}
                    </span>
                  </div>

                  <div>
                    <h3 style={{ margin: '0 0 3px', fontSize: 14, fontWeight: 700, color: 'var(--ink)' }}>
                      {mod.label}
                    </h3>
                    <p className="muted small" style={{ margin: 0, fontSize: 12, lineHeight: 1.4 }}>
                      {mod.desc}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="small muted" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, background: 'var(--surface-2)', padding: '12px 16px', borderRadius: 'var(--radius-md)', border: '1px solid var(--line)' }}>
            <ShieldCheck size={16} color="var(--brand)" />
            <span>
              Para modificar o solicitar permisos adicionales en algún módulo, consulta con el Administrador de tu empresa desde el módulo de <Link to="/configuracion?tab=perfiles">Configuración &gt; Perfiles y permisos</Link>.
            </span>
          </div>
        </section>
      )}
    </div>
  );
}
