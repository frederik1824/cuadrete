import { useCan } from '../lib/permissions';
import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Wrench, Plus, Search, Filter, Cpu, CheckCircle2, Clock, AlertCircle,
  FileText, MessageCircle, Printer, DollarSign, ChevronRight, Share2, ArrowRight
} from 'lucide-react';
import { useToast, EducationalEmptyState } from '../components/ui';
import { api } from '../lib/api';

function money(v: number | string | null | undefined): string {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  return `RD$ ${n.toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fdate(d: string | null | undefined): string {
  if (!d) return '—';
  try {
    const [y, m, day] = d.slice(0, 10).split('-');
    return `${day}/${m}/${y}`;
  } catch {
    return d;
  }
}

const NEXT_STATUS: Record<string, string[]> = { received: ['diagnosing', 'canceled'], diagnosing: ['budgeted', 'repairing', 'canceled'], budgeted: ['repairing', 'canceled'], repairing: ['ready', 'canceled'], ready: ['repairing', 'delivered', 'canceled'], delivered: [], canceled: [] };

const STATUS_CONFIG: Record<string, { label: string; bg: string; color: string; border: string }> = {
  received: { label: 'Recibido', bg: 'var(--surface-2)', color: 'var(--ink-2)', border: 'var(--line-2)' },
  diagnosing: { label: 'En Diagnóstico', bg: 'var(--amber-border)', color: 'var(--amber)', border: 'var(--amber)' },
  budgeted: { label: 'Presupuestado', bg: 'var(--blue-bg)', color: 'var(--blue)', border: 'var(--blue-border)' },
  repairing: { label: 'En Reparación', bg: 'var(--amber-bg)', color: 'var(--amber)', border: 'var(--amber-border)' },
  ready: { label: 'Listo para Entrega', bg: 'var(--green-bg)', color: 'var(--green)', border: 'var(--green-border)' },
  delivered: { label: 'Entregado / Cerrado', bg: 'var(--blue-bg)', color: 'var(--blue)', border: 'var(--blue-border)' },
  canceled: { label: 'Cancelado', bg: 'var(--red-bg)', color: 'var(--red)', border: 'var(--red-border)' },
};

export function ServiceOrders() {
  const toast = useToast();
  const can = useCan();
  const canWrite = can('sales', 'write');
  const navigate = useNavigate();

  const [orders, setOrders] = useState<any[]>([]);
  const [stats, setStats] = useState<any>({});
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Catalog items and contacts for modal
  const [contacts, setContacts] = useState<any[]>([]);
  const [catalogItems, setCatalogItems] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);

  // Modal Crear / Editar
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);

  // Modal Detalle / Acciones
  const [detailModal, setDetailModal] = useState<any | null>(null);

  // Form state
  const [formData, setFormData] = useState({
    contact_id: '',
    equipment_type: 'Laptop',
    brand: '',
    model: '',
    serial_number: '',
    color: '',
    accessories: '',
    fault_reported: '',
    diagnosis: '',
    solution: '',
    technician_id: '',
    due_date: '',
    status: 'received',
    items: [{ type: 'part', item_id: '', description: '', quantity: 1, unit_price: 0, total: 0 }],
  });

  const loadOrders = () => {
    setLoading(true);
    let p = `/service-orders?status=${statusFilter}`;
    if (search.trim()) p += `&q=${encodeURIComponent(search.trim())}`;

    api.get(p)
      .then((d: any) => {
        setOrders(d.rows || []);
        setStats(d.stats || {});
        setLoading(false);
      })
      .catch((err: any) => {
        toast(err.message || 'Error al cargar órdenes de servicio', 'error');
        setLoading(false);
      });
  };

  useEffect(() => {
    loadOrders();
  }, [statusFilter]);

  // Load auxiliary data on mount
  useEffect(() => {
    api.get('/contacts?limit=200')
      .then((d: any) => setContacts(Array.isArray(d) ? d : d.rows || []))
      .catch((error: any) => toast(error.message || 'No se pudieron cargar los datos.', 'error'));

    api.get('/items?limit=300')
      .then((d: any) => setCatalogItems(Array.isArray(d) ? d : d.rows || []))
      .catch((error: any) => toast(error.message || 'No se pudieron cargar los datos.', 'error'));

    api.get('/users')
      .then((d: any) => setUsers(Array.isArray(d) ? d : []))
      .catch((error: any) => toast(error.message || 'No se pudieron cargar los datos.', 'error'));
  }, []);

  const openCreateModal = () => {
    setEditingOrder(null);
    setFormData({
      contact_id: contacts[0]?.id ? String(contacts[0].id) : '',
      equipment_type: 'Laptop',
      brand: '',
      model: '',
      serial_number: '',
      color: '',
      accessories: 'Cargador original',
      fault_reported: '',
      diagnosis: '',
      solution: '',
      technician_id: '',
      due_date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
      status: 'received',
      items: [{ type: 'part', item_id: '', description: 'Revisión y diagnóstico', quantity: 1, unit_price: 500, total: 500 }],
    });
    setModalOpen(true);
  };

  const openEditModal = (o: any) => {
    setEditingOrder(o);
    // Fetch full order with items
    api.get(`/service-orders/${o.id}`)
      .then((full: any) => {
        setFormData({
          contact_id: String(full.contact_id),
          equipment_type: full.equipment_type || 'Equipo',
          brand: full.brand || '',
          model: full.model || '',
          serial_number: full.serial_number || '',
          color: full.color || '',
          accessories: full.accessories || '',
          fault_reported: full.fault_reported || '',
          diagnosis: full.diagnosis || '',
          solution: full.solution || '',
          technician_id: full.technician_id ? String(full.technician_id) : '',
          due_date: full.due_date || '',
          status: full.status || 'received',
          items: full.items?.length
            ? full.items.map((it: any) => ({
                type: it.type,
                item_id: it.item_id ? String(it.item_id) : '',
                description: it.description,
                quantity: it.quantity,
                unit_price: it.unit_price,
                total: it.total,
              }))
            : [{ type: 'labor', item_id: '', description: 'Servicio de reparación', quantity: 1, unit_price: 0, total: 0 }],
        });
        setModalOpen(true);
      });
  };

  const handleItemChange = (index: number, field: string, value: any) => {
    const updated = [...formData.items];
    const row = { ...updated[index], [field]: value };

    if (field === 'item_id' && value) {
      const it = catalogItems.find((i) => String(i.id) === String(value));
      if (it) {
        row.description = it.name;
        row.unit_price = it.price || 0;
      }
    }

    const qty = Math.max(1, Number(row.quantity) || 1);
    const prc = Math.max(0, Number(row.unit_price) || 0);
    row.total = Math.round(qty * prc * 100) / 100;
    updated[index] = row;
    setFormData({ ...formData, items: updated });
  };

  const addItemRow = (type: 'part' | 'labor') => {
    setFormData({
      ...formData,
      items: [
        ...formData.items,
        {
          type,
          item_id: '',
          description: type === 'part' ? 'Repuesto nuevo' : 'Mano de obra técnica',
          quantity: 1,
          unit_price: 0,
          total: 0,
        },
      ],
    });
  };

  const removeItemRow = (index: number) => {
    if (formData.items.length <= 1) return;
    const updated = formData.items.filter((_, idx) => idx !== index);
    setFormData({ ...formData, items: updated });
  };

  const handleSaveOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.contact_id) {
      toast('Selecciona un cliente.', 'error');
      return;
    }
    if (!formData.equipment_type || !formData.fault_reported) {
      toast('Indica el equipo y la falla reportada.', 'error');
      return;
    }

    setSaving(true);
    try {
      if (editingOrder) {
        await api.put(`/service-orders/${editingOrder.id}`, formData);
      } else {
        await api.post('/service-orders', formData);
      }

      toast(editingOrder ? 'Orden de servicio actualizada.' : 'Orden de servicio registrada exitosamente.', 'ok');
      setModalOpen(false);
      loadOrders();
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateStatus = async (orderId: number, nextStatus: string) => {
    try {
      await api.post(`/service-orders/${orderId}/status`, { status: nextStatus });
      toast(`Estado cambiado a ${STATUS_CONFIG[nextStatus]?.label || nextStatus}.`, 'ok');
      loadOrders();
      if (detailModal?.id === orderId) {
        setDetailModal({ ...detailModal, status: nextStatus });
      }
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const handleInvoiceOrder = async (order: any) => {
    if (order.invoice_id) {
      toast('Esta orden ya fue facturada.', 'ok');
      return;
    }
    if (!confirm(`¿Deseas generar la Factura de Venta para la orden ${order.number} por total de ${money(order.total)}? Esto descontará los repuestos del almacén automáticamente.`)) {
      return;
    }

    try {
      const data: any = await api.post(`/service-orders/${order.id}/invoice`, {});
      toast(`Factura ${data.invoice_number} creada en 1-clic con éxito.`, 'ok');
      setDetailModal(null);
      loadOrders();
      navigate(`/ingresos/facturas/${data.invoice_id}`);
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const totalCalculated = formData.items.reduce((acc, it) => acc + (Number(it.total) || 0), 0);

  return (
    <div className="module-page" style={{ maxWidth: 1200, margin: '0 auto', padding: '24px 16px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16, marginBottom: 24 }}>
        <div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 8, background: 'var(--green-bg)', color: 'var(--green)', fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
            <Wrench size={14} /> CONTROL DE TALLER & GARANTÍAS
          </div>
          <h1 style={{ fontSize: 26, fontWeight: 800, margin: 0, color: 'var(--ink)' }}>
            Órdenes de Servicio Técnico
          </h1>
          <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 14 }}>
            Controla la recepción, diagnóstico de fallas, cotización de repuestos/mano de obra, conduce y facturación en 1-clic.
          </p>
        </div>

        <button hidden={!canWrite} onClick={openCreateModal} className="btn primary" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
          <Plus size={16} /> Recibir Equipo / Nueva Orden
        </button>
      </div>

      {/* KPI Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 24 }}>
        <div style={{ background: 'var(--surface)', padding: 16, borderRadius: 12, border: '1px solid var(--line)' }}>
          <span style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 600 }}>Total Órdenes</span>
          <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--ink)', marginTop: 2 }}>{stats.total || 0}</div>
        </div>
        <div style={{ background: 'var(--surface)', padding: 16, borderRadius: 12, border: '1px solid var(--line)' }}>
          <span style={{ fontSize: 12, color: 'var(--ink-2)', fontWeight: 600 }}>Recibidas / Espera</span>
          <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--ink-2)', marginTop: 2 }}>{stats.received || 0}</div>
        </div>
        <div style={{ background: 'var(--surface)', padding: 16, borderRadius: 12, border: '1px solid var(--line)' }}>
          <span style={{ fontSize: 12, color: 'var(--amber)', fontWeight: 600 }}>En Diagnóstico</span>
          <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--amber)', marginTop: 2 }}>{stats.diagnosing || 0}</div>
        </div>
        <div style={{ background: 'var(--surface)', padding: 16, borderRadius: 12, border: '1px solid var(--line)' }}>
          <span style={{ fontSize: 12, color: 'var(--amber)', fontWeight: 600 }}>En Reparación</span>
          <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--amber)', marginTop: 2 }}>{stats.repairing || 0}</div>
        </div>
        <div style={{ background: 'var(--surface)', padding: 16, borderRadius: 12, border: '1px solid var(--line)' }}>
          <span style={{ fontSize: 12, color: 'var(--green)', fontWeight: 600 }}>Listas para Retiro</span>
          <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--green)', marginTop: 2 }}>{stats.ready || 0}</div>
        </div>
      </div>

      {/* Filtros y Búsqueda */}
      <div style={{ background: 'var(--surface)', padding: 16, borderRadius: 16, border: '1px solid var(--line)', marginBottom: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[
            { key: 'all', label: 'Todas' },
            { key: 'received', label: 'Recibidas' },
            { key: 'diagnosing', label: 'En Diagnóstico' },
            { key: 'repairing', label: 'En Reparación' },
            { key: 'ready', label: 'Listas' },
            { key: 'delivered', label: 'Entregadas' },
          ].map((s) => (
            <button
              key={s.key}
              onClick={() => setStatusFilter(s.key)}
              style={{
                padding: '6px 14px',
                borderRadius: 20,
                border: '1px solid',
                borderColor: statusFilter === s.key ? 'var(--blue)' : 'var(--line)',
                background: statusFilter === s.key ? 'var(--blue-bg)' : 'var(--surface-2)',
                color: statusFilter === s.key ? 'var(--blue)' : 'var(--muted)',
                fontWeight: statusFilter === s.key ? 700 : 500,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div style={{ position: 'relative', width: 280 }}>
          <Search size={15} color="var(--muted)" style={{ position: 'absolute', left: 10, top: 10 }} />
          <input
            type="text"
            placeholder="Buscar por N°, serie, equipo, cliente..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadOrders()}
            style={{ width: '100%', padding: '6px 10px 6px 32px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 13 }}
          />
        </div>
      </div>

      {/* Tabla de Órdenes */}
      <div style={{ background: 'var(--surface)', borderRadius: 16, border: '1px solid var(--line)', overflow: 'hidden', boxShadow: '0 2px 8px var(--surface-2)' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 14 }}>
            <thead>
              <tr style={{ background: 'var(--surface-2)', color: 'var(--ink-2)', borderBottom: '1px solid var(--line)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                <th style={{ padding: '12px 18px' }}>Orden / Fecha</th>
                <th style={{ padding: '12px 16px' }}>Cliente</th>
                <th style={{ padding: '12px 16px' }}>Equipo & Falla</th>
                <th style={{ padding: '12px 16px' }}>Técnico</th>
                <th style={{ padding: '12px 16px' }}>Estado</th>
                <th style={{ padding: '12px 16px', textAlign: 'right' }}>Presupuesto</th>
                <th style={{ padding: '12px 18px', textAlign: 'center' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} style={{ padding: '40px', textAlign: 'center', color: 'var(--muted)' }}>
                    Cargando órdenes de taller...
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: search.trim() || statusFilter !== 'all' ? '48px 20px' : '20px 16px', textAlign: 'center' }}>
                    {search.trim() || statusFilter !== 'all' ? (
                      <div>
                        <Wrench size={38} color="var(--line-2)" style={{ margin: '0 auto 12px' }} />
                        <p style={{ margin: 0, fontWeight: 600, color: 'var(--ink-2)' }}>No se encontraron órdenes con los filtros aplicados.</p>
                        <button className="btn secondary" onClick={() => { setStatusFilter('all'); setSearch(''); }} style={{ marginTop: 10 }}>
                          Restablecer filtros
                        </button>
                      </div>
                    ) : (
                      <EducationalEmptyState
                        title="Control de Taller, Órdenes de Servicio y Garantías"
                        subtitle="Gestiona el ingreso de equipos, diagnóstico de laboratorio, cotización de repuestos/mano de obra y facturación en 1-clic."
                        icon={<Wrench size={32} />}
                        badgeText="Módulo de Taller & Reparaciones"
                        steps={[
                          { step: 1, title: 'Recepción del equipo', desc: 'Registra modelo, número de serie, color y accesorios dejados en custodia.' },
                          { step: 2, title: 'Diagnóstico y repuestos', desc: 'Detalla la falla y cotiza piezas del inventario o servicios técnicos.' },
                          { step: 3, title: 'WhatsApp y facturación', desc: 'Comparte el enlace público de seguimiento y factura la orden en 1-clic.' }
                        ]}
                        action={
                          <button hidden={!canWrite} onClick={openCreateModal} className="btn primary" style={{ padding: '10px 20px', fontWeight: 700 }}>
                            <Plus size={16} /> Recibir primer equipo
                          </button>
                        }
                        proTip="Cada orden genera un enlace de seguimiento en vivo sin contraseña para que el cliente consulte el estado de su equipo."
                      />
                    )}
                  </td>
                </tr>
              ) : (
                orders.map((o) => {
                  const st = STATUS_CONFIG[o.status] || STATUS_CONFIG.received;
                  return (
                    <tr key={o.id} style={{ borderBottom: '1px solid var(--surface-2)' }}>
                      <td style={{ padding: '14px 18px' }}>
                        <strong style={{ color: 'var(--blue)', fontSize: 15, display: 'block' }}>{o.number}</strong>
                        <span style={{ fontSize: 12, color: 'var(--muted)' }}>{fdate(o.date)}</span>
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <strong style={{ color: 'var(--ink)', display: 'block' }}>{o.contact_name}</strong>
                        {o.contact_phone && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{o.contact_phone}</span>}
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <strong style={{ color: 'var(--ink-2)', display: 'block' }}>
                          {o.equipment_type} {o.brand ? `· ${o.brand}` : ''} {o.model || ''}
                        </strong>
                        <span style={{ fontSize: 12, color: 'var(--muted)', fontStyle: 'italic' }}>
                          "{o.fault_reported?.slice(0, 45)}{o.fault_reported?.length > 45 ? '...' : ''}"
                        </span>
                      </td>
                      <td style={{ padding: '14px 16px', fontSize: 13, color: 'var(--muted)' }}>
                        {o.technician_name || 'Sin asignar'}
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', padding: '4px 10px',
                          borderRadius: 20, fontSize: 12, fontWeight: 700,
                          background: st.bg, color: st.color, border: `1px solid ${st.border}`
                        }}>
                          {st.label}
                        </span>
                        {o.invoice_number && (
                          <span style={{ display: 'block', fontSize: 11, color: 'var(--green)', fontWeight: 600, marginTop: 4 }}>
                            Factura #{o.invoice_number}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                        <strong style={{ color: 'var(--ink)', fontSize: 15 }}>{money(o.total)}</strong>
                      </td>
                      <td style={{ padding: '14px 18px', textAlign: 'center' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button
                            onClick={() => {
                              api.get(`/service-orders/${o.id}`)
                                .then((full: any) => setDetailModal(full));
                            }}
                            className="btn secondary"
                            style={{ padding: '6px 10px', fontSize: 12 }}
                            title="Ver detalles y gestionar orden"
                          >
                            Ver / Detalle
                          </button>

                          <button hidden={!canWrite || !!o.invoice_id || ['delivered', 'canceled'].includes(o.status)}
                            onClick={() => openEditModal(o)}
                            className="btn secondary"
                            style={{ padding: '6px 10px', fontSize: 12 }}
                            title="Editar piezas o diagnóstico"
                          >
                            Editar
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Crear / Editar Orden */}
      {modalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay-bg)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: 'var(--surface)', borderRadius: 16, maxWidth: 760, width: '100%', maxHeight: '92vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 30px var(--line)' }}>
            <div style={{ padding: '18px 24px', borderBottom: '1px solid var(--surface-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: 'var(--ink)' }}>
                {editingOrder ? `Editar Orden ${editingOrder.number}` : 'Recepción de Equipo / Nueva Orden de Taller'}
              </h3>
              <button onClick={() => setModalOpen(false)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--muted)' }}>
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveOrder} style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
              <div style={{ padding: '20px 24px', overflowY: 'auto', flex: 1 }}>
                {/* Cliente y Fechas */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 16 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>Cliente *</label>
                    <select
                      value={formData.contact_id}
                      onChange={(e) => setFormData({ ...formData, contact_id: e.target.value })}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 13 }}
                      required
                    >
                      <option value="">Selecciona cliente...</option>
                      {contacts.map((c) => (
                        <option key={c.id} value={c.id}>{c.name} {c.identification ? `(${c.identification})` : ''}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>Fecha Entrega Estimada</label>
                    <input
                      type="date"
                      value={formData.due_date}
                      onChange={(e) => setFormData({ ...formData, due_date: e.target.value })}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 13 }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>Técnico Asignado</label>
                    <select
                      value={formData.technician_id}
                      onChange={(e) => setFormData({ ...formData, technician_id: e.target.value })}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 13 }}
                    >
                      <option value="">Sin técnico asignado</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>{u.name} ({u.email})</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Ficha del Equipo */}
                <div style={{ background: 'var(--surface-2)', padding: 16, borderRadius: 12, border: '1px solid var(--line)', marginBottom: 16 }}>
                  <h4 style={{ margin: '0 0 12px', fontSize: 13, fontWeight: 700, color: 'var(--ink-2)', textTransform: 'uppercase' }}>Datos del Dispositivo / Equipo</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12, marginBottom: 12 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, color: 'var(--muted)', marginBottom: 2 }}>Tipo de Equipo *</label>
                      <input
                        type="text"
                        placeholder="Ej: Laptop, Celular, Impresora"
                        value={formData.equipment_type}
                        onChange={(e) => setFormData({ ...formData, equipment_type: e.target.value })}
                        style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                        required
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, color: 'var(--muted)', marginBottom: 2 }}>Marca</label>
                      <input
                        type="text"
                        placeholder="Ej: Dell, Apple, HP"
                        value={formData.brand}
                        onChange={(e) => setFormData({ ...formData, brand: e.target.value })}
                        style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, color: 'var(--muted)', marginBottom: 2 }}>Modelo</label>
                      <input
                        type="text"
                        placeholder="Ej: XPS 13, iPhone 14"
                        value={formData.model}
                        onChange={(e) => setFormData({ ...formData, model: e.target.value })}
                        style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 12, color: 'var(--muted)', marginBottom: 2 }}>Número de Serie / IMEI</label>
                      <input
                        type="text"
                        placeholder="SN / IMEI"
                        value={formData.serial_number}
                        onChange={(e) => setFormData({ ...formData, serial_number: e.target.value })}
                        style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: 12, color: 'var(--muted)', marginBottom: 2 }}>Accesorios Recibidos</label>
                    <input
                      type="text"
                      placeholder="Ej: Cargador original, funda, cable USB, sin tarjeta SIM"
                      value={formData.accessories}
                      onChange={(e) => setFormData({ ...formData, accessories: e.target.value })}
                      style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                    />
                  </div>
                </div>

                {/* Falla y Diagnóstico */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14, marginBottom: 16 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>Falla Reportada por el Cliente *</label>
                    <textarea
                      rows={2}
                      placeholder="¿Qué problema describe el cliente? Ej: No enciende después de caída, pantalla rota, lentitud extrema."
                      value={formData.fault_reported}
                      onChange={(e) => setFormData({ ...formData, fault_reported: e.target.value })}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 13 }}
                      required
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>Diagnóstico Técnico Preliminar</label>
                    <textarea
                      rows={2}
                      placeholder="Observaciones iniciales del taller o pruebas de banco."
                      value={formData.diagnosis}
                      onChange={(e) => setFormData({ ...formData, diagnosis: e.target.value })}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 13 }}
                    />
                  </div>
                </div>

                {/* Repuestos y Mano de Obra */}
                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 16, marginBottom: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <h4 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--ink)' }}>
                      Cotización de Repuestos & Mano de Obra
                    </h4>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" onClick={() => addItemRow('part')} className="btn secondary" style={{ padding: '4px 8px', fontSize: 12 }}>
                        + Agregar Repuesto
                      </button>
                      <button type="button" onClick={() => addItemRow('labor')} className="btn secondary" style={{ padding: '4px 8px', fontSize: 12 }}>
                        + Agregar Mano de Obra
                      </button>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {formData.items.map((it, idx) => (
                      <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'center', background: 'var(--surface-2)', padding: 8, borderRadius: 8, border: '1px solid var(--line)' }}>
                        <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 6px', borderRadius: 4, background: it.type === 'part' ? 'var(--blue-bg)' : 'var(--amber-border)', color: it.type === 'part' ? 'var(--blue)' : 'var(--amber)' }}>
                          {it.type === 'part' ? 'Repuesto' : 'Mano Obra'}
                        </span>

                        {it.type === 'part' && (
                          <select
                            value={it.item_id}
                            onChange={(e) => handleItemChange(idx, 'item_id', e.target.value)}
                            style={{ width: 140, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 12 }}
                          >
                            <option value="">De catálogo...</option>
                            {catalogItems.map((ci) => (
                              <option key={ci.id} value={ci.id}>{ci.name}</option>
                            ))}
                          </select>
                        )}

                        <input
                          type="text"
                          placeholder="Descripción del repuesto o servicio"
                          value={it.description}
                          onChange={(e) => handleItemChange(idx, 'description', e.target.value)}
                          style={{ flex: 1, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 12 }}
                          required
                        />

                        <input
                          type="number"
                          min="1"
                          placeholder="Cant."
                          value={it.quantity}
                          onChange={(e) => handleItemChange(idx, 'quantity', e.target.value)}
                          style={{ width: 60, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 12, textAlign: 'center' }}
                        />

                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="Precio"
                          value={it.unit_price}
                          onChange={(e) => handleItemChange(idx, 'unit_price', e.target.value)}
                          style={{ width: 90, padding: '4px 6px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 12, textAlign: 'right' }}
                        />

                        <div style={{ width: 90, textAlign: 'right', fontWeight: 700, fontSize: 13, color: 'var(--ink)' }}>
                          {money(it.total)}
                        </div>

                        <button
                          type="button"
                          onClick={() => removeItemRow(idx)}
                          style={{ background: 'none', border: 'none', color: 'var(--red)', cursor: 'pointer', padding: '0 4px', fontSize: 16 }}
                          title="Eliminar fila"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12, paddingRight: 32 }}>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ fontSize: 12, color: 'var(--muted)' }}>TOTAL ESTIMADO:</span>
                      <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--blue)' }}>{money(totalCalculated)}</div>
                    </div>
                  </div>
                </div>
              </div>

              <div style={{ padding: '16px 24px', borderTop: '1px solid var(--line)', background: 'var(--surface-2)', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" onClick={() => setModalOpen(false)} className="btn secondary" disabled={saving}>
                  Cancelar
                </button>
                <button type="submit" disabled={saving} className="btn primary" style={{ fontWeight: 700 }}>
                  {saving ? 'Guardando...' : (editingOrder ? 'Actualizar Orden' : 'Crear Orden de Servicio')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Detalle Completo de la Orden */}
      {detailModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay-bg)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: 'var(--surface)', borderRadius: 16, maxWidth: 680, width: '100%', maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 30px var(--line)' }}>
            <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--surface-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <span style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 600 }}>ORDEN DE SERVICIO TÉCNICO</span>
                <h3 style={{ margin: '2px 0 0', fontSize: 22, fontWeight: 800, color: 'var(--ink)' }}>{detailModal.number}</h3>
              </div>
              <button onClick={() => setDetailModal(null)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--muted)' }}>
                ✕
              </button>
            </div>

            <div style={{ padding: '20px 24px', overflowY: 'auto', flex: 1 }}>
              {/* Botones de Cambio Rápido de Estado */}
              <div style={{ background: 'var(--surface-2)', padding: 14, borderRadius: 12, border: '1px solid var(--line)', marginBottom: 20 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-2)', display: 'block', marginBottom: 8, textTransform: 'uppercase' }}>
                  Flujo de Estado:
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {['received', 'diagnosing', 'budgeted', 'repairing', 'ready', 'delivered', 'canceled'].map((stKey) => {
                    const st = STATUS_CONFIG[stKey];
                    const isCurrent = detailModal.status === stKey;
                    return (
                      <button
                        key={stKey}
                        disabled={!canWrite || isCurrent || !NEXT_STATUS[detailModal.status]?.includes(stKey)}
                        onClick={() => handleUpdateStatus(detailModal.id, stKey)}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 8,
                          border: isCurrent ? `2px solid ${st.color}` : '1px solid var(--line-2)',
                          background: isCurrent ? st.bg : 'var(--surface)',
                          color: st.color,
                          fontWeight: isCurrent ? 800 : 600,
                          fontSize: 12,
                          cursor: 'pointer',
                        }}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Ficha Cliente & Equipo */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, marginBottom: 18 }}>
                <div>
                  <span style={{ fontSize: 12, color: 'var(--muted)', display: 'block' }}>Cliente</span>
                  <strong style={{ color: 'var(--ink)' }}>{detailModal.contact_name}</strong>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>Tel: {detailModal.contact_phone || '—'}</div>
                </div>
                <div>
                  <span style={{ fontSize: 12, color: 'var(--muted)', display: 'block' }}>Equipo</span>
                  <strong style={{ color: 'var(--ink)' }}>{detailModal.equipment_type} {detailModal.brand ? `· ${detailModal.brand}` : ''} {detailModal.model || ''}</strong>
                  {detailModal.serial_number && (
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>Serie: {detailModal.serial_number}</div>
                  )}
                </div>
              </div>

              <div style={{ marginBottom: 16 }}>
                <span style={{ fontSize: 12, color: 'var(--muted)', display: 'block' }}>Falla Reportada:</span>
                <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--ink)', background: 'var(--surface-2)', padding: 8, borderRadius: 6 }}>
                  {detailModal.fault_reported}
                </p>
              </div>

              {detailModal.diagnosis && (
                <div style={{ marginBottom: 16 }}>
                  <span style={{ fontSize: 12, color: 'var(--blue)', fontWeight: 600, display: 'block' }}>Diagnóstico Técnico:</span>
                  <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--ink)', background: 'var(--blue-bg)', padding: 8, borderRadius: 6 }}>
                    {detailModal.diagnosis}
                  </p>
                </div>
              )}

              {/* Items cotizados */}
              <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14, marginBottom: 18 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-2)', display: 'block', marginBottom: 8 }}>
                  Desglose de Repuestos & Mano de Obra:
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {detailModal.items?.map((it: any) => (
                    <div key={it.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '4px 0', borderBottom: '1px dashed var(--surface-2)' }}>
                      <span>
                        <strong style={{ color: it.type === 'part' ? 'var(--blue)' : 'var(--amber)' }}>
                          [{it.type === 'part' ? 'Repuesto' : 'Mano de Obra'}]
                        </strong>{' '}
                        {it.description} × {it.quantity}
                      </span>
                      <strong>{money(it.total)}</strong>
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 16, fontWeight: 800, color: 'var(--blue)', marginTop: 8 }}>
                    <span>TOTAL:</span>
                    <span>{money(detailModal.total)}</span>
                  </div>
                </div>
              </div>

              {/* Botones de Acción Especiales */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {/* Enlace WhatsApp de seguimiento público */}
                {detailModal.public_token && (
                  <button
                    onClick={() => {
                      const link = `${window.location.origin}/seguimiento/${detailModal.public_token}`;
                      navigator.clipboard.writeText(link).then(() => toast('Enlace de seguimiento copiado.', 'ok')).catch((e) => toast(e.message, 'error'));
                    }}
                    className="btn secondary"
                    style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '10px' }}
                  >
                    <Share2 size={16} /> Copiar Enlace de Seguimiento en Vivo para el Cliente
                  </button>
                )}

                {canWrite && <div className="row wrap">
                  {[false, true].map((revoke) => <button key={String(revoke)} className="btn" onClick={async () => {
                    try {
                      const result: any = await api.post(`/service-orders/${detailModal.id}/tracking`, { revoke });
                      setDetailModal({ ...detailModal, ...result });
                      toast(revoke ? 'Enlace revocado.' : 'Enlace renovado por 90 días.');
                    } catch (e: any) { toast(e.message, 'error'); }
                  }}>{revoke ? 'Revocar enlace' : 'Renovar enlace'}</button>)}
                </div>}
                {/* Facturación en 1-Clic */}
                {!detailModal.invoice_id ? (canWrite && detailModal.status === 'ready' && (
                  <button
                    onClick={() => handleInvoiceOrder(detailModal)}
                    className="btn primary"
                    style={{ width: '100%', background: 'var(--green)', borderColor: 'var(--green)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '12px', fontWeight: 700, fontSize: 14 }}
                  >
                    <DollarSign size={18} /> Facturar y cerrar orden
                  </button>
                )) : (
                  <div style={{ padding: 12, background: 'var(--green-bg)', borderRadius: 8, border: '1px solid var(--green-border)', textAlign: 'center', color: 'var(--green)', fontWeight: 600, fontSize: 13 }}>
                    ✓ Esta orden ya fue facturada con Factura #{detailModal.invoice_number}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
export default ServiceOrders;
