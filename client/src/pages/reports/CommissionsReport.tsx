import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award, Briefcase, Calendar, Check, CircleDollarSign, Download, Edit2,
  FileSpreadsheet, FileText, Filter, Percent, Printer, RefreshCw, UserCheck, Users
} from 'lucide-react';
import { api } from '../../lib/api';
import { downloadText, fdate, money, monthStart, round2, toCSV, today } from '../../lib/format';
import { DateRangePicker, ErrorBox, Field, Loading, Modal, PageHeader, useToast } from '../../components/ui';
import { useCan } from '../../lib/permissions';

export function CommissionsReport() {
  const toast = useToast();
  const can = useCan();
  const canManage = can('settings', 'write') || can('sales', 'write');

  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [basis, setBasis] = useState<'collected' | 'invoiced' | 'seller_default'>('collected');
  const [sellerId, setSellerId] = useState<string>('');
  const [allSellers, setAllSellers] = useState<any[]>([]);

  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Modal para configurar comisión del vendedor
  const [editingSeller, setEditingSeller] = useState<any | null>(null);
  const [editPct, setEditPct] = useState<number>(0);
  const [editBasis, setEditBasis] = useState<'collected' | 'invoiced'>('collected');
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    api.get('/sellers').then((s: any) => setAllSellers(s || [])).catch((error: any) => toast(error.message || 'No se pudieron cargar los datos.', 'error'));
  }, []);

  const loadReport = () => {
    setLoading(true);
    const sp = new URLSearchParams();
    if (from) sp.set('from', from);
    if (to) sp.set('to', to);
    if (basis) sp.set('basis', basis);
    if (sellerId) sp.set('seller_id', sellerId);

    api.get(`/commissions?${sp.toString()}`)
      .then((res: any) => {
        setData(res);
        setError(null);
      })
      .catch((err: any) => setError(err.message || 'Error al calcular las comisiones.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadReport();
  }, [from, to, basis, sellerId, reloadKey]);

  const handleOpenEdit = (s: any) => {
    setEditingSeller(s);
    setEditPct(Number(s.commission_pct) || 0);
    setEditBasis(s.commission_basis || 'collected');
  };

  const handleSaveCommission = async () => {
    if (!editingSeller) return;
    setSavingEdit(true);
    try {
      await api.put(`/sellers/${editingSeller.seller_id || editingSeller.id}/commission`, {
        commission_pct: editPct,
        commission_basis: editBasis,
      });
      toast(`Comisión de ${editingSeller.seller_name || editingSeller.name} actualizada.`);
      setEditingSeller(null);
      setReloadKey((k) => k + 1);
    } catch (err: any) {
      toast(err.message || 'Error al actualizar comisión.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const exportCSV = () => {
    if (!data?.lines?.length) return;
    const cols = [
      { key: 'date', label: 'Fecha' },
      { key: 'seller_name', label: 'Vendedor' },
      { key: 'doc_type', label: 'Tipo' },
      { key: 'ref_number', label: 'Comprobante / Documento' },
      { key: 'contact_name', label: 'Cliente' },
      { key: 'base_amount', label: 'Monto Base' },
      { key: 'commission_pct', label: '% Comisión' },
      { key: 'commission_amount', label: 'Comisión Devengada' },
    ];
    downloadText(`comisiones_${from}_a_${to}.csv`, toCSV(data.lines, cols), 'text/csv');
    toast('Reporte detallado de comisiones exportado a CSV.');
  };

  const kpis = data?.kpis || { total_base: 0, total_commission: 0, sellers_count: 0, transactions_count: 0 };

  return (
    <div className="commissions-report-page" style={{ maxWidth: 1100, margin: '0 auto' }}>
      <PageHeader
        title="Liquidación de Comisiones por Vendedor"
        sub="Cálculo, cuadre y reporte de comisiones devengadas sobre ventas cobradas o facturadas"
        actions={
          <div className="row wrap" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn"
              onClick={exportCSV}
              disabled={!data?.lines?.length}
              title="Exportar a CSV para nómina"
            >
              <Download size={15} /> Exportar CSV
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => window.print()}
              disabled={!data}
              title="Imprimir liquidación"
            >
              <Printer size={15} /> Imprimir
            </button>
          </div>
        }
      />

      {/* Filter Toolbar */}
      <div className="card no-print" style={{ padding: 16, marginBottom: 16 }}>
        <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
            <DateRangePicker from={from} to={to} onFromChange={setFrom} onToChange={setTo} />

            <div>
              <select
                className="input sm"
                style={{ width: 'auto', minWidth: 200 }}
                value={basis}
                onChange={(e) => setBasis(e.target.value as any)}
                aria-label="Base de cálculo"
              >
                <option value="collected">Base: Cobros Recaudados (Recomendado)</option>
                <option value="invoiced">Base: Facturación Neta</option>
                <option value="seller_default">Base: Según Esquema de Cada Vendedor</option>
              </select>
            </div>

            <div>
              <select
                className="input sm"
                style={{ width: 'auto', minWidth: 180 }}
                value={sellerId}
                onChange={(e) => setSellerId(e.target.value)}
                aria-label="Vendedor"
              >
                <option value="">Todos los vendedores</option>
                {allSellers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.commission_pct || 0}%)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            className="btn ghost icon sm"
            onClick={() => setReloadKey((k) => k + 1)}
            title="Refrescar cálculo"
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      <ErrorBox error={error} />

      {/* KPI Cards */}
      <div className="doc-kpis-bar" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
        <div className="card doc-kpi-card" style={{ borderLeft: '4px solid var(--brand)' }}>
          <div className="doc-kpi-label">Volumen Base Comisionable</div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--brand)' }}>{money(kpis.total_base)}</div>
          <div className="doc-kpi-sub muted">Monto neto {basis === 'invoiced' ? 'facturado' : 'recaudado'}</div>
        </div>

        <div className="card doc-kpi-card" style={{ borderLeft: '4px solid var(--green)' }}>
          <div className="doc-kpi-label">Total Comisiones Devengadas</div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--green)', fontSize: 24, fontWeight: 800 }}>
            {money(kpis.total_commission)}
          </div>
          <div className="doc-kpi-sub muted">Total a liquidar en nómina</div>
        </div>

        <div className="card doc-kpi-card">
          <div className="doc-kpi-label">Vendedores Activos</div>
          <div className="doc-kpi-value mono">{kpis.sellers_count}</div>
          <div className="doc-kpi-sub muted">Con porcentaje o actividad</div>
        </div>

        <div className="card doc-kpi-card">
          <div className="doc-kpi-label">Transacciones Liquidadas</div>
          <div className="doc-kpi-value mono">{kpis.transactions_count}</div>
          <div className="doc-kpi-sub muted">{basis === 'invoiced' ? 'Facturas' : 'Cobros'} imputados</div>
        </div>
      </div>

      {loading ? (
        <div style={{ padding: 60, textAlign: 'center' }}><Loading /></div>
      ) : (
        <div className="stack" style={{ gap: 20 }}>
          {/* Sellers Summary Table */}
          <div className="card" style={{ padding: 20 }}>
            <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700 }}>Resumen por Vendedor</h3>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
                  Liquidación agrupada del período {fdate(from)} al {fdate(to)}
                </p>
              </div>
            </div>

            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Vendedor</th>
                    <th className="num">% Comisión</th>
                    <th>Base Aplicada</th>
                    <th className="num">Transacciones</th>
                    <th className="num">Volumen Base</th>
                    <th className="num" style={{ color: 'var(--green)' }}>Comisión a Pagar</th>
                    {canManage && <th className="num no-print" style={{ width: 100 }}>Ajustar %</th>}
                  </tr>
                </thead>
                <tbody>
                  {(data?.sellers || []).map((s: any) => (
                    <tr key={s.seller_id}>
                      <td>
                        <div style={{ fontWeight: 600, color: 'var(--ink)' }}>{s.seller_name}</div>
                        {s.email && <div className="muted small">{s.email}</div>}
                      </td>
                      <td className="num font-semibold mono">
                        {s.commission_pct}%
                      </td>
                      <td>
                        <span className="badge" style={{ fontSize: 11, background: 'var(--surface-2)' }}>
                          {s.effective_basis === 'invoiced' ? 'Facturación' : 'Cobros recaudados'}
                        </span>
                      </td>
                      <td className="num mono">{s.transaction_count}</td>
                      <td className="num font-semibold mono">{money(s.total_base)}</td>
                      <td className="num font-semibold mono" style={{ fontSize: 15, color: s.total_commission > 0 ? 'var(--green)' : 'var(--muted)' }}>
                        {money(s.total_commission)}
                      </td>
                      {canManage && (
                        <td className="num no-print">
                          <button
                            type="button"
                            className="btn ghost sm"
                            onClick={() => handleOpenEdit(s)}
                            title="Editar porcentaje y base"
                          >
                            <Edit2 size={13} /> Configurar
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ background: 'var(--surface-2)', fontWeight: 700 }}>
                    <td colSpan={4}>TOTAL GENERAL LIQUIDADO:</td>
                    <td className="num mono" style={{ fontSize: 15 }}>{money(kpis.total_base)}</td>
                    <td className="num mono" style={{ fontSize: 16, color: 'var(--green)' }}>{money(kpis.total_commission)}</td>
                    {canManage && <td className="no-print"></td>}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Itemized Detail Table */}
          <div className="card" style={{ padding: 20 }}>
            <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700 }}>Detalle de Transacciones Liquidadas</h3>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
                  Auditoría transacción por transacción con el cálculo de comisión devengada
                </p>
              </div>
            </div>

            {!data?.lines?.length ? (
              <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--muted)' }}>
                No se registraron transacciones con vendedores asignados en este rango de fechas.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table doc-lines">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Vendedor</th>
                      <th>Comprobante</th>
                      <th>Cliente</th>
                      <th>Tipo</th>
                      <th className="num">Monto Base</th>
                      <th className="num">% Com.</th>
                      <th className="num">Comisión Devengada</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.lines.map((l: any, i: number) => (
                      <tr key={i}>
                        <td className="nowrap mono">{fdate(l.date)}</td>
                        <td style={{ fontWeight: 600 }}>{l.seller_name}</td>
                        <td>
                          {l.doc_id ? (
                            <Link
                              to={`/ingresos/facturas/${l.doc_id}`}
                              className="font-semibold mono"
                              style={{ color: 'var(--brand)' }}
                            >
                              {l.ref_number}
                            </Link>
                          ) : (
                            <span className="mono">{l.ref_number}</span>
                          )}
                        </td>
                        <td>{l.contact_name}</td>
                        <td>
                          <span className="badge" style={{ fontSize: 11 }}>
                            {l.doc_type === 'payment' ? 'Cobro Recaudado' : l.doc_type === 'credit_note' ? 'Nota Crédito' : 'Factura Venta'}
                          </span>
                        </td>
                        <td className="num mono font-semibold">{money(l.base_amount)}</td>
                        <td className="num mono">{l.commission_pct}%</td>
                        <td className="num mono font-semibold" style={{ color: 'var(--green)' }}>
                          {money(l.commission_amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Configurar Comisión */}
      {editingSeller && (
        <Modal
          title={`Configurar Comisión · ${editingSeller.seller_name || editingSeller.name}`}
          onClose={() => setEditingSeller(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEditingSeller(null)} disabled={savingEdit}>
                Cancelar
              </button>
              <button type="button" className="btn primary" onClick={handleSaveCommission} disabled={savingEdit}>
                {savingEdit ? 'Guardando…' : 'Guardar Esquema'}
              </button>
            </>
          }
        >
          <div className="stack" style={{ gap: 14 }}>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
              Define el porcentaje de comisión que percibirá este vendedor y sobre qué base se calculará su liquidación.
            </p>

            <Field label="Porcentaje de Comisión (%) *">
              <div style={{ position: 'relative' }}>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  className="input"
                  style={{ paddingRight: 32 }}
                  value={editPct}
                  onChange={(e) => setEditPct(Number(e.target.value))}
                />
                <Percent size={14} style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)' }} />
              </div>
            </Field>

            <Field label="Base de Liquidación de Comisión *">
              <select
                className="input"
                value={editBasis}
                onChange={(e) => setEditBasis(e.target.value as any)}
              >
                <option value="collected">Por Cobros Recaudados (Recomendado · Paga sobre lo cobrado en caja)</option>
                <option value="invoiced">Por Ventas Facturadas (Paga inmediatamente sobre la factura emitida)</option>
              </select>
            </Field>
          </div>
        </Modal>
      )}
    </div>
  );
}
