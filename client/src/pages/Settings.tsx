import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Building2, Receipt, Printer, Calculator, BookOpen, Package,
  Landmark, ChevronRight, ChevronLeft, ShieldCheck, Plus, Pencil, Trash2, CheckCircle2, Upload, Search, RefreshCw, KeyRound,
  UserPlus, Users, MailCheck, Globe, Phone, Mail, MapPin, DollarSign, FileText, Info, AlertTriangle, Shield, Check, Palette, Sparkles
} from 'lucide-react';
import { api } from '../lib/api';
import { EXPENSE_TYPES, fdate } from '../lib/format';
import { useAuth } from '../lib/auth';
import { ErrorBox, Field, Loading, Modal, PageHeader, useConfirm, useFetch, useToast } from '../components/ui';
import { SimpleCrud } from './Items';
import { EcfTab, MailTab, PrintTab, PrivacyTab } from './SettingsExtra';
import Profiles from './Profiles';
import Backups from './Backups';
import NoAccess from './NoAccess';
import { processCompanyLogo } from '../lib/logo';
import ModeSwitcher from '../components/ModeSwitcher';
import { useSkin, SKINS, type SkinId, SKIN_STORAGE_KEY, COMPANY_SKIN_STORAGE_KEY } from '../lib/skin-context';

const TABS = [
  ['empresa', 'Empresa'], ['numeraciones', 'Numeraciones y NCF'], ['impuestos', 'Impuestos'], ['modo', 'Modo de la interfaz'],
  ['categorias-gasto', 'Categorías de gasto'], ['usuarios', 'Usuarios'], ['perfiles', 'Perfiles y permisos'], ['respaldos', 'Respaldos'], ['centros-costo', 'Centros de costo'],
  ['plantillas', 'Diseñador de Tickets & Facturas'], ['facturacion-electronica', 'Facturación electrónica'], ['retenciones', 'Retenciones'], ['correo', 'Correo y envíos'], ['privacidad', 'Privacidad: cerrar o eliminar cuenta'],
];

const HUB = [
  {
    title: 'Empresa y Organización',
    icon: Building2,
    color: '#0284C7',
    bg: '#E0F2FE',
    desc: 'Datos legales, RNC, nombre comercial y preferencias de la interfaz.',
    links: [['Datos de la empresa', 'empresa'], ['Modo de la interfaz', 'modo'], ['Importar datos', '/configuracion/importar'], ['Primeros pasos', '/primeros-pasos'], ['Usuarios y permisos', 'usuarios'], ['Perfiles y permisos', 'perfiles'], ['Privacidad: cerrar o eliminar cuenta', 'privacidad'], ['Respaldos', 'respaldos'], ['Centros de costo', 'centros-costo']]
  },
  {
    title: 'Facturación y NCF',
    icon: Receipt,
    color: 'var(--identity-teal)',
    bg: '#E0F2FE',
    desc: 'Secuencias de NCF autorizadas por DGII y facturación electrónica.',
    links: [['Numeraciones y NCF', 'numeraciones'], ['Facturación electrónica (e-CF)', 'facturacion-electronica'], ['Términos y condiciones', 'empresa']]
  },
  {
    title: 'Diseño e Impresión',
    icon: Printer,
    color: '#7C3AED',
    bg: '#EDE9FE',
    desc: 'Tickets térmicos POS (80mm/58mm), logotipos, colores y facturas A4.',
    links: [['Diseñador de Tickets & Facturas', 'plantillas'], ['Configuración de correo SMTP', 'correo']]
  },
  {
    title: 'Impuestos y Fiscalidad',
    icon: Calculator,
    color: 'var(--green)',
    bg: '#D1FAE5',
    desc: 'Tasas de ITBIS, retenciones ISR y reportes de compra/venta.',
    links: [['Tasas de ITBIS', 'impuestos'], ['Retenciones de ISR / ITBIS', 'retenciones'], ['Reportes 606 y 607', '/reportes?cat=Fiscales']]
  },
  {
    title: 'Contabilidad General',
    icon: BookOpen,
    color: 'var(--amber)',
    bg: '#FEF3C7',
    desc: 'Catálogo de cuentas, reglas contables y auditoría de asientos.',
    links: [['Catálogo de cuentas', '/contabilidad/catalogo'], ['Períodos contables', '/contabilidad?tab=periodos'], ['Categorías de gasto (606)', 'categorias-gasto'], ['Reconstruir asientos', 'contabilidad']]
  },
  {
    title: 'Inventario y Almacenes',
    icon: Package,
    color: '#0891B2',
    bg: '#CFFAFE',
    desc: 'Múltiples sucursales, almacenes, listas de precios y atributos.',
    links: [['Almacenes y bodegas', '/inventario/almacenes'], ['Listas de precios', '/inventario/listas-precios'], ['Categorías de productos', '/inventario/categorias'], ['Ajustes físicos de stock', '/inventario/ajustes']]
  },
  {
    title: 'Tesorería y Cajas',
    icon: Landmark,
    color: '#475569',
    bg: '#F1F5F9',
    desc: 'Cuentas bancarias en DOP/USD, cajas chicas y conciliación.',
    links: [['Bancos y cuentas', '/bancos'], ['Conciliación bancaria', '/bancos']]
  },
];

function RebuildTab() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { await api.post('/accounting/rebuild'); toast('Asientos contables regenerados'); } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="card card-pad stack" style={{ maxWidth: 720 }}>
      <h3>Actualizar registros contables</h3>
      <p className="muted" style={{ margin: 0 }}>Regenera todos los asientos automáticos a partir de tus facturas, pagos, ajustes y movimientos bancarios.
        Úsalo si cambiaste el catálogo o si el balance muestra diferencias. Las entradas de diario manuales no se modifican.</p>
      <div><button className="btn primary" disabled={busy} onClick={run}>{busy ? 'Procesando…' : 'Reconstruir asientos'}</button></div>
    </div>
  );
}

const SKIN_CARDS: {
  id: SkinId;
  name: string;
  tag: string;
  description: string;
  colors: string[];
  features: string[];
  renderPreview: () => JSX.Element;
}[] = [
  {
    id: 'default',
    name: 'Esencia',
    tag: 'Minimalista & Limpio',
    description: 'Líneas puras, balance equilibrado y menor fatiga visual. Diseñado para una experiencia ágil, moderna y sin ruido gráfico.',
    colors: ['#FFFFFF', '#E2E8F0', '#0F766E', '#0F172A'],
    features: ['Superficies limpias y contraste sereno', 'Acentos en verde esmeralda y petróleo', 'Lectura óptima para jornadas intensivas'],
    renderPreview: () => (
      <div className="skin-preview-mock esencia">
        <div className="spm-top">
          <span className="spm-logo" />
          <span className="spm-pill" />
          <span className="spm-dot" />
        </div>
        <div className="spm-body">
          <div className="spm-metric-card">
            <span className="spm-label">Ventas</span>
            <span className="spm-val">RD$ 21,500</span>
            <div className="spm-line" />
          </div>
          <div className="spm-side-card">
            <div className="spm-donut" />
            <span className="spm-sub">100% al día</span>
          </div>
        </div>
      </div>
    )
  },
  {
    id: 'flox',
    name: 'Vanguardia',
    tag: 'Moderno & Dinámico',
    description: 'Tipografía de impacto, acentos vibrantes y bordes contemporáneos. Para negocios que buscan una identidad visual moderna.',
    colors: ['#F8FAFC', '#6366F1', '#06B6D4', '#1E293B'],
    features: ['Cifras ampliadas y jerarquía destacada', 'Acentos vivos en índigo y cian', 'Fondos claros, bordes definidos y acentos en índigo y cian'],
    renderPreview: () => (
      <div className="skin-preview-mock flox">
        <div className="spm-top flox">
          <span className="spm-badge-flox">FLOX</span>
          <span className="spm-pill flox" />
        </div>
        <div className="spm-body">
          <div className="spm-metric-card flox">
            <span className="spm-label flox">BALANCE</span>
            <span className="spm-val flox">RD$ 48,200</span>
            <div className="spm-pills-row">
              <span className="spm-chip c1" />
              <span className="spm-chip c2" />
            </div>
          </div>
          <div className="spm-side-card flox">
            <div className="spm-bars-group">
              <span style={{ height: '40%' }} />
              <span style={{ height: '75%' }} />
              <span style={{ height: '100%' }} />
            </div>
          </div>
        </div>
      </div>
    )
  },
  {
    id: 'fiscalpro',
    name: 'Rubí',
    tag: 'Técnico & Alta Densidad',
    description: 'Estructurado para contadores y fiscalistas DGII. Máxima densidad de datos en pantalla, atajos fiscales y tablas compactas.',
    colors: ['#F4F4F5', '#D97706', '#10B981', '#18181B'],
    features: ['Tablas densas de auditoría e impuestos', 'Indicadores directos de secuencias e-CF / NCF', 'Optimizado para conciliación y revisión contable'],
    renderPreview: () => (
      <div className="skin-preview-mock fiscalpro">
        <div className="spm-top fiscalpro">
          <span className="spm-badge-fpro">DGII e-CF</span>
          <span className="spm-pill fiscalpro" />
        </div>
        <div className="spm-fpro-table">
          <div className="spm-tr header">
            <span>Cliente</span><span>NCF</span><span>Total</span>
          </div>
          <div className="spm-tr">
            <span>Farmacia Sol</span><span className="spm-tag green">B020000002</span><span>$12,500</span>
          </div>
          <div className="spm-tr">
            <span>Caribe SRL</span><span className="spm-tag amber">E310000001</span><span>$9,000</span>
          </div>
        </div>
      </div>
    )
  }
];

function CompanySkinSwitcher() {
  const { company, setCompany } = useAuth();
  const { setSkinChoice, appliedSkin, setAppliedSkin } = useSkin();
  const toast = useToast();
  const [busySkin, setBusySkin] = useState<SkinId | null>(null);

  const currentCompanySkin = (company?.ui_skin || 'default') as SkinId;

  const change = async (targetSkin: SkinId) => {
    if (!company || busySkin !== null) return;
    if (currentCompanySkin === targetSkin && appliedSkin === targetSkin) return;

    setBusySkin(targetSkin);
    try {
      // 1. Alinear la preferencia del usuario al estilo de la empresa
      setSkinChoice('company');
      try {
        localStorage.setItem(SKIN_STORAGE_KEY, 'company');
        localStorage.setItem(COMPANY_SKIN_STORAGE_KEY, targetSkin);
      } catch {
        /* noop */
      }

      // 2. Persistir en el servidor
      const result = await api.put<{ ui_skin: SkinId }>('/company/ui-skin', { skin: targetSkin });
      setCompany({ ...company, ...result, ui_skin: targetSkin });

      // 3. Aplicar inmediatamente al DOM y al estado reactivo
      const root = document.documentElement;
      if (targetSkin !== 'default') {
        root.setAttribute('data-skin', targetSkin);
      } else {
        root.removeAttribute('data-skin');
      }
      setAppliedSkin(targetSkin);

      toast(`Estilo visual de la empresa actualizado a ${targetSkin === 'flox' ? 'Vanguardia' : targetSkin === 'fiscalpro' ? 'Rubí' : 'Esencia'}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'No se pudo cambiar el estilo visual. Inténtalo de nuevo.', 'error');
    } finally {
      setBusySkin(null);
    }
  };

  return (
    <section className="card card-pad modesw-panel" aria-labelledby="company-skin-title">
      <div className="modesw-panel-head">
        <div className="modesw-panel-badge">Identidad Visual</div>
        <h2 id="company-skin-title" className="modesw-panel-title">Estilo visual de la empresa</h2>
        <p className="modesw-panel-desc">
          Establece la apariencia gráfica predeterminada que verán los usuarios de tu empresa. Cada colaborador puede además elegir su estilo individual desde su menú de usuario.
        </p>
      </div>

      <div className="modesw-grid-3" role="radiogroup" aria-labelledby="company-skin-title">
        {SKIN_CARDS.map((skin) => {
          const isCurrent = currentCompanySkin === skin.id && appliedSkin === skin.id;
          const isBusy = busySkin === skin.id;
          return (
            <article
              key={skin.id}
              className={`skin-feature-card ${isCurrent ? 'is-active' : ''}`}
              role="radio"
              aria-checked={isCurrent}
              tabIndex={0}
              onClick={() => void change(skin.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  void change(skin.id);
                }
              }}
            >
              {/* Mini Mockup Visual */}
              <div className="skin-card-preview-wrap">
                {skin.renderPreview()}
              </div>

              {/* Header con Swatches y Badge */}
              <div className="skin-card-header">
                <div className="skin-palette-dots">
                  {skin.colors.map((c, i) => (
                    <span
                      key={i}
                      className="skin-swatch-dot"
                      style={{ backgroundColor: c }}
                      title={c}
                    />
                  ))}
                </div>
                <span className={`skin-tag-pill ${skin.id}`}>{skin.tag}</span>
              </div>

              {/* Título y Descripción */}
              <div className="skin-card-body">
                <div className="skin-title-row">
                  <h3 className="skin-card-title">{skin.name}</h3>
                  {isCurrent && (
                    <span className="skin-active-pill">
                      <Check size={13} /> Predeterminado
                    </span>
                  )}
                </div>
                <p className="skin-card-desc">{skin.description}</p>

                <ul className="skin-features-list">
                  {skin.features.map((feat, idx) => (
                    <li key={idx}>
                      <CheckCircle2 size={14} className="feat-check-icon" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Botón de Selección */}
              <div className="skin-card-footer">
                {isCurrent ? (
                  <button type="button" className="btn sm ghost skin-btn-active" disabled>
                    <Check size={14} /> Estilo en uso
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn sm secondary skin-btn-action"
                    disabled={busySkin !== null}
                    onClick={(e) => {
                      e.stopPropagation();
                      void change(skin.id);
                    }}
                  >
                    {isBusy ? 'Aplicando…' : `Elegir ${skin.name}`}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <div className="mode-safe-notice">
        <Info size={16} className="mode-safe-icon" />
        <span>
          <strong>Preferencia individual:</strong> Si algún usuario de tu equipo prefiere trabajar con otro estilo (por ejemplo, el contador en <em>Rubí</em> y el vendedor en <em>Esencia</em>), puede cambiarlo libremente desde el menú de usuario de la barra superior.
        </span>
      </div>
    </section>
  );
}

export default function Settings() {
  const [sp, setSp] = useSearchParams();
  const nav = useNavigate();
  const { company } = useAuth();
  const { user } = useAuth();
  const tab = sp.get('tab');
  const isAdmin = user?.role === 'admin';
  const adminOnlyTabs = ['perfiles', 'respaldos', 'modo'];
  const visibleTabs = TABS.filter(([key]) => !adminOnlyTabs.includes(key) || isAdmin);
  if (!tab) {
    return (
      <>
        <PageHeader title="Centro de Configuración" sub="Administra parámetros de tu empresa, comprobantes fiscales, impuestos y módulos" />

        {/* Banner de Identidad Corporativa */}
        <div className="card" style={{ marginBottom: 24, padding: '20px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, borderLeft: '4px solid var(--brand)', background: 'linear-gradient(to right, var(--surface), var(--surface-2))' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div style={{ width: 48, height: 48, borderRadius: 'var(--radius-md)', background: 'var(--brand)', color: 'var(--bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 20 }}>
              {(company?.name || 'D').slice(0, 1).toUpperCase()}
            </div>
            <div>
              <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--slate-900)' }}>{company?.name}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                <span className="mono badge-tag" style={{ background: 'var(--slate-100)', border: '1px solid var(--line)', padding: '2px 8px' }}>
                  RNC: {company?.rnc || 'Sin registrar'}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--green)', fontSize: 12, fontWeight: 600 }}>
                  <CheckCircle2 size={13} /> Régimen {company?.regime || 'Ordinario'}
                </span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ textAlign: 'right' }}>
              <div className="muted small">Localización Oficial</div>
              <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--slate-800)' }}>República Dominicana 🇩🇴</div>
            </div>
            <div style={{ borderLeft: '1px solid var(--line)', height: 32, margin: '0 4px' }} />
            <div style={{ textAlign: 'right' }}>
              <div className="muted small">Moneda Principal</div>
              <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--slate-800)' }} className="mono">{company?.currency || 'DOP'} (RD$)</div>
            </div>
          </div>
        </div>

        {/* Tarjetas temáticas del Hub */}
        <div className="grid g3" data-tour="settings-company">
          {HUB.map((h) => {
            const Icon = h.icon;
            return (
              <div key={h.title} className="hub-card">
                <div className="hub-card-header">
                  <div className="hub-card-icon" style={{ background: h.bg, color: h.color }}>
                    <Icon size={20} />
                  </div>
                  <div>
                    <h3>{h.title}</h3>
                  </div>
                </div>
                <p className="muted small" style={{ margin: '0 0 14px', lineHeight: 1.45, minHeight: 38 }}>{h.desc}</p>
                <div className="stack" style={{ gap: 4 }}>
                  {h.links.filter(([, target]) => !adminOnlyTabs.includes(target) || isAdmin).map(([label, target]) => (
                    <button
                      key={label}
                      type="button"
                      className="hub-link-item"
                      data-tour={label === 'Importar datos' ? 'settings-import' : label === 'Privacidad y datos' ? 'settings-privacy' : undefined}
                      onClick={() => (target.startsWith('/') ? nav(target) : setSp({ tab: target }))}
                    >
                      <span>{label}</span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  }
  if (adminOnlyTabs.includes(tab) && !isAdmin) return <NoAccess />;
  const activeTabTitle = visibleTabs.find(([k]) => k === tab)?.[1] || 'Configuración';

  return (
    <>
      <div className="settings-breadcrumb-bar">
        <button
          type="button"
          className="btn ghost sm settings-back-btn"
          onClick={() => setSp({})}
          aria-label="Volver al Centro de Configuración"
        >
          <ChevronLeft size={16} /> Centro de Configuración
        </button>
        <div className="settings-breadcrumb-sep">/</div>
        <span className="settings-breadcrumb-current">{activeTabTitle}</span>
      </div>

      <PageHeader
        title={activeTabTitle}
        sub={tab === 'modo' ? 'Personaliza la profundidad operativa y el estilo gráfico predeterminado para toda tu empresa.' : undefined}
      />

      {tab === 'empresa' && <div data-tour="settings-identity"><CompanyTab /></div>}
      {tab === 'modo' && (
        <div className="settings-mode-wrap">
          <ModeSwitcher />
          <CompanySkinSwitcher />
        </div>
      )}
      {tab === 'numeraciones' && <TemplatesTab />}
      {tab === 'impuestos' && <TaxesTab />}
      {tab === 'categorias-gasto' && (
        <SimpleCrud path="/expense-categories" title="Categorías de gasto" sub="Se usan en facturas de proveedor, pagos directos y el formato 606"
          fields={[{ key: 'name', label: 'Nombre' }, { key: 'dgii_type', label: 'Tipo 606', options: EXPENSE_TYPES }]} />
      )}
      {tab === 'usuarios' && <div data-tour="settings-users"><UsersTab /></div>}
      {tab === 'perfiles' && <div data-tour="settings-profiles"><Profiles /></div>}
      {tab === 'respaldos' && <Backups />}
      {tab === 'contabilidad' && <RebuildTab />}
      {tab === 'retenciones' && <RetentionsTab />}
      {tab === 'plantillas' && <PrintTab />}
      {tab === 'facturacion-electronica' && <EcfTab />}
      {tab === 'correo' && <MailTab />}
      {tab === 'privacidad' && <PrivacyTab />}
      {tab === 'centros-costo' && (
        <SimpleCrud path="/cost-centers" title="Centros de costo" sub="Clasifica ingresos y gastos por área, proyecto o sucursal y filtra el estado de resultados"
          fields={[{ key: 'code', label: 'Código' }, { key: 'name', label: 'Nombre' }, { key: 'description', label: 'Descripción' }]} />
      )}
    </>
  );
}

function CompanyTab() {
  const { setCompany, company } = useAuth();
  const toast = useToast();
  const { data } = useFetch<any>('/company');
  const [f, setF] = useState<any>(null);
  const [error, setError] = useState('');
  const [logoError, setLogoError] = useState('');
  const [logoBusy, setLogoBusy] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [registryMatch, setRegistryMatch] = useState<any>(null);
  useEffect(() => {
    const rnc = String(f?.rnc || '').replace(/\D/g, '');
    setRegistryMatch(null);
    let valid = false;
    if (/^\d{9}$/.test(rnc)) {
      const check = 11 - [7, 9, 8, 6, 5, 4, 3, 2].reduce((sum, w, i) => sum + Number(rnc[i]) * w, 0) % 11;
      valid = Number(rnc[8]) === (check === 11 ? 2 : check === 10 ? 1 : check);
    } else if (/^\d{11}$/.test(rnc)) {
      let sum = 0;
      for (let i = 0; i < 10; i++) { const n = Number(rnc[i]) * (i % 2 ? 2 : 1); sum += n > 9 ? n - 9 : n; }
      valid = (10 - sum % 10) % 10 === Number(rnc[10]);
    }
    if (!valid) return;
    let active = true;
    const timer = window.setTimeout(() => {
      api.get(`/dgii/rnc/${rnc}`).then((result) => {
        if (!active || result.source !== 'dgii') return;
        setRegistryMatch(result);
        setF((current: any) => String(current?.rnc || '').replace(/\D/g, '') === rnc && !String(current?.name || '').trim() ? { ...current, name: result.name } : current);
      }).catch(() => {});
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [f?.rnc]);
  useEffect(() => { if (data) setF(data); }, [data]);
  if (!f) return <Loading />;

  const set = (k: string, v: string) => setF({ ...f, [k]: v });

  const save = async () => {
    setIsSaving(true);
    setError('');
    try {
      const c = await api.put('/company', f);
      setCompany({ ...company!, ...c });
      toast('Datos de la empresa actualizados correctamente');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="company-settings-layout" style={{ maxWidth: 960 }}>
      <ErrorBox error={error} />

      {/* Tarjeta 1: Información Legal y Fiscal */}
      <section className="card card-pad stack company-section-card">
        <div className="company-section-header">
          <div className="company-section-icon" style={{ background: '#E0F2FE', color: '#0284C7' }}>
            <Building2 size={20} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>Identificación Legal y Fiscal</h3>
            <p className="muted small" style={{ margin: '2px 0 0' }}>
              Datos oficiales emitidos por la DGII para emisión de comprobantes fiscales (NCF y e-CF).
            </p>
          </div>
        </div>

        <div className="grid g2" style={{ gap: 14 }}>
          <Field label="Razón social (Nombre legal) *">
            <input
              className="input"
              value={f.name || ''}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Ej. Distribuidora del Caribe, SRL"
              required
            />
          </Field>
          <Field label="Nombre comercial">
            <input
              className="input"
              value={f.trade_name || ''}
              onChange={(e) => set('trade_name', e.target.value)}
              placeholder="Ej. Comercial Caribe"
            />
          </Field>
          <Field label="RNC / Cédula *" hint="Registro Nacional de Contribuyentes para NCF y 606/607">
            <input
              className="input mono"
              value={f.rnc || ''}
              onChange={(e) => set('rnc', e.target.value)}
              placeholder="130123456"
            />
          </Field>
          {registryMatch?.rnc === String(f.rnc || '').replace(/\D/g, '') && <div className="span2 stack" role="status">
            <strong>DGII: {registryMatch.name}</strong>
            <span className={registryMatch.status === 'ACTIVO' ? 'muted small' : 'alert warning'}>{registryMatch.status === 'ACTIVO' ? 'Estado: ACTIVO' : `La DGII reporta este RNC como ${registryMatch.status}`}</span>
            <span className="small">Régimen: {registryMatch.regime || '—'} · Actividad: {registryMatch.activity || '—'}</span>
            {String(f.name || '').trim() !== registryMatch.name && <button type="button" className="btn" onClick={() => set('name', registryMatch.name)}>Usar la razón social de la DGII</button>}
          </div>}
          <Field label="Régimen de tributación">
            <select className="input" value={f.regime || 'Ordinario'} onChange={(e) => set('regime', e.target.value)}>
              <option>Ordinario</option>
              <option>RST (Simplificado)</option>
              <option>Zona franca</option>
              <option>Sin fines de lucro</option>
            </select>
          </Field>
          <Field label="Moneda principal">
            <select className="input" value={f.currency} onChange={(e) => set('currency', e.target.value)}>
              <option value="DOP">Peso dominicano (DOP - RD$)</option>
              <option value="USD">Dólar estadounidense (USD - US$)</option>
            </select>
          </Field>
        </div>
      </section>

      {/* Tarjeta 2: Contacto y Ubicación */}
      <section className="card card-pad stack company-section-card">
        <div className="company-section-header">
          <div className="company-section-icon" style={{ background: 'var(--surface-2)', color: 'var(--slate-700)' }}>
            <MapPin size={20} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>Ubicación y Contacto Comercial</h3>
            <p className="muted small" style={{ margin: '2px 0 0' }}>
              Información que aparecerá en el encabezado de facturas, cotizaciones y estados de cuenta.
            </p>
          </div>
        </div>

        <div className="grid g2" style={{ gap: 14 }}>
          <Field label="Dirección comercial" className="span2">
            <input
              className="input"
              value={f.address || ''}
              onChange={(e) => set('address', e.target.value)}
              placeholder="Av. 27 de Febrero #102, Ens. Piantini"
            />
          </Field>
          <Field label="Ciudad o provincia">
            <input
              className="input"
              value={f.city || ''}
              onChange={(e) => set('city', e.target.value)}
              placeholder="Santo Domingo"
            />
          </Field>
          <Field label="Teléfono de contacto">
            <input
              className="input"
              value={f.phone || ''}
              onChange={(e) => set('phone', e.target.value)}
              placeholder="(809) 555-0199"
            />
          </Field>
          <Field label="Correo electrónico oficial">
            <input
              className="input"
              type="email"
              value={f.email || ''}
              onChange={(e) => set('email', e.target.value)}
              placeholder="facturacion@empresa.com.do"
            />
          </Field>
          <Field label="Sitio web">
            <input
              className="input"
              value={f.website || ''}
              onChange={(e) => set('website', e.target.value)}
              placeholder="https://empresa.com.do"
            />
          </Field>
        </div>
      </section>

      {/* Tarjeta 3: Logotipo e Identidad Visual */}
      <section className="card card-pad stack company-identity-card">
        <div className="company-section-header">
          <div className="company-section-icon" style={{ background: '#EDE9FE', color: '#7C3AED' }}>
            <Upload size={20} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>Logotipo e Identidad Visual</h3>
            <p className="muted small" style={{ margin: '2px 0 0' }}>
              Se muestra en la barra lateral del sistema, correos transaccionales y en el PDF de facturas.
            </p>
          </div>
        </div>

        {logoError && (
          <div className="alert error" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} /> {logoError}
          </div>
        )}

        <div className="company-logo-workbench">
          <div className="company-logo-checkerboard">
            {company?.logo ? (
              <img
                src={company.logo}
                alt={`Logotipo de ${f.name || company.name}`}
                className="company-logo-img"
              />
            ) : (
              <div className="company-logo-placeholder">
                <span className="placeholder-letter">{(f.name || company?.name || 'D').slice(0, 1).toUpperCase()}</span>
                <span className="placeholder-name">{f.name || company?.name || 'Tu Empresa'}</span>
              </div>
            )}
          </div>

          <div className="company-logo-details stack" style={{ gap: 10 }}>
            <div>
              <strong style={{ fontSize: 13, color: 'var(--slate-800)' }}>Recomendaciones de imagen</strong>
              <div className="muted small" style={{ marginTop: 2, lineHeight: 1.45 }}>
                PNG o SVG con fondo transparente para mejor visualización. Tamaño sugerido: 400×120 px (máx. 2 MB).
              </div>
            </div>

            <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
              <label className="btn sm primary" style={{ cursor: 'pointer', gap: 6, fontWeight: 600 }}>
                <Upload size={14} /> {company?.logo ? 'Cambiar logotipo' : 'Subir logotipo'}
                <input
                  className="visually-hidden"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  aria-label="Subir logo de empresa"
                  disabled={logoBusy}
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.currentTarget.value = '';
                    if (!file) return;
                    setLogoBusy(true);
                    setLogoError('');
                    try {
                      const processed = await processCompanyLogo(file);
                      await api.put('/company/logo', { logo: processed.logo, pdf_logo: processed.pdfLogo });
                      setCompany({ ...company!, logo: processed.logo });
                      toast('Logotipo actualizado');
                    } catch (e: any) {
                      setLogoError(e.message);
                    } finally {
                      setLogoBusy(false);
                    }
                  }}
                />
              </label>

              {company?.logo && (
                <button
                  type="button"
                  className="btn ghost sm danger"
                  disabled={logoBusy}
                  onClick={async () => {
                    try {
                      await api.put('/company/logo', { logo: null, pdf_logo: null });
                      setCompany({ ...company!, logo: null });
                      toast('Logotipo eliminado');
                    } catch (e: any) {
                      setLogoError(e.message);
                    }
                  }}
                  style={{ gap: 6 }}
                >
                  <Trash2 size={14} /> Quitar
                </button>
              )}

              {logoBusy && <span className="muted small" role="status">Procesando imagen…</span>}
            </div>
          </div>
        </div>
      </section>

      {/* Tarjeta 4: Términos y Condiciones */}
      <section className="card card-pad stack company-section-card">
        <div className="company-section-header">
          <div className="company-section-icon" style={{ background: '#FEF3C7', color: 'var(--amber)' }}>
            <FileText size={20} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>Términos Comerciales y Notas Legales</h3>
            <p className="muted small" style={{ margin: '2px 0 0' }}>
              Texto predeterminado que se imprimirá al pie de tus facturas de venta y cotizaciones.
            </p>
          </div>
        </div>

        <Field label="Términos y condiciones al pie de factura" hint="Cuentas bancarias para transferencias, políticas de garantía o condiciones de entrega.">
          <textarea
            className="input"
            rows={4}
            value={f.invoice_terms || ''}
            onChange={(e) => set('invoice_terms', e.target.value)}
            placeholder="Ej. Cheques a nombre de la empresa. Facturas vencidas generan 2% de interés mensual de mora."
            style={{ resize: 'vertical' }}
          />
        </Field>
      </section>

      {/* Barra de acción inferior */}
      <div className="company-bottom-actions">
        <button
          className="btn primary"
          type="button"
          onClick={save}
          disabled={isSaving}
          style={{ padding: '10px 24px', fontWeight: 650, fontSize: 14 }}
        >
          {isSaving ? 'Guardando cambios…' : 'Guardar cambios'}
        </button>
      </div>
    </div>
  );
}

const DOC_TYPES: Record<string, string> = {
  invoice: 'Factura de venta', credit_note: 'Nota de crédito', sales_debit_note: 'Nota de débito (B03/E33)', quote: 'Cotización', order: 'Orden de venta', remission: 'Conduce', minor_expense: 'Gasto menor (B13)',
  payment_in: 'Recibo de caja', payment_out: 'Comprobante de egreso', bill: 'Factura de proveedor (registro interno)',
  purchase_order: 'Orden de compra', bill_fiscal: 'Comprobante de compras (B11)',
};

function TemplatesTab() {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, reload } = useFetch<any[]>('/number-templates');
  const [edit, setEdit] = useState<any>(null);
  const [error, setError] = useState('');
  const save = async () => {
    try {
      edit.id ? await api.put(`/number-templates/${edit.id}`, edit) : await api.post('/number-templates', edit);
      toast('Numeración guardada'); setEdit(null); reload();
    } catch (e: any) { setError(e.message); }
  };
  const del = async (t: any) => {
    if (!(await confirm(`¿Eliminar la numeración "${t.name}"?`))) return;
    try { await api.del(`/number-templates/${t.id}`); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };
  const fmt = (t: any) => t.prefix + String(t.next_number).padStart(t.digits, '0');
  const lowStock = (data || []).filter(t => t.active && t.end_number && (t.end_number - t.next_number + 1) < 50);

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 16, alignItems: 'center' }}>
        <div>
          <div style={{ fontWeight: 650, fontSize: 16, color: 'var(--slate-900)' }}>Secuencias y Comprobantes Fiscales (NCF / e-CF)</div>
          <div className="muted small">Configura las secuencias autorizadas por la DGII (B01, B02, B14, B15, etc.) y la numeración interna de tus documentos comerciales.</div>
        </div>
        <button className="btn primary" onClick={() => { setError(''); setEdit({ doc_type: 'invoice', digits: 8, next_number: 1, is_fiscal: 1, active: 1 }); }}>
          <Plus size={16} /> Nueva numeración
        </button>
      </div>

      {lowStock.length > 0 && (
        <div className="alert warning" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 18 }}>⚠️</span>
          <div>
            <strong>Alerta de disponibilidad de NCF:</strong> Las secuencias <strong>{lowStock.map(x => x.name).join(', ')}</strong> tienen menos de 50 números disponibles. Te recomendamos solicitar nuevas secuencias a la DGII oportunamente.
          </div>
        </div>
      )}

      <div className="card">
        {!data ? <Loading /> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Nombre y Tipo</th>
                  <th>Prefijo</th>
                  <th>Documento Asociado</th>
                  <th>Siguiente NCF a Emitir</th>
                  <th>Disponibilidad DGII</th>
                  <th>Fecha de Vencimiento</th>
                  <th>Estado</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.map((t) => {
                  const left = t.end_number ? t.end_number - t.next_number + 1 : null;
                  const isWarning = left !== null && left < 50;
                  return (
                    <tr key={t.id} style={{ opacity: t.active ? 1 : 0.55 }}>
                      <td>
                        <div style={{ fontWeight: 600, color: 'var(--slate-900)' }}>{t.name}</div>
                        {t.is_default && <span className="badge blue" style={{ marginTop: 4 }}>Predeterminada</span>}
                      </td>
                      <td>
                        <span className="mono badge-tag" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', padding: '3px 8px', fontWeight: 700, color: 'var(--brand)' }}>
                          {t.prefix || '—'}
                        </span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 550 }}>{DOC_TYPES[t.doc_type] || t.doc_type}</div>
                        {t.is_fiscal ? <div className="muted small" style={{ color: 'var(--green)', fontWeight: 600 }}>Comprobante fiscal con valor</div> : <div className="muted small">Documento interno</div>}
                      </td>
                      <td>
                        <span className="mono font-semibold" style={{ fontSize: 13, color: 'var(--slate-900)' }}>
                          {fmt(t)}
                        </span>
                      </td>
                      <td>
                        {t.end_number ? (
                          <div>
                            <span className="mono">{t.end_number}</span>
                            <div className="small font-semibold" style={{ color: isWarning ? 'var(--red)' : 'var(--green)' }}>
                              {left! <= 0 ? '¡Agotado!' : `Quedan ${Math.max(0, left!)} disponibles`}
                            </div>
                          </div>
                        ) : (
                          <span className="muted">Ilimitado</span>
                        )}
                      </td>
                      <td className="mono small">
                        {t.valid_until ? fdate(t.valid_until) : <span className="muted">Sin vencimiento</span>}
                      </td>
                      <td>
                        {t.active ? <span className="badge green">Activa</span> : <span className="badge gray">Inactiva</span>}
                      </td>
                      <td className="right nowrap">
                        <button className="btn ghost icon sm" aria-label="Editar" onClick={() => { setError(''); setEdit(t); }}><Pencil size={15} /></button>
                        <button className="btn ghost icon sm" aria-label="Eliminar" onClick={() => del(t)}><Trash2 size={15} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {edit && (
        <Modal title={edit.id ? 'Editar numeración' : 'Nueva numeración'} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancelar</button><button className="btn primary" onClick={save}>Guardar</button></>}>
          <div className="grid g2">
            <div className="span2"><ErrorBox error={error} /></div>
            <Field label="Nombre" className="span2"><input className="input" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Ej. Crédito fiscal (B01)" /></Field>
            <Field label="Tipo de documento">
              <select className="input" value={edit.doc_type} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, doc_type: e.target.value })}>
                {Object.entries(DOC_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="Prefijo" hint="Ej. B01, B02, E31, COT-"><input className="input" value={edit.prefix || ''} onChange={(e) => setEdit({ ...edit, prefix: e.target.value.toUpperCase() })} /></Field>
            <Field label="Dígitos"><input className="input num" type="number" min={1} max={12} value={edit.digits} onChange={(e) => setEdit({ ...edit, digits: Number(e.target.value) })} /></Field>
            <Field label="Siguiente número"><input className="input num" type="number" min={1} value={edit.next_number} onChange={(e) => setEdit({ ...edit, next_number: Number(e.target.value) })} /></Field>
            <Field label="Número final autorizado"><input className="input num" type="number" min={1} value={edit.end_number ?? ''} onChange={(e) => setEdit({ ...edit, end_number: e.target.value ? Number(e.target.value) : null })} /></Field>
            <Field label="Fecha de vencimiento"><input className="input" type="date" value={edit.valid_until || ''} onChange={(e) => setEdit({ ...edit, valid_until: e.target.value || null })} /></Field>
            <div className="span2 row wrap">
              <label className="check"><input type="checkbox" checked={!!edit.is_fiscal} onChange={(e) => setEdit({ ...edit, is_fiscal: e.target.checked ? 1 : 0 })} /> Comprobante fiscal (NCF)</label>
              <label className="check"><input type="checkbox" checked={!!edit.is_default} onChange={(e) => setEdit({ ...edit, is_default: e.target.checked ? 1 : 0 })} /> Predeterminada</label>
              <label className="check"><input type="checkbox" checked={!!edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked ? 1 : 0 })} /> Activa</label>
            </div>
            <div className="span2 muted small">Vista previa: <b className="mono">{(edit.prefix || '') + String(edit.next_number || 1).padStart(edit.digits || 1, '0')}</b></div>
          </div>
        </Modal>
      )}
      {dialog}
    </>
  );
}

const TAX_TYPES: [string, string][] = [
  ['ITBIS', 'Impuesto sobre la transferencia de bienes y servicios (18%, 16% o 0%).'],
  ['ISC', 'Impuesto selectivo al consumo (alcohol, tabaco, telecomunicaciones, seguros…).'],
  ['Propina legal', '10% de ley en restaurantes y bares; se registra como pasivo con el personal.'],
  ['Exento', 'Bienes y servicios exentos de ITBIS (indicador 4 en e-CF).'],
  ['No facturable', 'Montos no sujetos a facturación (indicador 0 en e-CF).'],
  ['CDT', 'Contribución al Desarrollo de las Telecomunicaciones (2%).'],
  ['Otro', 'Cualquier otro impuesto o contribución.'],
];

function AccountSelect({ value, onChange, accounts, placeholder }: { value: number | null; onChange: (v: number | null) => void; accounts: any[]; placeholder: string }) {
  return (
    <select className="input" value={value || ''} onChange={(e) => onChange(Number(e.target.value) || null)}>
      <option value="">{placeholder}</option>
      {accounts.filter((a) => !a.is_group).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
    </select>
  );
}

function TaxesTab() {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, reload } = useFetch<any[]>('/taxes');
  const { data: accounts } = useFetch<any[]>('/accounting/accounts');
  const [edit, setEdit] = useState<any>(null);
  const [adv, setAdv] = useState(false);
  const save = async () => {
    try { edit.id ? await api.put(`/taxes/${edit.id}`, edit) : await api.post('/taxes', edit); toast('Impuesto guardado'); setEdit(null); reload(); }
    catch (e: any) { toast(e.message, 'error'); }
  };
  const del = async (t: any) => {
    if (!(await confirm(`¿Eliminar "${t.name}"?`))) return;
    try { await api.del(`/taxes/${t.id}`); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };
  const fixedZero = edit && ['Exento', 'No facturable'].includes(edit.type);
  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <div className="muted">Define los impuestos que aplicas en tus ventas y compras. Una línea puede llevar varios (ej. ITBIS + Propina legal).</div>
        <button className="btn primary" onClick={() => { setAdv(false); setEdit({ type: 'ITBIS', percentage: 18, active: 1, creditable: 1 }); }}><Plus size={16} /> Nuevo impuesto</button>
      </div>
      <div className="card">
        {!data ? <Loading /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Nombre</th><th>Tipo</th><th className="num">Porcentaje</th><th>Impuesto acreditable</th><th>Descripción</th><th>Activo</th><th /></tr></thead>
            <tbody>
              {data.map((t) => (
                <tr key={t.id} style={{ opacity: t.active ? 1 : 0.55 }}>
                  <td><b>{t.name}</b></td><td>{t.type}</td><td className="num">{Number(t.percentage).toFixed(2)}%</td>
                  <td>{t.creditable ? 'Sí' : 'No'}</td><td className="muted">{t.description}</td>
                  <td>{t.active ? <span className="badge green">Activo</span> : <span className="badge gray">Inactivo</span>}</td>
                  <td className="right nowrap">
                    <button className="btn ghost icon sm" aria-label="Editar" onClick={() => { setAdv(!!(t.sales_account_id || t.purchase_account_id)); setEdit(t); }}><Pencil size={15} /></button>
                    <button className="btn ghost icon sm" aria-label="Eliminar" onClick={() => del(t)}><Trash2 size={15} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {edit && (
        <Modal title={edit.id ? 'Editar impuesto' : 'Nuevo impuesto'} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancelar</button><button className="btn primary" onClick={save}>Guardar</button></>}>
          <div className="stack">
            <div className="grid g2">
              <Field label="Nombre *"><input className="input" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="Tipo *">
                <select className="input" value={edit.type} onChange={(e) => {
                  const type = e.target.value;
                  setEdit({ ...edit, type, percentage: ['Exento', 'No facturable'].includes(type) ? 0 : edit.percentage, creditable: type === 'ITBIS' ? 1 : 0 });
                }}>
                  {TAX_TYPES.map(([k]) => <option key={k}>{k}</option>)}
                </select>
              </Field>
              <Field label="Porcentaje *"><input className="input num" type="number" step="any" min={0} max={100} disabled={fixedZero} value={edit.percentage} onChange={(e) => setEdit({ ...edit, percentage: Number(e.target.value) })} /></Field>
              <Field label="Descripción"><input className="input" value={edit.description || ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            </div>
            <div className="muted small">{TAX_TYPES.find(([k]) => k === edit.type)?.[1]}</div>
            <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start', color: 'var(--accent-600)' }} onClick={() => setAdv(!adv)}>{adv ? '▾' : '▸'} Opciones avanzadas</button>
            {adv && (
              <div className="stack" style={{ gap: 10 }}>
                <label className="check"><input type="checkbox" checked={!!edit.creditable} onChange={(e) => setEdit({ ...edit, creditable: e.target.checked ? 1 : 0 })} /> Impuesto acreditable (se descuenta del impuesto a pagar; si no, se suma al costo de la compra)</label>
                <Field label="Cuenta contable ventas" hint="Vacío = cuenta del sistema según el tipo">
                  <AccountSelect accounts={(accounts || []).filter((a) => a.type === 'liability')} value={edit.sales_account_id} onChange={(v) => setEdit({ ...edit, sales_account_id: v })} placeholder="Automática" />
                </Field>
                <Field label="Cuenta contable compras" hint="Vacío = ITBIS pagado en compras o al costo si no es acreditable">
                  <AccountSelect accounts={(accounts || []).filter((a) => ['asset', 'expense', 'cost'].includes(a.type))} value={edit.purchase_account_id} onChange={(v) => setEdit({ ...edit, purchase_account_id: v })} placeholder="Automática" />
                </Field>
              </div>
            )}
            <label className="check"><input type="checkbox" checked={!!edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked ? 1 : 0 })} /> Activo</label>
          </div>
        </Modal>
      )}
      {dialog}
    </>
  );
}

function RetentionsTab() {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, reload } = useFetch<any[]>('/retentions');
  const [edit, setEdit] = useState<any>(null);
  const save = async () => {
    try { edit.id ? await api.put(`/retentions/${edit.id}`, edit) : await api.post('/retentions', edit); toast('Retención guardada'); setEdit(null); reload(); }
    catch (e: any) { toast(e.message, 'error'); }
  };
  const del = async (r: any) => {
    if (!(await confirm(`¿Eliminar "${r.name}"?`))) return;
    try { await api.del(`/retentions/${r.id}`); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };
  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <div className="muted">Retenciones de ITBIS (sobre el ITBIS facturado) y de ISR (sobre el subtotal) que aplicas a proveedores o te aplican tus clientes.</div>
        <button className="btn primary" onClick={() => setEdit({ type: 'ISR', percentage: 10, active: 1 })}><Plus size={16} /> Nueva retención</button>
      </div>
      <div className="card">
        {!data ? <Loading /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Nombre</th><th className="num">Porcentaje</th><th>Tipo</th><th>Descripción</th><th>Estado</th><th /></tr></thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id} style={{ opacity: r.active ? 1 : 0.55 }}>
                  <td><b>{r.name}</b></td><td className="num">{r.percentage}%</td><td>{r.type === 'ITBIS' ? 'Retención de ITBIS' : 'Retención de ISR'}</td>
                  <td className="muted">{r.description}</td>
                  <td>{r.active ? <span className="badge green">Activa</span> : <span className="badge gray">Inactiva</span>}</td>
                  <td className="right nowrap">
                    <button className="btn ghost icon sm" aria-label="Editar" onClick={() => setEdit(r)}><Pencil size={15} /></button>
                    <button className="btn ghost icon sm" aria-label="Eliminar" onClick={() => del(r)}><Trash2 size={15} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {edit && (
        <Modal title={edit.id ? 'Editar retención' : 'Nueva retención'} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancelar</button><button className="btn primary" onClick={save}>Guardar</button></>}>
          <div className="stack">
            <Field label="Nombre *"><input className="input" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Nombre de la retención" /></Field>
            <div className="grid g2">
              <Field label="Tipo *">
                <select className="input" value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
                  <option value="ITBIS">Retención de ITBIS</option><option value="ISR">Retención de ISR</option>
                </select>
              </Field>
              <Field label="Porcentaje *"><input className="input num" type="number" step="any" min={0} max={100} value={edit.percentage} onChange={(e) => setEdit({ ...edit, percentage: Number(e.target.value) })} /></Field>
            </div>
            <Field label="Descripción"><input className="input" value={edit.description || ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            <label className="check"><input type="checkbox" checked={!!edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked ? 1 : 0 })} /> Activa</label>
          </div>
        </Modal>
      )}
      {dialog}
    </>
  );
}

function UsersTab() {
  const toast = useToast();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { data, reload } = useFetch<any[]>('/users');
  const { data: profiles } = useFetch<any[]>(isAdmin ? '/profiles' : null);
  const { data: activity, reload: reloadActivity } = useFetch<any[]>(isAdmin ? '/team-activity' : null);
  const { data: plan } = useFetch<any>('/subscription');
  const [edit, setEdit] = useState<any>(null);
  const [manualPassword, setManualPassword] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [inviteUrl, setInviteUrl] = useState('');

  const activeCount = (data || []).filter((item) => item.active).length;
  const pendingCount = (data || []).filter((item) => !item.active && item.invitation_expires_at).length;
  const maxUsers = plan?.limits?.max_users;
  // Cupos ocupados: activos + invitaciones vigentes (el servidor los cuenta igual). Con el cupo lleno no se pueden crear más usuarios.
  const seatsUsed: number = plan?.user_count ?? activeCount + pendingCount;
  const seatsFull = maxUsers != null && seatsUsed >= maxUsers;
  const usagePercent = maxUsers ? Math.min(100, Math.round((seatsUsed / maxUsers) * 100)) : null;

  const rows = (data || []).filter((item) => `${item.name} ${item.email}`.toLowerCase().includes(query.toLowerCase()))
    .filter((item) => filter === 'all' || (filter === 'active' ? item.active : filter === 'pending' ? !item.active && item.invitation_expires_at : !item.active && !item.invitation_expires_at));

  const save = async () => {
    try {
      if (edit.id) await api.put(`/users/${edit.id}`, { profile_id: edit.profile_id, active: edit.active });
      else {
        const result = await api.post('/users', { name: edit.name, email: edit.email, profile_id: edit.profile_id, ...(manualPassword ? { password: edit.password } : {}) });
        if (result.invite_url) setInviteUrl(result.invite_url);
      }
      toast(edit.id ? 'Usuario actualizado' : manualPassword ? 'Usuario creado' : 'Invitación creada');
      setEdit(null);
      reload();
      reloadActivity();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const action = async (path: string, success: string) => {
    try {
      const result = await api.post(path);
      if (result.invite_url || result.reset_url) setInviteUrl(result.invite_url || result.reset_url);
      toast(success);
      reload();
      reloadActivity();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const toggleActive = async (item: any) => {
    try {
      await api.put(`/users/${item.id}`, { active: item.active ? 0 : 1 });
      toast(item.active ? 'Usuario desactivado' : 'Usuario reactivado');
      reload();
      reloadActivity();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      toast('Enlace de invitación copiado al portapapeles');
    } catch {
      toast('No se pudo copiar el enlace.', 'error');
    }
  };

  return (
    <div className="stack" style={{ gap: 20 }}>
      {/* KPI Cards de Usuarios y Capacidad */}
      <div className="team-kpi-grid">
        <div className="card card-pad team-kpi-card">
          <div className="team-kpi-icon" style={{ background: '#DCFCE7', color: 'var(--green)' }}>
            <Users size={20} />
          </div>
          <div className="team-kpi-content">
            <span className="muted small">Usuarios activos</span>
            <div className="team-kpi-val-row">
              <strong>{activeCount}</strong>
              <span className="badge green" style={{ fontSize: 11, padding: '2px 6px' }}>En operación</span>
            </div>
          </div>
        </div>

        <div className="card card-pad team-kpi-card">
          <div className="team-kpi-icon" style={{ background: '#E0F2FE', color: '#0284C7' }}>
            <MailCheck size={20} />
          </div>
          <div className="team-kpi-content">
            <span className="muted small">Invitaciones pendientes</span>
            <div className="team-kpi-val-row">
              <strong>{pendingCount}</strong>
              {pendingCount > 0 && <span className="badge blue" style={{ fontSize: 11, padding: '2px 6px' }}>Por aceptar</span>}
            </div>
          </div>
        </div>

        <div className="card card-pad team-kpi-card">
          <div className="team-kpi-icon" style={{ background: '#EDE9FE', color: '#7C3AED' }}>
            <ShieldCheck size={20} />
          </div>
          <div className="team-kpi-content" style={{ flex: 1 }}>
            <span className="muted small">Capacidad del plan</span>
            <div className="team-kpi-val-row">
              <strong>{maxUsers != null ? `${seatsUsed} / ${maxUsers}` : `${seatsUsed} (Ilimitado)`}</strong>
              {usagePercent != null && (
                <span className={`badge ${usagePercent >= 90 ? 'red' : 'gray'}`} style={{ fontSize: 11, padding: '2px 6px' }}>
                  {usagePercent}% ocupado
                </span>
              )}
            </div>
            {usagePercent != null && (
              <div className="team-cap-bar" style={{ marginTop: 6 }}>
                <div
                  className="team-cap-progress"
                  style={{
                    width: `${usagePercent}%`,
                    background: usagePercent >= 90 ? '#DC2626' : 'var(--brand)'
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Toolbar con buscador y filtros */}
      <div className="team-toolbar-bar card card-pad">
        <label className="team-search-box">
          <Search size={16} color="var(--muted)" />
          <input
            className="input"
            aria-label="Buscar usuarios"
            placeholder="Buscar por nombre o correo electrónico…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        <label className="team-filter-box">
          <span className="muted small">Estado:</span>
          <select className="input" value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">Todos los usuarios</option>
            <option value="active">Solo activos</option>
            <option value="pending">Invitaciones pendientes</option>
            <option value="inactive">Desactivados</option>
          </select>
        </label>

        {user?.role === 'admin' && (
          <button
            className="btn primary"
            disabled={seatsFull}
            title={seatsFull ? `Llegaste al límite de ${maxUsers} usuarios de tu plan. Cambia de plan para agregar más.` : undefined}
            onClick={() => {
              setManualPassword(false);
              setEdit({ profile_id: profiles?.find((p) => p.name !== 'Administrador')?.id });
            }}
            style={{ gap: 6, fontWeight: 600 }}
          >
            <UserPlus size={16} /> Crear usuario
          </button>
        )}
      </div>

      {seatsFull && user?.role === 'admin' && (
        <div className="alert info" style={{ marginBottom: 16 }}>
          Tu plan permite {maxUsers} usuarios y ya están ocupados. Para crear más, <Link to="/plan"><b>cambia de plan</b></Link> o desactiva a alguien que ya no use el sistema.
        </div>
      )}

      {/* Tabla de Usuarios */}
      <div className="card">
        {!data ? (
          <Loading />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Perfil de acceso</th>
                  <th>Estado</th>
                  <th>Último acceso</th>
                  <th>2FA</th>
                  <th className="right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => {
                  const isCurrent = u.id === user?.id;
                  const initials = u.name?.trim()?.[0]?.toUpperCase() || '?';
                  return (
                    <tr key={u.id}>
                      <td>
                        <div className="team-person">
                          <span className="team-avatar" aria-hidden="true">{initials}</span>
                          <div className="stack" style={{ gap: 2 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <strong style={{ fontSize: 13, color: 'var(--slate-900)' }}>{u.name}</strong>
                              {isCurrent && (
                                <span className="badge blue" style={{ fontSize: 10, padding: '1px 6px' }}>tú</span>
                              )}
                            </div>
                            <small className="muted" style={{ fontSize: 12 }}>{u.email}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="badge" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--slate-800)', fontWeight: 600 }}>
                          {u.profile_name || 'Sin perfil'}
                        </span>
                      </td>
                      <td>
                        {u.active ? (
                          <span className="badge green" style={{ gap: 5 }}>
                            <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#16A34A', display: 'inline-block' }} />
                            Activo
                          </span>
                        ) : u.invitation_expires_at ? (
                          <span className="badge blue" style={{ gap: 5 }}>
                            <MailCheck size={12} /> Invitación pendiente ({new Date(u.invitation_expires_at).toLocaleDateString('es-DO')})
                          </span>
                        ) : (
                          <span className="badge gray">Inactivo</span>
                        )}
                      </td>
                      <td className="small" style={{ color: 'var(--slate-700)' }}>
                        {u.last_access ? new Date(u.last_access).toLocaleDateString('es-DO') : <span className="muted">Sin registro</span>}
                      </td>
                      <td>
                        {u.mfa_enabled ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--green)', fontSize: 12, fontWeight: 600 }}>
                            <ShieldCheck size={14} /> Activado
                          </span>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--slate-600)', fontSize: 12 }}>
                            <Shield size={14} /> Desactivado
                          </span>
                        )}
                      </td>
                      <td className="right nowrap">
                        <div className="team-row-actions" style={{ justifyContent: 'flex-end', gap: 4 }}>
                          {user?.role === 'admin' && (
                            <>
                              <button
                                className="btn ghost icon sm"
                                aria-label={`Cambiar perfil de ${u.name}`}
                                title="Editar perfil"
                                onClick={() => setEdit(u)}
                              >
                                <Pencil size={14} />
                              </button>
                              {!u.active && u.has_invitation && !u.accepted_invitation && (
                                <button
                                  className="btn ghost icon sm"
                                  aria-label={`Reenviar invitación a ${u.name}`}
                                  title="Reenviar invitación"
                                  onClick={() => action(`/users/${u.id}/resend-invitation`, 'Invitación reenviada correctamente')}
                                >
                                  <RefreshCw size={14} />
                                </button>
                              )}
                              {u.active && (
                                <button
                                  className="btn ghost icon sm"
                                  aria-label={`Restablecer contraseña de ${u.name}`}
                                  title="Restablecer contraseña"
                                  onClick={() => action(`/users/${u.id}/reset-password`, 'Enlace de restablecimiento generado')}
                                >
                                  <KeyRound size={14} />
                                </button>
                              )}
                              {(u.active || !u.has_invitation || u.accepted_invitation) && !isCurrent && (
                                <button
                                  className="btn ghost sm"
                                  onClick={() => toggleActive(u)}
                                  style={{ fontSize: 12 }}
                                >
                                  {u.active ? 'Desactivar' : 'Reactivar'}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && (
                  <tr>
                    <td colSpan={6} className="muted" style={{ textAlign: 'center', padding: '32px 16px' }}>
                      No se encontraron usuarios que coincidan con la búsqueda o filtro seleccionado.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Actividad del Equipo */}
      {isAdmin && (
        <section className="card card-pad stack team-activity-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 15, color: 'var(--slate-900)' }}>Bitácora de Actividad del Equipo</h3>
              <p className="muted small" style={{ margin: '2px 0 0' }}>Registro de eventos de seguridad y administración de usuarios.</p>
            </div>
          </div>

          {!activity ? (
            <Loading />
          ) : activity.length ? (
            <div className="team-activity-timeline">
              {activity.map((event) => (
                <div key={event.id} className="team-activity-item">
                  <div className="team-activity-dot" />
                  <div className="team-activity-body">
                    <div>
                      <strong>{event.actor_name || 'Administrador'}</strong>{' '}
                      <span className="team-activity-action">{event.action.replaceAll('_', ' ')}</span>
                      {event.detail?.email || event.detail?.user_id ? (
                        <span className="muted small"> · {event.detail.email || `usuario #${event.detail.user_id}`}</span>
                      ) : null}
                    </div>
                    <time className="muted small">{new Date(event.created_at).toLocaleString('es-DO')}</time>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted small" style={{ margin: 0 }}>Todavía no hay eventos de actividad registrados.</p>
          )}
        </section>
      )}

      {/* Modal de Crear / Editar Usuario */}
      {edit && (
        <Modal
          title={edit.id ? `Editar usuario: ${edit.name}` : 'Crear nuevo usuario'}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button className="btn" onClick={() => setEdit(null)}>Cancelar</button>
              <button className="btn primary" onClick={save} style={{ fontWeight: 650 }}>
                {edit.id ? 'Guardar cambios' : manualPassword ? 'Crear usuario' : 'Enviar invitación'}
              </button>
            </>
          }
        >
          <div className="stack" style={{ gap: 16 }}>
            {!edit.id && (
              <div className="grid g2" style={{ gap: 12 }}>
                <Field label="Nombre completo *">
                  <input
                    className="input"
                    autoFocus
                    required
                    placeholder="Ej. Juan Pérez"
                    value={edit.name || ''}
                    onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                  />
                </Field>
                <Field label="Correo electrónico *">
                  <input
                    className="input"
                    type="email"
                    required
                    placeholder="juan@empresa.com.do"
                    value={edit.email || ''}
                    onChange={(e) => setEdit({ ...edit, email: e.target.value })}
                  />
                </Field>
              </div>
            )}

            <Field label="Perfil de acceso y permisos *">
              <select
                className="input"
                aria-label="Perfil del usuario"
                value={edit.profile_id || ''}
                onChange={(e) => setEdit({ ...edit, profile_id: Number(e.target.value) })}
                required
              >
                <option value="">Selecciona un perfil</option>
                {(profiles || []).map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </Field>

            {!edit.id && (
              <div className="stack" style={{ gap: 10, background: 'var(--surface-2)', padding: '12px 14px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--line)' }}>
                <label className="check" style={{ fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={manualPassword}
                    onChange={(e) => setManualPassword(e.target.checked)}
                  />
                  Definir contraseña temporal manualmente
                </label>
                {manualPassword ? (
                  <Field label="Contraseña temporal" hint="Mínimo 8 caracteres; distinta del correo y del nombre.">
                    <input
                      className="input"
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      required
                      value={edit.password || ''}
                      onChange={(e) => setEdit({ ...edit, password: e.target.value })}
                    />
                  </Field>
                ) : (
                  <div className="muted small">
                    Se generará un enlace seguro para que el usuario configure su propia contraseña al ingresar.
                  </div>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Modal de Invitación Generada */}
      {inviteUrl && (
        <Modal
          title="Invitación creada con éxito"
          onClose={() => setInviteUrl('')}
          footer={
            <>
              <button className="btn" onClick={() => setInviteUrl('')}>Cerrar</button>
              <button className="btn primary" onClick={copyInvite} style={{ fontWeight: 650 }}>
                Copiar enlace
              </button>
            </>
          }
        >
          <div className="stack" style={{ gap: 14 }}>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--slate-700)' }}>
              Comparte este enlace privado con la persona invitada para que active su cuenta. El enlace tiene una validez de <strong>7 días</strong>.
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input mono"
                aria-label="Enlace de invitación"
                readOnly
                value={inviteUrl}
                style={{ fontSize: 12, background: 'var(--surface-2)' }}
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
