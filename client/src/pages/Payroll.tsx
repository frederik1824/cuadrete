import { useState, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Users,
  Calendar,
  Calculator,
  Plus,
  Search,
  CheckCircle2,
  FileText,
  Download,
  Printer,
  AlertCircle,
  Clock,
  TrendingUp,
  ShieldCheck,
  Building,
  CreditCard,
  DollarSign,
  Briefcase,
  ChevronRight,
  Eye,
  Trash2,
  Edit,
  RotateCcw,
  Gift,
  Palmtree,
  Landmark,
  FolderOpen,
} from 'lucide-react';
import { useFetch, useToast, Modal, Loading, Empty } from '../components/ui';
import { api } from '../lib/api';
import { money, fdate, formatRnc, today } from '../lib/format';
import { useAuth } from '../lib/auth';
import PayrollChristmas from './payroll/PayrollChristmas';
import PayrollVacations from './payroll/PayrollVacations';
import PayrollReports from './payroll/PayrollReports';
import PayrollDossier from './payroll/PayrollDossier';

type TabType = 'collaborators' | 'periods' | 'christmas' | 'vacations' | 'reports' | 'dossier' | 'settlements';

const DOMINICAN_BANKS = [
  'Banco Popular Dominicano',
  'Banco de Reservas (Banreservas)',
  'Banco BHD',
  'Banco Santa Cruz',
  'Scotiabank República Dominicana',
  'Banco BDI',
  'Banco Caribe',
  'Banco Promerica',
  'Banco Vimenca',
  'Banco Lopez de Haro',
  'Otro',
];

const DEPARTMENTS = [
  'Administración',
  'Ventas & Comercial',
  'Tecnología & Sistemas',
  'Operaciones & Logística',
  'Finanzas & Contabilidad',
  'Servicio al Cliente',
  'Recursos Humanos',
  'General',
];

export default function Payroll() {
  const { user, company } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  // Determinar pestaña según la URL o estado interno
  const currentTab: TabType = useMemo(() => {
    if (location.pathname.includes('/prestaciones')) return 'settlements';
    if (location.pathname.includes('/periodos')) return 'periods';
    if (location.pathname.includes('/navidad')) return 'christmas';
    if (location.pathname.includes('/vacaciones')) return 'vacations';
    if (location.pathname.includes('/reportes')) return 'reports';
    if (location.pathname.includes('/expediente')) return 'dossier';
    return 'collaborators';
  }, [location.pathname]);

  const setTab = (tab: TabType) => {
    if (tab === 'collaborators') navigate('/nomina');
    else if (tab === 'periods') navigate('/nomina/periodos');
    else if (tab === 'christmas') navigate('/nomina/navidad');
    else if (tab === 'vacations') navigate('/nomina/vacaciones');
    else if (tab === 'reports') navigate('/nomina/reportes');
    else if (tab === 'dossier') navigate('/nomina/expediente');
    else if (tab === 'settlements') navigate('/nomina/prestaciones');
  };

  // Datos del dashboard de nómina
  const { data: dashboard, reload: reloadDashboard } = useFetch<any>('/payroll/dashboard');
  const { data: employees, loading: loadingEmployees, reload: reloadEmployees } = useFetch<any[]>('/payroll/employees');
  const { data: periods, loading: loadingPeriods, reload: reloadPeriods } = useFetch<any[]>('/payroll/periods');
  const { data: settlements, reload: reloadSettlements } = useFetch<any[]>('/payroll/settlements');

  // Estado para filtros de empleados
  const [empSearch, setEmpSearch] = useState('');
  const [empStatusFilter, setEmpStatusFilter] = useState('all');
  const [empDeptFilter, setEmpDeptFilter] = useState('all');

  // Modales
  const [showEmployeeModal, setShowEmployeeModal] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<any | null>(null);
  const [showNoveltyModal, setShowNoveltyModal] = useState(false);
  const [noveltyEmployee, setNoveltyEmployee] = useState<any | null>(null);
  const [showPeriodModal, setShowPeriodModal] = useState(false);
  const [selectedPeriod, setSelectedPeriod] = useState<any | null>(null);
  const [showSlipModal, setShowSlipModal] = useState(false);
  const [selectedSlipItem, setSelectedSlipItem] = useState<any | null>(null);
  const [showTssModal, setShowTssModal] = useState(false);
  const [tssReportData, setTssReportData] = useState<any | null>(null);
  const [selectedBank, setSelectedBank] = useState('popular');

  // Formulario Empleado
  const [empForm, setEmpForm] = useState({
    first_name: '',
    last_name: '',
    identification_type: 'Cédula',
    identification: '',
    nss: '',
    email: '',
    phone: '',
    address: '',
    department: 'General',
    job_title: '',
    hire_date: today(),
    salary_monthly: '',
    payment_frequency: 'quincenal',
    payment_method: 'transferencia',
    bank_name: 'Banco Popular Dominicano',
    bank_account_number: '',
    status: 'activo',
    tss_exempt: false,
    isr_exempt: false,
    notes: '',
  });

  // Formulario Novedad
  const [noveltyForm, setNoveltyForm] = useState({
    employee_id: '',
    type: 'overtime_35',
    hours: '',
    amount: '',
    description: '',
  });

  // Formulario Período
  const [periodForm, setPeriodForm] = useState({
    name: '',
    frequency: 'quincenal',
    start_date: today(),
    end_date: today(),
    payment_date: today(),
  });

  // Formulario Calculadora Prestaciones
  const [calcForm, setCalcForm] = useState({
    employee_id: '',
    hire_date: today(),
    termination_date: today(),
    monthly_salary: '',
    termination_type: 'dismissal_without_cause',
    worked_months_this_year: String(new Date().getMonth() + 1),
    taken_vacations: false,
    given_notice: false,
  });
  const [calcResult, setCalcResult] = useState<any | null>(null);
  const [calcLoading, setCalcLoading] = useState(false);

  // Filtrado de empleados
  const filteredEmployees = useMemo(() => {
    if (!employees) return [];
    return employees.filter((e) => {
      const matchSearch =
        !empSearch ||
        `${e.first_name} ${e.last_name}`.toLowerCase().includes(empSearch.toLowerCase()) ||
        e.identification?.includes(empSearch) ||
        e.job_title?.toLowerCase().includes(empSearch.toLowerCase()) ||
        e.department?.toLowerCase().includes(empSearch.toLowerCase());
      const matchStatus = empStatusFilter === 'all' || e.status === empStatusFilter;
      const matchDept = empDeptFilter === 'all' || e.department === empDeptFilter;
      return matchSearch && matchStatus && matchDept;
    });
  }, [employees, empSearch, empStatusFilter, empDeptFilter]);

  // Manejo de guardar empleado
  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...empForm,
        salary_monthly: Number(empForm.salary_monthly) || 0,
      };
      if (editingEmployee) {
        await api.put(`/payroll/employees/${editingEmployee.id}`, payload);
        toast('Colaborador actualizado exitosamente');
      } else {
        await api.post('/payroll/employees', payload);
        toast('Colaborador registrado exitosamente');
      }
      setShowEmployeeModal(false);
      setEditingEmployee(null);
      reloadEmployees();
      reloadDashboard();
    } catch (err: any) {
      toast(err.message || 'Error al guardar colaborador', 'error');
    }
  };

  // Abrir modal de edición
  const openEditEmployee = (emp: any) => {
    setEditingEmployee(emp);
    setEmpForm({
      first_name: emp.first_name || '',
      last_name: emp.last_name || '',
      identification_type: emp.identification_type || 'Cédula',
      identification: emp.identification || '',
      nss: emp.nss || '',
      email: emp.email || '',
      phone: emp.phone || '',
      address: emp.address || '',
      department: emp.department || 'General',
      job_title: emp.job_title || '',
      hire_date: emp.hire_date || today(),
      salary_monthly: String(emp.salary_monthly || ''),
      payment_frequency: emp.payment_frequency || 'quincenal',
      payment_method: emp.payment_method || 'transferencia',
      bank_name: emp.bank_name || 'Banco Popular Dominicano',
      bank_account_number: emp.bank_account_number || '',
      status: emp.status || 'activo',
      tss_exempt: Boolean(emp.tss_exempt),
      isr_exempt: Boolean(emp.isr_exempt),
      notes: emp.notes || '',
    });
    setShowEmployeeModal(true);
  };

  // Abrir modal de nuevo empleado
  const openNewEmployee = () => {
    setEditingEmployee(null);
    setEmpForm({
      first_name: '',
      last_name: '',
      identification_type: 'Cédula',
      identification: '',
      nss: '',
      email: '',
      phone: '',
      address: '',
      department: 'General',
      job_title: '',
      hire_date: today(),
      salary_monthly: '',
      payment_frequency: 'quincenal',
      payment_method: 'transferencia',
      bank_name: 'Banco Popular Dominicano',
      bank_account_number: '',
      status: 'activo',
      tss_exempt: false,
      isr_exempt: false,
      notes: '',
    });
    setShowEmployeeModal(true);
  };

  // Manejo de guardar novedad
  const handleSaveNovelty = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/payroll/novelties', {
        ...noveltyForm,
        employee_id: noveltyEmployee?.id || noveltyForm.employee_id,
        hours: Number(noveltyForm.hours) || 0,
        amount: Number(noveltyForm.amount) || 0,
      });
      toast('Novedad registrada para la próxima nómina');
      setShowNoveltyModal(false);
      setNoveltyForm({ employee_id: '', type: 'overtime_35', hours: '', amount: '', description: '' });
      setNoveltyEmployee(null);
    } catch (err: any) {
      toast(err.message || 'Error al registrar novedad', 'error');
    }
  };

  // Manejo de guardar período
  const handleSavePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res: any = await api.post('/payroll/periods', periodForm);
      toast('Período de nómina creado en borrador');
      setShowPeriodModal(false);
      setPeriodForm({ name: '', frequency: 'quincenal', start_date: today(), end_date: today(), payment_date: today() });
      reloadPeriods();
      // Abrir inspector del período creado
      viewPeriod(res.id);
    } catch (err: any) {
      toast(err.message || 'Error al crear período', 'error');
    }
  };

  // Ver detalle de un período
  const viewPeriod = async (id: number) => {
    try {
      const period = await api.get<any>(`/payroll/periods/${id}`);
      setSelectedPeriod(period);
    } catch (err: any) {
      toast(err.message || 'Error al cargar período', 'error');
    }
  };

  // Generar / Recalcular nómina
  const handleGeneratePayroll = async (periodId: number) => {
    try {
      const updated = await api.post<any>(`/payroll/periods/${periodId}/generate`, {});
      setSelectedPeriod(updated);
      toast(updated.message || 'Nómina calculada exitosamente');
      reloadPeriods();
      reloadDashboard();
    } catch (err: any) {
      toast(err.message || 'Error al calcular nómina', 'error');
    }
  };

  // Aprobar nómina
  const handleApprovePayroll = async (periodId: number) => {
    if (!window.confirm('¿Deseas aprobar esta nómina? Se registrará automáticamente el asiento contable en el libro diario.')) return;
    try {
      const res: any = await api.post(`/payroll/periods/${periodId}/approve`, {});
      toast(res.message || 'Nómina aprobada y contabilizada');
      viewPeriod(periodId);
      reloadPeriods();
      reloadDashboard();
    } catch (err: any) {
      toast(err.message || 'Error al aprobar nómina', 'error');
    }
  };

  // Devolver a borrador
  const handleUnapprovePayroll = async (periodId: number) => {
    if (!window.confirm('¿Deseas devolver esta nómina a borrador? El asiento contable será retirado.')) return;
    try {
      const res: any = await api.post(`/payroll/periods/${periodId}/unapprove`, {});
      toast(res.message || 'Nómina devuelta a borrador');
      viewPeriod(periodId);
      reloadPeriods();
      reloadDashboard();
    } catch (err: any) {
      toast(err.message || 'Error al modificar nómina', 'error');
    }
  };

  // Descargar archivo de dispersión bancaria
  const downloadBankFile = (periodId: number, bank: string) => {
    window.open(`/api/payroll/periods/${periodId}/bank-file?bank=${bank}`, '_blank');
  };

  // Ver reporte TSS
  const handleOpenTssReport = async (periodId: number) => {
    try {
      const data = await api.get<any>(`/payroll/periods/${periodId}/tss-report`);
      setTssReportData(data);
      setShowTssModal(true);
    } catch (err: any) {
      toast(err.message || 'Error al cargar reporte TSS', 'error');
    }
  };

  // Simular prestaciones laborales
  const handleCalculateSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    setCalcLoading(true);
    try {
      const res = await api.post<any>('/payroll/settlements/calculate', {
        ...calcForm,
        monthly_salary: Number(calcForm.monthly_salary) || 0,
        worked_months_this_year: Number(calcForm.worked_months_this_year) || 0,
      });
      setCalcResult(res);
    } catch (err: any) {
      toast(err.message || 'Error al calcular prestaciones', 'error');
    } finally {
      setCalcLoading(false);
    }
  };

  // Guardar liquidación
  const handleSaveSettlement = async () => {
    if (!calcResult || !calcForm.employee_id) {
      toast('Selecciona un colaborador para registrar la liquidación formal', 'error');
      return;
    }
    try {
      await api.post('/payroll/settlements', {
        employee_id: calcForm.employee_id,
        hire_date: calcResult.hireDate,
        termination_date: calcResult.terminationDate,
        monthly_salary: calcResult.monthlySalary,
        reason: calcResult.terminationType,
        includes_preaviso: calcResult.noticeDays > 0 ? 1 : 0,
        days_preaviso: calcResult.noticeDays,
        amount_preaviso: calcResult.noticeAmount,
        includes_cesantia: calcResult.severanceDays > 0 ? 1 : 0,
        days_cesantia: calcResult.severanceDays,
        amount_cesantia: calcResult.severanceAmount,
        vacation_days_pending: calcResult.vacationDays,
        amount_vacations: calcResult.vacationAmount,
        amount_christmas_salary: calcResult.xmasSalaryAmount,
        total_settlement: calcResult.totalSettlement,
      });
      toast('Liquidación laboral registrada correctamente');
      reloadSettlements();
      reloadEmployees();
      reloadDashboard();
    } catch (err: any) {
      toast(err.message || 'Error al guardar liquidación', 'error');
    }
  };

  // Al seleccionar un empleado en la calculadora
  const onSelectEmployeeForCalc = (empId: string) => {
    setCalcForm((prev) => ({ ...prev, employee_id: empId }));
    const emp = employees?.find((e) => String(e.id) === empId);
    if (emp) {
      setCalcForm((prev) => ({
        ...prev,
        employee_id: empId,
        hire_date: emp.hire_date || today(),
        monthly_salary: String(emp.salary_monthly || ''),
      }));
    }
  };

  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      {/* Encabezado */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10, margin: 0, fontSize: 24, fontWeight: 700 }}>
            <Briefcase className="text-primary" size={26} />
            Nómina & Recursos Humanos
          </h1>
          <p style={{ color: 'var(--text-muted)', margin: '4px 0 0 0', fontSize: 14 }}>
            Gestión de colaboradores, cálculo de TSS, retención de ISR, dispersión bancaria y prestaciones laborales
          </p>
          <p role="note" style={{ color: 'var(--muted)', margin: '8px 0 0 0', fontSize: 12, maxWidth: 760 }}>
            Las tasas, topes y escalas de TSS e ISR y las tablas de prestaciones son referenciales y pueden cambiar cada año. Confirma los valores vigentes con tu contador, la TSS y la DGII antes de pagar, declarar o liquidar.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          {currentTab === 'collaborators' && (
            <button className="btn btn-primary" onClick={openNewEmployee} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Plus size={16} /> Nuevo Colaborador
            </button>
          )}
          {currentTab === 'periods' && (
            <button
              className="btn btn-primary"
              onClick={() => {
                setPeriodForm({
                  name: `Nómina ${today().slice(0, 7)}`,
                  frequency: 'quincenal',
                  start_date: today(),
                  end_date: today(),
                  payment_date: today(),
                });
                setShowPeriodModal(true);
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Plus size={16} /> Crear Período de Nómina
            </button>
          )}
        </div>
      </div>

      {/* Tarjetas KPI Minimalistas */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 20 }}>
        <div className="card" style={{ padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', fontSize: 12, marginBottom: 6 }}>
            <span>Colaboradores</span>
            <Users size={16} />
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--text)' }}>
            {dashboard?.activeEmployees || 0}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>En planilla activa</div>
        </div>

        <div className="card" style={{ padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', fontSize: 12, marginBottom: 6 }}>
            <span>Nómina Mensual</span>
            <DollarSign size={16} />
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--text)' }}>
            {money(dashboard?.monthlyGrossPayroll || 0)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>Salario base bruto</div>
        </div>

        <div className="card" style={{ padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', fontSize: 12, marginBottom: 6 }}>
            <span>Aporte Patronal</span>
            <ShieldCheck size={16} />
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--text)' }}>
            {money(dashboard?.estimatedMonthlyEmployerCost || 0)}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>TSS + SRL + INFOTEP (~16.29%)</div>
        </div>

        <div className="card" style={{ padding: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', fontSize: 12, marginBottom: 6 }}>
            <span>Períodos</span>
            <Calendar size={16} />
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--text)' }}>
            {dashboard?.periodsCount || 0}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
            {dashboard?.draftPeriods ? `${dashboard.draftPeriods} en borrador` : 'Todas aprobadas'}
          </div>
        </div>
      </div>

      {/* Pestañas de Navegación Minimalistas */}
      <nav
        style={{
          display: 'flex',
          gap: 2,
          borderBottom: '1px solid var(--border)',
          marginBottom: 20,
          overflowX: 'auto',
          paddingBottom: 0,
        }}
      >
        {[
          { id: 'collaborators', label: 'Colaboradores', icon: Users },
          { id: 'periods', label: 'Períodos de Nómina', icon: Calendar },
          { id: 'christmas', label: 'Salario 13 (Navidad)', icon: Gift },
          { id: 'vacations', label: 'Vacaciones & Licencias', icon: Palmtree },
          { id: 'reports', label: 'Informes', icon: Landmark },
          { id: 'dossier', label: 'Expediente & Cartas', icon: FolderOpen },
          { id: 'settlements', label: 'Prestaciones Ley 16-92', icon: Calculator },
        ].map(({ id, label, icon: Icon }) => {
          const active = currentTab === id;
          return (
            <button
              key={id}
              onClick={() => setTab(id as TabType)}
              style={{
                background: 'transparent',
                border: 'none',
                borderBottom: active ? '2px solid var(--text)' : '2px solid transparent',
                color: active ? 'var(--text)' : 'var(--text-muted)',
                fontWeight: active ? 600 : 500,
                padding: '9px 14px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 13,
                whiteSpace: 'nowrap',
                transition: 'all 0.15s ease',
              }}
            >
              <Icon size={15} style={{ opacity: active ? 1 : 0.6 }} />
              {label}
            </button>
          );
        })}
      </nav>

      {/* ========================================================= */}
      {/* PESTAÑA 1: COLABORADORES */}
      {/* ========================================================= */}
      {currentTab === 'collaborators' && (
        <div>
          {/* Barra de Filtros */}
          <div className="card" style={{ padding: 14, marginBottom: 16 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
              <div style={{ flex: '1 1 240px', position: 'relative' }}>
                <Search size={16} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  className="input"
                  placeholder="Buscar por nombre, cargo, cédula..."
                  value={empSearch}
                  onChange={(e) => setEmpSearch(e.target.value)}
                  style={{ paddingLeft: 34, width: '100%' }}
                />
              </div>

              <div style={{ width: 170 }}>
                <select className="input" value={empDeptFilter} onChange={(e) => setEmpDeptFilter(e.target.value)}>
                  <option value="all">Todos los Departamentos</option>
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>

              <div style={{ width: 140 }}>
                <select className="input" value={empStatusFilter} onChange={(e) => setEmpStatusFilter(e.target.value)}>
                  <option value="all">Todos los Estados</option>
                  <option value="activo">Activo</option>
                  <option value="inactivo">Inactivo</option>
                  <option value="liquidado">Liquidado</option>
                </select>
              </div>
            </div>
          </div>

          {/* Tabla de Empleados */}
          {loadingEmployees ? (
            <Loading text="Cargando directorio de colaboradores..." />
          ) : filteredEmployees.length === 0 ? (
            <Empty
              title="No hay colaboradores registrados"
              text="Agrega los miembros de tu equipo con su cédula, sueldo mensual y cuenta de banco para procesar la nómina."
              action={
                <button className="btn btn-primary" onClick={openNewEmployee}>
                  <Plus size={16} /> Registrar Colaborador
                </button>
              }
            />
          ) : (
            <div className="card" style={{ overflow: 'hidden' }}>
              <div style={{ overflowX: 'auto' }}>
                <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                      <th style={{ padding: 12 }}>Colaborador</th>
                      <th style={{ padding: 12 }}>Cargo & Depto</th>
                      <th style={{ padding: 12 }}>Cédula / NSS</th>
                      <th style={{ padding: 12 }}>Sueldo Mensual</th>
                      <th style={{ padding: 12 }}>Pago / Banco</th>
                      <th style={{ padding: 12 }}>Estado</th>
                      <th style={{ padding: 12, textAlign: 'right' }}>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEmployees.map((emp) => (
                      <tr key={emp.id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: 12 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div
                              style={{
                                width: 34,
                                height: 34,
                                borderRadius: '50%',
                                background: 'var(--primary-light, var(--blue-bg))',
                                color: 'var(--primary, var(--primary))',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontWeight: 600,
                                fontSize: 13,
                              }}
                            >
                              {emp.first_name?.[0]}{emp.last_name?.[0]}
                            </div>
                            <div>
                              <div style={{ fontWeight: 600, color: 'var(--text)' }}>
                                {emp.first_name} {emp.last_name}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                Ingreso: {fdate(emp.hire_date)}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td style={{ padding: 12 }}>
                          <div style={{ fontWeight: 500 }}>{emp.job_title}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{emp.department || 'General'}</div>
                        </td>

                        <td style={{ padding: 12 }}>
                          <div style={{ fontFamily: 'monospace', fontSize: 13 }}>{formatRnc(emp.identification)}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>NSS: {emp.nss || 'No asignado'}</div>
                        </td>

                        <td style={{ padding: 12 }}>
                          <div style={{ fontWeight: 600, color: 'var(--green)' }}>{money(emp.salary_monthly)}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {emp.payment_frequency === 'quincenal' ? `Quincenal: ${money(emp.salary_monthly / 2)}` : 'Mensual'}
                          </div>
                        </td>

                        <td style={{ padding: 12 }}>
                          <div style={{ fontSize: 13 }}>{emp.bank_name || 'Efectivo / Cheque'}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                            {emp.bank_account_number ? `Cta: ${emp.bank_account_number}` : emp.payment_method}
                          </div>
                        </td>

                        <td style={{ padding: 12 }}>
                          <span
                            className={`badge ${
                              emp.status === 'activo' ? 'green' : emp.status === 'liquidado' ? 'red' : 'gray'
                            }`}
                          >
                            {emp.status}
                          </span>
                        </td>

                        <td style={{ padding: 12, textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            <button
                              className="btn btn-sm btn-light"
                              title="Registrar horas extras, bonos o anticipos"
                              onClick={() => {
                                setNoveltyEmployee(emp);
                                setNoveltyForm((prev) => ({ ...prev, employee_id: String(emp.id) }));
                                setShowNoveltyModal(true);
                              }}
                            >
                              <Plus size={14} /> Novedad
                            </button>
                            <button
                              className="btn btn-sm btn-light"
                              title="Editar ficha"
                              onClick={() => openEditEmployee(emp)}
                            >
                              <Edit size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* PESTAÑA 2: PERÍODOS DE NÓMINA */}
      {/* ========================================================= */}
      {currentTab === 'periods' && (
        <div>
          {/* Vista Detallada de Período Seleccionado */}
          {selectedPeriod ? (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <button
                  className="btn btn-light"
                  onClick={() => setSelectedPeriod(null)}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  ← Volver a lista de períodos
                </button>

                <div style={{ display: 'flex', gap: 8 }}>
                  {selectedPeriod.status === 'draft' ? (
                    <>
                      <button
                        className="btn btn-light"
                        onClick={() => handleGeneratePayroll(selectedPeriod.id)}
                        style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                      >
                        <RotateCcw size={15} /> Recalcular Nómina (TSS/ISR)
                      </button>
                      <button
                        className="btn btn-primary"
                        onClick={() => handleApprovePayroll(selectedPeriod.id)}
                        style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                      >
                        <CheckCircle2 size={16} /> Aprobar & Contabilizar
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className="btn btn-light"
                        onClick={() => handleUnapprovePayroll(selectedPeriod.id)}
                        style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                      >
                        Devolver a Borrador
                      </button>
                      <button
                        className="btn btn-primary"
                        onClick={() => downloadBankFile(selectedPeriod.id, selectedBank)}
                        style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                      >
                        <Download size={16} /> Dispersión Bancaria TXT
                      </button>
                    </>
                  )}
                  <button
                    className="btn btn-light"
                    onClick={() => handleOpenTssReport(selectedPeriod.id)}
                    style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    <ShieldCheck size={16} /> Reporte TSS (SUIR)
                  </button>
                </div>
              </div>

              {/* Cabecera del Período */}
              <div className="card" style={{ padding: 20, marginBottom: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <h2 style={{ margin: 0, fontSize: 20 }}>{selectedPeriod.name}</h2>
                      <span className={`badge ${selectedPeriod.status === 'approved' ? 'green' : 'amber'}`}>
                        {selectedPeriod.status === 'approved' ? 'Aprobada & Contabilizada' : 'Borrador'}
                      </span>
                    </div>
                    <div style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 4 }}>
                      Rango: {fdate(selectedPeriod.start_date)} al {fdate(selectedPeriod.end_date)} · Fecha de Pago: {fdate(selectedPeriod.payment_date)} · Frecuencia: {selectedPeriod.frequency}
                    </div>
                  </div>

                  {selectedPeriod.status === 'approved' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Banco para archivo:</span>
                      <select
                        className="input"
                        value={selectedBank}
                        onChange={(e) => setSelectedBank(e.target.value)}
                        style={{ width: 170 }}
                      >
                        <option value="popular">Banco Popular</option>
                        <option value="banreservas">Banreservas</option>
                        <option value="bhd">Banco BHD</option>
                      </select>
                    </div>
                  )}
                </div>

                {/* Resumen Financiero del Período */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                    gap: 12,
                    marginTop: 18,
                    paddingTop: 16,
                    borderTop: '1px solid var(--border)',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Total Bruto</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--text)' }}>
                      {money(selectedPeriod.total_gross)}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Deducción TSS Empleado</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--red)' }}>
                      -{money(selectedPeriod.total_tss_employee)}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>SFS 3.04% + AFP 2.87%</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Retención ISR DGII</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--text)' }}>
                      -{money(selectedPeriod.total_isr_employee)}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Otras Deducciones</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--text)' }}>
                      -{money(selectedPeriod.total_other_deductions)}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Total Neto a Pagar</div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--text)' }}>
                      {money(selectedPeriod.total_net)}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Aporte Patronal TSS/INFOTEP</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--text)' }}>
                      {money((selectedPeriod.total_tss_employer || 0) + (selectedPeriod.total_infotep_employer || 0))}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Costo empresa</div>
                  </div>
                </div>
              </div>

              {/* Líneas de Colaboradores del Período */}
              <div className="card" style={{ overflow: 'hidden' }}>
                <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', fontWeight: 600, fontSize: 14 }}>
                  Líneas de Pago ({selectedPeriod.items?.length || 0})
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
                        <th style={{ padding: 10 }}>Colaborador</th>
                        <th style={{ padding: 10 }}>Cargo</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Sueldo Base</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>H. Extras</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Bonos/Comis.</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Total Bruto</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>TSS Empleado</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>ISR Retenido</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Otras Deduc.</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Sueldo Neto</th>
                        <th style={{ padding: 10, textAlign: 'center' }}>Volante</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedPeriod.items?.map((item: any) => (
                        <tr key={item.id} style={{ borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                          <td style={{ padding: 10, fontWeight: 600 }}>
                            {item.first_name} {item.last_name}
                            <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                              {formatRnc(item.identification)}
                            </div>
                          </td>
                          <td style={{ padding: 10, color: 'var(--text-muted)' }}>{item.job_title}</td>
                          <td style={{ padding: 10, textAlign: 'right' }}>{money(item.base_salary)}</td>
                          <td style={{ padding: 10, textAlign: 'right', color: 'var(--text-muted)' }}>
                            {item.overtime_amount_35 + item.overtime_amount_100 > 0 ? money(item.overtime_amount_35 + item.overtime_amount_100) : '—'}
                          </td>
                          <td style={{ padding: 10, textAlign: 'right', color: 'var(--text-muted)' }}>
                            {item.commissions + item.bonuses > 0 ? money(item.commissions + item.bonuses) : '—'}
                          </td>
                          <td style={{ padding: 10, textAlign: 'right', fontWeight: 600 }}>{money(item.gross_salary)}</td>
                          <td style={{ padding: 10, textAlign: 'right' }}>
                            -{money(item.total_tss_employee)}
                            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                              SFS {money(item.sfs_employee)} | AFP {money(item.afp_employee)}
                            </div>
                          </td>
                          <td style={{ padding: 10, textAlign: 'right', color: 'var(--text-muted)' }}>
                            {item.isr_employee > 0 ? `-${money(item.isr_employee)}` : 'RD$ 0.00'}
                          </td>
                          <td style={{ padding: 10, textAlign: 'right', color: 'var(--text-muted)' }}>
                            {item.other_deductions + item.advance_deductions > 0 ? `-${money(item.other_deductions + item.advance_deductions)}` : 'RD$ 0.00'}
                          </td>
                          <td style={{ padding: 10, textAlign: 'right', fontWeight: 700 }}>
                            {money(item.net_salary)}
                          </td>
                          <td style={{ padding: 10, textAlign: 'center' }}>
                            <button
                              className="btn btn-sm btn-light"
                              title="Ver e imprimir volante de pago"
                              onClick={() => {
                                setSelectedSlipItem(item);
                                setShowSlipModal(true);
                              }}
                            >
                              <Printer size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            /* Lista de Períodos */
            <div>
              {loadingPeriods ? (
                <Loading text="Cargando períodos de nómina..." />
              ) : periods?.length === 0 ? (
                <Empty
                  title="No hay períodos de nómina creados"
                  text="Crea tu primer período (quincenal o mensual) para calcular las deducciones de TSS, ISR y generar los volantes de pago."
                  action={
                    <button
                      className="btn btn-primary"
                      onClick={() => {
                        setPeriodForm({
                          name: `Nómina ${today().slice(0, 7)}`,
                          frequency: 'quincenal',
                          start_date: today(),
                          end_date: today(),
                          payment_date: today(),
                        });
                        setShowPeriodModal(true);
                      }}
                    >
                      <Plus size={16} /> Crear Primer Período
                    </button>
                  }
                />
              ) : (
                <div className="card" style={{ overflow: 'hidden' }}>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                          <th style={{ padding: 12 }}>Período</th>
                          <th style={{ padding: 12 }}>Frecuencia</th>
                          <th style={{ padding: 12 }}>Fechas</th>
                          <th style={{ padding: 12 }}>Fecha de Pago</th>
                          <th style={{ padding: 12, textAlign: 'right' }}>Total Bruto</th>
                          <th style={{ padding: 12, textAlign: 'right' }}>TSS Empleados</th>
                          <th style={{ padding: 12, textAlign: 'right' }}>ISR Retenido</th>
                          <th style={{ padding: 12, textAlign: 'right' }}>Total Neto</th>
                          <th style={{ padding: 12 }}>Estado</th>
                          <th style={{ padding: 12, textAlign: 'right' }}>Acciones</th>
                        </tr>
                      </thead>
                      <tbody>
                        {periods?.map((p) => (
                          <tr key={p.id} style={{ borderBottom: '1px solid var(--border)' }}>
                            <td style={{ padding: 12, fontWeight: 600 }}>{p.name}</td>
                            <td style={{ padding: 12, textTransform: 'capitalize' }}>{p.frequency}</td>
                            <td style={{ padding: 12, fontSize: 13 }}>
                              {fdate(p.start_date)} al {fdate(p.end_date)}
                            </td>
                            <td style={{ padding: 12, fontSize: 13 }}>{fdate(p.payment_date)}</td>
                            <td style={{ padding: 12, textAlign: 'right', fontWeight: 600 }}>{money(p.total_gross)}</td>
                            <td style={{ padding: 12, textAlign: 'right', color: 'var(--red)' }}>-{money(p.total_tss_employee)}</td>
                            <td style={{ padding: 12, textAlign: 'right', color: 'var(--red)' }}>-{money(p.total_isr_employee)}</td>
                            <td style={{ padding: 12, textAlign: 'right', fontWeight: 700, color: 'var(--green)' }}>{money(p.total_net)}</td>
                            <td style={{ padding: 12 }}>
                              <span className={`badge ${p.status === 'approved' ? 'green' : 'amber'}`}>
                                {p.status === 'approved' ? 'Aprobada' : 'Borrador'}
                              </span>
                            </td>
                            <td style={{ padding: 12, textAlign: 'right' }}>
                              <button
                                className="btn btn-sm btn-primary"
                                onClick={() => viewPeriod(p.id)}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                <Eye size={14} /> Ver Detalle
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* PESTAÑA 3: SALARIO DE NAVIDAD (REGALÍA PASCUAL - LEY 16-92) */}
      {/* ========================================================= */}
      {currentTab === 'christmas' && (
        <PayrollChristmas onGoToPeriods={() => setTab('periods')} />
      )}

      {/* ========================================================= */}
      {/* PESTAÑA 4: VACACIONES Y LICENCIAS (LEY 16-92) */}
      {/* ========================================================= */}
      {currentTab === 'vacations' && (
        <PayrollVacations />
      )}

      {/* ========================================================= */}
      {/* PESTAÑA 5: INFORMES OFICIALES (DGII IR-3/4 & SIRLA DGT-3/4) */}
      {/* ========================================================= */}
      {currentTab === 'reports' && (
        <PayrollReports />
      )}

      {/* ========================================================= */}
      {/* PESTAÑA 6: EXPEDIENTE DIGITAL & CARTAS DE TRABAJO */}
      {/* ========================================================= */}
      {currentTab === 'dossier' && (
        <PayrollDossier />
      )}

      {/* ========================================================= */}
      {/* PESTAÑA 7: PRESTACIONES LABORALES (LEY 16-92) */}
      {/* ========================================================= */}
      {currentTab === 'settlements' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 420px) 1fr', gap: 20 }}>
          {/* Formulario Calculadora */}
          <div className="card" style={{ padding: 20 }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: 17, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Calculator size={18} className="text-primary" />
              Simulador Ley 16-92
            </h3>

            <form onSubmit={handleCalculateSettlement}>
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                  Seleccionar Colaborador (opcional)
                </label>
                <select
                  className="input"
                  value={calcForm.employee_id}
                  onChange={(e) => onSelectEmployeeForCalc(e.target.value)}
                  style={{ width: '100%' }}
                >
                  <option value="">-- Cálculo libre o colaborador --</option>
                  {employees?.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.first_name} {emp.last_name} ({money(emp.salary_monthly)})
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                    Fecha de Ingreso *
                  </label>
                  <input
                    type="date"
                    className="input"
                    value={calcForm.hire_date}
                    onChange={(e) => setCalcForm((p) => ({ ...p, hire_date: e.target.value }))}
                    required
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                    Fecha de Salida *
                  </label>
                  <input
                    type="date"
                    className="input"
                    value={calcForm.termination_date}
                    onChange={(e) => setCalcForm((p) => ({ ...p, termination_date: e.target.value }))}
                    required
                    style={{ width: '100%' }}
                  />
                </div>
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                  Salario Mensual Ordinario (RD$) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  className="input"
                  placeholder="Ej: 45000"
                  value={calcForm.monthly_salary}
                  onChange={(e) => setCalcForm((p) => ({ ...p, monthly_salary: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                  Motivo de Terminación *
                </label>
                <select
                  className="input"
                  value={calcForm.termination_type}
                  onChange={(e) => setCalcForm((p) => ({ ...p, termination_type: e.target.value }))}
                  style={{ width: '100%' }}
                >
                  <option value="dismissal_without_cause">Desahucio del Empleador (Despido sin causa - Genera Preaviso y Cesantía)</option>
                  <option value="resignation">Desahucio del Trabajador (Renuncia voluntaria - Solo adquiridos)</option>
                  <option value="dismissal_with_cause">Despido con Causa Justificada Art. 88 (Solo adquiridos)</option>
                  <option value="mutual_agreement">Mutuo Acuerdo (Solo adquiridos)</option>
                </select>
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                  Meses trabajados en el año actual (para Salario 13)
                </label>
                <input
                  type="number"
                  min="1"
                  max="12"
                  className="input"
                  value={calcForm.worked_months_this_year}
                  onChange={(e) => setCalcForm((p) => ({ ...p, worked_months_this_year: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={calcForm.given_notice}
                    onChange={(e) => setCalcForm((p) => ({ ...p, given_notice: e.target.checked }))}
                  />
                  <span>¿El preaviso fue trabajado / otorgado en tiempo?</span>
                </label>
              </div>

              <div style={{ marginBottom: 18 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={calcForm.taken_vacations}
                    onChange={(e) => setCalcForm((p) => ({ ...p, taken_vacations: e.target.checked }))}
                  />
                  <span>¿Ya tomó las vacaciones correspondientes al último año?</span>
                </label>
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={calcLoading}
                style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
              >
                <Calculator size={16} /> {calcLoading ? 'Calculando...' : 'Calcular Liquidación'}
              </button>
            </form>
          </div>

          {/* Resultado de la Liquidación */}
          <div>
            {calcResult ? (
              <div className="card" style={{ padding: 20 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 18 }}>Desglose de Liquidación Oficial</h3>
                    <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                      Conforme al Código de Trabajo de la República Dominicana (Ley 16-92)
                    </div>
                  </div>

                  <button
                    className="btn btn-success"
                    onClick={handleSaveSettlement}
                    style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    <CheckCircle2 size={16} /> Guardar en Historial
                  </button>
                </div>

                {/* Métricas clave */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10, marginBottom: 16 }}>
                  <div style={{ padding: 10, background: 'var(--bg-card-subtle)', borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Tiempo de Servicio</div>
                    <div style={{ fontSize: 15, fontWeight: 700 }}>
                      {calcResult.tenure.years}a {calcResult.tenure.months}m {calcResult.tenure.days}d
                    </div>
                  </div>

                  <div style={{ padding: 10, background: 'var(--bg-card-subtle)', borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Salario Ordinario</div>
                    <div style={{ fontSize: 15, fontWeight: 700 }}>{money(calcResult.monthlySalary)}</div>
                  </div>

                  <div style={{ padding: 10, background: 'var(--bg-card-subtle)', borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Salario Diario (Divisor 23.83)</div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--primary)' }}>
                      {money(calcResult.dailySalary)}
                    </div>
                  </div>
                </div>

                {/* Tabla de Conceptos */}
                <table className="table" style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 16 }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                      <th style={{ padding: 10 }}>Concepto</th>
                      <th style={{ padding: 10 }}>Días Correspondientes</th>
                      <th style={{ padding: 10, textAlign: 'right' }}>Monto a Pagar</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: 10 }}>
                        <div style={{ fontWeight: 600 }}>Preaviso (Art. 76)</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {calcResult.noticeDays > 0 ? 'Indemnización por omisión de preaviso' : 'Preaviso otorgado o no aplicable'}
                        </div>
                      </td>
                      <td style={{ padding: 10 }}>{calcResult.noticeDays} días</td>
                      <td style={{ padding: 10, textAlign: 'right', fontWeight: 600 }}>{money(calcResult.noticeAmount)}</td>
                    </tr>

                    <tr style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: 10 }}>
                        <div style={{ fontWeight: 600 }}>Auxilio de Cesantía (Art. 80)</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {calcResult.severanceDays > 0 ? 'Compensación por años de servicio' : 'No aplicable por el motivo de salida'}
                        </div>
                      </td>
                      <td style={{ padding: 10 }}>{calcResult.severanceDays} días</td>
                      <td style={{ padding: 10, textAlign: 'right', fontWeight: 600 }}>{money(calcResult.severanceAmount)}</td>
                    </tr>

                    <tr style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: 10 }}>
                        <div style={{ fontWeight: 600 }}>Vacaciones no Tomadas (Art. 177)</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Derecho adquirido irrenunciable</div>
                      </td>
                      <td style={{ padding: 10 }}>{calcResult.vacationDays} días</td>
                      <td style={{ padding: 10, textAlign: 'right', fontWeight: 600 }}>{money(calcResult.vacationAmount)}</td>
                    </tr>

                    <tr style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: 10 }}>
                        <div style={{ fontWeight: 600 }}>Regalía Pascual / Salario 13 (Art. 219)</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Proporcional de meses laborados en el año</div>
                      </td>
                      <td style={{ padding: 10 }}>Proporcional</td>
                      <td style={{ padding: 10, textAlign: 'right', fontWeight: 600 }}>{money(calcResult.xmasSalaryAmount)}</td>
                    </tr>
                  </tbody>
                  <tfoot>
                    <tr style={{ background: 'var(--bg-card-subtle)' }}>
                      <td colSpan={2} style={{ padding: 14, fontWeight: 700, fontSize: 16 }}>
                        TOTAL PRESTACIONES Y DERECHOS ADQUIRIDOS
                      </td>
                      <td style={{ padding: 14, textAlign: 'right', fontWeight: 800, fontSize: 20, color: 'var(--green)' }}>
                        {money(calcResult.totalSettlement)}
                      </td>
                    </tr>
                  </tfoot>
                </table>

                <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5, background: 'var(--bg-card-subtle)', padding: 12, borderRadius: 6 }}>
                  Nota legal: Conforme a la legislación laboral dominicana, las prestaciones por Preaviso y Cesantía, así como la Regalía Pascual (Salario 13), están completamente exentas del pago del Impuesto Sobre la Renta (ISR) y de las deducciones del Sistema Dominicano de Seguridad Social (TSS).
                </div>
              </div>
            ) : (
              /* Historial de Liquidaciones Guardadas */
              <div className="card" style={{ padding: 20 }}>
                <h3 style={{ margin: '0 0 14px 0', fontSize: 17 }}>Historial de Liquidaciones Laborales</h3>
                {settlements?.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
                    Completa el simulador a la izquierda para calcular y guardar liquidaciones de colaboradores.
                  </div>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                          <th style={{ padding: 10 }}>Colaborador</th>
                          <th style={{ padding: 10 }}>Fecha Salida</th>
                          <th style={{ padding: 10 }}>Motivo</th>
                          <th style={{ padding: 10, textAlign: 'right' }}>Total Liquidación</th>
                        </tr>
                      </thead>
                      <tbody>
                        {settlements?.map((s: any) => (
                          <tr key={s.id} style={{ borderBottom: '1px solid var(--border)' }}>
                            <td style={{ padding: 10, fontWeight: 600 }}>{s.first_name} {s.last_name}</td>
                            <td style={{ padding: 10 }}>{fdate(s.termination_date)}</td>
                            <td style={{ padding: 10, fontSize: 12 }}>{s.reason?.replace(/_/g, ' ')}</td>
                            <td style={{ padding: 10, textAlign: 'right', fontWeight: 700, color: 'var(--green)' }}>
                              {money(s.total_settlement)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL: CREAR / EDITAR COLABORADOR */}
      {/* ========================================================= */}
      {showEmployeeModal && (
        <Modal
          title={editingEmployee ? 'Editar Colaborador' : 'Registrar Nuevo Colaborador'}
          onClose={() => setShowEmployeeModal(false)}
          size="lg"
        >
          <form onSubmit={handleSaveEmployee}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Nombres *</label>
                <input
                  type="text"
                  className="input"
                  value={empForm.first_name}
                  onChange={(e) => setEmpForm((p) => ({ ...p, first_name: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Apellidos *</label>
                <input
                  type="text"
                  className="input"
                  value={empForm.last_name}
                  onChange={(e) => setEmpForm((p) => ({ ...p, last_name: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr 1fr', gap: 12, marginBottom: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Doc. Tipo</label>
                <select
                  className="input"
                  value={empForm.identification_type}
                  onChange={(e) => setEmpForm((p) => ({ ...p, identification_type: e.target.value }))}
                  style={{ width: '100%' }}
                >
                  <option value="Cédula">Cédula</option>
                  <option value="Pasaporte">Pasaporte</option>
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                  Número de Cédula / Doc *
                </label>
                <input
                  type="text"
                  className="input"
                  placeholder="402-1234567-8"
                  value={empForm.identification}
                  onChange={(e) => setEmpForm((p) => ({ ...p, identification: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                  NSS (Seguridad Social)
                </label>
                <input
                  type="text"
                  className="input"
                  placeholder="Ej: 123456789"
                  value={empForm.nss}
                  onChange={(e) => setEmpForm((p) => ({ ...p, nss: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Cargo / Puesto *</label>
                <input
                  type="text"
                  className="input"
                  placeholder="Ej: Encargado de Almacén"
                  value={empForm.job_title}
                  onChange={(e) => setEmpForm((p) => ({ ...p, job_title: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Departamento</label>
                <select
                  className="input"
                  value={empForm.department}
                  onChange={(e) => setEmpForm((p) => ({ ...p, department: e.target.value }))}
                  style={{ width: '100%' }}
                >
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginBottom: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                  Sueldo Mensual (RD$) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  className="input"
                  placeholder="0.00"
                  value={empForm.salary_monthly}
                  onChange={(e) => setEmpForm((p) => ({ ...p, salary_monthly: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Frecuencia de Pago</label>
                <select
                  className="input"
                  value={empForm.payment_frequency}
                  onChange={(e) => setEmpForm((p) => ({ ...p, payment_frequency: e.target.value }))}
                  style={{ width: '100%' }}
                >
                  <option value="quincenal">Quincenal (2 pagos al mes)</option>
                  <option value="mensual">Mensual (1 pago al mes)</option>
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Fecha de Ingreso *</label>
                <input
                  type="date"
                  className="input"
                  value={empForm.hire_date}
                  onChange={(e) => setEmpForm((p) => ({ ...p, hire_date: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Banco de Pago</label>
                <select
                  className="input"
                  value={empForm.bank_name}
                  onChange={(e) => setEmpForm((p) => ({ ...p, bank_name: e.target.value }))}
                  style={{ width: '100%' }}
                >
                  {DOMINICAN_BANKS.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Número de Cuenta</label>
                <input
                  type="text"
                  className="input"
                  placeholder="Ej: 1234567890"
                  value={empForm.bank_account_number}
                  onChange={(e) => setEmpForm((p) => ({ ...p, bank_account_number: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Correo Electrónico</label>
                <input
                  type="email"
                  className="input"
                  placeholder="correo@ejemplo.com"
                  value={empForm.email}
                  onChange={(e) => setEmpForm((p) => ({ ...p, email: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Teléfono</label>
                <input
                  type="tel"
                  className="input"
                  placeholder="809-555-0123"
                  value={empForm.phone}
                  onChange={(e) => setEmpForm((p) => ({ ...p, phone: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 20, marginBottom: 16 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={empForm.tss_exempt}
                  onChange={(e) => setEmpForm((p) => ({ ...p, tss_exempt: e.target.checked }))}
                />
                <span>Exento de TSS (Ley 87-01)</span>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={empForm.isr_exempt}
                  onChange={(e) => setEmpForm((p) => ({ ...p, isr_exempt: e.target.checked }))}
                />
                <span>Exento de Retención ISR (DGII)</span>
              </label>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-light" onClick={() => setShowEmployeeModal(false)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary">
                {editingEmployee ? 'Guardar Cambios' : 'Registrar Colaborador'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ========================================================= */}
      {/* MODAL: REGISTRAR NOVEDAD / INCIDENCIA */}
      {/* ========================================================= */}
      {showNoveltyModal && (
        <Modal
          title={`Registrar Novedad: ${noveltyEmployee?.first_name || ''} ${noveltyEmployee?.last_name || ''}`}
          onClose={() => {
            setShowNoveltyModal(false);
            setNoveltyEmployee(null);
          }}
          size="lg"
        >
          <form onSubmit={handleSaveNovelty}>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Tipo de Novedad *</label>
              <select
                className="input"
                value={noveltyForm.type}
                onChange={(e) => setNoveltyForm((p) => ({ ...p, type: e.target.value }))}
                style={{ width: '100%' }}
              >
                <option value="overtime_35">Horas Extras al 35% (Jornada diurna adicional)</option>
                <option value="overtime_100">Horas Extras al 100% (Feriados o nocturnas)</option>
                <option value="commission">Comisión por Ventas</option>
                <option value="bonus">Bono / Gratificación</option>
                <option value="other_earning">Otro Ingreso Imponible</option>
                <option value="advance">Anticipo de Sueldo (Deducción)</option>
                <option value="deduction">Descuento o Sanción (Deducción)</option>
                <option value="absence">Inasistencia / Ausencia (Deducción)</option>
              </select>
            </div>

            {noveltyForm.type.startsWith('overtime') ? (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                    Cantidad de Horas *
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    className="input"
                    placeholder="Ej: 8"
                    value={noveltyForm.hours}
                    onChange={(e) => setNoveltyForm((p) => ({ ...p, hours: e.target.value }))}
                    required
                    style={{ width: '100%' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                    Monto Fijo (Opcional, se calcula automático)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    className="input"
                    placeholder="Dejar vacío para cálculo por sueldo"
                    value={noveltyForm.amount}
                    onChange={(e) => setNoveltyForm((p) => ({ ...p, amount: e.target.value }))}
                    style={{ width: '100%' }}
                  />
                </div>
              </div>
            ) : (
              <div style={{ marginBottom: 12 }}>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Monto (RD$) *</label>
                <input
                  type="number"
                  step="0.01"
                  className="input"
                  placeholder="0.00"
                  value={noveltyForm.amount}
                  onChange={(e) => setNoveltyForm((p) => ({ ...p, amount: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>
            )}

            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Descripción / Motivo</label>
              <input
                type="text"
                className="input"
                placeholder="Ej: Apoyo inventario de fin de mes"
                value={noveltyForm.description}
                onChange={(e) => setNoveltyForm((p) => ({ ...p, description: e.target.value }))}
                style={{ width: '100%' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn btn-light"
                onClick={() => {
                  setShowNoveltyModal(false);
                  setNoveltyEmployee(null);
                }}
              >
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary">
                Guardar Novedad
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ========================================================= */}
      {/* MODAL: CREAR PERÍODO DE NÓMINA */}
      {/* ========================================================= */}
      {showPeriodModal && (
        <Modal title="Crear Período de Nómina" onClose={() => setShowPeriodModal(false)}>
          <form onSubmit={handleSavePeriod}>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Nombre del Período *</label>
              <input
                type="text"
                className="input"
                placeholder="Ej: Nómina 1ra Quincena Octubre 2026"
                value={periodForm.name}
                onChange={(e) => setPeriodForm((p) => ({ ...p, name: e.target.value }))}
                required
                style={{ width: '100%' }}
              />
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Frecuencia</label>
              <select
                className="input"
                value={periodForm.frequency}
                onChange={(e) => setPeriodForm((p) => ({ ...p, frequency: e.target.value }))}
                style={{ width: '100%' }}
              >
                <option value="quincenal">Quincenal (15 días)</option>
                <option value="mensual">Mensual (Mes completo)</option>
                <option value="extraordinaria">Extraordinaria / Bonificación</option>
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Fecha Inicio *</label>
                <input
                  type="date"
                  className="input"
                  value={periodForm.start_date}
                  onChange={(e) => setPeriodForm((p) => ({ ...p, start_date: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Fecha Fin *</label>
                <input
                  type="date"
                  className="input"
                  value={periodForm.end_date}
                  onChange={(e) => setPeriodForm((p) => ({ ...p, end_date: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 4, fontWeight: 500 }}>Fecha de Pago *</label>
              <input
                type="date"
                className="input"
                value={periodForm.payment_date}
                onChange={(e) => setPeriodForm((p) => ({ ...p, payment_date: e.target.value }))}
                required
                style={{ width: '100%' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-light" onClick={() => setShowPeriodModal(false)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary">
                Crear Período
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ========================================================= */}
      {/* MODAL: VOLANTE DE PAGO / RECIBO IMPRIMIBLE */}
      {/* ========================================================= */}
      {showSlipModal && selectedSlipItem && (
        <Modal
          title={`Volante de Pago: ${selectedSlipItem.first_name} ${selectedSlipItem.last_name}`}
          onClose={() => {
            setShowSlipModal(false);
            setSelectedSlipItem(null);
          }}
          size="lg"
        >
          <div id="payroll-slip-printable" style={{ padding: 16, background: '#fff', color: '#111' }}>
            {/* Cabecera del Volante */}
            <div style={{ borderBottom: '2px solid var(--primary)', paddingBottom: 12, marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20, color: 'var(--ink)' }}>{company?.name || 'DEVSDESIGN SRL'}</h2>
                  <div style={{ fontSize: 13, color: 'var(--muted)' }}>RNC: {formatRnc(company?.rnc) || '131-23456-7'}</div>
                  <div style={{ fontSize: 13, color: 'var(--muted)' }}>{company?.address || 'Santo Domingo, D.N.'}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--primary)' }}>COMPROBANTE DE PAGO</div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{selectedPeriod?.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>Fecha de Pago: {fdate(selectedPeriod?.payment_date)}</div>
                </div>
              </div>
            </div>

            {/* Datos del Empleado */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, background: 'var(--surface-2)', padding: 12, borderRadius: 6, marginBottom: 16, fontSize: 13 }}>
              <div>
                <div><strong>Colaborador:</strong> {selectedSlipItem.first_name} {selectedSlipItem.last_name}</div>
                <div><strong>Cédula:</strong> {formatRnc(selectedSlipItem.identification)}</div>
                <div><strong>NSS:</strong> {selectedSlipItem.nss || 'N/D'}</div>
              </div>
              <div>
                <div><strong>Cargo:</strong> {selectedSlipItem.job_title}</div>
                <div><strong>Departamento:</strong> {selectedSlipItem.department || 'General'}</div>
                <div><strong>Banco / Cuenta:</strong> {selectedSlipItem.bank_name || 'Efectivo'} {selectedSlipItem.bank_account_number ? `(${selectedSlipItem.bank_account_number})` : ''}</div>
              </div>
            </div>

            {/* Tabla Ingresos y Deducciones */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
              {/* Columna Ingresos */}
              <div style={{ border: '1px solid var(--line)', borderRadius: 6, padding: 10 }}>
                <div style={{ fontWeight: 700, borderBottom: '1px solid var(--line)', paddingBottom: 6, marginBottom: 8, color: 'var(--ink)' }}>
                  INGRESOS / HABERES
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                  <span>Sueldo Ordinario:</span>
                  <span>{money(selectedSlipItem.base_salary)}</span>
                </div>
                {selectedSlipItem.overtime_amount_35 > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                    <span>Horas Extras 35% ({selectedSlipItem.overtime_hours_35}h):</span>
                    <span>{money(selectedSlipItem.overtime_amount_35)}</span>
                  </div>
                )}
                {selectedSlipItem.overtime_amount_100 > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                    <span>Horas Extras 100% ({selectedSlipItem.overtime_hours_100}h):</span>
                    <span>{money(selectedSlipItem.overtime_amount_100)}</span>
                  </div>
                )}
                {selectedSlipItem.commissions > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                    <span>Comisiones:</span>
                    <span>{money(selectedSlipItem.commissions)}</span>
                  </div>
                )}
                {selectedSlipItem.bonuses > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                    <span>Bonificación / Bono:</span>
                    <span>{money(selectedSlipItem.bonuses)}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, fontWeight: 700, borderTop: '1px solid var(--line)', paddingTop: 6, marginTop: 10 }}>
                  <span>TOTAL INGRESOS:</span>
                  <span>{money(selectedSlipItem.gross_salary)}</span>
                </div>
              </div>

              {/* Columna Deducciones */}
              <div style={{ border: '1px solid var(--line)', borderRadius: 6, padding: 10 }}>
                <div style={{ fontWeight: 700, borderBottom: '1px solid var(--line)', paddingBottom: 6, marginBottom: 8, color: 'var(--ink)' }}>
                  DEDUCCIONES LEGALES
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                  <span>Seguro Familiar Salud (SFS 3.04%):</span>
                  <span>-{money(selectedSlipItem.sfs_employee)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                  <span>Fondo de Pensiones (AFP 2.87%):</span>
                  <span>-{money(selectedSlipItem.afp_employee)}</span>
                </div>
                {selectedSlipItem.isr_employee > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                    <span>Retención ISR (DGII):</span>
                    <span>-{money(selectedSlipItem.isr_employee)}</span>
                  </div>
                )}
                {selectedSlipItem.advance_deductions > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                    <span>Anticipo de Sueldo:</span>
                    <span>-{money(selectedSlipItem.advance_deductions)}</span>
                  </div>
                )}
                {selectedSlipItem.other_deductions > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                    <span>Otras Deducciones:</span>
                    <span>-{money(selectedSlipItem.other_deductions)}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, fontWeight: 700, borderTop: '1px solid var(--line)', paddingTop: 6, marginTop: 10, color: 'var(--red)' }}>
                  <span>TOTAL DEDUCCIONES:</span>
                  <span>-{money(selectedSlipItem.total_deductions)}</span>
                </div>
              </div>
            </div>

            {/* Total Neto a Cobrar */}
            <div style={{ background: 'var(--green-bg)', border: '1px solid var(--green-border)', padding: 14, borderRadius: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
              <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--green)' }}>NETO RECIBIDO A PAGAR:</span>
              <span style={{ fontSize: 22, fontWeight: 800, color: 'var(--green)' }}>{money(selectedSlipItem.net_salary)}</span>
            </div>

            {/* Firmas de Conformidad */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 40, marginTop: 30, paddingTop: 20 }}>
              <div style={{ textAlign: 'center', borderTop: '1px solid var(--muted)', paddingTop: 6, fontSize: 12, color: 'var(--muted)' }}>
                Firma del Colaborador (Recibí conforme)
              </div>
              <div style={{ textAlign: 'center', borderTop: '1px solid var(--muted)', paddingTop: 6, fontSize: 12, color: 'var(--muted)' }}>
                Firma Autorizada / Gestión Humana
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
            <button
              type="button"
              className="btn btn-light"
              onClick={() => {
                setShowSlipModal(false);
                setSelectedSlipItem(null);
              }}
            >
              Cerrar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.print()}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Printer size={16} /> Imprimir Volante
            </button>
          </div>
        </Modal>
      )}

      {/* ========================================================= */}
      {/* MODAL: REPORTE RESUMEN TSS (SUIR) */}
      {/* ========================================================= */}
      {showTssModal && tssReportData && (
        <Modal title="Reporte Oficial TSS - SUIR" onClose={() => setShowTssModal(false)} size="lg">
          <div style={{ marginBottom: 16 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, background: 'var(--bg-card-subtle)', padding: 12, borderRadius: 6 }}>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Empleados Cotizantes</div>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{tssReportData.summary.total_employees}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Masa Salarial Cotizable</div>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{money(tssReportData.summary.total_gross)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>TSS Empleados (5.91%)</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--red)' }}>{money(tssReportData.summary.total_employee_tss)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>TSS Empleador (15.29%)</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--blue)' }}>{money(tssReportData.summary.total_employer_tss)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>INFOTEP Empleador (1%)</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--blue)' }}>{money(tssReportData.summary.total_infotep)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Gran Total Factura TSS</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--primary)' }}>{money(tssReportData.summary.grand_total_tss)}</div>
              </div>
            </div>
          </div>

          <div style={{ maxHeight: 380, overflowY: 'auto' }}>
            <table className="table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                  <th style={{ padding: 8 }}>Colaborador</th>
                  <th style={{ padding: 8 }}>Cédula / NSS</th>
                  <th style={{ padding: 8, textAlign: 'right' }}>Salario Cotizable</th>
                  <th style={{ padding: 8, textAlign: 'right' }}>SFS (Trab.+Pat.)</th>
                  <th style={{ padding: 8, textAlign: 'right' }}>AFP (Trab.+Pat.)</th>
                  <th style={{ padding: 8, textAlign: 'right' }}>SRL</th>
                  <th style={{ padding: 8, textAlign: 'right' }}>INFOTEP</th>
                  <th style={{ padding: 8, textAlign: 'right' }}>Total Línea</th>
                </tr>
              </thead>
              <tbody>
                {tssReportData.lines.map((l: any, i: number) => (
                  <tr key={i} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: 8, fontWeight: 600 }}>{l.employee_name}</td>
                    <td style={{ padding: 8, fontFamily: 'monospace' }}>{formatRnc(l.identification)}</td>
                    <td style={{ padding: 8, textAlign: 'right' }}>{money(l.gross_salary)}</td>
                    <td style={{ padding: 8, textAlign: 'right' }}>{money(l.sfs_employee + l.sfs_employer)}</td>
                    <td style={{ padding: 8, textAlign: 'right' }}>{money(l.afp_employee + l.afp_employer)}</td>
                    <td style={{ padding: 8, textAlign: 'right' }}>{money(l.srl_employer)}</td>
                    <td style={{ padding: 8, textAlign: 'right' }}>{money(l.infotep_employer)}</td>
                    <td style={{ padding: 8, textAlign: 'right', fontWeight: 700 }}>{money(l.total_tss_line)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
            <button className="btn btn-primary" onClick={() => setShowTssModal(false)}>
              Cerrar
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
