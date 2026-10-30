import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeftRight, ArrowRight, Ban, CheckCircle2, Clock, Download,
  ExternalLink, FileText, Package, Plus, Printer, Trash2, Truck
} from 'lucide-react';
import { api } from '../lib/api';
import { fdate, today } from '../lib/format';
import { useAuth } from '../lib/auth';
import { useCan } from '../lib/permissions';
import {
  Empty, EducationalEmptyState, ErrorBox, Field, Loading, PageHeader, SearchInput, useConfirm, useToast
} from '../components/ui';

export function WarehouseTransfersList() {
  const toast = useToast();
  const nav = useNavigate();
  const can = useCan();
  const writable = can('inventory', 'write');
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'in_transit' | 'received' | 'void'>('all');
  const [search, setSearch] = useState('');
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [fromWh, setFromWh] = useState('');
  const [toWh, setToWh] = useState('');

  useEffect(() => {
    api.get('/warehouses').then((w) => setWarehouses(w || [])).catch((error: any) => toast(error.message || 'No se pudieron cargar los datos.', 'error'));
  }, []);

  const loadData = () => {
    setLoading(true);
    const sp = new URLSearchParams();
    if (statusFilter !== 'all') sp.set('status', statusFilter);
    if (fromWh) sp.set('from_warehouse_id', fromWh);
    if (toWh) sp.set('to_warehouse_id', toWh);
    if (search.trim()) sp.set('q', search.trim());

    api.get(`/inventory-transfers?${sp.toString()}`)
      .then((res: any) => {
        setRows(res.rows || []);
        setError(null);
      })
      .catch((err: any) => setError(err.message || 'Error al cargar los traslados.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
  }, [statusFilter, fromWh, toWh, search]);

  const inTransitCount = rows.filter((r) => r.status === 'in_transit').length;
  const receivedCount = rows.filter((r) => r.status === 'received').length;
  const voidCount = rows.filter((r) => r.status === 'void').length;

  return (
    <>
      <PageHeader
        title="Traslados de Almacén"
        sub="Control de transferencias y conduces internos de inventario entre almacenes y sucursales"
        actions={
          writable ? (
            <Link to="/inventario/traslados/nuevo" className="btn primary">
              <Plus size={16} /> Nuevo traslado
            </Link>
          ) : undefined
        }
      />

      <div className="doc-kpis-bar">
        <div className="card doc-kpi-card" style={{ borderLeft: '4px solid var(--amber)' }}>
          <div className="doc-kpi-label">En Tránsito</div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--amber)' }}>{inTransitCount}</div>
          <div className="doc-kpi-sub muted">Despachados, pendientes de recibir</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeft: '4px solid var(--green)' }}>
          <div className="doc-kpi-label">Recibidos</div>
          <div className="doc-kpi-value mono" style={{ color: 'var(--green)' }}>{receivedCount}</div>
          <div className="doc-kpi-sub muted">Inventario integrado en destino</div>
        </div>
        <div className="card doc-kpi-card">
          <div className="doc-kpi-label">Total Traslados</div>
          <div className="doc-kpi-value mono">{rows.length}</div>
          <div className="doc-kpi-sub muted">{voidCount} anulados</div>
        </div>
      </div>

      <div className="card">
        <div className="card-head doc-list-head">
          <div className="row wrap doc-filter-actions" style={{ width: '100%', justifyContent: 'space-between' }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <div className="tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
                <button
                  type="button"
                  className={statusFilter === 'all' ? 'active' : ''}
                  onClick={() => setStatusFilter('all')}
                >
                  Todos
                </button>
                <button
                  type="button"
                  className={statusFilter === 'in_transit' ? 'active' : ''}
                  onClick={() => setStatusFilter('in_transit')}
                >
                  En tránsito
                </button>
                <button
                  type="button"
                  className={statusFilter === 'received' ? 'active' : ''}
                  onClick={() => setStatusFilter('received')}
                >
                  Recibidos
                </button>
                <button
                  type="button"
                  className={statusFilter === 'void' ? 'active' : ''}
                  onClick={() => setStatusFilter('void')}
                >
                  Anulados
                </button>
              </div>

              {warehouses.length > 1 && (
                <>
                  <select
                    className="input sm"
                    style={{ width: 'auto' }}
                    value={fromWh}
                    onChange={(e) => setFromWh(e.target.value)}
                    aria-label="Origen"
                  >
                    <option value="">Todos los orígenes</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        Desde: {w.name}
                      </option>
                    ))}
                  </select>

                  <select
                    className="input sm"
                    style={{ width: 'auto' }}
                    value={toWh}
                    onChange={(e) => setToWh(e.target.value)}
                    aria-label="Destino"
                  >
                    <option value="">Todos los destinos</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        Hacia: {w.name}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>

            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              <SearchInput value={search} onChange={setSearch} placeholder="Número o notas…" />
            </div>
          </div>
        </div>

        <ErrorBox error={error} />

        {loading ? (
          <div style={{ padding: 40, textAlign: 'center' }}><Loading /></div>
        ) : rows.length === 0 ? (
          search ? (
            <Empty
              icon={<SearchInput value="" onChange={() => {}} />}
              title="Sin coincidencias"
              text={`No se encontraron traslados que coincidan con "${search}".`}
              action={<button className="btn secondary" onClick={() => setSearch('')}>Limpiar filtro</button>}
            />
          ) : (
            <EducationalEmptyState
              title="Movimientos y Traslados entre Almacenes"
              subtitle="Transfiere mercancía de forma segura entre sucursales o depósitos emitiendo conduces de despacho en tránsito."
              icon={<Truck size={32} />}
              badgeText="Control Multialmacén"
              steps={[
                { step: 1, title: 'Almacén de origen y destino', desc: 'Selecciona desde qué depósito sale el stock y cuál lo recibirá.' },
                { step: 2, title: 'Selecciona los productos', desc: 'Agrega las referencias y cantidades a trasladar verificando existencias.' },
                { step: 3, title: 'Despacha y recibe con 1-clic', desc: 'Genera el conduce de carga y confirma la recepción en destino.' }
              ]}
              action={
                writable ? (
                  <Link to="/inventario/traslados/nuevo" className="btn primary" style={{ padding: '10px 20px', fontWeight: 700 }}>
                    <Plus size={16} /> Crear primer traslado
                  </Link>
                ) : undefined
              }
              proTip="El inventario en tránsito se descuenta del almacén de origen al despachar y se suma al destino al recibir."
            />
          )
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Número</th>
                  <th>Fecha</th>
                  <th>Ruta de Almacén</th>
                  <th className="num">Líneas</th>
                  <th className="num">Unidades</th>
                  <th>Estado</th>
                  <th>Creado por</th>
                  <th className="num">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => nav(`/inventario/traslados/${r.id}`)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td className="nowrap font-semibold mono" style={{ color: 'var(--brand)' }}>
                      {r.number}
                    </td>
                    <td className="nowrap mono">{fdate(r.date)}</td>
                    <td>
                      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                        <span style={{ fontWeight: 600 }}>{r.from_warehouse_name}</span>
                        <ArrowRight size={13} style={{ color: 'var(--muted)' }} />
                        <span style={{ fontWeight: 600, color: 'var(--brand)' }}>{r.to_warehouse_name}</span>
                      </div>
                      {r.notes && <div className="muted small">{r.notes}</div>}
                    </td>
                    <td className="num">{r.line_count}</td>
                    <td className="num font-semibold mono">{r.total_units}</td>
                    <td>
                      {r.status === 'in_transit' && (
                        <span className="badge warning" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Truck size={12} /> En tránsito
                        </span>
                      )}
                      {r.status === 'received' && (
                        <span className="badge success" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <CheckCircle2 size={12} /> Recibido
                        </span>
                      )}
                      {r.status === 'void' && (
                        <span className="badge danger">Anulado</span>
                      )}
                    </td>
                    <td className="muted small">{r.created_by_name || '—'}</td>
                    <td className="num" onClick={(e) => e.stopPropagation()}>
                      <Link to={`/inventario/traslados/${r.id}`} className="btn ghost sm" title="Ver conduce">
                        <FileText size={14} /> Conduce
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

export function WarehouseTransferNew() {
  const nav = useNavigate();
  const toast = useToast();
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [date, setDate] = useState(today());
  const [fromWarehouseId, setFromWarehouseId] = useState<number | ''>('');
  const [toWarehouseId, setToWarehouseId] = useState<number | ''>('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Array<{ item_id: number | ''; quantity: number | ''; available?: number }>>([
    { item_id: '', quantity: '' },
  ]);

  useEffect(() => {
    Promise.all([
      api.get('/warehouses'),
      api.get('/items?type=product&track_inventory=1&limit=500'),
    ]).then(([whs, its]: any[]) => {
      const activeWhs = (whs || []).filter((w: any) => w.active);
      setWarehouses(activeWhs);
      if (activeWhs.length >= 2) {
        setFromWarehouseId(activeWhs[0].id);
        setToWarehouseId(activeWhs[1].id);
      } else if (activeWhs.length === 1) {
        setFromWarehouseId(activeWhs[0].id);
      }
      setItems((its.rows || its || []).filter((i: any) => i.active && i.type === 'product'));
    }).catch((err: any) => setError(err.message || 'Error al cargar almacenes y productos.'))
      .finally(() => setLoading(false));
  }, []);

  // Fetch stock when item or fromWarehouse changes
  const checkStock = async (itemId: number, whId: number) => {
    if (!itemId || !whId) return 0;
    try {
      const res: any = await api.get(`/items/${itemId}`);
      return Number(res?.quantity || 0);
    } catch {
      return 0;
    }
  };

  const handleItemChange = async (index: number, itemId: number) => {
    const updated = [...lines];
    updated[index].item_id = itemId;
    if (fromWarehouseId) {
      const stock = await checkStock(itemId, Number(fromWarehouseId));
      updated[index].available = stock;
    }
    setLines(updated);
  };

  const addLine = () => {
    setLines([...lines, { item_id: '', quantity: '' }]);
  };

  const removeLine = (index: number) => {
    if (lines.length <= 1) return;
    setLines(lines.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromWarehouseId || !toWarehouseId) {
      setError('Debes seleccionar almacén de origen y almacén de destino.');
      return;
    }
    if (fromWarehouseId === toWarehouseId) {
      setError('El almacén de destino no puede ser igual al de origen.');
      return;
    }
    const cleanLines = lines.filter((l) => Number(l.item_id) > 0 && Number(l.quantity) > 0);
    if (!cleanLines.length) {
      setError('Debes agregar al menos un producto con cantidad válida.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res: any = await api.post('/inventory-transfers', {
        date,
        from_warehouse_id: Number(fromWarehouseId),
        to_warehouse_id: Number(toWarehouseId),
        notes,
        lines: cleanLines.map((l) => ({ item_id: Number(l.item_id), quantity: Number(l.quantity) })),
      });
      toast('Traslado despachado exitosamente en estado En Tránsito.');
      nav(`/inventario/traslados/${res.id}`);
    } catch (err: any) {
      setError(err.message || 'Error al registrar el traslado.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loading />;

  return (
    <div className="module-page" style={{ maxWidth: 860, margin: '0 auto' }}>
      <PageHeader
        title="Nuevo Traslado de Almacén"
        sub="Despacho de mercancía entre almacenes internos"
      />

      <form onSubmit={handleSubmit} className="stack" style={{ gap: 16 }}>
        <ErrorBox error={error} />

        <div className="card" style={{ padding: 20 }}>
          <h3 style={{ margin: '0 0 16px', fontSize: 16 }}>Datos de la Transferencia</h3>

          <div className="grid g3">
            <Field label="Fecha de Despacho *">
              <input
                type="date"
                required
                className="input"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>

            <Field label="Almacén Origen (Salida) *">
              <select
                required
                className="input"
                value={fromWarehouseId}
                onChange={(e) => setFromWarehouseId(Number(e.target.value))}
              >
                <option value="">Selecciona origen…</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id} disabled={w.id === toWarehouseId}>
                    {w.name} {w.is_default ? '(Principal)' : ''}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Almacén Destino (Entrada) *">
              <select
                required
                className="input"
                value={toWarehouseId}
                onChange={(e) => setToWarehouseId(Number(e.target.value))}
              >
                <option value="">Selecciona destino…</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id} disabled={w.id === fromWarehouseId}>
                    {w.name} {w.is_default ? '(Principal)' : ''}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div style={{ marginTop: 12 }}>
            <Field label="Observaciones o Motivo del Traslado">
              <input
                className="input"
                placeholder="Ej. Transferencia de mercancía para reabastecer sucursal o pedido especial"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
          </div>
        </div>

        <div className="card" style={{ padding: 20 }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>Productos a Trasladar</h3>
            <button type="button" className="btn sm" onClick={addLine}>
              <Plus size={15} /> Agregar producto
            </button>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: '60%' }}>Producto</th>
                  <th className="num" style={{ width: '30%' }}>Cantidad</th>
                  <th style={{ width: '10%' }}></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, idx) => (
                  <tr key={idx}>
                    <td>
                      <select
                        required
                        className="input sm"
                        value={l.item_id}
                        onChange={(e) => handleItemChange(idx, Number(e.target.value))}
                      >
                        <option value="">Selecciona un producto…</option>
                        {items.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name} {it.reference ? `(${it.reference})` : ''} · Stock: {it.quantity || 0}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="number"
                        step="any"
                        min="0.01"
                        required
                        className="input sm num"
                        placeholder="Cantidad"
                        value={l.quantity}
                        onChange={(e) => {
                          const val = e.target.value === '' ? '' : Number(e.target.value);
                          const upd = [...lines];
                          upd[idx].quantity = val;
                          setLines(upd);
                        }}
                      />
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <button
                        type="button"
                        className="btn ghost icon sm danger"
                        disabled={lines.length <= 1}
                        onClick={() => removeLine(idx)}
                        title="Quitar producto"
                      >
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
          <button type="button" className="btn" onClick={() => nav('/inventario/traslados')} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            <Truck size={16} /> {busy ? 'Despachando…' : 'Despachar Traslado (En Tránsito)'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function WarehouseTransferView() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { company } = useAuth();
  const { confirm, dialog } = useConfirm();
  const can = useCan();
  const writable = can('inventory', 'write');

  const [transfer, setTransfer] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fetchTransfer = () => {
    setLoading(true);
    api.get(`/inventory-transfers/${id}`)
      .then((res: any) => {
        setTransfer(res);
        setError(null);
      })
      .catch((err: any) => setError(err.message || 'Error al cargar el traslado.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchTransfer();
  }, [id]);

  const handleReceive = async () => {
    if (!transfer) return;
    const ok = await confirm(
      `¿Confirmas que la mercancía del traslado ${transfer.number} ha llegado a conformidad al almacén "${transfer.to_warehouse_name}"? Esta acción integrará las existencias al inventario de destino.`,
      false
    );
    if (!ok) return;

    setBusy(true);
    try {
      await api.post(`/inventory-transfers/${transfer.id}/receive`, {});
      toast('¡Mercancía recibida a satisfacción! El stock se sumó al almacén de destino.');
      fetchTransfer();
    } catch (err: any) {
      toast(err.message || 'Error al recibir el traslado.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleVoid = async () => {
    if (!transfer) return;
    const ok = await confirm(
      `¿Estás seguro de anular el traslado ${transfer.number}? Si estaba en tránsito, el inventario se revertirá al almacén de origen.`,
      true
    );
    if (!ok) return;

    setBusy(true);
    try {
      await api.post(`/inventory-transfers/${transfer.id}/void`, {});
      toast('Traslado anulado exitosamente. Movimientos de stock revertidos.');
      fetchTransfer();
    } catch (err: any) {
      toast(err.message || 'Error al anular el traslado.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Loading />;
  if (error || !transfer) return <ErrorBox error={error || 'Traslado no encontrado.'} />;

  const isInTransit = transfer.status === 'in_transit';
  const isReceived = transfer.status === 'received';
  const isVoid = transfer.status === 'void';

  return (
    <div className="warehouse-transfer-detail" style={{ maxWidth: 860, margin: '0 auto' }}>
      {dialog}

      <div className="no-print" style={{ marginBottom: 16 }}>
        <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <button type="button" className="btn ghost sm" onClick={() => nav('/inventario/traslados')}>
              ← Volver al listado
            </button>
            <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--ink)' }}>
              Traslado {transfer.number}
            </span>
          </div>

          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={() => window.print()}>
              <Printer size={15} /> Imprimir Conduce
            </button>

            {writable && isInTransit && (
              <>
                <button
                  type="button"
                  className="btn primary"
                  style={{ background: 'var(--green)', borderColor: 'var(--green)' }}
                  onClick={handleReceive}
                  disabled={busy}
                >
                  <CheckCircle2 size={15} /> Confirmar Recepción
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onClick={handleVoid}
                  disabled={busy}
                >
                  <Ban size={15} /> Anular Conduce
                </button>
              </>
            )}

            {writable && isReceived && (
              <button
                type="button"
                className="btn danger"
                onClick={handleVoid}
                disabled={busy}
              >
                <Ban size={15} /> Anular Conduce
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Printable Conduce Sheet */}
      <div className="card printable-conduce" style={{ padding: 32, background: 'var(--surface)', borderRadius: 12 }}>
        {/* Conduce Header */}
        <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '2px solid var(--line)', paddingBottom: 20 }}>
          <div>
            <h2 style={{ margin: '0 0 4px', fontSize: 22, fontWeight: 800, color: 'var(--ink)' }}>
              {company?.trade_name || company?.name || 'Devs ERP'}
            </h2>
            {company?.rnc && <div className="mono muted small">RNC: {company.rnc}</div>}
            {company?.phone && <div className="muted small">Tel: {company.phone}</div>}
            {company?.address && <div className="muted small">{company.address}</div>}
          </div>

          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 13, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)' }}>
              Conduce de Traslado Interno
            </div>
            <div className="mono font-semibold" style={{ fontSize: 24, color: 'var(--brand)', margin: '4px 0' }}>
              {transfer.number}
            </div>
            <div>
              {isInTransit && (
                <span className="badge warning" style={{ fontSize: 12, padding: '4px 10px' }}>
                  <Truck size={13} style={{ marginRight: 4 }} /> EN TRÁNSITO
                </span>
              )}
              {isReceived && (
                <span className="badge success" style={{ fontSize: 12, padding: '4px 10px' }}>
                  <CheckCircle2 size={13} style={{ marginRight: 4 }} /> RECIBIDO EN DESTINO
                </span>
              )}
              {isVoid && (
                <span className="badge danger" style={{ fontSize: 12, padding: '4px 10px' }}>
                  ANULADO
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Transfer Route Box */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, margin: '20px 0', background: 'var(--surface-2)', padding: 16, borderRadius: 8 }}>
          <div>
            <div className="muted small" style={{ textTransform: 'uppercase', fontWeight: 600 }}>Almacén Origen (Despacho)</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)', marginTop: 2 }}>{transfer.from_warehouse_name}</div>
            <div className="muted small" style={{ marginTop: 6 }}>
              Fecha: <span className="mono">{fdate(transfer.date)}</span> · Despachó: <strong>{transfer.created_by_name || 'Usuario'}</strong>
            </div>
          </div>

          <div>
            <div className="muted small" style={{ textTransform: 'uppercase', fontWeight: 600 }}>Almacén Destino (Recepción)</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--brand)', marginTop: 2 }}>{transfer.to_warehouse_name}</div>
            <div className="muted small" style={{ marginTop: 6 }}>
              {isReceived ? (
                <>Recibido el: <span className="mono">{fdate(transfer.received_at?.slice(0, 10))}</span> · Recibió: <strong>{transfer.received_by_name}</strong></>
              ) : (
                <span style={{ color: 'var(--amber)' }}>Pendiente de confirmar recepción</span>
              )}
            </div>
          </div>
        </div>

        {transfer.notes && (
          <div style={{ margin: '14px 0', fontSize: 13, background: 'var(--surface-2)', padding: '8px 12px', borderRadius: 6 }}>
            <strong>Observaciones:</strong> {transfer.notes}
          </div>
        )}

        {/* Lines Table */}
        <div className="table-wrap" style={{ margin: '24px 0' }}>
          <table className="table doc-lines">
            <thead>
              <tr>
                <th style={{ width: 40 }}>#</th>
                <th>Referencia</th>
                <th>Descripción del Producto</th>
                <th>Unidad</th>
                <th className="num">Cantidad Despachada</th>
              </tr>
            </thead>
            <tbody>
              {(transfer.lines || []).map((l: any, i: number) => (
                <tr key={l.id || i}>
                  <td className="mono muted small">{i + 1}</td>
                  <td className="mono">{l.reference || '—'}</td>
                  <td className="font-semibold">{l.item_name}</td>
                  <td className="muted">{l.unit || 'UND'}</td>
                  <td className="num font-semibold mono" style={{ fontSize: 15 }}>
                    {l.quantity}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4} style={{ textAlign: 'right', fontWeight: 700 }}>Total Unidades Trasladadas:</td>
                <td className="num font-semibold mono" style={{ fontSize: 16, color: 'var(--brand)' }}>
                  {transfer.total_units}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Signatures Footer for print */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 24, marginTop: 50, paddingTop: 20 }}>
          <div style={{ borderTop: '1px solid var(--line)', textAlign: 'center', paddingTop: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)' }}>Despachado por</div>
            <div className="muted small" style={{ marginTop: 4 }}>{transfer.created_by_name || 'Firma autorizada'}</div>
          </div>

          <div style={{ borderTop: '1px solid var(--line)', textAlign: 'center', paddingTop: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)' }}>Transportado por</div>
            <div className="muted small" style={{ marginTop: 4 }}>Chofer / Cédula / Placa</div>
          </div>

          <div style={{ borderTop: '1px solid var(--line)', textAlign: 'center', paddingTop: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)' }}>Recibido a Conformidad</div>
            <div className="muted small" style={{ marginTop: 4 }}>{transfer.received_by_name || 'Nombre y firma destino'}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
