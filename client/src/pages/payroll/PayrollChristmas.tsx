import { useState } from 'react';
import { Gift, Calendar, DollarSign, CheckCircle2, AlertCircle, FileText, Sparkles } from 'lucide-react';
import { useFetch, useToast, Modal, Loading, Empty } from '../../components/ui';
import { api } from '../../lib/api';
import { money, formatRnc } from '../../lib/format';

interface Props {
  onGoToPeriods: () => void;
}

export default function PayrollChristmas({ onGoToPeriods }: Props) {
  const toast = useToast();
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [paymentDate, setPaymentDate] = useState(`${currentYear}-12-15`);
  const [generating, setGenerating] = useState(false);

  const { data, loading } = useFetch<any>(`/payroll/christmas/preview?year=${selectedYear}`);

  const handleGenerate = async () => {
    try {
      setGenerating(true);
      const res = await api.post('/payroll/christmas/generate', {
        year: selectedYear,
        payment_date: paymentDate,
      });
      toast(`Nómina de Regalía Pascual #${res.id} generada exitosamente`);
      setShowGenerateModal(false);
      onGoToPeriods();
    } catch (err: any) {
      toast(err.message || 'Error al generar la nómina de Regalía Pascual.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div>
      {/* Cabecera Minimalista */}
      <div className="card" style={{ padding: '16px 20px', marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Gift size={18} style={{ color: 'var(--brand)' }} />
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
                Salario de Navidad / Regalía Pascual (Ley 16-92)
              </h2>
              <span className="badge green" style={{ fontSize: 11 }}>
                Art. 219 & 222
              </span>
            </div>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Duodécima parte (1/12) de los salarios ordinarios del año calendario. Exenta de TSS y de retención ISR.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>Año fiscal:</span>
            <select
              className="input"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              style={{ width: 100, fontWeight: 600 }}
            >
              <option value={currentYear}>{currentYear}</option>
              <option value={currentYear - 1}>{currentYear - 1}</option>
              <option value={currentYear - 2}>{currentYear - 2}</option>
            </select>
          </div>
        </div>
      </div>

      {loading ? (
        <Loading text="Calculando proporciones de Regalía Pascual..." />
      ) : !data || data.employees?.length === 0 ? (
        <Empty
          title="No hay colaboradores computables para este año"
          text="Registra colaboradores en la pestaña 'Colaboradores' para calcular el salario de navidad."
        />
      ) : (
        <>
          {/* Métricas Resumen Minimalistas */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: 14,
              marginBottom: 20,
            }}
          >
            <div className="card" style={{ padding: 16 }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>Colaboradores Computables</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--text)' }}>
                {data.totalEmployees}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>Activos e indemnizables</div>
            </div>

            <div className="card" style={{ padding: 16 }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>Base Ordinaria Acumulada</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--text)' }}>
                {money(data.totalOrdinarySalary)}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>Salarios ordinarios del año</div>
            </div>

            <div className="card" style={{ padding: 16 }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>Total Regalía Pascual a Pagar</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--text)' }}>
                {money(data.totalChristmasSalary)}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>100% Exento de retenciones</div>
            </div>
          </div>

          {/* Tabla de Cálculo Detallado */}
          <div className="card" style={{ overflow: 'hidden', marginBottom: 20 }}>
            <div
              style={{
                padding: '14px 20px',
                borderBottom: '1px solid var(--border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 12,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
                  Desglose Individual de Regalía Pascual — {selectedYear}
                </h3>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  Proporción calculada sobre salarios ordinarios
                </div>
              </div>

              <button
                className="btn btn-primary"
                onClick={() => setShowGenerateModal(true)}
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}
              >
                <Sparkles size={15} /> Generar Nómina de Navidad
              </button>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
                    <th style={{ padding: 10 }}>Colaborador</th>
                    <th style={{ padding: 10 }}>Fecha Ingreso</th>
                    <th style={{ padding: 10, textAlign: 'right' }}>Salario Base</th>
                    <th style={{ padding: 10, textAlign: 'right' }}>Base Acumulada</th>
                    <th style={{ padding: 10, textAlign: 'right' }}>Salario 13 (Regalía)</th>
                    <th style={{ padding: 10, textAlign: 'center' }}>Condición</th>
                  </tr>
                </thead>
                <tbody>
                  {data.employees?.map((emp: any) => (
                    <tr key={emp.employeeId} style={{ borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                      <td style={{ padding: 10, fontWeight: 600 }}>
                        {emp.fullName}
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                          {formatRnc(emp.identification)}
                        </div>
                      </td>
                      <td style={{ padding: 10, color: 'var(--text-muted)' }}>{emp.hireDate}</td>
                      <td style={{ padding: 10, textAlign: 'right' }}>{money(emp.monthlySalary)}</td>
                      <td style={{ padding: 10, textAlign: 'right', color: 'var(--text-muted)' }}>{money(emp.totalOrdinarySalary)}</td>
                      <td style={{ padding: 10, textAlign: 'right', fontWeight: 700, color: 'var(--text)' }}>
                        {money(emp.christmasSalary)}
                      </td>
                      <td style={{ padding: 10, textAlign: 'center' }}>
                        <span className="badge green" style={{ fontSize: 11 }}>
                          Exento de ley
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* MODAL: GENERAR NÓMINA EXTRAORDINARIA */}
      {showGenerateModal && (
        <Modal
          title={`Generar Nómina de Regalía Pascual (${selectedYear})`}
          onClose={() => setShowGenerateModal(false)}
        >
          <div style={{ padding: 4 }}>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5, marginBottom: 16 }}>
              Se creará un nuevo período de nómina extraordinaria con un importe total de <strong>{money(data?.totalChristmasSalary || 0)}</strong> para <strong>{data?.totalEmployees || 0}</strong> colaboradores, 100% exento de TSS e ISR.
            </p>

            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                Fecha de Pago
              </label>
              <input
                type="date"
                className="input"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                style={{ width: '100%' }}
              />
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                Plazo legal: hasta el 20 de diciembre.
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 20 }}>
              <button
                type="button"
                className="btn btn-light"
                onClick={() => setShowGenerateModal(false)}
                disabled={generating}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleGenerate}
                disabled={generating}
              >
                {generating ? 'Generando...' : 'Confirmar y Generar'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

