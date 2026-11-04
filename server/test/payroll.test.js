import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateTssEmployee,
  calculateTssEmployer,
  calculateIsr,
  calculateOvertime,
  computePayrollLine,
  calculateTenure,
  calculateLaborSettlement,
  calculateVacationEntitlement,
  calculateChristmasSalary,
  numberToWordsDOP,
  TSS_SFS_CAP_MONTHLY,
  TSS_AFP_CAP_MONTHLY,
} from '../src/payroll-engine.js';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../src/migrations.js';

test('TSS Trabajador calcula 3.04% SFS y 2.87% AFP con topes legales', () => {
  // Salario ordinario de RD$ 50,000 mensual
  const emp50k = calculateTssEmployee(50000, 'monthly');
  assert.equal(emp50k.sfs, 1520.00); // 50,000 * 0.0304
  assert.equal(emp50k.afp, 1435.00); // 50,000 * 0.0287
  assert.equal(emp50k.total, 2955.00);

  // Quincenal: 25,000
  const emp25kQ = calculateTssEmployee(25000, 'biweekly');
  assert.equal(emp25kQ.sfs, 760.00);
  assert.equal(emp25kQ.afp, 717.50);

  // Salario de alto nivel que supera topes (RD$ 500,000 mensual)
  const empTop = calculateTssEmployee(500000, 'monthly');
  // SFS tope 10 salarios mínimos = 193,525.00 * 0.0304 = 5,883.16
  assert.equal(empTop.sfs, Math.round(TSS_SFS_CAP_MONTHLY * 0.0304 * 100) / 100);
  // AFP tope 20 salarios mínimos = 387,050.00 * 0.0287 = 11,108.34
  assert.equal(empTop.afp, Math.round(TSS_AFP_CAP_MONTHLY * 0.0287 * 100) / 100);
});

test('TSS Empleador calcula SFS 7.09%, AFP 7.10%, SRL 1.10% e INFOTEP 1.00%', () => {
  const patronal = calculateTssEmployer(50000, 'monthly');
  assert.equal(patronal.sfs, 3545.00); // 50,000 * 0.0709
  assert.equal(patronal.afp, 3550.00); // 50,000 * 0.0710
  assert.equal(patronal.srl, 550.00);  // 50,000 * 0.0110
  assert.equal(patronal.infotep, 500.00); // 50,000 * 0.0100
  assert.equal(patronal.total, 8145.00);
});

test('Escala progresiva ISR DGII aplica tramos exento, 15%, 20% y 25%', () => {
  // Salario neto imponible anual < 416,220 (mensual < 34,685) -> Exento 0%
  const isrExento = calculateIsr(30000, 'monthly');
  assert.equal(isrExento, 0);

  // Salario neto de RD$ 45,000 mensual (anual = 540,000)
  // Excedente sobre 416,220 = 123,780 * 15% = 18,567 anual / 12 = 1,547.25 mensual
  const isrTramo1 = calculateIsr(45000, 'monthly');
  assert.equal(isrTramo1, 1547.25);

  // Quincenal equivalente: 1,547.25 / 2 = 773.63
  const isrQuincenal = calculateIsr(22500, 'biweekly');
  assert.equal(isrQuincenal, 773.63);
});

test('Horas extras al 35% y al 100% sobre base divisor 23.83 / 8 horas', () => {
  const salary = 47660; // 47,660 / 23.83 = 2,000 diario / 8 = 250 la hora
  const ot = calculateOvertime(salary, 10, 5);
  assert.equal(ot.dailySalary, 2000.00);
  assert.equal(ot.hourlyRate, 250.00);
  assert.equal(ot.amount35, 3375.00); // 10 * 250 * 1.35
  assert.equal(ot.amount100, 2500.00); // 5 * 250 * 2.0
  assert.equal(ot.totalOvertime, 5875.00);
});

test('Cálculo de línea completa de nómina deduce TSS e ISR y determina neto exacto', () => {
  const line = computePayrollLine({
    baseSalary: 25000, // Quincenal
    periodType: 'biweekly',
    daysWorked: 15,
    commissions: 5000,
  });

  assert.equal(line.grossTotal, 30000);
  assert.ok(line.sfsEmployee > 0);
  assert.ok(line.afpEmployee > 0);
  assert.equal(line.deductionsTotal, line.sfsEmployee + line.afpEmployee + line.isrEmployee);
  assert.equal(line.netSalary, line.grossTotal - line.deductionsTotal);
  assert.ok(line.employerCostTotal > 0);
});

test('Prestaciones laborales Ley 16-92: Antigüedad, Preaviso, Cesantía, Vacaciones y Regalía', () => {
  // Colaborador con 3 años y 2 meses de servicio, salario mensual RD$ 47,660 (RD$ 2,000/día)
  const tenure = calculateTenure('2023-01-01', '2026-03-01');
  assert.equal(tenure.years, 3);
  assert.equal(tenure.months, 2);

  const settlement = calculateLaborSettlement({
    hireDate: '2023-01-01',
    terminationDate: '2026-03-01',
    monthlySalary: 47660,
    terminationType: 'dismissal_without_cause',
    workedMonthsThisYear: 3,
    takenVacations: false,
    givenNotice: false,
  });

  // Preaviso: más de 1 año = 28 días * 2,000 = 56,000
  assert.equal(settlement.noticeDays, 28);
  assert.equal(settlement.noticeAmount, 56000.00);

  // Cesantía: 3 años * 21 días = 63 días * 2,000 = 126,000
  assert.equal(settlement.severanceDays, 63);
  assert.equal(settlement.severanceAmount, 126000.00);

  // Vacaciones: 3 años de servicio = 14 días * 2,000 = 28,000
  assert.equal(settlement.vacationDays, 14);
  assert.equal(settlement.vacationAmount, 28000.00);

  // Regalía: 3 meses del año = (47,660 * 3) / 12 = 11,915
  assert.equal(settlement.xmasSalaryAmount, 11915.00);

  assert.equal(
    settlement.totalSettlement,
    settlement.noticeAmount + settlement.severanceAmount + settlement.vacationAmount + settlement.xmasSalaryAmount
  );
});

test('Desahucio del trabajador (renuncia) solo genera derechos adquiridos (vacaciones y regalía)', () => {
  const settlement = calculateLaborSettlement({
    hireDate: '2023-01-01',
    terminationDate: '2026-03-01',
    monthlySalary: 47660,
    terminationType: 'resignation',
    workedMonthsThisYear: 3,
  });

  assert.equal(settlement.noticeDays, 0);
  assert.equal(settlement.noticeAmount, 0);
  assert.equal(settlement.severanceDays, 0);
  assert.equal(settlement.severanceAmount, 0);
  assert.ok(settlement.vacationAmount > 0);
  assert.ok(settlement.xmasSalaryAmount > 0);
});

test('Asiento contable de nómina cuadra partida doble con débitos y créditos exactos', async () => {
  const { insert, get, all, run, ensureDefaults } = await import('../src/db.js');
  const { post, ensureLedger } = await import('../src/ledger.js');

  const companyId = insert('companies', { name: 'Empresa Nómina Test', rnc: '131234567' });
  ensureDefaults(companyId);
  ensureLedger(companyId);

  // Crear 2 empleados
  const emp1 = insert('employees', {
    company_id: companyId,
    first_name: 'Juan',
    last_name: 'Pérez',
    identification_type: 'Cédula',
    identification: '40212345678',
    job_title: 'Desarrollador',
    hire_date: '2025-01-01',
    salary_monthly: 60000,
    status: 'activo',
  });

  const emp2 = insert('employees', {
    company_id: companyId,
    first_name: 'Ana',
    last_name: 'Gómez',
    identification_type: 'Cédula',
    identification: '00112345678',
    job_title: 'Diseñadora',
    hire_date: '2025-02-01',
    salary_monthly: 40000,
    status: 'activo',
  });

  // Crear período de nómina quincenal
  const periodId = insert('payroll_periods', {
    company_id: companyId,
    name: 'Nómina 1ra Quincena Enero 2026',
    frequency: 'quincenal',
    start_date: '2026-01-01',
    end_date: '2026-01-15',
    payment_date: '2026-01-15',
    status: 'approved',
    total_gross: 50000.00, // 30k + 20k
    total_tss_employee: 2955.00, // 5.91%
    total_isr_employee: 1145.25,
    total_other_deductions: 0,
    total_net: 45899.75, // 50000 - 2955 - 1145.25
    total_tss_employer: 7645.00, // 15.29%
    total_infotep_employer: 500.00, // 1%
  });

  const entryId = post(companyId, 'payroll_period', periodId);
  assert.ok(entryId > 0);

  const entry = get('SELECT * FROM journal_entries WHERE id=?', entryId);
  assert.equal(entry.ref_type, 'payroll_period');
  assert.equal(entry.ref_id, periodId);

  const lines = all('SELECT * FROM journal_lines WHERE entry_id=?', entryId);
  assert.ok(lines.length >= 4);

  const totalDebits = Math.round(lines.reduce((s, l) => s + l.debit, 0) * 100) / 100;
  const totalCredits = Math.round(lines.reduce((s, l) => s + l.credit, 0) * 100) / 100;

  assert.equal(totalDebits, totalCredits);
  // Total débitos: 50,000 (Sueldos) + 7,645 (TSS patronal) + 500 (INFOTEP) = 58,145
  assert.equal(totalDebits, 58145.00);
});

test('Vacaciones Ley 16-92 Art. 177 y 178 asigna 14 días (1-5 años), 18 días (>5 años) y escala proporcional', () => {
  // Más de 5 años: 18 días
  const senior = calculateVacationEntitlement('2018-01-01', '2026-01-01');
  assert.equal(senior.tenure.years, 8);
  assert.equal(senior.daysEntitled, 18);

  // Entre 1 y 5 años: 14 días
  const mid = calculateVacationEntitlement('2023-01-01', '2026-01-01');
  assert.equal(mid.tenure.years, 3);
  assert.equal(mid.daysEntitled, 14);

  // Menos de 1 año (7 meses): 7 días (Art. 178)
  const junior7m = calculateVacationEntitlement('2025-06-01', '2026-01-01');
  assert.equal(junior7m.tenure.years, 0);
  assert.equal(junior7m.tenure.months, 7);
  assert.equal(junior7m.daysEntitled, 8);
});

test('numberToWordsDOP genera texto oficial de montos en pesos dominicanos', () => {
  assert.equal(numberToWordsDOP(85000), 'OCHENTA Y CINCO MIL PESOS DOMINICANOS CON 00/100');
  assert.equal(numberToWordsDOP(1234.50), 'MIL DOSCIENTOS TREINTA Y CUATRO PESOS DOMINICANOS CON 50/100');
  assert.equal(numberToWordsDOP(0), 'CERO PESOS DOMINICANOS CON 00/100');
});

test('calculateChristmasSalary (Regalía Pascual) determina la duodécima parte exenta', () => {
  const emp = { id: 1, first_name: 'Carlos', last_name: 'Mendoza', identification: '00110000007', hire_date: '2024-01-01', salary_monthly: 85000 };
  const periodItems = [
    { gross_salary: 85000 },
    { gross_salary: 85000 },
    { gross_salary: 85000 },
    { gross_salary: 85000 },
    { gross_salary: 85000 },
    { gross_salary: 85000 },
    { gross_salary: 85000 },
    { gross_salary: 85000 },
    { gross_salary: 85000 },
    { gross_salary: 85000 },
    { gross_salary: 85000 },
    { gross_salary: 85000 },
  ];
  const res = calculateChristmasSalary(emp, periodItems, 2026);
  assert.equal(res.totalOrdinarySalary, 1020000.00);
  assert.equal(res.christmasSalary, 85000.00); // 1,020,000 / 12 = 85,000
  assert.equal(res.exemptTss, true);
  assert.equal(res.exemptIsr, true);
});
