import { lazy, ReactNode, Suspense } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { ROUTES } from './lib/docs';
import Layout from './components/Layout';
import { Loading } from './components/ui';
import { Login, Register, ForgotPassword, ResetPassword, VerifyEmail, AcceptInvitation } from './pages/Auth';
import { DocList, DocView } from './pages/Docs';
import { PaymentsList, PaymentView } from './pages/Payments';
import { ContactDetail, ContactsList } from './pages/Contacts';
import { BankDetail, BanksList } from './pages/Banks';
import { RecurringForm, RecurringList } from './pages/Recurring';
import { AdvancesList } from './pages/Advances';
import NoAccess from './pages/NoAccess';
import { canUser, firstAccessiblePath, isDashboardAccessible, moduleForPath } from './lib/permissions';
import { MfaSetup, PlatformAudit, PlatformInbox, SupportTicketDetail, SupportTicketNew, SupportTickets } from './pages/Platform';
import { PlatformOverview, PlatformCompanies, PlatformCompanyDetail, PlatformPayments, PlatformPlans, PlatformBackups, PlatformBilling, PlatformHealth } from './pages/PlatformPanel';
import { LegalAcceptanceModal, LegalPage } from './pages/Legal';
import { TourCenter, TourProvider } from './tours/TourProvider';
import './tours/tour.css';

const DocForm = lazy(() => import('./pages/DocForm'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const SimpleDashboard = lazy(() => import('./pages/SimpleDashboard'));
const Settings = lazy(() => import('./pages/Settings'));
const ReportsIndex = lazy(() => import('./pages/Reports').then((m) => ({ default: m.ReportsIndex })));
const ReportView = lazy(() => import('./pages/Reports').then((m) => ({ default: m.ReportView })));
const OpeningBalances = lazy(() => import('./pages/OpeningBalances'));
const HospitalityHome = lazy(() => import('./pages/Hospitality').then((m) => ({ default: m.HospitalityHome })));
const HospitalityFloor = lazy(() => import('./pages/Hospitality').then((m) => ({ default: m.HospitalityFloor })));
const HospitalityOrder = lazy(() => import('./pages/Hospitality').then((m) => ({ default: m.HospitalityOrder })));
const HospitalityKitchen = lazy(() => import('./pages/Hospitality').then((m) => ({ default: m.HospitalityKitchen })));
const HospitalitySetup = lazy(() => import('./pages/Hospitality').then((m) => ({ default: m.HospitalitySetup })));
const ApuCatalog = lazy(() => import('./pages/Apu').then((m) => ({ default: m.ApuCatalog })));
const ApuDetail = lazy(() => import('./pages/Apu').then((m) => ({ default: m.ApuDetail })));
const Projects = lazy(() => import('./pages/Projects').then((m) => ({ default: m.Projects })));
const ProjectDetail = lazy(() => import('./pages/Projects').then((m) => ({ default: m.ProjectDetail })));
const ClosingPeriods = lazy(() => import('./pages/Accounting').then((m) => ({ default: m.ClosingPeriods })));
const ChartOfAccounts = lazy(() => import('./pages/Accounting').then((m) => ({ default: m.ChartOfAccounts })));
const AccountLedger = lazy(() => import('./pages/Accounting').then((m) => ({ default: m.AccountLedger })));
const EntryView = lazy(() => import('./pages/Accounting').then((m) => ({ default: m.EntryView })));
const JournalBook = lazy(() => import('./pages/Accounting').then((m) => ({ default: m.JournalBook })));
const JournalEntries = lazy(() => import('./pages/Accounting').then((m) => ({ default: m.JournalEntries })));
const FixedAssets = lazy(() => import('./pages/Accounting').then((m) => ({ default: m.FixedAssets })));
const Pos = lazy(() => import('./pages/Pos'));
const PosShifts = lazy(() => import('./pages/Pos').then((m) => ({ default: m.PosShifts })));
const ItemsList = lazy(() => import('./pages/Items').then((m) => ({ default: m.ItemsList })));
const Adjustments = lazy(() => import('./pages/Items').then((m) => ({ default: m.Adjustments })));
const SimpleCrud = lazy(() => import('./pages/Items').then((m) => ({ default: m.SimpleCrud })));
const PriceListEditor = lazy(() => import('./pages/Inventory').then((m) => ({ default: m.PriceListEditor })));
const PriceLists = lazy(() => import('./pages/Inventory').then((m) => ({ default: m.PriceLists })));
const Attributes = lazy(() => import('./pages/Inventory').then((m) => ({ default: m.Attributes })));
const Warehouses = lazy(() => import('./pages/Inventory').then((m) => ({ default: m.Warehouses })));
const WarehouseTransfersList = lazy(() => import('./pages/WarehouseTransfers').then((m) => ({ default: m.WarehouseTransfersList })));
const WarehouseTransferNew = lazy(() => import('./pages/WarehouseTransfers').then((m) => ({ default: m.WarehouseTransferNew })));
const WarehouseTransferView = lazy(() => import('./pages/WarehouseTransfers').then((m) => ({ default: m.WarehouseTransferView })));
const CommissionsReport = lazy(() => import('./pages/reports/CommissionsReport').then((m) => ({ default: m.CommissionsReport })));
const EcfWizard = lazy(() => import('./pages/EcfWizard'));
const PlanPage = lazy(() => import('./pages/Plan'));
const PublicDocPortal = lazy(() => import('./pages/PublicDocPortal').then((m) => ({ default: m.PublicDocPortal })));
const PublicServiceTracking = lazy(() => import('./pages/PublicServiceTracking'));
const Loyalty = lazy(() => import('./pages/Loyalty'));
const Payroll = lazy(() => import('./pages/Payroll'));
const ServiceOrders = lazy(() => import('./pages/ServiceOrders'));
const Promotions = lazy(() => import('./pages/Promotions'));
const Profile = lazy(() => import('./pages/Profile'));
const ImportCenter = lazy(() => import('./pages/ImportCenter'));
const Onboarding = lazy(() => import('./pages/Onboarding'));
const Landing = lazy(() => import('./pages/Landing'));
const ModeSelect = lazy(() => import('./pages/ModeSelect'));
const Reviews = lazy(() => import('./pages/Reviews'));
const PlatformReviews = lazy(() => import('./pages/Reviews').then((module) => ({ default: module.PlatformReviews })));
const PlatformIntelligence = lazy(() => import('./pages/PlatformIntelligence'));
const CompanyHealth = lazy(() => import('./pages/CompanyHealth'));

function DashboardEntry() {
  const { company, user, platformView } = useAuth();
  if (user?.platform_admin && user.mfa_verified && platformView === 'platform') return <Navigate to="/plataforma" replace />;
  return company?.ui_mode === 'simple' ? <SimpleDashboard /> : <Dashboard />;
}

function Private({ children }: { children: ReactNode }) {
  const { user, company, ready, platformView } = useAuth();
  const loc = useLocation();
  if (!ready) return <Loading />;
  if (!user) return <Navigate to="/login" state={{ from: loc }} replace />;
  if (user.platform_admin && !user.mfa_enabled && loc.pathname !== '/seguridad/2fa') return <Navigate to="/seguridad/2fa" replace />;
  const modeRoute = loc.pathname === '/elegir-modo';
  const pendingMode = user.role === 'admin' && company?.ui_mode_pending === 1;
  if (pendingMode && !modeRoute && loc.pathname !== '/seguridad/2fa') return <Navigate to="/elegir-modo" replace />;
  if (modeRoute && !pendingMode) return <Navigate to="/" replace />;
  if (loc.pathname === '/' && user.platform_admin && user.mfa_verified && platformView === 'platform') return <Navigate to="/plataforma" replace />;
  // El cajero solo usa el punto de venta
  const onlyPos = user.permissions?.pos === 'write' && Object.entries(user.permissions || {}).every(([key, level]) => key === 'pos' || key === 'hospitality' || level === 'none');
  if (onlyPos && loc.pathname !== '/pos' && !(loc.pathname.startsWith('/hosteleria') && user.permissions?.hospitality === 'write')) return <Navigate to="/pos" replace />;
  if (loc.pathname === '/' && !isDashboardAccessible(user)) return <Navigate to={firstAccessiblePath(user)} replace />;
  const standalone = loc.pathname === '/pos' || loc.pathname === '/habilitacion-facturacion-electronica';
  const module = moduleForPath(loc.pathname);
  if (standalone && (module === 'dashboard' ? !isDashboardAccessible(user) : module && !canUser(user, module))) return <NoAccess />;
  return <>{children}</>;
}

export default function App() {
  const { user } = useAuth();
  return (
    <Suspense fallback={<Loading />}>
    <TourProvider>
      <Routes>
      <Route path="/login" element={user ? <Navigate to="/" /> : <Login />} />
      <Route path="/registro" element={user ? <Navigate to="/" /> : <Register />} />
      <Route path="/olvidaste-contrasena" element={<ForgotPassword />} />
      <Route path="/restablecer" element={<ResetPassword />} />
      <Route path="/aceptar-invitacion" element={<AcceptInvitation />} />
      <Route path="/verificar-correo" element={<VerifyEmail />} />
      {!user && <Route path="/" element={<Landing />} />}
      <Route path="/precios" element={<Landing />} />
      {['terminos', 'privacidad', 'cookies', 'tratamiento-datos', 'uso-aceptable', 'pagos-reembolsos', 'sla'].map((slug) => <Route key={slug} path={`/${slug}`} element={<LegalPage />} />)}
      <Route path="/f/:token" element={<PublicDocPortal />} />
      <Route path="/publico/factura/:token" element={<PublicDocPortal />} />
      <Route path="/seguimiento/:token" element={<PublicServiceTracking />} />
      <Route path="/seguridad/2fa" element={<Private><MfaSetup /></Private>} />
      <Route path="/elegir-modo" element={<Private><ModeSelect /><LegalAcceptanceModal /></Private>} />
      <Route path="/pos" element={<Private><Pos /><LegalAcceptanceModal /></Private>} />
      <Route path="/habilitacion-facturacion-electronica" element={<Private><EcfWizard /><LegalAcceptanceModal /></Private>} />
      {user && <Route element={<Private><Layout /></Private>}>
        <Route path="ayuda" element={<SupportTickets />} />
        <Route path="ayuda/nuevo" element={<SupportTicketNew />} />
        <Route path="ayuda/:id" element={<SupportTicketDetail />} />
        <Route path="plataforma/soporte" element={user?.platform_admin && user.mfa_verified ? <PlatformInbox /> : <NoAccess />} />
        <Route path="plataforma/bitacora" element={user?.platform_admin && user.mfa_verified ? <PlatformAudit /> : <NoAccess />} />
        <Route path="plataforma/salud" element={user?.platform_admin && user.mfa_verified ? <PlatformHealth /> : <NoAccess />} />
        <Route path="plataforma" element={user?.platform_admin && user.mfa_verified ? <PlatformOverview /> : <NoAccess />} />
        <Route path="plataforma/inteligencia" element={user?.platform_admin && user.mfa_verified ? <PlatformIntelligence /> : <NoAccess />} />
        <Route path="plataforma/inteligencia/empresas/:id" element={user?.platform_admin && user.mfa_verified ? <CompanyHealth /> : <NoAccess />} />
        <Route path="plataforma/clientes" element={user?.platform_admin && user.mfa_verified ? <PlatformCompanies /> : <NoAccess />} />
        <Route path="plataforma/clientes/:id" element={user?.platform_admin && user.mfa_verified ? <PlatformCompanyDetail /> : <NoAccess />} />
        <Route path="plataforma/pagos" element={user?.platform_admin && user.mfa_verified ? <PlatformPayments /> : <NoAccess />} />
        <Route path="plataforma/planes" element={user?.platform_admin && user.mfa_verified ? <PlatformPlans /> : <NoAccess />} />
        <Route path="plataforma/cobros" element={user?.platform_admin && user.mfa_verified ? <PlatformBilling /> : <NoAccess />} />
        <Route path="plataforma/respaldos" element={user?.platform_admin && user.mfa_verified ? <PlatformBackups /> : <NoAccess />} />
        <Route path="plataforma/resenas" element={user?.platform_admin && user.mfa_verified ? <PlatformReviews /> : <NoAccess />} />
        <Route index element={<DashboardEntry />} />
        <Route path="plan" element={<PlanPage />} />
        <Route path="perfil" element={<Profile />} />
        <Route path="resena" element={<Reviews />} />
        <Route path="guias" element={<TourCenter />} />
        <Route path="configuracion/importar" element={<ImportCenter />} />
        <Route path="primeros-pasos" element={<Onboarding />} />
        {ROUTES.map(({ path, type }) => [
          <Route key={`${type}-l`} path={path} element={<DocList key={type} type={type} />} />,
          <Route key={`${type}-n`} path={`${path}/nueva`} element={<DocForm key={`${type}-new`} type={type} />} />,
          <Route key={`${type}-v`} path={`${path}/:id`} element={<DocView key={type} type={type} />} />,
          <Route key={`${type}-e`} path={`${path}/:id/editar`} element={<DocForm key={`${type}-edit`} type={type} />} />,
        ])}
        <Route path="ingresos/recurrentes" element={<RecurringList key="ri" kind="invoice" />} />
        <Route path="ingresos/recurrentes/nueva" element={<RecurringForm key="rin" kind="invoice" />} />
        <Route path="ingresos/recurrentes/:id" element={<RecurringForm key="rie" kind="invoice" />} />
        <Route path="gastos/pagos-recurrentes" element={<RecurringList key="rp" kind="payment_out" />} />
        <Route path="gastos/pagos-recurrentes/nueva" element={<RecurringForm key="rpn" kind="payment_out" />} />
        <Route path="gastos/pagos-recurrentes/:id" element={<RecurringForm key="rpe" kind="payment_out" />} />
        <Route path="inventario/almacenes" element={<Warehouses />} />
        <Route path="inventario/listas-precios" element={<PriceLists />} />
        <Route path="inventario/listas-precios/:id" element={<PriceListEditor />} />
        <Route path="inventario/atributos" element={<Attributes />} />
        <Route path="ingresos" element={<Navigate to="/ingresos/facturas" replace />} />
        <Route path="gastos" element={<Navigate to="/gastos/facturas" replace />} />
        <Route path="ingresos/pagos" element={<PaymentsList key="in" direction="in" />} />
        <Route path="ingresos/pagos/nuevo" element={<Navigate to="/ingresos/pagos?nuevo=1" replace />} />
        <Route path="ingresos/pagos/:id" element={<PaymentView key="in" direction="in" />} />
        <Route path="gastos/pagos" element={<PaymentsList key="out" direction="out" />} />
        <Route path="gastos/pagos/nuevo" element={<Navigate to="/gastos/pagos?nuevo=1" replace />} />
        <Route path="gastos/pagos/:id" element={<PaymentView key="out" direction="out" />} />
        <Route path="punto-de-venta" element={<PosShifts />} />
        <Route path="ingresos/anticipos" element={<AdvancesList key="ai" direction="in" />} />
        <Route path="gastos/anticipos" element={<AdvancesList key="ao" direction="out" />} />
        <Route path="contactos" element={<ContactsList />} />
        <Route path="contactos/:id" element={<ContactDetail />} />
        <Route path="nomina/*" element={<Payroll />} />
        <Route path="nomina" element={<Payroll />} />
        <Route path="fidelizacion" element={<Loyalty />} />
        <Route path="servicios" element={<ServiceOrders />} />
        <Route path="inventario" element={<Navigate to="/inventario/items" replace />} />
        <Route path="inventario/items" element={<ItemsList />} />
        <Route path="inventario/promociones" element={<Promotions />} />
        <Route path="promociones" element={<Navigate to="/inventario/promociones" replace />} />
        <Route path="inventario/traslados" element={<WarehouseTransfersList />} />
        <Route path="inventario/traslados/nuevo" element={<WarehouseTransferNew />} />
        <Route path="inventario/traslados/:id" element={<WarehouseTransferView />} />
        <Route path="inventario/ajustes" element={<Adjustments />} />
        <Route path="inventario/categorias" element={<SimpleCrud path="/item-categories" title="Categorías de ítems" sub="Agrupa tus productos y servicios"
          fields={[{ key: 'name', label: 'Nombre' }, { key: 'description', label: 'Descripción' }]} />} />
        <Route path="bancos" element={<BanksList />} />
        <Route path="bancos/:id" element={<BankDetail />} />
        <Route path="contabilidad" element={<Navigate to="/contabilidad/catalogo" replace />} />
        <Route path="hosteleria" element={<HospitalityHome />} />
        <Route path="hosteleria/restaurante" element={<HospitalityFloor kind="restaurant" />} />
        <Route path="hosteleria/bar" element={<HospitalityFloor kind="bar" />} />
        <Route path="hosteleria/cuenta/:id" element={<HospitalityOrder />} />
        <Route path="hosteleria/cocina" element={<HospitalityKitchen />} />
        <Route path="hosteleria/configuracion" element={<HospitalitySetup />} />
        <Route path="apu" element={<ApuCatalog />} />
        <Route path="apu/:id" element={<ApuDetail />} />
        <Route path="proyectos" element={<Projects />} />
        <Route path="proyectos/:id" element={<ProjectDetail />} />
        <Route path="contabilidad/saldos-iniciales" element={<OpeningBalances />} />
        <Route path="contabilidad/saldos-iniciales/:id" element={<OpeningBalances />} />
        <Route path="contabilidad/catalogo" element={<ChartOfAccounts />} />
        <Route path="contabilidad/periodos" element={<ClosingPeriods />} />
        <Route path="contabilidad/cuentas/:id" element={<AccountLedger />} />
        <Route path="contabilidad/entradas" element={<JournalEntries />} />
        <Route path="contabilidad/entradas/:id" element={<EntryView />} />
        <Route path="contabilidad/libro-diario" element={<JournalBook />} />
        <Route path="contabilidad/activos-fijos" element={<FixedAssets />} />
        <Route path="reportes" element={<ReportsIndex />} />
        <Route path="reportes/comisiones" element={<CommissionsReport />} />
        <Route path="reportes/:key" element={<ReportView />} />
        <Route path="configuracion" element={<Settings />} />
        <Route path="*" element={
          <div className="empty" style={{ maxWidth: 460, margin: '60px auto', textAlign: 'center' }}>
            <div style={{ fontSize: 44, marginBottom: 12 }}>🔍</div>
            <h2>Página no encontrada</h2>
            <p className="muted" style={{ margin: '8px 0 20px', lineHeight: 1.5 }}>
              La ruta a la que intentas acceder no existe, fue movida o no tienes permisos suficientes.
            </p>
            <Link to="/" className="btn primary">
              Volver al tablero principal
            </Link>
          </div>
        } />
      </Route>}
      </Routes>
    </TourProvider>
    </Suspense>
  );
}
