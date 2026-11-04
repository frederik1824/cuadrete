/**
 * Motor de Cálculo de Nómina, Deducciones TSS, Retención ISR y Prestaciones Laborales
 * Adaptado a la legislación de la República Dominicana:
 * - Ley 87-01 de Seguridad Social (TSS: SFS, AFP, SRL)
 * - Código Tributario Ley 11-92 (Retención ISR DGII)
 * - Código de Trabajo Ley 16-92 (Horas extras, descansos, cesantía, preaviso y regalía pascual)
 * - Ley 116-80 (INFOTEP)
 */

// Topes de cotización TSS (basados en el salario mínimo nacional del sector privado no sectorizado: RD$ 19,352.50)
export const TSS_MIN_SALARY = 19352.50;
export const TSS_SFS_CAP_MONTHLY = TSS_MIN_SALARY * 10; // Tope 10 salarios mínimos = RD$ 193,525.00
export const TSS_AFP_CAP_MONTHLY = TSS_MIN_SALARY * 20; // Tope 20 salarios mínimos = RD$ 387,050.00
export const TSS_SRL_CAP_MONTHLY = TSS_MIN_SALARY * 4;  // Tope 4 salarios mínimos = RD$ 77,410.00

// Tasas TSS Trabajador
export const SFS_RATE_EMPLOYEE = 0.0304; // 3.04%
export const AFP_RATE_EMPLOYEE = 0.0287; // 2.87%
export const TSS_TOTAL_EMPLOYEE = 0.0591; // 5.91%

// Tasas TSS Empleador
export const SFS_RATE_EMPLOYER = 0.0709; // 7.09%
export const AFP_RATE_EMPLOYER = 0.0710; // 7.10%
export const SRL_RATE_EMPLOYER = 0.0110; // 1.10% (Riesgo promedio)
export const INFOTEP_RATE_EMPLOYER = 0.0100; // 1.00%

// Factor oficial divisor de días laborables por mes en República Dominicana (Art. 32 Reglamento 258-93)
export const DOMINICAN_MONTH_DAYS = 23.83;
export const DOMINICAN_WORK_HOURS_PER_DAY = 8;

const round2 = (num) => Math.round((Number(num || 0) + Number.EPSILON) * 100) / 100;

/**
 * Calcula las deducciones de TSS correspondientes al colaborador
 */
export function calculateTssEmployee(grossSalary, periodType = 'monthly') {
  const isBiweekly = periodType === 'biweekly';
  const monthlySalary = isBiweekly ? grossSalary * 2 : grossSalary;

  // Aplicar topes mensuales
  const sfsCappedMonthly = Math.min(monthlySalary, TSS_SFS_CAP_MONTHLY);
  const afpCappedMonthly = Math.min(monthlySalary, TSS_AFP_CAP_MONTHLY);

  const sfsMonthly = sfsCappedMonthly * SFS_RATE_EMPLOYEE;
  const afpMonthly = afpCappedMonthly * AFP_RATE_EMPLOYEE;

  const sfs = isBiweekly ? sfsMonthly / 2 : sfsMonthly;
  const afp = isBiweekly ? afpMonthly / 2 : afpMonthly;

  return {
    sfs: round2(sfs),
    afp: round2(afp),
    total: round2(sfs + afp),
  };
}

/**
 * Calcula los aportes patronales de TSS e INFOTEP (costo del empleador)
 */
export function calculateTssEmployer(grossSalary, periodType = 'monthly') {
  const isBiweekly = periodType === 'biweekly';
  const monthlySalary = isBiweekly ? grossSalary * 2 : grossSalary;

  const sfsCapped = Math.min(monthlySalary, TSS_SFS_CAP_MONTHLY);
  const afpCapped = Math.min(monthlySalary, TSS_AFP_CAP_MONTHLY);
  const srlCapped = Math.min(monthlySalary, TSS_SRL_CAP_MONTHLY);

  const sfsMonthly = sfsCapped * SFS_RATE_EMPLOYER;
  const afpMonthly = afpCapped * AFP_RATE_EMPLOYER;
  const srlMonthly = srlCapped * SRL_RATE_EMPLOYER;
  const infotepMonthly = monthlySalary * INFOTEP_RATE_EMPLOYER;

  const sfs = isBiweekly ? sfsMonthly / 2 : sfsMonthly;
  const afp = isBiweekly ? afpMonthly / 2 : afpMonthly;
  const srl = isBiweekly ? srlMonthly / 2 : srlMonthly;
  const infotep = isBiweekly ? infotepMonthly / 2 : infotepMonthly;

  return {
    sfs: round2(sfs),
    afp: round2(afp),
    srl: round2(srl),
    infotep: round2(infotep),
    total: round2(sfs + afp + srl + infotep),
  };
}

/**
 * Retención de Impuesto Sobre la Renta (DGII) según escala anual/mensual progresiva
 * Renta neta imponible = Salario Bruto - Deducción TSS Empleado
 */
export function calculateIsr(netTaxableAmount, periodType = 'monthly') {
  const isBiweekly = periodType === 'biweekly';
  const monthlyNet = isBiweekly ? netTaxableAmount * 2 : netTaxableAmount;
  const annualNet = monthlyNet * 12;

  let annualIsr = 0;
  if (annualNet <= 416220.00) {
    annualIsr = 0;
  } else if (annualNet <= 624329.00) {
    annualIsr = (annualNet - 416220.00) * 0.15;
  } else if (annualNet <= 867123.00) {
    annualIsr = 31216.00 + (annualNet - 624329.00) * 0.20;
  } else {
    annualIsr = 79776.00 + (annualNet - 867123.00) * 0.25;
  }

  const monthlyIsr = annualIsr / 12;
  const periodIsr = isBiweekly ? monthlyIsr / 2 : monthlyIsr;
  return round2(periodIsr);
}

/**
 * Cálculo del valor por hora y horas extras
 * - Horas extras al 35% (jornada diurna que exceda 44 horas semanales)
 * - Horas extras al 100% (jornadas nocturnas o feriados)
 */
export function calculateOvertime(monthlySalary, hours35 = 0, hours100 = 0) {
  const dailySalary = monthlySalary / DOMINICAN_MONTH_DAYS;
  const hourlyRate = dailySalary / DOMINICAN_WORK_HOURS_PER_DAY;

  const rate35 = hourlyRate * 1.35;
  const rate100 = hourlyRate * 2.0;

  const amount35 = hours35 * rate35;
  const amount100 = hours100 * rate100;

  return {
    dailySalary: round2(dailySalary),
    hourlyRate: round2(hourlyRate),
    amount35: round2(amount35),
    amount100: round2(amount100),
    totalOvertime: round2(amount35 + amount100),
  };
}

/**
 * Cálculo completo de una línea de nómina individual
 */
export function computePayrollLine({
  baseSalary = 0,
  periodType = 'biweekly',
  daysWorked = 15,
  overtimeHours35 = 0,
  overtimeHours100 = 0,
  commissions = 0,
  bonuses = 0,
  otherIncome = 0,
  loanDeductions = 0,
  advanceDeductions = 0,
  otherDeductions = 0,
}) {
  const isBiweekly = periodType === 'biweekly';
  const monthlySalary = isBiweekly ? baseSalary * 2 : baseSalary;

  // Proporción de sueldo según días trabajados
  const standardDays = isBiweekly ? 15 : DOMINICAN_MONTH_DAYS;
  const basePeriodSalary = round2((baseSalary / (standardDays || 15)) * daysWorked);

  // Horas extras
  const ot = calculateOvertime(monthlySalary, overtimeHours35, overtimeHours100);

  // Total de ingresos brutos
  const grossTotal = round2(
    basePeriodSalary +
    ot.amount35 +
    ot.amount100 +
    commissions +
    bonuses +
    otherIncome
  );

  // Ingresos sujetos a TSS (salario base + horas extras + comisiones)
  const tssEmployee = calculateTssEmployee(grossTotal, periodType);
  const tssEmployer = calculateTssEmployer(grossTotal, periodType);

  // Base imponible para ISR: Ingresos - TSS Empleado
  const netForIsr = Math.max(0, grossTotal - tssEmployee.total);
  const isr = calculateIsr(netForIsr, periodType);

  // Total de deducciones del empleado
  const deductionsTotal = round2(
    tssEmployee.total +
    isr +
    loanDeductions +
    advanceDeductions +
    otherDeductions
  );

  // Sueldo neto a pagar al colaborador
  const netSalary = round2(grossTotal - deductionsTotal);

  return {
    baseSalary: round2(baseSalary),
    daysWorked,
    overtimeHours35,
    overtimeAmount35: ot.amount35,
    overtimeHours100,
    overtimeAmount100: ot.amount100,
    commissions: round2(commissions),
    bonuses: round2(bonuses),
    otherIncome: round2(otherIncome),
    grossTotal,
    sfsEmployee: tssEmployee.sfs,
    afpEmployee: tssEmployee.afp,
    isrEmployee: isr,
    loanDeductions: round2(loanDeductions),
    advanceDeductions: round2(advanceDeductions),
    otherDeductions: round2(otherDeductions),
    deductionsTotal,
    netSalary,
    sfsEmployer: tssEmployer.sfs,
    afpEmployer: tssEmployer.afp,
    srlEmployer: tssEmployer.srl,
    infotepEmployer: tssEmployer.infotep,
    employerCostTotal: tssEmployer.total,
    totalCompanyCost: round2(grossTotal + tssEmployer.total),
  };
}

/**
 * Cálculo de tiempo de servicio entre dos fechas (Años, Meses, Días)
 */
export function calculateTenure(hireDateStr, terminationDateStr) {
  const [sy, sm, sd] = hireDateStr.slice(0, 10).split('-').map(Number);
  const [ey, em, ed] = terminationDateStr.slice(0, 10).split('-').map(Number);

  let years = ey - sy;
  let months = em - sm;
  let days = ed - sd;

  if (days < 0) {
    months -= 1;
    const prevMonthDays = new Date(ey, em - 1, 0).getDate();
    days += prevMonthDays;
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }

  const totalMonths = years * 12 + months;
  const start = Date.UTC(sy, sm - 1, sd);
  const end = Date.UTC(ey, em - 1, ed);
  const totalDays = Math.max(0, Math.round((end - start) / (1000 * 60 * 60 * 24)));

  return { years, months, days, totalMonths, totalDays };
}

/**
 * Calculadora de Prestaciones Laborales (Código de Trabajo RD - Ley 16-92)
 * Tipos de terminación:
 * - 'dismissal_without_cause': Desahucio del empleador (genera preaviso y cesantía)
 * - 'dismissal_with_cause': Despido justificado (Art. 88, solo derechos adquiridos)
 * - 'resignation': Renuncia / Desahucio del trabajador (solo derechos adquiridos)
 * - 'mutual_agreement': Mutuo acuerdo
 */
export function calculateLaborSettlement({
  hireDate,
  terminationDate,
  monthlySalary,
  terminationType = 'dismissal_without_cause',
  workedMonthsThisYear = 0, // para cálculo de regalía
  takenVacations = false,
  givenNotice = false, // si el empleador o trabajador dio el preaviso trabajado
}) {
  const salary = Number(monthlySalary) || 0;
  const dailySalary = round2(salary / DOMINICAN_MONTH_DAYS);
  const tenure = calculateTenure(hireDate, terminationDate);

  const isEmployerDismissal = terminationType === 'dismissal_without_cause';

  // 1. PREAVISO (Art. 76)
  let noticeDays = 0;
  if (isEmployerDismissal && !givenNotice) {
    if (tenure.totalMonths >= 3 && tenure.totalMonths < 6) {
      noticeDays = 7;
    } else if (tenure.totalMonths >= 6 && tenure.totalMonths < 12) {
      noticeDays = 14;
    } else if (tenure.totalMonths >= 12) {
      noticeDays = 28;
    }
  }
  const noticeAmount = round2(noticeDays * dailySalary);

  // 2. AUXILIO DE CESANTÍA (Art. 80)
  let severanceDays = 0;
  if (isEmployerDismissal) {
    if (tenure.totalMonths >= 3 && tenure.totalMonths < 6) {
      severanceDays = 6;
    } else if (tenure.totalMonths >= 6 && tenure.totalMonths < 12) {
      severanceDays = 13;
    } else if (tenure.years >= 1 && tenure.years < 5) {
      severanceDays = tenure.years * 21;
      // Proporcional si tiene más de 3 meses adicionales
      if (tenure.months >= 3 && tenure.months < 6) severanceDays += 6;
      else if (tenure.months >= 6) severanceDays += 13;
    } else if (tenure.years >= 5) {
      severanceDays = tenure.years * 23;
      if (tenure.months >= 3 && tenure.months < 6) severanceDays += 6;
      else if (tenure.months >= 6) severanceDays += 13;
    }
  }
  const severanceAmount = round2(severanceDays * dailySalary);

  // 3. VACACIONES NO TOMADAS (Art. 177 y 180) - Derecho adquirido
  let vacationDays = 0;
  if (!takenVacations) {
    if (tenure.years >= 5) {
      vacationDays = 18;
    } else if (tenure.years >= 1) {
      vacationDays = 14;
    } else if (tenure.totalMonths >= 5) {
      // Escala de fracción de año
      const fracMap = { 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 10: 11, 11: 12 };
      vacationDays = fracMap[tenure.totalMonths] || 6;
    }
  }
  const vacationAmount = round2(vacationDays * dailySalary);

  // 4. REGALÍA PASCUAL / SALARIO 13 (Art. 219) - Derecho adquirido
  // Proporcional a los meses laborados en el año calendario actual
  const termMonth = Number(terminationDate.slice(0, 10).split('-')[1]) || 1; // 1 a 12
  const monthsInYear = workedMonthsThisYear > 0 ? workedMonthsThisYear : termMonth;
  const xmasSalaryAmount = round2((salary * Math.min(12, monthsInYear)) / 12);

  const totalSettlement = round2(
    noticeAmount +
    severanceAmount +
    vacationAmount +
    xmasSalaryAmount
  );

  return {
    hireDate,
    terminationDate,
    terminationType,
    monthlySalary: salary,
    dailySalary,
    tenure,
    noticeDays,
    noticeAmount,
    severanceDays,
    severanceAmount,
    vacationDays,
    vacationAmount,
    xmasSalaryAmount,
    totalSettlement,
  };
}

/**
 * Calcula los días de vacaciones que le corresponden a un empleado según la Ley 16-92
 * Art. 177:
 * - De 1 a 5 años: 14 días laborables con disfrute de sueldo.
 * - De más de 5 años: 18 días laborables con disfrute de sueldo.
 * Art. 178 (menos de 1 año):
 * - 5 a 6 meses: 6 días
 * - 6 a 7 meses: 7 días
 * - 7 a 8 meses: 8 días
 * - 8 a 9 meses: 9 días
 * - 9 a 10 meses: 10 días
 * - 10 a 11 meses: 11 días
 * - 11 a 12 meses: 12 días
 */
export function calculateVacationEntitlement(hireDateStr, asOfDateStr = new Date().toISOString().slice(0, 10)) {
  const tenure = calculateTenure(hireDateStr, asOfDateStr);
  let daysEntitled = 0;

  if (tenure.years >= 5) {
    daysEntitled = 18;
  } else if (tenure.years >= 1) {
    daysEntitled = 14;
  } else {
    // Menos de 1 año (Art. 178)
    if (tenure.months >= 11) daysEntitled = 12;
    else if (tenure.months >= 10) daysEntitled = 11;
    else if (tenure.months >= 9) daysEntitled = 10;
    else if (tenure.months >= 8) daysEntitled = 9;
    else if (tenure.months >= 7) daysEntitled = 8;
    else if (tenure.months >= 6) daysEntitled = 7;
    else if (tenure.months >= 5) daysEntitled = 6;
    else daysEntitled = 0;
  }

  return {
    tenure,
    daysEntitled,
  };
}

/**
 * Convierte un monto numérico a letras en formato oficial dominicano
 */
export function numberToWordsDOP(amount) {
  const units = ['', 'UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE'];
  const teens = ['DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISEIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE'];
  const tens = ['', 'DIEZ', 'VEINTE', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
  const hundreds = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

  function convertGroup(n) {
    let output = '';
    if (n === 100) return 'CIEN';
    if (n >= 100) {
      output += hundreds[Math.floor(n / 100)] + ' ';
      n %= 100;
    }
    if (n >= 21 && n <= 29) {
      output += 'VEINTI' + units[n % 10];
    } else if (n >= 10 && n <= 19) {
      output += teens[n - 10];
    } else if (n >= 20) {
      output += tens[Math.floor(n / 10)];
      if (n % 10 > 0) output += ' Y ' + units[n % 10];
    } else if (n > 0) {
      output += units[n];
    }
    return output.trim();
  }

  const clean = Math.abs(Number(amount) || 0);
  const intPart = Math.floor(clean);
  const cents = Math.round((clean - intPart) * 100).toString().padStart(2, '0');

  if (intPart === 0) return `CERO PESOS DOMINICANOS CON ${cents}/100`;

  let str = '';
  const millions = Math.floor(intPart / 1000000);
  const thousands = Math.floor((intPart % 1000000) / 1000);
  const remainder = intPart % 1000;

  if (millions > 0) {
    str += (millions === 1 ? 'UN MILLON' : `${convertGroup(millions)} MILLONES`) + ' ';
  }
  if (thousands > 0) {
    str += (thousands === 1 ? 'MIL' : `${convertGroup(thousands)} MIL`) + ' ';
  }
  if (remainder > 0) {
    str += convertGroup(remainder) + ' ';
  }

  return `${str.trim()} PESOS DOMINICANOS CON ${cents}/100`.replace(/\s+/g, ' ');
}

/**
 * Calcula el Salario de Navidad (Regalía Pascual / Salario 13 - Art. 219 Ley 16-92)
 * Corresponde a la duodécima parte (1/12) del salario ordinario devengado por el trabajador en el año calendario.
 * Exento de gravamen, de retención fiscal y de la seguridad social (Art. 222).
 */
export function calculateChristmasSalary(employee, periodItemsOfYear = [], targetYear = new Date().getFullYear()) {
  const hireYear = Number(employee.hire_date.slice(0, 4));
  const hireMonth = Number(employee.hire_date.slice(5, 7));

  let totalOrdinarySalary = 0;

  if (periodItemsOfYear.length > 0) {
    for (const item of periodItemsOfYear) {
      // Solo salario ordinario y comisiones habituales (excluye horas extras e indemnizaciones)
      totalOrdinarySalary += Number(item.gross_salary || item.base_salary || 0);
    }
  } else {
    // Si no hay historial de períodos previos en el sistema, prorratear en base a los meses laborados en el año
    let monthsInYear = 12;
    if (hireYear === targetYear) {
      monthsInYear = Math.max(1, 12 - hireMonth + 1);
    }
    totalOrdinarySalary = Number(employee.salary_monthly || 0) * monthsInYear;
  }

  const christmasSalary = round2(totalOrdinarySalary / 12);

  return {
    employeeId: employee.id,
    fullName: `${employee.first_name} ${employee.last_name}`,
    identification: employee.identification,
    hireDate: employee.hire_date,
    monthlySalary: Number(employee.salary_monthly || 0),
    totalOrdinarySalary: round2(totalOrdinarySalary),
    christmasSalary,
    exemptTss: true,
    exemptIsr: true,
  };
}

