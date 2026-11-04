import { useState } from 'react';
import { Landmark, FileSpreadsheet, Download, Search, ShieldCheck, Building, CheckCircle2 } from 'lucide-react';
import { useFetch, useToast, Loading, Empty } from '../../components/ui';
import { money, formatRnc } from '../../lib/format';

export default function PayrollReports() {
  const currentMonth = new Date().toISOString().slice(0, 7);
  const currentYear = new Date().getFullYear();

  const [reportType, setReportType] = useState<'dgii_ir3' | 'sirla_dgt3' | 'tss_novedades'>('dgii_ir3');
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [filterSearch, setFilterSearch] = useState('');

  // Fetch DGII IR-3
  const { data: ir3Data, loading: loadingIr3 } = useFetch<any>(
    `/payroll/reports/dgii-ir3?month=${selectedMonth}`
  );

  // Fetch SIRLA DGT-3
  const { data: dgt3Data, loading: loadingDgt3 } = useFetch<any>(
    `/payroll/reports/dgt3?year=${selectedYear}`
  );

  // Fetch SIRLA DGT-4
  const { data: dgt4Data, loading: loadingDgt4 } = useFetch<any>(
    `/payroll/reports/dgt4?month=${selectedMonth}`
  );

  const downloadIr4Csv = () => {
    window.open(`/api/payroll/reports/dgii-ir3?month=${selectedMonth}&format=csv`, '_blank');
  };

  const downloadDgt3Csv = () => {
    window.open(`/api/payroll/reports/dgt3?year=${selectedYear}&format=csv`, '_blank');
  };

  const downloadDgt4Csv = () => {
    window.open(`/api/payroll/reports/dgt4?month=${selectedMonth}&format=csv`, '_blank');
  };

  const downloadTssNovedadesTxt = () => {
    window.open(`/api/payroll/reports/tss-novedades-txt?month=${selectedMonth}`, '_blank');
  };

  const filteredIr4 = ir3Data?.lines?.filter((l: any) => {
    if (!filterSearch) return true;
    const term = filterSearch.toLowerCase();
    return (
      l.first_name?.toLowerCase().includes(term) ||
      l.last_name?.toLowerCase().includes(term) ||
      l.identification?.includes(term)
    );
  }) || [];

  return (
    <div>
      {/* Botones de Selección de Reporte */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' }}>
        <button
          className={`btn btn-sm ${reportType === 'dgii_ir3' ? 'btn-primary' : 'btn-light'}`}
          onClick={() => setReportType('dgii_ir3')}
          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
        >
          <Landmark size={15} /> DGII: IR-3 & Anexo IR-4
        </button>
        <button
          className={`btn btn-sm ${reportType === 'sirla_dgt3' ? 'btn-primary' : 'btn-light'}`}
          onClick={() => setReportType('sirla_dgt3')}
          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
        >
          <Building size={15} /> Min. Trabajo: SIRLA DGT-3 & DGT-4
        </button>
        <button
          className={`btn btn-sm ${reportType === 'tss_novedades' ? 'btn-primary' : 'btn-light'}`}
          onClick={() => setReportType('tss_novedades')}
          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
        >
          <ShieldCheck size={15} /> TSS SUIR: Novedades (.TXT)
        </button>
      </div>

      {/* ========================================================= */}
      {/* REPORTE 1: DGII IR-3 & ANEXO IR-4 */}
      {/* ========================================================= */}
      {reportType === 'dgii_ir3' && (
        <div>
          {/* Barra de Filtro y Exportación */}
          <div className="card" style={{ padding: '14px 18px', marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Período fiscal:</span>
                <input
                  type="month"
                  className="input"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  style={{ width: 160, fontWeight: 600 }}
                />
              </div>

              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  className="btn btn-sm btn-primary"
                  onClick={downloadIr4Csv}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <Download size={14} /> Descargar Anexo IR-4 (CSV)
                </button>
              </div>
            </div>
          </div>

          {loadingIr3 ? (
            <Loading text="Compilando datos para el IR-3 y Anexo IR-4..." />
          ) : !ir3Data || ir3Data.lines?.length === 0 ? (
            <Empty
              title="No hay nóminas aprobadas para este período fiscal"
              text={`No se encontraron pagos de nómina contabilizados en el mes ${selectedMonth}. Puedes cambiar de mes arriba o aprobar una nómina en la pestaña 'Períodos'.`}
            />
          ) : (
            <>
              {/* Formulario resumen IR-3 */}
              <div className="card" style={{ padding: 18, marginBottom: 18 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border)', paddingBottom: 10, marginBottom: 14 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                      Declaración Jurada Mensual de Retenciones de Asalariados (IR-3)
                    </h3>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                      Agente: {ir3Data.company?.name} · RNC: {formatRnc(ir3Data.company?.rnc)} · Período: {ir3Data.period_fiscal}
                    </div>
                  </div>
                  <span className="badge green" style={{ fontSize: 11 }}>
                    DGII
                  </span>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: 12,
                  }}
                >
                  <div style={{ background: 'var(--bg-card-subtle)', padding: 12, borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Asalariados</div>
                    <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>{ir3Data.employee_count}</div>
                  </div>

                  <div style={{ background: 'var(--bg-card-subtle)', padding: 12, borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Remuneraciones Pagadas</div>
                    <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>{money(ir3Data.total_gross)}</div>
                  </div>

                  <div style={{ background: 'var(--bg-card-subtle)', padding: 12, borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Retención TSS (SFS+AFP)</div>
                    <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
                      -{money(ir3Data.total_tss)}
                    </div>
                  </div>

                  <div style={{ background: 'var(--bg-card-subtle)', padding: 12, borderRadius: 6 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Renta Neta Imponible</div>
                    <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
                      {money(ir3Data.total_taxable_base)}
                    </div>
                  </div>

                  <div style={{ background: 'var(--bg-card-subtle)', padding: 12, borderRadius: 6, border: '1px solid var(--border)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>Total ISR Retenido</div>
                    <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
                      {money(ir3Data.total_isr_withheld)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Anexo IR-4 Detallado */}
              <div className="card" style={{ overflow: 'hidden' }}>
                <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                  <div>
                    <h4 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
                      Anexo IR-4: Nómina de Retenciones por Colaborador
                    </h4>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ position: 'relative' }}>
                      <Search size={14} style={{ position: 'absolute', left: 10, top: 9, color: 'var(--text-muted)' }} />
                      <input
                        type="text"
                        className="input"
                        placeholder="Buscar por cédula o nombre..."
                        value={filterSearch}
                        onChange={(e) => setFilterSearch(e.target.value)}
                        style={{ paddingLeft: 30, width: 220, fontSize: 13, height: 32 }}
                      />
                    </div>
                  </div>
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
                        <th style={{ padding: 10 }}>Cédula / Documento</th>
                        <th style={{ padding: 10 }}>Colaborador</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Remun. Bruta</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Retención SFS</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Retención AFP</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Total TSS</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Renta Neta</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>ISR Retenido</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredIr4.map((l: any) => (
                        <tr key={l.employee_id} style={{ borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                          <td style={{ padding: 10, fontFamily: 'monospace' }}>
                            {formatRnc(l.identification)}
                          </td>
                          <td style={{ padding: 10, fontWeight: 500 }}>
                            {l.first_name} {l.last_name}
                          </td>
                          <td style={{ padding: 10, textAlign: 'right' }}>{money(l.gross_salary)}</td>
                          <td style={{ padding: 10, textAlign: 'right', color: 'var(--text-muted)' }}>
                            {money(l.sfs_employee)}
                          </td>
                          <td style={{ padding: 10, textAlign: 'right', color: 'var(--text-muted)' }}>
                            {money(l.afp_employee)}
                          </td>
                          <td style={{ padding: 10, textAlign: 'right' }}>
                            -{money(l.total_tss)}
                          </td>
                          <td style={{ padding: 10, textAlign: 'right' }}>
                            {money(l.taxable_base)}
                          </td>
                          <td style={{ padding: 10, textAlign: 'right', fontWeight: 600 }}>
                            {l.isr_withheld > 0 ? money(l.isr_withheld) : 'RD$ 0.00'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* REPORTE 2: SIRLA DGT-3 & DGT-4 (MINISTERIO DE TRABAJO) */}
      {/* ========================================================= */}
      {reportType === 'sirla_dgt3' && (
        <div>
          <div className="card" style={{ padding: '14px 18px', marginBottom: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Año de planilla:</span>
                <select
                  className="input"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  style={{ width: 110, fontWeight: 600 }}
                >
                  <option value={currentYear}>{currentYear}</option>
                  <option value={currentYear - 1}>{currentYear - 1}</option>
                </select>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className="btn btn-sm btn-primary"
                  onClick={downloadDgt3Csv}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <Download size={14} /> Exportar DGT-3 (CSV)
                </button>
                <button
                  className="btn btn-sm btn-light"
                  onClick={downloadDgt4Csv}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <Download size={14} /> Novedades DGT-4 (CSV)
                </button>
              </div>
            </div>
          </div>

          {loadingDgt3 ? (
            <Loading text="Cargando planilla DGT-3 del Ministerio de Trabajo..." />
          ) : !dgt3Data || dgt3Data.employees?.length === 0 ? (
            <Empty title="No hay colaboradores activos" text="Registra colaboradores en la nómina para generar el DGT-3." />
          ) : (
            <div className="card" style={{ overflow: 'hidden' }}>
              <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
                    Planilla de personal fijo (DGT-3) — {selectedYear}
                  </h4>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Total colaboradores activos: {dgt3Data.employee_count}
                  </div>
                </div>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
                      <th style={{ padding: 10 }}>Cédula</th>
                      <th style={{ padding: 10 }}>Nombres y Apellidos</th>
                      <th style={{ padding: 10 }}>Nacionalidad</th>
                      <th style={{ padding: 10 }}>Cargo / Ocupación</th>
                      <th style={{ padding: 10 }}>Ingreso</th>
                      <th style={{ padding: 10, textAlign: 'right' }}>Salario Mensual</th>
                      <th style={{ padding: 10, textAlign: 'right' }}>Salario Diario</th>
                      <th style={{ padding: 10 }}>Jornada</th>
                      <th style={{ padding: 10 }}>Turno</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dgt3Data.employees?.map((emp: any) => (
                      <tr key={emp.identification} style={{ borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                        <td style={{ padding: 10, fontFamily: 'monospace' }}>
                          {formatRnc(emp.identification)}
                        </td>
                        <td style={{ padding: 10, fontWeight: 500 }}>
                          {emp.first_name} {emp.last_name}
                        </td>
                        <td style={{ padding: 10 }}>{emp.nacionalidad}</td>
                        <td style={{ padding: 10, color: 'var(--text-muted)' }}>{emp.job_title}</td>
                        <td style={{ padding: 10 }}>{emp.hire_date}</td>
                        <td style={{ padding: 10, textAlign: 'right', fontWeight: 600 }}>
                          {money(emp.salary_monthly)}
                        </td>
                        <td style={{ padding: 10, textAlign: 'right', color: 'var(--text-muted)' }}>
                          {money(emp.salary_daily)}
                        </td>
                        <td style={{ padding: 10, fontSize: 12 }}>{emp.weekly_hours} hrs/sem</td>
                        <td style={{ padding: 10, fontSize: 12 }}>{emp.shift}</td>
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
      {/* REPORTE 3: TSS SUIR NOVEDADES TXT */}
      {/* ========================================================= */}
      {reportType === 'tss_novedades' && (
        <div className="card" style={{ padding: 20, maxWidth: 640 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <ShieldCheck size={22} style={{ color: 'var(--brand)' }} />
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
                Archivo Plano de Novedades TSS (SUIR)
              </h3>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Genera el archivo TXT para altas y bajas ante la Tesorería de la Seguridad Social.
              </div>
            </div>
          </div>

          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: 13, color: 'var(--text-muted)', marginBottom: 6 }}>
              Mes de novedades:
            </label>
            <input
              type="month"
              className="input"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              style={{ width: 180 }}
            />
          </div>

          <div style={{ background: 'var(--bg-card-subtle)', padding: 14, borderRadius: 6, marginBottom: 18, fontSize: 12, lineHeight: 1.6 }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Estructura:</div>
            <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-muted)' }}>
              <li>Encabezado (H) con RNC y período fiscal.</li>
              <li>Detalle (D) con Cédula, tipo de movimiento (01 alta, 02 baja) y salario.</li>
            </ul>
          </div>

          <button
            className="btn btn-primary"
            onClick={downloadTssNovedadesTxt}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
          >
            <Download size={15} /> Descargar Archivo TXT
          </button>
        </div>
      )}
    </div>
  );
}
