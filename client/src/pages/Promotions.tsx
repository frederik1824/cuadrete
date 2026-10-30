import { useState, useEffect, useMemo } from 'react';
import {
  Tag, Plus, Calendar, Search, Sparkles, CheckCircle2, Clock,
  AlertCircle, Trash2, Edit2, ToggleLeft, ToggleRight, Layers, Percent, DollarSign, Gift
} from 'lucide-react';
import { useToast, EducationalEmptyState } from '../components/ui';
import { api } from '../lib/api';

function money(v: number | string | null | undefined): string {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  return `RD$ ${n.toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fdate(d: string | null | undefined): string {
  if (!d) return 'Sin límite';
  try {
    const [y, m, day] = d.slice(0, 10).split('-');
    return `${day}/${m}/${y}`;
  } catch {
    return d;
  }
}

export function Promotions() {
  const toast = useToast();

  const [promos, setPromos] = useState<any[]>([]);
  const [stats, setStats] = useState<any>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'active' | 'upcoming' | 'expired'>('all');
  const [search, setSearch] = useState('');

  // Catalog items and categories for modal
  const [items, setItems] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);

  // Modal Crear / Editar
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPromo, setEditingPromo] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);

  // Form state
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    kind: 'percent' as 'percent' | 'fixed_discount' | 'fixed_price' | 'bogo',
    percent: 15,
    fixed_discount: 100,
    fixed_price: 999,
    buy_qty: 2,
    pay_qty: 1,
    min_order_amount: 0,
    scope: 'all' as 'all' | 'category' | 'item',
    item_id: '',
    category_id: '',
    starts_on: new Date().toISOString().slice(0, 10),
    ends_on: '',
    active: 1,
  });

  const loadPromos = () => {
    setLoading(true);
    let p = `/promotions?status=${filter}`;
    if (search.trim()) p += `&q=${encodeURIComponent(search.trim())}`;

    api.get(p)
      .then((d: any) => {
        setPromos(d.rows || []);
        setStats(d.stats || {});
        setLoading(false);
      })
      .catch((err: any) => {
        toast(err.message || 'Error al cargar promociones', 'error');
        setLoading(false);
      });
  };

  useEffect(() => {
    loadPromos();
  }, [filter]);

  useEffect(() => {
    api.get('/items?limit=300')
      .then((d: any) => setItems(Array.isArray(d) ? d : d.rows || []))
      .catch((error: any) => toast(error.message || 'No se pudieron cargar los datos.', 'error'));

    api.get('/item-categories')
      .then((d: any) => setCategories(Array.isArray(d) ? d : []))
      .catch((error: any) => toast(error.message || 'No se pudieron cargar los datos.', 'error'));
  }, []);

  const openCreateModal = () => {
    setEditingPromo(null);
    setFormData({
      name: '',
      description: '',
      kind: 'percent',
      percent: 15,
      fixed_discount: 100,
      fixed_price: 999,
      buy_qty: 2,
      pay_qty: 1,
      min_order_amount: 0,
      scope: 'all',
      item_id: '',
      category_id: '',
      starts_on: new Date().toISOString().slice(0, 10),
      ends_on: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
      active: 1,
    });
    setModalOpen(true);
  };

  const openEditModal = (p: any) => {
    setEditingPromo(p);
    let scope: 'all' | 'category' | 'item' = 'all';
    if (p.item_id) scope = 'item';
    else if (p.category_id) scope = 'category';

    setFormData({
      name: p.name || '',
      description: p.description || '',
      kind: p.kind || 'percent',
      percent: p.percent || 15,
      fixed_discount: p.fixed_discount || 100,
      fixed_price: p.fixed_price || 999,
      buy_qty: p.buy_qty || 2,
      pay_qty: p.pay_qty || 1,
      min_order_amount: p.min_order_amount || 0,
      scope,
      item_id: p.item_id ? String(p.item_id) : '',
      category_id: p.category_id ? String(p.category_id) : '',
      starts_on: p.starts_on || '',
      ends_on: p.ends_on || '',
      active: p.active ? 1 : 0,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      toast('Escribe un nombre para la promoción u oferta.', 'error');
      return;
    }

    setSaving(true);
    try {
      const payload: any = {
        name: formData.name.trim(),
        description: formData.description.trim() || null,
        kind: formData.kind,
        percent: formData.percent,
        fixed_discount: formData.fixed_discount,
        fixed_price: formData.fixed_price,
        buy_qty: formData.buy_qty,
        pay_qty: formData.pay_qty,
        min_order_amount: formData.min_order_amount,
        item_id: formData.scope === 'item' ? formData.item_id : null,
        category_id: formData.scope === 'category' ? formData.category_id : null,
        starts_on: formData.starts_on || null,
        ends_on: formData.ends_on || null,
        active: formData.active,
      };

      if (editingPromo) {
        await api.put(`/promotions/${editingPromo.id}`, payload);
      } else {
        await api.post('/promotions', payload);
      }

      toast(editingPromo ? 'Oferta actualizada.' : 'Oferta creada exitosamente.', 'ok');
      setModalOpen(false);
      loadPromos();
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (promo: any) => {
    try {
      const data: any = await api.post(`/promotions/${promo.id}/toggle`, {});
      toast(data.active ? 'Oferta reactivada.' : 'Oferta pausada.', 'ok');
      loadPromos();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const handleDelete = async (promo: any) => {
    if (!confirm(`¿Eliminar la oferta "${promo.name}"?`)) return;
    try {
      await api.del(`/promotions/${promo.id}`);
      toast('Oferta eliminada.', 'ok');
      loadPromos();
    } catch (err: any) {
      toast(err.message, 'error');
    }
  };

  const filteredPromos = useMemo(() => {
    if (!search.trim()) return promos;
    const q = search.toLowerCase();
    return promos.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.description && p.description.toLowerCase().includes(q)) ||
        (p.item_name && p.item_name.toLowerCase().includes(q)) ||
        (p.category_name && p.category_name.toLowerCase().includes(q))
    );
  }, [promos, search]);

  return (
    <div className="module-page" style={{ maxWidth: 1180, margin: '0 auto', padding: '24px 16px' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16, marginBottom: 24 }}>
        <div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 8, background: 'var(--blue-bg)', color: 'var(--blue)', fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
            <Tag size={14} /> MOTOR DE OFERTAS & PROMOCIONES
          </div>
          <h1 style={{ fontSize: 26, fontWeight: 800, margin: 0, color: 'var(--ink)' }}>
            Ofertas y Promociones de Productos
          </h1>
          <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 14 }}>
            Configura descuentos por fecha, porcentaje, monto fijo en RD$, precio especial de oferta o combos 2x1.
          </p>
        </div>

        <button onClick={openCreateModal} className="btn primary" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
          <Plus size={16} /> Nueva Oferta / Promoción
        </button>
      </div>

      {/* KPI Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 24 }}>
        <div style={{ background: 'var(--surface)', padding: 18, borderRadius: 14, border: '1px solid var(--line)', boxShadow: '0 2px 6px var(--surface-2)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--green)', fontWeight: 700 }}>Activas Hoy</span>
            <div style={{ width: 32, height: 32, borderRadius: 8, background: 'var(--green-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Sparkles size={16} color="var(--green)" />
            </div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: 'var(--ink)', marginTop: 4 }}>
            {stats.active || 0}
          </div>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>Vigentes en este momento</span>
        </div>

        <div style={{ background: 'var(--surface)', padding: 18, borderRadius: 14, border: '1px solid var(--line)', boxShadow: '0 2px 6px var(--surface-2)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--blue)', fontWeight: 700 }}>Programadas</span>
            <div style={{ width: 32, height: 32, borderRadius: 8, background: 'var(--blue-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Clock size={16} color="var(--blue)" />
            </div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: 'var(--ink)', marginTop: 4 }}>
            {stats.upcoming || 0}
          </div>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>Inician en fechas futuras</span>
        </div>

        <div style={{ background: 'var(--surface)', padding: 18, borderRadius: 14, border: '1px solid var(--line)', boxShadow: '0 2px 6px var(--surface-2)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 700 }}>Vencidas / Pausadas</span>
            <div style={{ width: 32, height: 32, borderRadius: 8, background: 'var(--surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Tag size={16} color="var(--muted)" />
            </div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: 'var(--ink)', marginTop: 4 }}>
            {stats.expired || 0}
          </div>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>Campaña finalizada</span>
        </div>
      </div>

      {/* Filtros y Buscador */}
      <div style={{ background: 'var(--surface)', padding: 16, borderRadius: 16, border: '1px solid var(--line)', marginBottom: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[
            { key: 'all', label: 'Todas' },
            { key: 'active', label: 'Activas Hoy' },
            { key: 'upcoming', label: 'Programadas' },
            { key: 'expired', label: 'Vencidas' },
          ].map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key as any)}
              style={{
                padding: '6px 14px',
                borderRadius: 20,
                border: '1px solid',
                borderColor: filter === f.key ? 'var(--blue)' : 'var(--line)',
                background: filter === f.key ? 'var(--blue-bg)' : 'var(--surface-2)',
                color: filter === f.key ? 'var(--blue)' : 'var(--muted)',
                fontWeight: filter === f.key ? 700 : 500,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div style={{ position: 'relative', width: 280 }}>
          <Search size={15} color="var(--muted)" style={{ position: 'absolute', left: 10, top: 10 }} />
          <input
            type="text"
            placeholder="Buscar por nombre, producto o categoría..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: '100%', padding: '6px 10px 6px 32px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 13 }}
          />
        </div>
      </div>

      {/* Grid de Ofertas */}
      {loading ? (
        <div style={{ background: 'var(--surface)', padding: 48, borderRadius: 16, textAlign: 'center', color: 'var(--muted)', border: '1px solid var(--line)' }}>
          Cargando catálogo de promociones...
        </div>
      ) : filteredPromos.length === 0 ? (
        search.trim() || filter !== 'all' ? (
          <div style={{ background: 'var(--surface)', padding: 56, borderRadius: 16, textAlign: 'center', color: 'var(--muted)', border: '1px solid var(--line)' }}>
            <Tag size={42} color="var(--line-2)" style={{ margin: '0 auto 14px' }} />
            <h3 style={{ margin: 0, fontSize: 18, color: 'var(--ink-2)' }}>No se encontraron ofertas con este filtro</h3>
            <p style={{ margin: '6px 0 16px', fontSize: 14 }}>Prueba restableciendo los filtros o buscando con otros términos.</p>
            <button className="btn secondary" onClick={() => { setFilter('all'); setSearch(''); }}>
              Restablecer filtros
            </button>
          </div>
        ) : (
          <EducationalEmptyState
            title="Motor de Ofertas, Descuentos y Promociones"
            subtitle="Configura campañas de ventas automáticas con rebajas por porcentaje, monto fijo en RD$, precios especiales o combos 2x1."
            icon={<Tag size={32} />}
            badgeText="Promociones & Fidelización"
            steps={[
              { step: 1, title: 'Define el período', desc: 'Indica las fechas de inicio y fin de tu campaña promocional.' },
              { step: 2, title: 'Elige el beneficio', desc: 'Porcentaje (% OFF), monto fijo en RD$, precio especial de oferta o combo 2x1.' },
              { step: 3, title: 'Elige los productos', desc: 'Aplica a todo tu catálogo, a una categoría o a un producto puntual.' }
            ]}
            action={
              <button onClick={openCreateModal} className="btn primary" style={{ padding: '10px 20px', fontWeight: 700 }}>
                <Plus size={16} /> Crear primera oferta
              </button>
            }
            proTip="Las ofertas activas se aplican automáticamente en la facturación y en el Punto de Venta (POS)."
          />
        )
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
          {filteredPromos.map((p) => {
            let stateBadge = { label: 'Activa', bg: 'var(--green-bg)', color: 'var(--green)', border: 'var(--green-border)' };
            if (!p.active) {
              stateBadge = { label: 'Pausada', bg: 'var(--surface-2)', color: 'var(--muted)', border: 'var(--line-2)' };
            } else if (p.state === 'upcoming') {
              stateBadge = { label: 'Programada', bg: 'var(--blue-bg)', color: 'var(--blue)', border: 'var(--blue-border)' };
            } else if (p.state === 'expired') {
              stateBadge = { label: 'Vencida', bg: 'var(--red-bg)', color: 'var(--red)', border: 'var(--red-border)' };
            }

            let benefitText = '';
            if (p.kind === 'percent') benefitText = `${p.percent}% de Descuento`;
            else if (p.kind === 'fixed_discount') benefitText = `${money(p.fixed_discount)} de Rebaja Fija`;
            else if (p.kind === 'fixed_price') benefitText = `Precio Oferta: ${money(p.fixed_price)}`;
            else if (p.kind === 'bogo') benefitText = `Lleva ${p.buy_qty} y Paga ${p.pay_qty}`;

            return (
              <div
                key={p.id}
                style={{
                  background: 'var(--surface)',
                  borderRadius: 16,
                  border: '1px solid var(--line)',
                  padding: 20,
                  boxShadow: '0 2px 8px var(--surface-2)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  opacity: p.active ? 1 : 0.75,
                }}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
                    <span
                      style={{
                        padding: '4px 10px',
                        borderRadius: 20,
                        fontSize: 11,
                        fontWeight: 700,
                        background: stateBadge.bg,
                        color: stateBadge.color,
                        border: `1px solid ${stateBadge.border}`,
                      }}
                    >
                      {stateBadge.label}
                    </span>

                    <button
                      onClick={() => handleToggleActive(p)}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4, color: p.active ? 'var(--green)' : 'var(--muted)', fontSize: 12, fontWeight: 600 }}
                      title={p.active ? 'Pausar oferta' : 'Activar oferta'}
                    >
                      {p.active ? <ToggleRight size={24} /> : <ToggleLeft size={24} />}
                      {p.active ? 'Activa' : 'Pausada'}
                    </button>
                  </div>

                  <h3 style={{ margin: '0 0 6px', fontSize: 18, fontWeight: 800, color: 'var(--ink)' }}>{p.name}</h3>
                  {p.description && (
                    <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--muted)', lineHeight: 1.4 }}>{p.description}</p>
                  )}

                  <div style={{ background: 'var(--surface-2)', borderRadius: 12, padding: 12, border: '1px solid var(--surface-2)', marginBottom: 16 }}>
                    <div style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase' }}>Beneficio:</div>
                    <div style={{ fontSize: 17, fontWeight: 800, color: 'var(--blue)', marginTop: 2 }}>
                      {benefitText}
                    </div>

                    <div style={{ marginTop: 8, fontSize: 12, color: 'var(--ink-2)' }}>
                      <strong>Aplica a:</strong>{' '}
                      {p.item_name ? (
                        <span>Producto: <em>{p.item_name}</em></span>
                      ) : p.category_name ? (
                        <span>Categoría: <em>{p.category_name}</em></span>
                      ) : (
                        <span>Toda la tienda / Catálogo completo</span>
                      )}
                    </div>

                    {p.min_order_amount > 0 && (
                      <div style={{ marginTop: 4, fontSize: 12, color: 'var(--muted)' }}>
                        Compra mínima: {money(p.min_order_amount)}
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)', borderTop: '1px solid var(--surface-2)', paddingTop: 12, marginBottom: 12 }}>
                    <Calendar size={14} />
                    <span>Vigencia: {fdate(p.starts_on)} ➔ {fdate(p.ends_on)}</span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button onClick={() => openEditModal(p)} className="btn secondary" style={{ padding: '6px 12px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Edit2 size={13} /> Editar
                    </button>
                    <button onClick={() => handleDelete(p)} className="btn secondary" style={{ padding: '6px 10px', fontSize: 12, color: 'var(--red)' }} title="Eliminar oferta">
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Crear / Editar */}
      {modalOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay-bg)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: 'var(--surface)', borderRadius: 16, maxWidth: 600, width: '100%', maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 30px var(--line)' }}>
            <div style={{ padding: '18px 24px', borderBottom: '1px solid var(--surface-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: 'var(--ink)' }}>
                {editingPromo ? 'Editar Oferta / Promoción' : 'Configurar Nueva Oferta'}
              </h3>
              <button onClick={() => setModalOpen(false)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--muted)' }}>
                ✕
              </button>
            </div>

            <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
              <div style={{ padding: '20px 24px', overflowY: 'auto', flex: 1 }}>
                <div style={{ marginBottom: 14 }}>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                    Nombre de la Oferta / Promoción *
                  </label>
                  <input
                    type="text"
                    placeholder="Ej: Black Friday 20% en Celulares, Oferta de Verano, 2x1 en Teclados"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 14, fontWeight: 600 }}
                    required
                  />
                </div>

                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                    Descripción o Condiciones (Opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Ej: Válido solo hasta agotar existencias o pago al contado"
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    style={{ width: '100%', padding: '6px 10px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                  />
                </div>

                {/* Tipo de Promoción */}
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 6 }}>
                    Tipo de Beneficio de la Oferta
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                    {[
                      { key: 'percent', label: '% Descuento' },
                      { key: 'fixed_discount', label: 'Monto Fijo (RD$)' },
                      { key: 'fixed_price', label: 'Precio Especial' },
                      { key: 'bogo', label: 'Combo 2x1 / BOGO' },
                    ].map((k) => (
                      <button
                        type="button"
                        key={k.key}
                        onClick={() => setFormData({ ...formData, kind: k.key as any })}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 8,
                          border: formData.kind === k.key ? '2px solid var(--blue)' : '1px solid var(--line-2)',
                          background: formData.kind === k.key ? 'var(--blue-bg)' : 'var(--surface)',
                          color: formData.kind === k.key ? 'var(--blue)' : 'var(--ink-2)',
                          fontWeight: formData.kind === k.key ? 700 : 500,
                          fontSize: 12,
                          cursor: 'pointer',
                        }}
                      >
                        {k.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Campos dinámicos del beneficio */}
                <div style={{ background: 'var(--surface-2)', padding: 16, borderRadius: 12, border: '1px solid var(--line)', marginBottom: 16 }}>
                  {formData.kind === 'percent' && (
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                        Porcentaje de Descuento (%)
                      </label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <input
                          type="number"
                          min="1"
                          max="100"
                          value={formData.percent}
                          onChange={(e) => setFormData({ ...formData, percent: Number(e.target.value) })}
                          style={{ width: 120, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 15, fontWeight: 700 }}
                          required
                        />
                        <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--blue)' }}>% OFF</span>
                      </div>
                    </div>
                  )}

                  {formData.kind === 'fixed_discount' && (
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                        Monto de Descuento Fijo (en RD$)
                      </label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 14, color: 'var(--muted)' }}>RD$</span>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={formData.fixed_discount}
                          onChange={(e) => setFormData({ ...formData, fixed_discount: Number(e.target.value) })}
                          style={{ width: 140, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 15, fontWeight: 700 }}
                          required
                        />
                        <span style={{ fontSize: 13, color: 'var(--muted)' }}>de rebaja directa al precio</span>
                      </div>
                    </div>
                  )}

                  {formData.kind === 'fixed_price' && (
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                        Precio Especial de Oferta (en RD$)
                      </label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 14, color: 'var(--muted)' }}>RD$</span>
                        <input
                          type="number"
                          min="1"
                          step="0.01"
                          value={formData.fixed_price}
                          onChange={(e) => setFormData({ ...formData, fixed_price: Number(e.target.value) })}
                          style={{ width: 140, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 15, fontWeight: 700 }}
                          required
                        />
                        <span style={{ fontSize: 13, color: 'var(--muted)' }}>precio final ofertado</span>
                      </div>
                    </div>
                  )}

                  {formData.kind === 'bogo' && (
                    <div>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                        Regla de Volumen (Lleva X Paga Y)
                      </label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontSize: 13, color: 'var(--muted)' }}>Lleva:</span>
                        <input
                          type="number"
                          min="2"
                          value={formData.buy_qty}
                          onChange={(e) => setFormData({ ...formData, buy_qty: parseInt(e.target.value, 10) })}
                          style={{ width: 70, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 14, textAlign: 'center', fontWeight: 700 }}
                        />
                        <span style={{ fontSize: 13, color: 'var(--muted)' }}>y Paga solo:</span>
                        <input
                          type="number"
                          min="1"
                          value={formData.pay_qty}
                          onChange={(e) => setFormData({ ...formData, pay_qty: parseInt(e.target.value, 10) })}
                          style={{ width: 70, padding: '6px 8px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 14, textAlign: 'center', fontWeight: 700 }}
                        />
                      </div>
                      <span style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4, display: 'block' }}>
                        Ejemplo: Lleva 2 Paga 1 (2x1), o Lleva 3 Paga 2 (3x2).
                      </span>
                    </div>
                  )}
                </div>

                {/* Alcance de la oferta */}
                <div style={{ marginBottom: 16 }}>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 6 }}>
                    ¿A qué productos aplica esta oferta?
                  </label>
                  <div style={{ display: 'flex', gap: 14, marginBottom: 10 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                      <input
                        type="radio"
                        checked={formData.scope === 'all'}
                        onChange={() => setFormData({ ...formData, scope: 'all' })}
                      />
                      Toda la tienda
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                      <input
                        type="radio"
                        checked={formData.scope === 'category'}
                        onChange={() => setFormData({ ...formData, scope: 'category' })}
                      />
                      Categoría
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                      <input
                        type="radio"
                        checked={formData.scope === 'item'}
                        onChange={() => setFormData({ ...formData, scope: 'item' })}
                      />
                      Producto específico
                    </label>
                  </div>

                  {formData.scope === 'category' && (
                    <select
                      value={formData.category_id}
                      onChange={(e) => setFormData({ ...formData, category_id: e.target.value })}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 13 }}
                      required
                    >
                      <option value="">Selecciona la categoría...</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  )}

                  {formData.scope === 'item' && (
                    <select
                      value={formData.item_id}
                      onChange={(e) => setFormData({ ...formData, item_id: e.target.value })}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 13 }}
                      required
                    >
                      <option value="">Selecciona el producto del inventario...</option>
                      {items.map((it) => (
                        <option key={it.id} value={it.id}>{it.name} {it.price ? `(${money(it.price)})` : ''}</option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Fechas de vigencia */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 16 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                      Fecha Inicio
                    </label>
                    <input
                      type="date"
                      value={formData.starts_on}
                      onChange={(e) => setFormData({ ...formData, starts_on: e.target.value })}
                      style={{ width: '100%', padding: '6px 10px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                      Fecha Fin (Vencimiento)
                    </label>
                    <input
                      type="date"
                      value={formData.ends_on}
                      onChange={(e) => setFormData({ ...formData, ends_on: e.target.value })}
                      style={{ width: '100%', padding: '6px 10px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                    />
                  </div>
                </div>

                {/* Compra mínima y Switch activo */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                      Compra Mínima en RD$ (Opcional)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={formData.min_order_amount}
                      onChange={(e) => setFormData({ ...formData, min_order_amount: Number(e.target.value) })}
                      style={{ width: '100%', padding: '6px 10px', borderRadius: 6, border: '1px solid var(--line-2)', fontSize: 13 }}
                    />
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', paddingTop: 18 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={formData.active === 1}
                        onChange={(e) => setFormData({ ...formData, active: e.target.checked ? 1 : 0 })}
                        style={{ width: 18, height: 18, accentColor: 'var(--blue)' }}
                      />
                      Oferta Habilitada / Activa
                    </label>
                  </div>
                </div>
              </div>

              <div style={{ padding: '16px 24px', borderTop: '1px solid var(--line)', background: 'var(--surface-2)', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" onClick={() => setModalOpen(false)} className="btn secondary" disabled={saving}>
                  Cancelar
                </button>
                <button type="submit" disabled={saving} className="btn primary" style={{ fontWeight: 700 }}>
                  {saving ? 'Guardando...' : (editingPromo ? 'Guardar Cambios' : 'Publicar Oferta')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
export default Promotions;
