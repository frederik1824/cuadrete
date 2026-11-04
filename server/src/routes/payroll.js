import { Router } from 'express';
import { all, get, insert, run } from '../db.js';
import { auditLog } from '../audit-log.js';
import { atomic, boundedNumber, isoDate } from '../module-validation.js';
import { HttpError, round2 } from '../lib.js';
import { isValidCedula, normalizeIdentification } from '../dgii.js';
import {
  computePayrollLine,
  calculateLaborSettlement,
  calculateOvertime,
  calculateTssEmployee,
  calculateTssEmployer,
  calculateIsr,
  calculateVacationEntitlement,
  calculateChristmasSalary,
  numberToWordsDOP,
  DOMINICAN_MONTH_DAYS,
} from '../payroll-engine.js';
import { post } from '../ledger.js';

export const payroll = Router();

// Validación de entradas: listas cerradas, importes acotados y fechas reales. El servidor nunca confía en la pantalla.
const FREQUENCIES = ['quincenal', 'mensual', 'semanal'];
const PERIOD_FREQUENCIES = [...FREQUENCIES, 'extraordinaria'];
const PAY_METHODS = ['transferencia', 'efectivo', 'cheque'];
const EMPLOYEE_STATUSES = ['activo', 'inactivo', 'licencia', 'liquidado'];
const ID_TYPES = ['Cédula', 'Pasaporte'];
const ACCOUNT_TYPES = ['corriente', 'ahorros'];
const NOVELTY_TYPES = ['overtime_35', 'overtime_100', 'commission', 'bonus', 'other_earning', 'advance', 'deduction', 'absence'];
const VACATION_STATUSES = ['solicitada', 'aprobada', 'tomada', 'cancelada'];
const VACATION_PAYMENT = ['pendiente', 'pagada'];
const LEAVE_TYPES = ['medica', 'maternidad', 'paternidad', 'duelo', 'matrimonio', 'estudio', 'sin_sueldo', 'otra'];
const DOCUMENT_TYPES = ['cedula', 'contrato', 'curriculum', 'titulo', 'amonestacion', 'evaluacion', 'acuerdo_confidencialidad', 'otro'];
const SETTLEMENT_TYPES = {
  despido_injustificado: 'dismissal_without_cause',
  desahucio_empleador: 'dismissal_without_cause',
  dimision_justificada: 'dismissal_without_cause',
  desahucio_trabajador: 'resignation',
  mutuo_acuerdo: 'mutual_agreement',
};
const oneOf = (value, list, label) => {
  if (!list.includes(value)) throw new HttpError(400, `${label}: valor no permitido.`);
  return value;
};
const maybeOneOf = (value, list, label) => (value === undefined || value === null || value === '' ? undefined : oneOf(value, list, label));
const clean = (value, label, max = 200) => {
  const text = String(value ?? '').trim();
  if (text.length > max) throw new HttpError(400, `${label}: máximo ${max} caracteres.`);
  return text;
};
const money = (value, label, max = 100000000) => boundedNumber(value, label, { min: 0, max });
const ownPeriod = (cid, id) => {
  const period = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', Number(id), cid);
  if (!period) throw new HttpError(404, 'Período no encontrado');
  return period;
};
const audit = (req, action, entity, entityId, after) => auditLog(req.cid, { userId: req.user?.id, ip: req.ip, action, entity, entityId, after });

// ==========================================
// EMPLEADOS / COLABORADORES
// ==========================================

// Dashboard con resumen de nómina
payroll.get('/dashboard', (req, res) => {
  const cid = req.cid;
  const activeCount = get("SELECT COUNT(*) AS total FROM employees WHERE company_id=? AND status='activo'", cid)?.total || 0;
  const totalSalaries = get("SELECT SUM(salary_monthly) AS total FROM employees WHERE company_id=? AND status='activo'", cid)?.total || 0;
  const periodsCount = get("SELECT COUNT(*) AS total FROM payroll_periods WHERE company_id=?", cid)?.total || 0;
  const draftPeriods = get("SELECT COUNT(*) AS total FROM payroll_periods WHERE company_id=? AND status='draft'", cid)?.total || 0;
  const latestPeriod = get("SELECT * FROM payroll_periods WHERE company_id=? ORDER BY id DESC LIMIT 1", cid);

  // Estimación mensual TSS patronal e INFOTEP
  const estimatedEmployerTss = round2(totalSalaries * (0.0709 + 0.0710 + 0.0110 + 0.0100)); // ~16.29%

  res.json({
    activeEmployees: activeCount,
    monthlyGrossPayroll: round2(totalSalaries),
    estimatedMonthlyEmployerCost: estimatedEmployerTss,
    periodsCount,
    draftPeriods,
    latestPeriod,
  });
});

// Listar empleados
payroll.get('/employees', (req, res) => {
  const cid = req.cid;
  const status = req.query.status;
  const search = String(req.query.search || '').trim();

  let query = 'SELECT * FROM employees WHERE company_id=?';
  const params = [cid];

  if (status && status !== 'all') {
    query += ' AND status=?';
    params.push(status);
  }

  if (search) {
    query += ' AND (first_name LIKE ? OR last_name LIKE ? OR identification LIKE ? OR job_title LIKE ? OR department LIKE ?)';
    const s = `%${search}%`;
    params.push(s, s, s, s, s);
  }

  query += ' ORDER BY first_name ASC, last_name ASC';
  const list = all(query, ...params);
  res.json(list);
});

// Obtener un empleado por ID
payroll.get('/employees/:id', (req, res) => {
  const emp = get('SELECT * FROM employees WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!emp) throw new HttpError(404, 'Colaborador no encontrado');

  const novelties = all(
    'SELECT * FROM payroll_novelties WHERE employee_id=? AND company_id=? ORDER BY id DESC LIMIT 20',
    emp.id,
    req.cid
  );
  const items = all(
    `SELECT i.*, p.name AS period_name, p.payment_date, p.status AS period_status 
     FROM payroll_items i 
     JOIN payroll_periods p ON p.id = i.period_id 
     WHERE i.employee_id=? AND i.company_id=? 
     ORDER BY p.id DESC LIMIT 10`,
    emp.id,
    req.cid
  );

  const dailySalary = round2(emp.salary_monthly / DOMINICAN_MONTH_DAYS);
  const hourlyRate = round2(dailySalary / 8);

  res.json({
    ...emp,
    dailySalary,
    hourlyRate,
    novelties,
    history: items,
  });
});

// Crear empleado
payroll.post('/employees', atomic((req, res) => {
  const cid = req.cid;
  const {
    first_name,
    last_name,
    identification_type = 'Cédula',
    identification,
    nss,
    email,
    phone,
    address,
    department = 'General',
    job_title,
    hire_date,
    salary_monthly = 0,
    payment_frequency = 'quincenal',
    payment_method = 'transferencia',
    bank_name,
    bank_account_type,
    bank_account_number,
    status = 'activo',
    tss_exempt = 0,
    isr_exempt = 0,
    notes,
  } = req.body;

  if (!first_name || !last_name) throw new HttpError(400, 'Nombre y apellido son obligatorios');
  if (!job_title) throw new HttpError(400, 'El cargo o posición es obligatorio');
  if (!hire_date) throw new HttpError(400, 'La fecha de ingreso es obligatoria');

  oneOf(identification_type, ID_TYPES, 'Tipo de identificación');
  oneOf(payment_frequency, FREQUENCIES, 'Frecuencia de pago');
  oneOf(payment_method, PAY_METHODS, 'Método de pago');
  oneOf(status, EMPLOYEE_STATUSES, 'Estado');
  maybeOneOf(bank_account_type, ACCOUNT_TYPES, 'Tipo de cuenta');
  isoDate(hire_date, 'Fecha de ingreso');
  clean(first_name, 'Nombre', 80); clean(last_name, 'Apellido', 80); clean(job_title, 'Cargo', 120);
  clean(email, 'Correo', 160); clean(phone, 'Teléfono', 40); clean(address, 'Dirección', 240); clean(notes, 'Notas', 1000);
  const cleanId = normalizeIdentification(identification);
  if (identification_type === 'Cédula' && cleanId && !isValidCedula(cleanId)) {
    throw new HttpError(400, 'La cédula dominicana ingresada no es válida.');
  }

  const existing = get('SELECT id FROM employees WHERE company_id=? AND identification=?', cid, cleanId || identification);
  if (existing) throw new HttpError(400, 'Ya existe un colaborador registrado con este documento de identidad.');

  const id = insert('employees', {
    company_id: cid,
    first_name: String(first_name).trim(),
    last_name: String(last_name).trim(),
    identification_type,
    identification: cleanId || String(identification || '').trim(),
    nss: nss ? String(nss).trim() : null,
    email: email ? String(email).trim() : null,
    phone: phone ? String(phone).trim() : null,
    address: address ? String(address).trim() : null,
    department: department ? String(department).trim() : 'General',
    job_title: String(job_title).trim(),
    hire_date,
    salary_monthly: money(salary_monthly, 'Salario mensual'),
    payment_frequency,
    payment_method,
    bank_name: bank_name || null,
    bank_account_type: bank_account_type || null,
    bank_account_number: bank_account_number || null,
    status,
    tss_exempt: tss_exempt ? 1 : 0,
    isr_exempt: isr_exempt ? 1 : 0,
    notes: notes || null,
  });

  audit(req, 'create', 'payroll_employee', id, { status, payment_frequency });
  res.status(201).json(get('SELECT * FROM employees WHERE id=? AND company_id=?', id, cid));
}));

// Actualizar empleado
payroll.put('/employees/:id', atomic((req, res) => {
  const cid = req.cid;
  const emp = get('SELECT * FROM employees WHERE id=? AND company_id=?', req.params.id, cid);
  if (!emp) throw new HttpError(404, 'Colaborador no encontrado');

  const {
    first_name,
    last_name,
    identification_type,
    identification,
    nss,
    email,
    phone,
    address,
    department,
    job_title,
    hire_date,
    termination_date,
    salary_monthly,
    payment_frequency,
    payment_method,
    bank_name,
    bank_account_type,
    bank_account_number,
    status,
    tss_exempt,
    isr_exempt,
    notes,
  } = req.body;

  maybeOneOf(identification_type, ID_TYPES, 'Tipo de identificación');
  maybeOneOf(payment_frequency, FREQUENCIES, 'Frecuencia de pago');
  maybeOneOf(payment_method, PAY_METHODS, 'Método de pago');
  maybeOneOf(status, EMPLOYEE_STATUSES, 'Estado');
  maybeOneOf(bank_account_type, ACCOUNT_TYPES, 'Tipo de cuenta');
  if (hire_date) isoDate(hire_date, 'Fecha de ingreso');
  if (termination_date) isoDate(termination_date, 'Fecha de salida');
  for (const [value, label, max] of [[first_name, 'Nombre', 80], [last_name, 'Apellido', 80], [job_title, 'Cargo', 120], [email, 'Correo', 160], [phone, 'Teléfono', 40], [address, 'Dirección', 240], [notes, 'Notas', 1000]]) clean(value, label, max);
  const nextSalary = salary_monthly !== undefined ? money(salary_monthly, 'Salario mensual') : null;
  let cleanId = emp.identification;
  if (identification !== undefined) {
    cleanId = normalizeIdentification(identification) || identification;
    if ((identification_type || emp.identification_type) === 'Cédula' && cleanId && !isValidCedula(cleanId)) {
      throw new HttpError(400, 'La cédula dominicana ingresada no es válida.');
    }
    const duplicate = get(
      'SELECT id FROM employees WHERE company_id=? AND identification=? AND id<>?',
      cid,
      cleanId,
      emp.id
    );
    if (duplicate) throw new HttpError(400, 'Ya existe otro colaborador con este documento de identidad.');
  }

  run(
    `UPDATE employees SET
      first_name=COALESCE(?, first_name),
      last_name=COALESCE(?, last_name),
      identification_type=COALESCE(?, identification_type),
      identification=COALESCE(?, identification),
      nss=COALESCE(?, nss),
      email=COALESCE(?, email),
      phone=COALESCE(?, phone),
      address=COALESCE(?, address),
      department=COALESCE(?, department),
      job_title=COALESCE(?, job_title),
      hire_date=COALESCE(?, hire_date),
      termination_date=COALESCE(?, termination_date),
      salary_monthly=COALESCE(?, salary_monthly),
      payment_frequency=COALESCE(?, payment_frequency),
      payment_method=COALESCE(?, payment_method),
      bank_name=COALESCE(?, bank_name),
      bank_account_type=COALESCE(?, bank_account_type),
      bank_account_number=COALESCE(?, bank_account_number),
      status=COALESCE(?, status),
      tss_exempt=COALESCE(?, tss_exempt),
      isr_exempt=COALESCE(?, isr_exempt),
      notes=COALESCE(?, notes),
      updated_at=datetime('now')
    WHERE id=? AND company_id=?`,
    first_name ? String(first_name).trim() : null,
    last_name ? String(last_name).trim() : null,
    identification_type || null,
    cleanId || null,
    nss !== undefined ? (nss ? String(nss).trim() : null) : null,
    email !== undefined ? (email ? String(email).trim() : null) : null,
    phone !== undefined ? (phone ? String(phone).trim() : null) : null,
    address !== undefined ? (address ? String(address).trim() : null) : null,
    department !== undefined ? (department ? String(department).trim() : 'General') : null,
    job_title ? String(job_title).trim() : null,
    hire_date || null,
    termination_date !== undefined ? termination_date || null : null,
    nextSalary,
    payment_frequency || null,
    payment_method || null,
    bank_name !== undefined ? bank_name || null : null,
    bank_account_type !== undefined ? bank_account_type || null : null,
    bank_account_number !== undefined ? bank_account_number || null : null,
    status || null,
    tss_exempt !== undefined ? (tss_exempt ? 1 : 0) : null,
    isr_exempt !== undefined ? (isr_exempt ? 1 : 0) : null,
    notes !== undefined ? notes || null : null,
    emp.id,
    cid
  );

  audit(req, 'update', 'payroll_employee', emp.id, { status: status || emp.status, salary_changed: nextSalary !== null });
  res.json(get('SELECT * FROM employees WHERE id=? AND company_id=?', emp.id, cid));
}));

// Eliminar o archivar empleado
payroll.delete('/employees/:id', atomic((req, res) => {
  const cid = req.cid;
  const emp = get('SELECT * FROM employees WHERE id=? AND company_id=?', req.params.id, cid);
  if (!emp) throw new HttpError(404, 'Colaborador no encontrado');

  const hasHistory = get('SELECT 1 FROM payroll_items WHERE employee_id=? AND company_id=? LIMIT 1', emp.id, cid);
  if (hasHistory) {
    // Si ya tiene pagos procesados, no se borra físicamente para preservar integridad contable
    run("UPDATE employees SET status='inactivo', updated_at=datetime('now') WHERE id=? AND company_id=?", emp.id, cid);
    return res.json({ message: 'El colaborador tiene historial de nóminas procesadas. Se marcó como inactivo.' });
  }

  run('DELETE FROM payroll_novelties WHERE employee_id=? AND company_id=?', emp.id, cid);
  run('DELETE FROM employees WHERE id=? AND company_id=?', emp.id, cid);
  res.json({ message: 'Colaborador eliminado con éxito.' });
}));

// ==========================================
// NOVEDADES E INCIDENCIAS (Horas extras, bonos, préstamos)
// ==========================================

payroll.get('/novelties', (req, res) => {
  const cid = req.cid;
  const employeeId = req.query.employee_id;
  const periodId = req.query.period_id;
  const unappliedOnly = req.query.unapplied === '1';

  let sql = `SELECT n.*, e.first_name, e.last_name, e.identification, e.job_title 
             FROM payroll_novelties n 
             JOIN employees e ON e.id = n.employee_id 
             WHERE n.company_id=?`;
  const params = [cid];

  if (employeeId) {
    sql += ' AND n.employee_id=?';
    params.push(employeeId);
  }
  if (periodId) {
    sql += ' AND n.period_id=?';
    params.push(periodId);
  }
  if (unappliedOnly) {
    sql += ' AND n.applied=0';
  }

  sql += ' ORDER BY n.id DESC';
  res.json(all(sql, ...params));
});

payroll.post('/novelties', atomic((req, res) => {
  const cid = req.cid;
  const { employee_id, period_id, type, description, hours = 0, amount = 0 } = req.body;

  if (!employee_id) throw new HttpError(400, 'El colaborador es obligatorio');
  if (!type) throw new HttpError(400, 'El tipo de novedad es obligatorio');
  oneOf(type, NOVELTY_TYPES, 'Tipo de novedad');
  const noveltyHours = boundedNumber(hours, 'Horas', { min: 0, max: 744 });
  const noveltyAmount = boundedNumber(amount, 'Monto', { min: 0, max: 100000000 });
  if (period_id) ownPeriod(cid, period_id);
  clean(description, 'Descripción', 200);

  const emp = get('SELECT * FROM employees WHERE id=? AND company_id=?', employee_id, cid);
  if (!emp) throw new HttpError(404, 'Colaborador no encontrado');

  let calculatedAmount = noveltyAmount;

  // Si se ingresan horas extras pero no el monto, calcularlo con el sueldo del colaborador
  if (type === 'overtime_35' && noveltyHours > 0 && !noveltyAmount) {
    const ot = calculateOvertime(emp.salary_monthly, noveltyHours, 0);
    calculatedAmount = ot.amount35;
  } else if (type === 'overtime_100' && noveltyHours > 0 && !noveltyAmount) {
    const ot = calculateOvertime(emp.salary_monthly, 0, noveltyHours);
    calculatedAmount = ot.amount100;
  }

  const id = insert('payroll_novelties', {
    company_id: cid,
    employee_id,
    period_id: period_id || null,
    type,
    description: description || `Novedad ${type}`,
    hours: noveltyHours,
    amount: round2(calculatedAmount),
    applied: 0,
  });

  res.status(201).json(get('SELECT * FROM payroll_novelties WHERE id=? AND company_id=?', id, cid));
}));

payroll.delete('/novelties/:id', atomic((req, res) => {
  const row = get('SELECT * FROM payroll_novelties WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!row) throw new HttpError(404, 'Novedad no encontrada');
  if (row.applied) throw new HttpError(400, 'No se puede eliminar una novedad que ya fue aplicada en una nómina procesada.');
  run('DELETE FROM payroll_novelties WHERE id=? AND company_id=?', row.id, req.cid);
  res.json({ ok: true });
}));

// ==========================================
// PERÍODOS DE NÓMINA (Procesamiento y Aprobación)
// ==========================================

payroll.get('/periods', (req, res) => {
  const periods = all(
    'SELECT * FROM payroll_periods WHERE company_id=? ORDER BY start_date DESC, id DESC',
    req.cid
  );
  res.json(periods);
});

payroll.get('/periods/:id', (req, res) => {
  const period = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!period) throw new HttpError(404, 'Período de nómina no encontrado');

  const items = all(
    `SELECT i.*, e.first_name, e.last_name, e.identification, e.nss, e.job_title, e.department, e.bank_name, e.bank_account_number, e.payment_method
     FROM payroll_items i
     JOIN employees e ON e.id = i.employee_id
     WHERE i.period_id=? AND i.company_id=?
     ORDER BY e.first_name ASC, e.last_name ASC`,
    period.id,
    req.cid
  );

  res.json({
    ...period,
    items,
  });
});

// Crear período de nómina
payroll.post('/periods', atomic((req, res) => {
  const cid = req.cid;
  const {
    name,
    frequency = 'quincenal',
    start_date,
    end_date,
    payment_date,
  } = req.body;

  if (!name) throw new HttpError(400, 'El nombre del período es obligatorio');
  if (!start_date || !end_date) throw new HttpError(400, 'Las fechas de inicio y fin son obligatorias');
  oneOf(frequency, PERIOD_FREQUENCIES, 'Frecuencia');
  isoDate(start_date, 'Fecha de inicio'); isoDate(end_date, 'Fecha de fin');
  if (payment_date) isoDate(payment_date, 'Fecha de pago');
  if (end_date < start_date) throw new HttpError(400, 'La fecha de fin no puede ser anterior al inicio.');
  clean(name, 'Nombre del período', 120);

  const id = insert('payroll_periods', {
    company_id: cid,
    name: String(name).trim(),
    frequency,
    start_date,
    end_date,
    payment_date: payment_date || end_date,
    status: 'draft',
    created_by: req.user?.id || null,
  });

  audit(req, 'create', 'payroll_period', id, { frequency, start_date, end_date });
  res.status(201).json(get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', id, cid));
}));

// Generar líneas de nómina automáticamente para el período
payroll.post('/periods/:id/generate', atomic((req, res) => {
  const cid = req.cid;
  const period = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', req.params.id, cid);
  if (!period) throw new HttpError(404, 'Período no encontrado');
  if (period.status !== 'draft') throw new HttpError(400, 'Solo se pueden regenerar nóminas en estado borrador.');

  // Eliminar líneas anteriores si existían
  run('DELETE FROM payroll_items WHERE period_id=? AND company_id=?', period.id, cid);

  // Seleccionar empleados activos
  const employees = all("SELECT * FROM employees WHERE company_id=? AND status='activo'", cid);

  let totalGross = 0;
  let totalTssEmp = 0;
  let totalIsrEmp = 0;
  let totalOtherDed = 0;
  let totalNet = 0;
  let totalTssPatronal = 0;
  let totalInfotepPatronal = 0;

  const isBiweekly = period.frequency === 'quincenal';

  for (const emp of employees) {
    // Si la frecuencia del período no coincide con la del empleado y no es nómina extraordinaria, se puede filtrar o prorratear
    const monthlySalary = emp.salary_monthly;
    const baseSalary = isBiweekly ? monthlySalary / 2 : monthlySalary;

    // Buscar novedades pendientes para este colaborador
    const novelties = all(
      `SELECT * FROM payroll_novelties 
       WHERE company_id=? AND employee_id=? AND applied=0 AND (period_id IS NULL OR period_id=?)`,
      cid,
      emp.id,
      period.id
    );

    let ot35Hours = 0;
    let ot35Amount = 0;
    let ot100Hours = 0;
    let ot100Amount = 0;
    let commissions = 0;
    let bonuses = 0;
    let otherIncome = 0;
    let advanceDed = 0;
    let otherDed = 0;

    for (const nov of novelties) {
      if (nov.type === 'overtime_35') {
        ot35Hours += nov.hours || 0;
        ot35Amount += nov.amount || 0;
      } else if (nov.type === 'overtime_100') {
        ot100Hours += nov.hours || 0;
        ot100Amount += nov.amount || 0;
      } else if (nov.type === 'commission') {
        commissions += nov.amount || 0;
      } else if (nov.type === 'bonus') {
        bonuses += nov.amount || 0;
      } else if (nov.type === 'other_earning') {
        otherIncome += nov.amount || 0;
      } else if (nov.type === 'advance') {
        advanceDed += nov.amount || 0;
      } else if (nov.type === 'deduction' || nov.type === 'absence') {
        otherDed += nov.amount || 0;
      }
    }

    // Calcular con el motor TSS & ISR oficial
    const line = computePayrollLine({
      baseSalary,
      periodType: isBiweekly ? 'biweekly' : 'monthly',
      daysWorked: isBiweekly ? 15 : DOMINICAN_MONTH_DAYS,
      overtimeHours35: ot35Hours,
      overtimeHours100: ot100Hours,
      commissions,
      bonuses,
      otherIncome,
      advanceDeductions: advanceDed,
      otherDeductions: otherDed,
    });

    // Ajustar si está exento de TSS o ISR
    if (emp.tss_exempt) {
      line.sfsEmployee = 0;
      line.afpEmployee = 0;
      line.sfsEmployer = 0;
      line.afpEmployer = 0;
      line.srlEmployer = 0;
      line.infotepEmployer = 0;
      line.employerCostTotal = 0;
      line.deductionsTotal = line.isrEmployee + line.advanceDeductions + line.otherDeductions;
      line.netSalary = round2(line.grossTotal - line.deductionsTotal);
    }

    if (emp.isr_exempt) {
      line.isrEmployee = 0;
      line.deductionsTotal = (emp.tss_exempt ? 0 : (line.sfsEmployee + line.afpEmployee)) + line.advanceDeductions + line.otherDeductions;
      line.netSalary = round2(line.grossTotal - line.deductionsTotal);
    }

    insert('payroll_items', {
      period_id: period.id,
      employee_id: emp.id,
      company_id: cid,
      base_salary: round2(baseSalary),
      days_worked: isBiweekly ? 15 : DOMINICAN_MONTH_DAYS,
      ordinary_salary: line.baseSalary,
      overtime_hours_35: line.overtimeHours35,
      overtime_amount_35: line.overtimeAmount35,
      overtime_hours_100: line.overtimeHours100,
      overtime_amount_100: line.overtimeAmount100,
      commissions: line.commissions,
      bonuses: line.bonuses,
      other_earnings: line.otherIncome,
      gross_salary: line.grossTotal,
      sfs_employee: line.sfsEmployee,
      afp_employee: line.afpEmployee,
      total_tss_employee: round2(line.sfsEmployee + line.afpEmployee),
      isr_employee: line.isrEmployee,
      advance_deductions: line.advanceDeductions,
      loan_deductions: 0,
      other_deductions: line.otherDeductions,
      total_deductions: line.deductionsTotal,
      net_salary: line.netSalary,
      sfs_employer: line.sfsEmployer,
      afp_employer: line.afpEmployer,
      srl_employer: line.srlEmployer,
      infotep_employer: line.infotepEmployer,
      total_employer_cost: line.employerCostTotal,
    });

    totalGross += line.grossTotal;
    totalTssEmp += (line.sfsEmployee + line.afpEmployee);
    totalIsrEmp += line.isrEmployee;
    totalOtherDed += (line.advanceDeductions + line.otherDeductions);
    totalNet += line.netSalary;
    totalTssPatronal += (line.sfsEmployer + line.afpEmployer + line.srlEmployer);
    totalInfotepPatronal += line.infotepEmployer;

    // Marcar novedades como aplicadas
    if (novelties.length > 0) {
      const ids = novelties.map((n) => n.id);
      run(`UPDATE payroll_novelties SET applied=1, period_id=? WHERE id IN (${ids.join(',')}) AND company_id=?`, period.id, cid);
    }
  }

  // Actualizar totales en el período
  run(
    `UPDATE payroll_periods SET
      total_gross=?,
      total_tss_employee=?,
      total_isr_employee=?,
      total_other_deductions=?,
      total_net=?,
      total_tss_employer=?,
      total_infotep_employer=?
    WHERE id=? AND company_id=?`,
    round2(totalGross),
    round2(totalTssEmp),
    round2(totalIsrEmp),
    round2(totalOtherDed),
    round2(totalNet),
    round2(totalTssPatronal),
    round2(totalInfotepPatronal),
    period.id,
    cid
  );

  const updatedPeriod = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', period.id, cid);
  const items = all('SELECT * FROM payroll_items WHERE period_id=? AND company_id=? ORDER BY id ASC', period.id, cid);

  res.json({
    ...updatedPeriod,
    items,
    message: `Nómina calculada exitosamente para ${employees.length} colaboradores.`,
  });
}));

// Aprobar período de nómina y generar asiento contable
payroll.post('/periods/:id/approve', atomic((req, res) => {
  const cid = req.cid;
  const period = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', req.params.id, cid);
  if (!period) throw new HttpError(404, 'Período no encontrado');
  if (period.status === 'approved' || period.status === 'paid') {
    throw new HttpError(400, 'Esta nómina ya fue aprobada.');
  }

  const itemsCount = get('SELECT COUNT(*) AS total FROM payroll_items WHERE period_id=? AND company_id=?', period.id, cid)?.total || 0;
  if (itemsCount === 0) {
    throw new HttpError(400, 'La nómina no tiene líneas calculadas. Genere los cálculos antes de aprobar.');
  }

  // Aprobación y asiento contable son una sola operación: si el asiento falla (período cerrado, no cuadra), no se aprueba.
  run(
    `UPDATE payroll_periods SET status='approved', approved_at=datetime('now') WHERE id=? AND company_id=?`,
    period.id,
    cid
  );
  const entryId = post(cid, 'payroll_period', period.id);
  if (!entryId) throw new HttpError(400, 'No se pudo generar el asiento contable de la nómina.');
  run('UPDATE payroll_periods SET journal_entry_id=? WHERE id=? AND company_id=?', entryId, period.id, cid);
  audit(req, 'approve', 'payroll_period', period.id, { journal_entry_id: entryId, total_net: period.total_net });

  res.json({
    ok: true,
    message: 'Nómina aprobada y contabilizada correctamente.',
    journal_entry_id: entryId,
    period: get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', period.id, cid),
  });
}));

// Revertir aprobación a borrador
payroll.post('/periods/:id/unapprove', atomic((req, res) => {
  const cid = req.cid;
  const period = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', req.params.id, cid);
  if (!period) throw new HttpError(404, 'Período no encontrado');
  if (period.status === 'draft') throw new HttpError(400, 'La nómina ya está en borrador.');
  if (period.status !== 'approved') throw new HttpError(400, 'Solo se puede devolver a borrador una nómina aprobada que no se haya pagado.');

  run(
    `UPDATE payroll_periods SET status='draft', approved_at=NULL, journal_entry_id=NULL WHERE id=? AND company_id=?`,
    period.id,
    cid
  );
  // El libro retira su propio asiento y se niega si el período contable está cerrado.
  post(cid, 'payroll_period', period.id);
  audit(req, 'unapprove', 'payroll_period', period.id, {});

  res.json({
    ok: true,
    message: 'Nómina devuelta a borrador. El asiento contable fue retirado.',
    period: get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', period.id, cid),
  });
}));

// Eliminar período borrador
payroll.delete('/periods/:id', atomic((req, res) => {
  const cid = req.cid;
  const period = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', req.params.id, cid);
  if (!period) throw new HttpError(404, 'Período no encontrado');
  if (period.status !== 'draft') throw new HttpError(400, 'Solo se pueden eliminar nóminas en estado borrador.');

  // Desmarcar novedades asociadas
  run('UPDATE payroll_novelties SET applied=0, period_id=NULL WHERE period_id=? AND company_id=?', period.id, cid);
  run('DELETE FROM payroll_items WHERE period_id=? AND company_id=?', period.id, cid);
  run('DELETE FROM payroll_periods WHERE id=? AND company_id=?', period.id, cid);

  res.json({ ok: true, message: 'Período eliminado.' });
}));

// ==========================================
// EXPORTACIÓN DE ARCHIVO BANCARIO (DISPERSIÓN)
// Popular, Banreservas, BHD
// ==========================================

payroll.get('/periods/:id/bank-file', (req, res) => {
  const cid = req.cid;
  const bank = String(req.query.bank || 'popular').toLowerCase();
  const period = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', req.params.id, cid);
  if (!period) throw new HttpError(404, 'Período no encontrado');

  const items = all(
    `SELECT i.*, e.first_name, e.last_name, e.identification, e.bank_name, e.bank_account_number, e.bank_account_type
     FROM payroll_items i
     JOIN employees e ON e.id = i.employee_id
     WHERE i.period_id=? AND i.company_id=? AND i.net_salary > 0
     ORDER BY e.first_name ASC`,
    period.id,
    cid
  );

  const company = get('SELECT * FROM companies WHERE id=?', cid);
  let content = '';
  const dateFormatted = (period.payment_date || '').replace(/-/g, '');

  if (bank.includes('banreservas')) {
    // Banreservas formato texto estándar
    content += `H|${company?.rnc || '000000000'}|${company?.name || 'EMPRESA'}|${dateFormatted}|${items.length}|${round2(period.total_net)}\n`;
    for (const item of items) {
      const acc = String(item.bank_account_number || '').replace(/\D/g, '').padEnd(16, ' ');
      const amount = String(item.net_salary.toFixed(2)).padStart(12, '0');
      const name = `${item.first_name} ${item.last_name}`.slice(0, 30).padEnd(30, ' ');
      const id = String(item.identification || '').padEnd(11, ' ');
      content += `D|${acc}|DOP|${amount}|${id}|${name}|NOMINA\n`;
    }
  } else if (bank.includes('bhd')) {
    // BHD León formato TXT
    content += `HEADER,${company?.rnc || ''},${dateFormatted},${items.length},${round2(period.total_net)}\n`;
    for (const item of items) {
      const acc = String(item.bank_account_number || '').trim();
      const amount = item.net_salary.toFixed(2);
      const name = `${item.first_name} ${item.last_name}`.replace(/,/g, '');
      content += `${acc},${item.identification},${name},${amount},PAGO NOMINA\n`;
    }
  } else {
    // Banco Popular Dominicano (Internet Banking Empresarial TXT)
    // Registro Cabecera / Detalle estándar
    const pad = (s, l) => String(s || '').slice(0, l).padEnd(l, ' ');
    const padNum = (n, l) => String(n || '').padStart(l, '0');
    content += `01${pad(company?.rnc, 11)}${pad(company?.name, 35)}${dateFormatted}${padNum(items.length, 6)}${padNum(Math.round(period.total_net * 100), 13)}\n`;
    for (const item of items) {
      const acc = padNum(String(item.bank_account_number || '').replace(/\D/g, ''), 15);
      const cents = padNum(Math.round(item.net_salary * 100), 11);
      const name = pad(`${item.first_name} ${item.last_name}`, 35);
      const ced = pad(item.identification, 11);
      content += `02${acc}${cents}${ced}${name}NOMINA\n`;
    }
  }

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="dispersion_${bank}_${period.id}_${dateFormatted}.txt"`);
  res.send(content);
});

// ==========================================
// REPORTE RESUMEN TSS (SUIR)
// ==========================================

payroll.get('/periods/:id/tss-report', (req, res) => {
  const cid = req.cid;
  const period = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', req.params.id, cid);
  if (!period) throw new HttpError(404, 'Período no encontrado');

  const items = all(
    `SELECT i.*, e.first_name, e.last_name, e.identification, e.nss
     FROM payroll_items i
     JOIN employees e ON e.id = i.employee_id
     WHERE i.period_id=? AND i.company_id=?
     ORDER BY e.first_name ASC`,
    period.id,
    cid
  );

  const lines = items.map((i) => ({
    employee_name: `${i.first_name} ${i.last_name}`,
    identification: i.identification,
    nss: i.nss || 'N/D',
    gross_salary: i.gross_salary,
    sfs_employee: i.sfs_employee,
    afp_employee: i.afp_employee,
    total_employee_tss: round2(i.sfs_employee + i.afp_employee),
    sfs_employer: i.sfs_employer,
    afp_employer: i.afp_employer,
    srl_employer: i.srl_employer,
    infotep_employer: i.infotep_employer,
    total_employer_tss: i.total_employer_cost,
    total_tss_line: round2(i.sfs_employee + i.afp_employee + i.total_employer_cost),
  }));

  res.json({
    period,
    summary: {
      total_employees: items.length,
      total_gross: period.total_gross,
      total_employee_tss: period.total_tss_employee,
      total_employer_tss: period.total_tss_employer,
      total_infotep: period.total_infotep_employer,
      grand_total_tss: round2(period.total_tss_employee + period.total_tss_employer + period.total_infotep_employer),
    },
    lines,
  });
});

// ==========================================
// CALCULADORA DE PRESTACIONES LABORALES (Ley 16-92)
// ==========================================

payroll.post('/settlements/calculate', atomic((req, res) => {
  const {
    hire_date,
    termination_date,
    monthly_salary,
    termination_type = 'dismissal_without_cause',
    worked_months_this_year,
    taken_vacations = false,
    given_notice = false,
  } = req.body;

  if (!hire_date || !termination_date) {
    throw new HttpError(400, 'Las fechas de inicio y salida son obligatorias.');
  }
  if (!monthly_salary || Number(monthly_salary) <= 0) {
    throw new HttpError(400, 'El salario ordinario mensual debe ser mayor a cero.');
  }
  money(monthly_salary, 'Salario mensual');
  isoDate(hire_date, 'Fecha de ingreso'); isoDate(termination_date, 'Fecha de salida');

  const result = calculateLaborSettlement({
    hireDate: hire_date,
    terminationDate: termination_date,
    monthlySalary: Number(monthly_salary),
    terminationType: termination_type,
    workedMonthsThisYear: Number(worked_months_this_year) || 0,
    takenVacations: Boolean(taken_vacations),
    givenNotice: Boolean(given_notice),
  });

  res.json(result);
}));

// Guardar liquidación laboral
payroll.post('/settlements', atomic((req, res) => {
  const cid = req.cid;
  const {
    employee_id,
    termination_date,
    monthly_salary,
    reason = 'desahucio_empleador',
    worked_months_this_year,
    taken_vacations = false,
    given_notice = false,
    notes,
  } = req.body;

  if (!employee_id) throw new HttpError(400, 'El colaborador es obligatorio');
  const emp = get('SELECT * FROM employees WHERE id=? AND company_id=?', employee_id, cid);
  if (!emp) throw new HttpError(404, 'Colaborador no encontrado');
  if (!Object.hasOwn(SETTLEMENT_TYPES, reason)) throw new HttpError(400, 'Motivo de terminación: valor no permitido.');
  const exitDate = termination_date ? isoDate(termination_date, 'Fecha de salida') : new Date().toISOString().slice(0, 10);
  if (exitDate < emp.hire_date) throw new HttpError(400, 'La fecha de salida no puede ser anterior al ingreso.');
  const salary = monthly_salary === undefined || monthly_salary === null || monthly_salary === ''
    ? Number(emp.salary_monthly)
    : money(monthly_salary, 'Salario mensual');
  if (!(salary > 0)) throw new HttpError(400, 'El salario ordinario mensual debe ser mayor a cero.');
  clean(notes, 'Notas', 1000);

  // Importes calculados aquí con el mismo motor del cálculo previo: lo que llegue en el cuerpo no se usa.
  const calc = calculateLaborSettlement({
    hireDate: emp.hire_date,
    terminationDate: exitDate,
    monthlySalary: salary,
    terminationType: SETTLEMENT_TYPES[reason],
    workedMonthsThisYear: boundedNumber(worked_months_this_year ?? 0, 'Meses trabajados', { min: 0, max: 12 }),
    takenVacations: Boolean(taken_vacations),
    givenNotice: Boolean(given_notice),
  });

  const id = insert('labor_settlements', {
    company_id: cid,
    employee_id: emp.id,
    hire_date: emp.hire_date,
    termination_date: exitDate,
    monthly_salary: salary,
    daily_salary: calc.dailySalary,
    reason,
    includes_preaviso: calc.noticeDays > 0 ? 1 : 0,
    days_preaviso: calc.noticeDays,
    amount_preaviso: calc.noticeAmount,
    includes_cesantia: calc.severanceDays > 0 ? 1 : 0,
    days_cesantia: calc.severanceDays,
    amount_cesantia: calc.severanceAmount,
    vacation_days_pending: calc.vacationDays,
    amount_vacations: calc.vacationAmount,
    amount_christmas_salary: calc.xmasSalaryAmount,
    total_settlement: calc.totalSettlement,
    status: 'calculated',
    notes: notes || null,
  });

  run("UPDATE employees SET status='liquidado', termination_date=?, updated_at=datetime('now') WHERE id=? AND company_id=?", exitDate, emp.id, cid);
  audit(req, 'create', 'labor_settlement', id, { employee_id: emp.id, reason, total_settlement: calc.totalSettlement });
  res.status(201).json(get('SELECT * FROM labor_settlements WHERE id=? AND company_id=?', id, cid));
}));

payroll.get('/settlements', (req, res) => {
  const list = all(
    `SELECT s.*, e.first_name, e.last_name, e.identification, e.job_title
     FROM labor_settlements s
     JOIN employees e ON e.id = s.employee_id
     WHERE s.company_id=?
     ORDER BY s.id DESC`,
    req.cid
  );
  res.json(list);
});

// ==========================================
// SALARIO DE NAVIDAD (REGALÍA PASCUAL - LEY 16-92)
// ==========================================

payroll.get('/christmas/preview', (req, res) => {
  const cid = req.cid;
  const targetYear = Number(req.query.year) || new Date().getFullYear();

  const employees = all(
    "SELECT * FROM employees WHERE company_id=? AND status IN ('activo', 'licencia', 'liquidado') ORDER BY first_name ASC",
    cid
  );

  const calculations = employees.map((emp) => {
    const periodItems = all(
      `SELECT i.* FROM payroll_items i
       JOIN payroll_periods p ON p.id = i.period_id AND p.company_id=?
       WHERE i.company_id=? AND i.employee_id=? AND strftime('%Y', p.start_date)=? AND p.status='approved'`,
      cid,
      cid,
      emp.id,
      String(targetYear)
    );
    return calculateChristmasSalary(emp, periodItems, targetYear);
  });

  const totalOrdinarySalary = round2(calculations.reduce((acc, c) => acc + c.totalOrdinarySalary, 0));
  const totalChristmasSalary = round2(calculations.reduce((acc, c) => acc + c.christmasSalary, 0));

  res.json({
    year: targetYear,
    totalEmployees: calculations.length,
    totalOrdinarySalary,
    totalChristmasSalary,
    employees: calculations,
  });
});

payroll.post('/christmas/generate', atomic((req, res) => {
  const cid = req.cid;
  const targetYear = boundedNumber(req.body.year ?? new Date().getFullYear(), 'Año', { min: 1990, max: 2100, integer: true });
  const paymentDate = isoDate(req.body.payment_date || `${targetYear}-12-15`, 'Fecha de pago');

  const existing = get(
    `SELECT * FROM payroll_periods 
     WHERE company_id=? AND frequency='extraordinaria' AND strftime('%Y', start_date)=? AND status != 'void'`,
    cid,
    String(targetYear)
  );

  if (existing) {
    throw new HttpError(400, `Ya existe una nómina extraordinaria de Regalía Pascual para el año ${targetYear} (#${existing.id}).`);
  }

  const employees = all(
    "SELECT * FROM employees WHERE company_id=? AND status IN ('activo', 'licencia') ORDER BY first_name ASC",
    cid
  );

  if (employees.length === 0) {
    throw new HttpError(400, 'No hay empleados activos para generar la nómina de Regalía Pascual.');
  }

  const periodId = insert('payroll_periods', {
    company_id: cid,
    name: `Regalía Pascual (Salario 13) - Año ${targetYear}`,
    frequency: 'extraordinaria',
    start_date: `${targetYear}-01-01`,
    end_date: `${targetYear}-12-31`,
    payment_date: paymentDate,
    status: 'draft',
    total_gross: 0,
    total_tss_employee: 0,
    total_isr_employee: 0,
    total_other_deductions: 0,
    total_net: 0,
    total_tss_employer: 0,
    total_infotep_employer: 0,
    created_by: req.user?.id || null,
  });

  let totalGross = 0;

  for (const emp of employees) {
    const periodItems = all(
      `SELECT i.* FROM payroll_items i
       JOIN payroll_periods p ON p.id = i.period_id AND p.company_id=?
       WHERE i.company_id=? AND i.employee_id=? AND strftime('%Y', p.start_date)=? AND p.status='approved'`,
      cid,
      cid,
      emp.id,
      String(targetYear)
    );

    const calc = calculateChristmasSalary(emp, periodItems, targetYear);
    const xmasAmount = calc.christmasSalary;

    if (xmasAmount > 0) {
      insert('payroll_items', {
        period_id: periodId,
        employee_id: emp.id,
        company_id: cid,
        base_salary: Number(emp.salary_monthly || 0),
        days_worked: 30,
        ordinary_salary: xmasAmount,
        overtime_hours_35: 0,
        overtime_amount_35: 0,
        overtime_hours_100: 0,
        overtime_amount_100: 0,
        commissions: 0,
        bonuses: 0,
        other_earnings: 0,
        gross_salary: xmasAmount,
        sfs_employee: 0,
        afp_employee: 0,
        total_tss_employee: 0,
        isr_employee: 0,
        advance_deductions: 0,
        loan_deductions: 0,
        other_deductions: 0,
        total_deductions: 0,
        net_salary: xmasAmount,
        sfs_employer: 0,
        afp_employer: 0,
        srl_employer: 0,
        infotep_employer: 0,
        total_employer_cost: 0,
        notes: 'Salario de Navidad Ley 16-92 (Exento de TSS e ISR)',
      });
      totalGross += xmasAmount;
    }
  }

  totalGross = round2(totalGross);

  run(
    `UPDATE payroll_periods SET total_gross=?, total_net=? WHERE id=? AND company_id=?`,
    totalGross,
    totalGross,
    periodId,
    cid
  );

  const created = get('SELECT * FROM payroll_periods WHERE id=? AND company_id=?', periodId, cid);
  res.status(201).json(created);
}));

// ==========================================
// REPORTES FISCALES Y LABORALES (DGII, SIRLA, TSS)
// ==========================================

// DGII: Reporte IR-3 y Anexo IR-4 (Retenciones de Asalariados)
payroll.get('/reports/dgii-ir3', (req, res) => {
  const cid = req.cid;
  const month = req.query.month || new Date().toISOString().slice(0, 7); // YYYY-MM
  const format = req.query.format || 'json';

  const company = get('SELECT * FROM companies WHERE id=?', cid);

  // Obtener todos los items de nómina aprobados pagados en ese mes
  const items = all(
    `SELECT i.*, e.first_name, e.last_name, e.identification, e.nss, e.job_title
     FROM payroll_items i
     JOIN payroll_periods p ON p.id = i.period_id AND p.company_id=?
     JOIN employees e ON e.id = i.employee_id AND e.company_id=?
     WHERE i.company_id=? AND p.status='approved' AND strftime('%Y-%m', p.payment_date)=?
     ORDER BY e.first_name ASC`,
    cid,
    cid,
    cid,
    month
  );

  // Agrupar por empleado
  const employeeMap = new Map();
  for (const it of items) {
    const key = it.employee_id;
    if (!employeeMap.has(key)) {
      employeeMap.set(key, {
        employee_id: it.employee_id,
        identification: it.identification,
        first_name: it.first_name,
        last_name: it.last_name,
        nss: it.nss || '',
        job_title: it.job_title,
        gross_salary: 0,
        sfs_employee: 0,
        afp_employee: 0,
        total_tss: 0,
        isr_withheld: 0,
        other_deductions: 0,
        net_salary: 0,
      });
    }
    const agg = employeeMap.get(key);
    agg.gross_salary = round2(agg.gross_salary + it.gross_salary);
    agg.sfs_employee = round2(agg.sfs_employee + it.sfs_employee);
    agg.afp_employee = round2(agg.afp_employee + it.afp_employee);
    agg.total_tss = round2(agg.total_tss + it.total_tss_employee);
    agg.isr_withheld = round2(agg.isr_withheld + it.isr_employee);
    agg.other_deductions = round2(agg.other_deductions + it.other_deductions);
    agg.net_salary = round2(agg.net_salary + it.net_salary);
  }

  const ir4Lines = Array.from(employeeMap.values()).map((emp) => {
    const taxableBase = Math.max(0, round2(emp.gross_salary - emp.total_tss));
    return {
      ...emp,
      taxable_base: taxableBase,
    };
  });

  const totalGross = round2(ir4Lines.reduce((acc, l) => acc + l.gross_salary, 0));
  const totalTss = round2(ir4Lines.reduce((acc, l) => acc + l.total_tss, 0));
  const totalTaxableBase = round2(ir4Lines.reduce((acc, l) => acc + l.taxable_base, 0));
  const totalIsrWithheld = round2(ir4Lines.reduce((acc, l) => acc + l.isr_withheld, 0));

  if (format === 'csv') {
    let csv = 'RNC_CEDULA,NOMBRES,APELLIDOS,REMUNERACION_BRUTA,RETENCION_SFS,RETENCION_AFP,TOTAL_TSS,RENTA_NETA_IMPONIBLE,ISR_RETENIDO\r\n';
    for (const line of ir4Lines) {
      csv += `"${line.identification}","${line.first_name}","${line.last_name}",${line.gross_salary},${line.sfs_employee},${line.afp_employee},${line.total_tss},${line.taxable_base},${line.isr_withheld}\r\n`;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="DGII_IR4_${month.replace('-', '')}.csv"`);
    return res.send(csv);
  }

  res.json({
    company: {
      name: company?.name || '',
      rnc: company?.rnc || '',
    },
    period: month,
    period_fiscal: month.replace('-', ''),
    employee_count: ir4Lines.length,
    total_gross: totalGross,
    total_tss: totalTss,
    total_taxable_base: totalTaxableBase,
    total_isr_withheld: totalIsrWithheld,
    lines: ir4Lines,
  });
});

// SIRLA: Planilla de Personal Fijo DGT-3 (Ministerio de Trabajo)
payroll.get('/reports/dgt3', (req, res) => {
  const cid = req.cid;
  const year = req.query.year || new Date().getFullYear();
  const format = req.query.format || 'json';

  const company = get('SELECT * FROM companies WHERE id=?', cid);
  const employees = all(
    "SELECT * FROM employees WHERE company_id=? AND status='activo' ORDER BY first_name ASC",
    cid
  );

  const dgt3List = employees.map((emp) => {
    const dailySalary = round2(emp.salary_monthly / DOMINICAN_MONTH_DAYS);
    const hourlySalary = round2(dailySalary / 8);
    return {
      identification: emp.identification,
      first_name: emp.first_name,
      last_name: emp.last_name,
      nacionalidad: 'Dominicana',
      sexo: 'M',
      job_title: emp.job_title,
      department: emp.department || 'General',
      hire_date: emp.hire_date,
      salary_monthly: emp.salary_monthly,
      salary_daily: dailySalary,
      salary_hourly: hourlySalary,
      weekly_hours: 44,
      schedule: 'Lunes a Viernes 8:00 AM - 5:00 PM / Sábado 8:00 AM - 12:00 PM',
      shift: 'Diurno',
    };
  });

  if (format === 'csv') {
    let csv = 'RNC_EMPRESA,CEDULA,NOMBRES,APELLIDOS,NACIONALIDAD,CARGO,FECHA_INGRESO,SALARIO_MENSUAL,SALARIO_DIARIO,HORAS_SEMANALES,TURNO\r\n';
    for (const d of dgt3List) {
      csv += `"${company?.rnc || ''}","${d.identification}","${d.first_name}","${d.last_name}","${d.nacionalidad}","${d.job_title}","${d.hire_date}",${d.salary_monthly},${d.salary_daily},${d.weekly_hours},"${d.shift}"\r\n`;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="SIRLA_DGT3_${year}.csv"`);
    return res.send(csv);
  }

  res.json({
    company: { name: company?.name, rnc: company?.rnc },
    year,
    employee_count: dgt3List.length,
    employees: dgt3List,
  });
});

// SIRLA: Novedades de Personal DGT-4 (Ministerio de Trabajo)
payroll.get('/reports/dgt4', (req, res) => {
  const cid = req.cid;
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  const format = req.query.format || 'json';

  const company = get('SELECT * FROM companies WHERE id=?', cid);

  const newHires = all(
    "SELECT * FROM employees WHERE company_id=? AND strftime('%Y-%m', hire_date)=?",
    cid,
    month
  );

  const terminations = all(
    "SELECT * FROM employees WHERE company_id=? AND termination_date IS NOT NULL AND strftime('%Y-%m', termination_date)=?",
    cid,
    month
  );

  const movements = [
    ...newHires.map((emp) => ({
      movement_type: 'Ingreso',
      identification: emp.identification,
      full_name: `${emp.first_name} ${emp.last_name}`,
      job_title: emp.job_title,
      date: emp.hire_date,
      salary_monthly: emp.salary_monthly,
    })),
    ...terminations.map((emp) => ({
      movement_type: 'Salida',
      identification: emp.identification,
      full_name: `${emp.first_name} ${emp.last_name}`,
      job_title: emp.job_title,
      date: emp.termination_date,
      salary_monthly: emp.salary_monthly,
    })),
  ];

  if (format === 'csv') {
    let csv = 'TIPO_MOVIMIENTO,CEDULA,NOMBRE_COMPLETO,CARGO,FECHA,SALARIO_MENSUAL\r\n';
    for (const m of movements) {
      csv += `"${m.movement_type}","${m.identification}","${m.full_name}","${m.job_title}","${m.date}",${m.salary_monthly}\r\n`;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="SIRLA_DGT4_${month.replace('-', '')}.csv"`);
    return res.send(csv);
  }

  res.json({
    company: { name: company?.name, rnc: company?.rnc },
    month,
    movements_count: movements.length,
    movements,
  });
});

// TSS SUIR: Archivo Plano de Novedades TXT
payroll.get('/reports/tss-novedades-txt', (req, res) => {
  const cid = req.cid;
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  const company = get('SELECT * FROM companies WHERE id=?', cid);
  const rncPadded = (company?.rnc || '').replace(/\D/g, '').padStart(11, '0');
  const periodFiscal = month.replace('-', '');

  const newHires = all(
    "SELECT * FROM employees WHERE company_id=? AND strftime('%Y-%m', hire_date)=?",
    cid,
    month
  );

  const terminations = all(
    "SELECT * FROM employees WHERE company_id=? AND termination_date IS NOT NULL AND strftime('%Y-%m', termination_date)=?",
    cid,
    month
  );

  let lines = [];
  // Encabezado TSS
  lines.push(`H|${rncPadded}|${periodFiscal}|NOV`);

  for (const emp of newHires) {
    const ced = emp.identification.replace(/\D/g, '').padStart(11, '0');
    const salaryFormatted = Math.round(emp.salary_monthly * 100).toString().padStart(11, '0');
    const dateFormatted = emp.hire_date.replace(/-/g, '');
    lines.push(`D|${ced}|01|${dateFormatted}|${salaryFormatted}`);
  }

  for (const emp of terminations) {
    const ced = emp.identification.replace(/\D/g, '').padStart(11, '0');
    const salaryFormatted = Math.round(emp.salary_monthly * 100).toString().padStart(11, '0');
    const dateFormatted = (emp.termination_date || '').replace(/-/g, '');
    lines.push(`D|${ced}|02|${dateFormatted}|${salaryFormatted}`);
  }

  const content = lines.join('\r\n') + '\r\n';
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="TSS_NOVEDADES_${periodFiscal}.txt"`);
  res.send(content);
});

// ==========================================
// VACACIONES Y LICENCIAS (LEY 16-92)
// ==========================================

payroll.get('/vacations', (req, res) => {
  const cid = req.cid;
  const empId = req.query.employee_id ? Number(req.query.employee_id) : null;

  let query = `
    SELECT v.*, e.first_name, e.last_name, e.identification, e.hire_date, e.job_title
    FROM employee_vacations v
    JOIN employees e ON e.id = v.employee_id AND e.company_id=?
    WHERE v.company_id=?
  `;
  const params = [cid, cid];
  if (empId) {
    query += ' AND v.employee_id=?';
    params.push(empId);
  }
  query += ' ORDER BY v.id DESC';

  const records = all(query, ...params);

  // También retornamos el balance de días para los empleados activos
  const activeEmployees = all(
    "SELECT id, first_name, last_name, identification, hire_date FROM employees WHERE company_id=? AND status='activo'",
    cid
  );

  const todayStr = new Date().toISOString().slice(0, 10);
  const balances = activeEmployees.map((emp) => {
    const ent = calculateVacationEntitlement(emp.hire_date, todayStr);
    const takenSum = get(
      "SELECT COALESCE(SUM(days_taken), 0) AS taken FROM employee_vacations WHERE employee_id=? AND company_id=? AND status != 'cancelada'",
      emp.id,
      cid
    )?.taken || 0;

    return {
      employee_id: emp.id,
      full_name: `${emp.first_name} ${emp.last_name}`,
      identification: emp.identification,
      hire_date: emp.hire_date,
      tenure_years: ent.tenure.years,
      tenure_months: ent.tenure.months,
      days_entitled: ent.daysEntitled,
      days_taken: takenSum,
      days_pending: Math.max(0, ent.daysEntitled - takenSum),
    };
  });

  res.json({ records, balances });
});

payroll.post('/vacations', atomic((req, res) => {
  const cid = req.cid;
  const { employee_id, year, days_taken, start_date, end_date, return_date, status, payment_status, notes } = req.body;

  const emp = get('SELECT * FROM employees WHERE id=? AND company_id=?', employee_id, cid);
  if (!emp) throw new HttpError(404, 'Colaborador no encontrado.');

  const targetYear = boundedNumber(year ?? new Date().getFullYear(), 'Año', { min: 1990, max: 2100, integer: true });
  const ent = calculateVacationEntitlement(emp.hire_date, `${targetYear}-12-31`);
  const vacationStatus = oneOf(status || 'aprobada', VACATION_STATUSES, 'Estado');
  const vacationPayment = oneOf(payment_status || 'pendiente', VACATION_PAYMENT, 'Estado de pago');
  const vacationDays = days_taken === undefined || days_taken === null || days_taken === '' ? ent.daysEntitled : boundedNumber(days_taken, 'Días tomados', { min: 0, max: 60, integer: true });
  for (const [value, label] of [[start_date, 'Fecha de inicio'], [end_date, 'Fecha de fin'], [return_date, 'Fecha de regreso']]) if (value) isoDate(value, label);
  clean(notes, 'Notas', 500);

  const id = insert('employee_vacations', {
    company_id: cid,
    employee_id: emp.id,
    year: targetYear,
    days_entitled: ent.daysEntitled,
    days_taken: vacationDays,
    start_date: start_date || null,
    end_date: end_date || null,
    return_date: return_date || null,
    status: vacationStatus,
    payment_status: vacationPayment,
    notes: notes || null,
  });

  res.status(201).json(get('SELECT * FROM employee_vacations WHERE id=? AND company_id=?', id, cid));
}));

payroll.delete('/vacations/:id', atomic((req, res) => {
  const cid = req.cid;
  const item = get('SELECT * FROM employee_vacations WHERE id=? AND company_id=?', req.params.id, cid);
  if (!item) throw new HttpError(404, 'Registro de vacaciones no encontrado.');
  run('DELETE FROM employee_vacations WHERE id=? AND company_id=?', item.id, cid);
  res.json({ ok: true });
}));

payroll.get('/leaves', (req, res) => {
  const cid = req.cid;
  const empId = req.query.employee_id ? Number(req.query.employee_id) : null;

  let query = `
    SELECT l.*, e.first_name, e.last_name, e.identification, e.job_title
    FROM employee_leaves l
    JOIN employees e ON e.id = l.employee_id AND e.company_id=?
    WHERE l.company_id=?
  `;
  const params = [cid, cid];
  if (empId) {
    query += ' AND l.employee_id=?';
    params.push(empId);
  }
  query += ' ORDER BY l.id DESC';

  const records = all(query, ...params);
  res.json(records);
});

payroll.post('/leaves', atomic((req, res) => {
  const cid = req.cid;
  const { employee_id, type, start_date, end_date, days, paid, subsidized_by_tss, notes } = req.body;

  const emp = get('SELECT * FROM employees WHERE id=? AND company_id=?', employee_id, cid);
  if (!emp) throw new HttpError(404, 'Colaborador no encontrado.');

  oneOf(type || 'medica', LEAVE_TYPES, 'Tipo de licencia');
  isoDate(start_date, 'Fecha de inicio'); isoDate(end_date, 'Fecha de fin');
  if (end_date < start_date) throw new HttpError(400, 'La fecha de fin no puede ser anterior al inicio.');
  const leaveDays = boundedNumber(days ?? 1, 'Días', { min: 1, max: 366, integer: true });
  clean(notes, 'Notas', 500);
  const id = insert('employee_leaves', {
    company_id: cid,
    employee_id: emp.id,
    type: type || 'medica',
    start_date,
    end_date,
    days: leaveDays,
    paid: paid ? 1 : 0,
    subsidized_by_tss: subsidized_by_tss ? 1 : 0,
    notes: notes || null,
  });

  res.status(201).json(get('SELECT * FROM employee_leaves WHERE id=? AND company_id=?', id, cid));
}));

payroll.delete('/leaves/:id', atomic((req, res) => {
  const cid = req.cid;
  const item = get('SELECT * FROM employee_leaves WHERE id=? AND company_id=?', req.params.id, cid);
  if (!item) throw new HttpError(404, 'Registro de licencia no encontrado.');
  run('DELETE FROM employee_leaves WHERE id=? AND company_id=?', item.id, cid);
  res.json({ ok: true });
}));

// ==========================================
// EXPEDIENTE DIGITAL & CARTAS LABORALES
// ==========================================

payroll.get('/documents', (req, res) => {
  const cid = req.cid;
  const empId = Number(req.query.employee_id);
  if (!empId) throw new HttpError(400, 'Se requiere employee_id.');

  const docs = all(
    'SELECT * FROM employee_documents WHERE employee_id=? AND company_id=? ORDER BY id DESC',
    empId,
    cid
  );
  res.json(docs);
});

payroll.post('/documents', atomic((req, res) => {
  const cid = req.cid;
  const { employee_id, title, document_type, file_name, file_size, notes } = req.body;

  const emp = get('SELECT * FROM employees WHERE id=? AND company_id=?', employee_id, cid);
  if (!emp) throw new HttpError(404, 'Colaborador no encontrado.');

  if (!title) throw new HttpError(400, 'El título del documento es obligatorio.');
  clean(title, 'Título', 200); clean(file_name, 'Nombre de archivo', 200); clean(notes, 'Notas', 500);
  oneOf(document_type || 'otro', DOCUMENT_TYPES, 'Tipo de documento');
  const documentSize = file_size === undefined || file_size === null || file_size === '' ? null : boundedNumber(file_size, 'Tamaño', { min: 0, max: 52428800 });

  const id = insert('employee_documents', {
    company_id: cid,
    employee_id: emp.id,
    title,
    document_type: document_type || 'otro',
    file_name: file_name || null,
    file_size: documentSize,
    notes: notes || null,
  });

  res.status(201).json(get('SELECT * FROM employee_documents WHERE id=? AND company_id=?', id, cid));
}));

payroll.delete('/documents/:id', atomic((req, res) => {
  const cid = req.cid;
  const doc = get('SELECT * FROM employee_documents WHERE id=? AND company_id=?', req.params.id, cid);
  if (!doc) throw new HttpError(404, 'Documento no encontrado.');
  run('DELETE FROM employee_documents WHERE id=? AND company_id=?', doc.id, cid);
  res.json({ ok: true });
}));

payroll.get('/letters/preview', (req, res) => {
  const cid = req.cid;
  const empId = Number(req.query.employee_id);
  const letterType = req.query.letter_type || 'trabajo_general';
  const addressedTo = req.query.addressed_to || 'A QUIEN PUEDA INTERESAR';
  const showSalary = req.query.show_salary === '0' ? 0 : 1;

  const emp = get('SELECT * FROM employees WHERE id=? AND company_id=?', empId, cid);
  if (!emp) throw new HttpError(404, 'Colaborador no encontrado.');

  const company = get('SELECT * FROM companies WHERE id=?', cid);

  const monthsEs = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
  ];
  const now = new Date();
  const dateStr = `a los ${now.getDate()} días del mes de ${monthsEs[now.getMonth()]} del año ${now.getFullYear()}`;

  const hireDateObj = new Date(emp.hire_date + 'T00:00:00');
  const hireDateStr = `${hireDateObj.getDate()} de ${monthsEs[hireDateObj.getMonth()]} de ${hireDateObj.getFullYear()}`;

  const salaryInWords = numberToWordsDOP(emp.salary_monthly);
  const salaryFormatted = new Intl.NumberFormat('es-DO', { style: 'currency', currency: 'DOP' }).format(emp.salary_monthly);

  let letterBody = `Por medio de la presente hacemos constar que el(la) señor(a) **${emp.first_name} ${emp.last_name}**, portador(a) de la Cédula de Identidad y Electoral No. **${emp.identification}**, labora en nuestra empresa desde el **${hireDateStr}**, desempeñando el cargo de **${emp.job_title}** en el departamento de **${emp.department || 'General'}**.`;

  if (showSalary) {
    letterBody += `\n\nActualmente percibe un salario mensual bruto de **${salaryFormatted} (${salaryInWords})**.`;
  }

  if (letterType === 'consulado_visa') {
    letterBody += `\n\nEsta constancia se expide a solicitud de la parte interesada para fines consulares y trámites de solicitud de visado, dando constancia de su estabilidad y permanencia laboral en nuestra institución.`;
  } else if (letterType === 'banco_credito') {
    letterBody += `\n\nEsta constancia se expide a solicitud de la parte interesada para fines de apertura de cuenta y/o evaluación crediticia ante la institución bancaria receptora.`;
  } else {
    letterBody += `\n\nEsta constancia se expide a solicitud de la parte interesada para los fines pertinentes que considere de lugar.`;
  }

  letterBody += `\n\nDada en la ciudad de Santo Domingo, República Dominicana, ${dateStr}.`;

  res.json({
    company: {
      name: company?.name || 'EMPRESA',
      rnc: company?.rnc || '',
      address: company?.address || '',
      phone: company?.phone || '',
      email: company?.email || '',
    },
    employee: {
      id: emp.id,
      name: `${emp.first_name} ${emp.last_name}`,
      identification: emp.identification,
      job_title: emp.job_title,
      department: emp.department,
      hire_date: emp.hire_date,
      salary_monthly: emp.salary_monthly,
    },
    addressed_to: addressedTo,
    letter_type: letterType,
    show_salary: Boolean(showSalary),
    issue_date: dateStr,
    body: letterBody,
  });
});

payroll.post('/letters', atomic((req, res) => {
  const cid = req.cid;
  const { employee_id, letter_type, addressed_to, show_salary, notes } = req.body;

  const emp = get('SELECT * FROM employees WHERE id=? AND company_id=?', employee_id, cid);
  if (!emp) throw new HttpError(404, 'Colaborador no encontrado.');

  const id = insert('employee_letters', {
    company_id: cid,
    employee_id: emp.id,
    letter_type: letter_type || 'trabajo_general',
    addressed_to: addressed_to || 'A QUIEN PUEDA INTERESAR',
    show_salary: show_salary ? 1 : 0,
    notes: notes || null,
  });

  res.status(201).json(get('SELECT * FROM employee_letters WHERE id=? AND company_id=?', id, cid));
}));
