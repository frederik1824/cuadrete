import { useState } from 'react';
import { Palmtree, Plus, Calendar, AlertCircle, CheckCircle2, ShieldCheck, Clock, Trash2 } from 'lucide-react';
import { useFetch, useToast, Modal, Loading, Empty } from '../../components/ui';
import { api } from '../../lib/api';
import { formatRnc, fdate, today } from '../../lib/format';

export default function PayrollVacations() {
  const toast = useToast();
  const [subTab, setSubTab] = useState<'balances' | 'leaves'>('balances');

  // Modal Vacaciones
  const [showVacationModal, setShowVacationModal] = useState(false);
  const [vacationForm, setVacationForm] = useState({
    employee_id: '',
    year: new Date().getFullYear(),
    days_taken: 14,
    start_date: today(),
    end_date: today(),
    return_date: today(),
    notes: '',
  });

  // Modal Licencias
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    employee_id: '',
    type: 'medica',
    start_date: today(),
    end_date: today(),
    days: 3,
    paid: true,
    subsidized_by_tss: false,
    notes: '',
  });

  // Carga de datos
  const { data: vacData, loading: loadingVac, reload: reloadVac } = useFetch<any>('/payroll/vacations');
  const { data: leaves, loading: loadingLeaves, reload: reloadLeaves } = useFetch<any[]>('/payroll/leaves');
  const { data: employees } = useFetch<any[]>('/payroll/employees');

  const activeEmployees = employees?.filter((e) => e.status === 'activo') || [];

  const handleSaveVacation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vacationForm.employee_id) {
      toast('Selecciona un colaborador.', 'error');
      return;
    }
    try {
      await api.post('/payroll/vacations', vacationForm);
      toast('Registro de vacaciones guardado exitosamente');
      setShowVacationModal(false);
      reloadVac();
    } catch (err: any) {
      toast(err.message || 'Error al guardar vacaciones.', 'error');
    }
  };

  const handleDeleteVacation = async (id: number) => {
    if (!window.confirm('¿Seguro que deseas eliminar este registro de vacaciones?')) return;
    try {
      await api.del(`/payroll/vacations/${id}`);
      toast('Registro de vacaciones eliminado');
      reloadVac();
    } catch (err: any) {
      toast(err.message || 'Error al eliminar registro.', 'error');
    }
  };

  const handleSaveLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveForm.employee_id) {
      toast('Selecciona un colaborador.', 'error');
      return;
    }
    try {
      await api.post('/payroll/leaves', leaveForm);
      toast('Licencia / Permiso registrado exitosamente');
      setShowLeaveModal(false);
      reloadLeaves();
    } catch (err: any) {
      toast(err.message || 'Error al registrar licencia.', 'error');
    }
  };

  const handleDeleteLeave = async (id: number) => {
    if (!window.confirm('¿Seguro que deseas eliminar esta licencia?')) return;
    try {
      await api.del(`/payroll/leaves/${id}`);
      toast('Registro de licencia eliminado');
      reloadLeaves();
    } catch (err: any) {
      toast(err.message || 'Error al eliminar licencia.', 'error');
    }
  };

  return (
    <div>
      {/* Sub-navegación interna Minimalista */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            className={`btn btn-sm ${subTab === 'balances' ? 'btn-primary' : 'btn-light'}`}
            onClick={() => setSubTab('balances')}
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <Palmtree size={15} /> Saldos de Vacaciones (Art. 177)
          </button>
          <button
            className={`btn btn-sm ${subTab === 'leaves' ? 'btn-primary' : 'btn-light'}`}
            onClick={() => setSubTab('leaves')}
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <Clock size={15} /> Licencias & Permisos
          </button>
        </div>

        <div>
          {subTab === 'balances' ? (
            <button
              className="btn btn-sm btn-primary"
              onClick={() => {
                if (activeEmployees.length > 0) {
                  setVacationForm((prev) => ({ ...prev, employee_id: String(activeEmployees[0].id) }));
                }
                setShowVacationModal(true);
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Plus size={14} /> Registrar Vacaciones
            </button>
          ) : (
            <button
              className="btn btn-sm btn-primary"
              onClick={() => {
                if (activeEmployees.length > 0) {
                  setLeaveForm((prev) => ({ ...prev, employee_id: String(activeEmployees[0].id) }));
                }
                setShowLeaveModal(true);
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Plus size={14} /> Registrar Licencia
            </button>
          )}
        </div>
      </div>

      {/* ========================================================= */}
      {/* SECCIÓN 1: SALDOS DE VACACIONES */}
      {/* ========================================================= */}
      {subTab === 'balances' && (
        <div>
          <div className="card" style={{ padding: '12px 16px', marginBottom: 16 }}>
            <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-muted)' }}>
              <strong>Código de Trabajo (Art. 177 / 178):</strong> 14 días laborables (1 a 5 años de servicio) o 18 días laborables (más de 5 años). Menos de 1 año: escala proporcional a partir de 5 meses.
            </div>
          </div>

          {loadingVac ? (
            <Loading text="Cargando saldos de vacaciones..." />
          ) : !vacData?.balances || vacData.balances.length === 0 ? (
            <Empty title="No hay colaboradores registrados" text="Registra colaboradores para administrar sus vacaciones." />
          ) : (
            <>
              {/* Tabla de Balances */}
              <div className="card" style={{ overflow: 'hidden', marginBottom: 20 }}>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', fontWeight: 600, fontSize: 14 }}>
                  Control de Saldos Acumulados
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
                        <th style={{ padding: 10 }}>Colaborador</th>
                        <th style={{ padding: 10 }}>Ingreso</th>
                        <th style={{ padding: 10 }}>Antigüedad</th>
                        <th style={{ padding: 10, textAlign: 'center' }}>Por Ley</th>
                        <th style={{ padding: 10, textAlign: 'center' }}>Tomados</th>
                        <th style={{ padding: 10, textAlign: 'center' }}>Disponibles</th>
                        <th style={{ padding: 10, textAlign: 'right' }}>Acción</th>
                      </tr>
                    </thead>
                    <tbody>
                      {vacData.balances.map((b: any) => (
                        <tr key={b.employee_id} style={{ borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                          <td style={{ padding: 10, fontWeight: 600 }}>
                            {b.full_name}
                            <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                              {formatRnc(b.identification)}
                            </div>
                          </td>
                          <td style={{ padding: 10, color: 'var(--text-muted)' }}>{b.hire_date}</td>
                          <td style={{ padding: 10 }}>
                            {b.tenure_years}a, {b.tenure_months}m
                          </td>
                          <td style={{ padding: 10, textAlign: 'center' }}>
                            {b.days_entitled}d
                          </td>
                          <td style={{ padding: 10, textAlign: 'center', color: 'var(--text-muted)' }}>
                            {b.days_taken}d
                          </td>
                          <td style={{ padding: 10, textAlign: 'center' }}>
                            <span
                              className={`badge ${b.days_pending > 0 ? 'green' : 'gray'}`}
                              style={{ fontWeight: 600, fontSize: 11 }}
                            >
                              {b.days_pending} días
                            </span>
                          </td>
                          <td style={{ padding: 10, textAlign: 'right' }}>
                            <button
                              className="btn btn-sm btn-light"
                              onClick={() => {
                                setVacationForm({
                                  employee_id: String(b.employee_id),
                                  year: new Date().getFullYear(),
                                  days_taken: b.days_pending > 0 ? b.days_pending : 14,
                                  start_date: today(),
                                  end_date: today(),
                                  return_date: today(),
                                  notes: '',
                                });
                                setShowVacationModal(true);
                              }}
                            >
                              + Tomar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Historial de Vacaciones Registradas */}
              {vacData.records?.length > 0 && (
                <div className="card" style={{ overflow: 'hidden' }}>
                  <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', fontWeight: 600, fontSize: 14 }}>
                    Historial de Vacaciones Tomadas
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
                          <th style={{ padding: 10 }}>Colaborador</th>
                          <th style={{ padding: 10 }}>Año</th>
                          <th style={{ padding: 10, textAlign: 'center' }}>Días</th>
                          <th style={{ padding: 10 }}>Período</th>
                          <th style={{ padding: 10 }}>Estado</th>
                          <th style={{ padding: 10 }}>Notas</th>
                          <th style={{ padding: 10, textAlign: 'right' }}>Acción</th>
                        </tr>
                      </thead>
                      <tbody>
                        {vacData.records.map((r: any) => (
                          <tr key={r.id} style={{ borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                            <td style={{ padding: 10, fontWeight: 500 }}>
                              {r.first_name} {r.last_name}
                            </td>
                            <td style={{ padding: 10 }}>{r.year}</td>
                            <td style={{ padding: 10, textAlign: 'center', fontWeight: 600 }}>{r.days_taken}</td>
                            <td style={{ padding: 10, fontSize: 12, color: 'var(--text-muted)' }}>
                              {r.start_date ? `${fdate(r.start_date)} al ${fdate(r.end_date)}` : '—'}
                            </td>
                            <td style={{ padding: 10 }}>
                              <span className="badge green" style={{ textTransform: 'capitalize', fontSize: 11 }}>
                                {r.status}
                              </span>
                            </td>
                            <td style={{ padding: 10, color: 'var(--text-muted)', fontSize: 12 }}>{r.notes || '—'}</td>
                            <td style={{ padding: 10, textAlign: 'right' }}>
                              <button
                                className="btn btn-sm btn-light"
                                onClick={() => handleDeleteVacation(r.id)}
                                title="Eliminar registro"
                              >
                                <Trash2 size={13} color="var(--red)" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* SECCIÓN 2: LICENCIAS Y PERMISOS */}
      {/* ========================================================= */}
      {subTab === 'leaves' && (
        <div>
          {loadingLeaves ? (
            <Loading text="Cargando licencias registradas..." />
          ) : !leaves || leaves.length === 0 ? (
            <Empty
              title="No hay licencias registradas"
              text="Registra licencias médicas, maternidad, paternidad o permisos de los colaboradores."
              action={
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => setShowLeaveModal(true)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Plus size={14} /> Registrar Licencia
                </button>
              }
            />
          ) : (
            <div className="card" style={{ overflow: 'hidden' }}>
              <div style={{ overflowX: 'auto' }}>
                <table className="table" style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-card-subtle)', textAlign: 'left', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
                      <th style={{ padding: 10 }}>Colaborador</th>
                      <th style={{ padding: 10 }}>Tipo de Licencia</th>
                      <th style={{ padding: 10 }}>Fechas</th>
                      <th style={{ padding: 10, textAlign: 'center' }}>Días</th>
                      <th style={{ padding: 10 }}>Remuneración</th>
                      <th style={{ padding: 10 }}>Subsidio</th>
                      <th style={{ padding: 10 }}>Notas</th>
                      <th style={{ padding: 10, textAlign: 'right' }}>Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaves.map((l: any) => (
                      <tr key={l.id} style={{ borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                        <td style={{ padding: 10, fontWeight: 500 }}>
                          {l.first_name} {l.last_name}
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{l.job_title}</div>
                        </td>
                        <td style={{ padding: 10 }}>
                          <span
                            className="badge gray"
                            style={{ textTransform: 'capitalize', fontSize: 11 }}
                          >
                            {l.type.replace('_', ' ')}
                          </span>
                        </td>
                        <td style={{ padding: 10, fontSize: 12, color: 'var(--text-muted)' }}>
                          {fdate(l.start_date)} al {fdate(l.end_date)}
                        </td>
                        <td style={{ padding: 10, textAlign: 'center', fontWeight: 600 }}>{l.days}</td>
                        <td style={{ padding: 10, fontSize: 12 }}>
                          {l.paid ? 'Con goce de sueldo' : 'Sin goce de sueldo'}
                        </td>
                        <td style={{ padding: 10 }}>
                          {l.subsidized_by_tss ? (
                            <span className="badge green" style={{ fontSize: 10 }}>
                              SISALRIL/TSS
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>Empresa</span>
                          )}
                        </td>
                        <td style={{ padding: 10, color: 'var(--text-muted)', fontSize: 12 }}>{l.notes || '—'}</td>
                        <td style={{ padding: 10, textAlign: 'right' }}>
                          <button
                            className="btn btn-sm btn-light"
                            onClick={() => handleDeleteLeave(l.id)}
                            title="Eliminar licencia"
                          >
                            <Trash2 size={13} color="var(--red)" />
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

      {/* MODAL: REGISTRAR VACACIONES */}
      {showVacationModal && (
        <Modal title="Registrar Período de Vacaciones" onClose={() => setShowVacationModal(false)}>
          <form onSubmit={handleSaveVacation}>
            <div style={{ marginBottom: 14 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                Colaborador *
              </label>
              <select
                className="input"
                value={vacationForm.employee_id}
                onChange={(e) => setVacationForm((p) => ({ ...p, employee_id: e.target.value }))}
                required
                style={{ width: '100%' }}
              >
                <option value="">-- Seleccionar Colaborador --</option>
                {activeEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.first_name} {emp.last_name} ({formatRnc(emp.identification)})
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Año Computable *
                </label>
                <input
                  type="number"
                  className="input"
                  value={vacationForm.year}
                  onChange={(e) => setVacationForm((p) => ({ ...p, year: Number(e.target.value) }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Días a Tomar *
                </label>
                <input
                  type="number"
                  className="input"
                  value={vacationForm.days_taken}
                  onChange={(e) => setVacationForm((p) => ({ ...p, days_taken: Number(e.target.value) }))}
                  required
                  min={1}
                  max={30}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Fecha de Inicio
                </label>
                <input
                  type="date"
                  className="input"
                  value={vacationForm.start_date}
                  onChange={(e) => setVacationForm((p) => ({ ...p, start_date: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Fecha de Retorno
                </label>
                <input
                  type="date"
                  className="input"
                  value={vacationForm.return_date}
                  onChange={(e) => setVacationForm((p) => ({ ...p, return_date: e.target.value }))}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Notas</label>
              <textarea
                className="input"
                rows={2}
                value={vacationForm.notes}
                onChange={(e) => setVacationForm((p) => ({ ...p, notes: e.target.value }))}
                placeholder="Observaciones de la solicitud o resolución de vacaciones..."
                style={{ width: '100%' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-light" onClick={() => setShowVacationModal(false)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary">
                Guardar Vacaciones
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL: REGISTRAR LICENCIA */}
      {showLeaveModal && (
        <Modal title="Registrar Licencia o Permiso" onClose={() => setShowLeaveModal(false)}>
          <form onSubmit={handleSaveLeave}>
            <div style={{ marginBottom: 14 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                Colaborador *
              </label>
              <select
                className="input"
                value={leaveForm.employee_id}
                onChange={(e) => setLeaveForm((p) => ({ ...p, employee_id: e.target.value }))}
                required
                style={{ width: '100%' }}
              >
                <option value="">-- Seleccionar Colaborador --</option>
                {activeEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.first_name} {emp.last_name} ({formatRnc(emp.identification)})
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Tipo de Licencia *
                </label>
                <select
                  className="input"
                  value={leaveForm.type}
                  onChange={(e) => setLeaveForm((p) => ({ ...p, type: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                >
                  <option value="medica">Licencia Médica</option>
                  <option value="maternidad">Maternidad (14 semanas)</option>
                  <option value="paternidad">Paternidad (2 días)</option>
                  <option value="matrimonio">Matrimonio (3 días)</option>
                  <option value="duelo">Duelo familiar (3 días)</option>
                  <option value="estudio">Permiso de Estudio</option>
                  <option value="sin_sueldo">Permiso Sin Sueldo</option>
                  <option value="otra">Otra</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Días Totales *
                </label>
                <input
                  type="number"
                  className="input"
                  value={leaveForm.days}
                  onChange={(e) => setLeaveForm((p) => ({ ...p, days: Number(e.target.value) }))}
                  required
                  min={1}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Fecha de Inicio *
                </label>
                <input
                  type="date"
                  className="input"
                  value={leaveForm.start_date}
                  onChange={(e) => setLeaveForm((p) => ({ ...p, start_date: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Fecha de Fin *
                </label>
                <input
                  type="date"
                  className="input"
                  value={leaveForm.end_date}
                  onChange={(e) => setLeaveForm((p) => ({ ...p, end_date: e.target.value }))}
                  required
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 20, marginBottom: 16 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={leaveForm.paid}
                  onChange={(e) => setLeaveForm((p) => ({ ...p, paid: e.target.checked }))}
                />
                Con goce de sueldo
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={leaveForm.subsidized_by_tss}
                  onChange={(e) => setLeaveForm((p) => ({ ...p, subsidized_by_tss: e.target.checked }))}
                />
                Subsidio cubierto por SISALRIL/TSS
              </label>
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Notas</label>
              <textarea
                className="input"
                rows={2}
                value={leaveForm.notes}
                onChange={(e) => setLeaveForm((p) => ({ ...p, notes: e.target.value }))}
                placeholder="Diagnóstico médico, número de licencia o detalles..."
                style={{ width: '100%' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-light" onClick={() => setShowLeaveModal(false)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary">
                Guardar Licencia
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
