import { useAuth } from '../lib/auth';
import { useState, useEffect, useMemo } from 'react';
import {
  Gift, Award, Coins, Settings, ArrowUpRight, ArrowDownRight,
  TrendingUp, Users, Search, RefreshCw, CheckCircle2, History, Plus, Minus
} from 'lucide-react';
import { useToast } from '../components/ui';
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

export function Loyalty() {
  const toast = useToast();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [tab, setTab] = useState<'ranking' | 'history' | 'settings'>('ranking');
  const [rankingData, setRankingData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Settings form
  const [settings, setSettings] = useState({
    enabled: 1,
    points_per_amount: 100,
    point_value: 1.0,
    min_redeem_points: 10,
  });
  const [savingSettings, setSavingSettings] = useState(false);

  // Modal Ajuste de Puntos
  const [adjustModal, setAdjustModal] = useState<{ open: boolean; contact: any | null }>({
    open: false,
    contact: null,
  });
  const [adjustPoints, setAdjustPoints] = useState('');
  const [adjustNotes, setAdjustNotes] = useState('');
  const [savingAdjust, setSavingAdjust] = useState(false);

  // Modal Historial de Cliente
  const [clientHistoryModal, setClientHistoryModal] = useState<{ open: boolean; data: any | null; loading: boolean }>({
    open: false,
    data: null,
    loading: false,
  });

  const loadData = () => {
    setLoading(true);
    api.get('/loyalty/ranking')
      .then((d: any) => {
        setRankingData(d);
        if (d.settings) {
          setSettings({
            enabled: d.settings.enabled ? 1 : 0,
            points_per_amount: d.settings.points_per_amount || 100,
            point_value: d.settings.point_value || 1.0,
            min_redeem_points: d.settings.min_redeem_points ?? 10,
          });
        }
        setLoading(false);
      })
      .catch((err: any) => {
        toast(err.message || 'Error al cargar datos de fidelización', 'error');
        setLoading(false);
      });
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await api.put('/loyalty/settings', settings);
      toast('Configuración del Club de Fidelización actualizada.', 'ok');
      loadData();
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustModal.contact) return;
    const pts = Number(adjustPoints);
    if (!pts || isNaN(pts)) {
      toast('Ingresa una cantidad válida de puntos a sumar o restar.', 'error');
      return;
    }
    setSavingAdjust(true);
    try {
      const data: any = await api.post('/loyalty/adjust', {
        contact_id: adjustModal.contact.id,
        points: pts,
        notes: adjustNotes,
      });
      toast(`Ajuste de puntos registrado. Nuevo balance: ${data.loyalty_points} pts.`, 'ok');
      setAdjustModal({ open: false, contact: null });
      setAdjustPoints('');
      setAdjustNotes('');
      loadData();
    } catch (err: any) {
      toast(err.message, 'error');
    } finally {
      setSavingAdjust(false);
    }
  };

  const handleOpenClientHistory = async (contactId: number) => {
    setClientHistoryModal({ open: true, data: null, loading: true });
    try {
      const data = await api.get(`/loyalty/contacts/${contactId}`);
      setClientHistoryModal({ open: true, data, loading: false });
    } catch (err: any) {
      toast(err.message, 'error');
      setClientHistoryModal({ open: false, data: null, loading: false });
    }
  };

  const filteredRanking = useMemo(() => {
    if (!rankingData?.ranking) return [];
    if (!search.trim()) return rankingData.ranking;
    const q = search.toLowerCase();
    return rankingData.ranking.filter(
      (c: any) =>
        c.name.toLowerCase().includes(q) ||
        (c.identification && c.identification.toLowerCase().includes(q)) ||
        (c.phone && c.phone.includes(q))
    );
  }, [rankingData, search]);

  const stats = rankingData?.stats || {
    active_points: 0,
    active_customers: 0,
    total_issued: 0,
    total_redeemed: 0,
    active_cash_liability: 0,
  };

  return (
    <div className="module-page" style={{ maxWidth: 1180, margin: '0 auto', padding: '24px 16px' }}>
      {/* Encabezado */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16, marginBottom: 24 }}>
        <div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 8, background: 'var(--brand-50)', color: 'var(--brand)', fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
            <Gift size={14} /> CLUB DE PUNTOS & MONEDERO
          </div>
          <h1 style={{ fontSize: 26, fontWeight: 800, margin: 0, color: 'var(--ink)' }}>
            Fidelización de Clientes & Cashback
          </h1>
          <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: 14 }}>
            Premia a tus clientes con puntos canjeables en futuras compras y visualiza el ranking de clientes más fieles.
          </p>
        </div>

        <button onClick={loadData} className="btn secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <RefreshCw size={15} /> Actualizar
        </button>
      </div>

      {/* KPI Stats Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16, marginBottom: 28 }}>
        <div style={{ background: 'var(--surface)', padding: 20, borderRadius: 16, border: '1px solid var(--line)', boxShadow: '0 2px 8px var(--surface-2)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 600 }}>Puntos en Circulación</span>
            <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--brand-50)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Coins size={18} color="var(--brand)" />
            </div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: 'var(--ink)' }}>
            {Number(stats.active_points).toLocaleString('es-DO')} pts
          </div>
          <div style={{ fontSize: 13, color: 'var(--brand)', fontWeight: 600, marginTop: 4 }}>
            Equivalente a {money(stats.active_cash_liability)}
          </div>
        </div>

        <div style={{ background: 'var(--surface)', padding: 20, borderRadius: 16, border: '1px solid var(--line)', boxShadow: '0 2px 8px var(--surface-2)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 600 }}>Clientes con Puntos</span>
            <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--blue-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Users size={18} color="var(--blue)" />
            </div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: 'var(--ink)' }}>
            {stats.active_customers} clientes
          </div>
          <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4 }}>
            Con saldo disponible para canjear
          </div>
        </div>

        <div style={{ background: 'var(--surface)', padding: 20, borderRadius: 16, border: '1px solid var(--line)', boxShadow: '0 2px 8px var(--surface-2)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 600 }}>Total Puntos Canjeados</span>
            <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--green-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <TrendingUp size={18} color="var(--green)" />
            </div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: 'var(--green)' }}>
            {Number(stats.total_redeemed).toLocaleString('es-DO')} pts
          </div>
          <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 4 }}>
            De {Number(stats.total_issued).toLocaleString('es-DO')} puntos emitidos históricamente
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 8, borderBottom: '1px solid var(--line)', marginBottom: 20 }}>
        <button
          onClick={() => setTab('ranking')}
          style={{
            padding: '10px 18px',
            border: 'none',
            background: 'none',
            fontSize: 14,
            fontWeight: 700,
            cursor: 'pointer',
            borderBottom: tab === 'ranking' ? '3px solid var(--brand)' : '3px solid transparent',
            color: tab === 'ranking' ? 'var(--brand)' : 'var(--muted)',
          }}
        >
          Ranking y Balances de Clientes
        </button>
        <button hidden={!isAdmin}
          onClick={() => setTab('settings')}
          style={{
            padding: '10px 18px',
            border: 'none',
            background: 'none',
            fontSize: 14,
            fontWeight: 700,
            cursor: 'pointer',
            borderBottom: tab === 'settings' ? '3px solid var(--brand)' : '3px solid transparent',
            color: tab === 'settings' ? 'var(--brand)' : 'var(--muted)',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Settings size={15} /> Reglas y Configuración del Club
        </button>
      </div>

      {/* Tab: Ranking */}
      {tab === 'ranking' && (
        <div style={{ background: 'var(--surface)', borderRadius: 16, border: '1px solid var(--line)', overflow: 'hidden', boxShadow: '0 2px 8px var(--surface-2)' }}>
          <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--surface-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ position: 'relative', width: '100%', maxWidth: 360 }}>
              <Search size={16} color="var(--muted)" style={{ position: 'absolute', left: 12, top: 12 }} />
              <input
                type="text"
                placeholder="Buscar por cliente, RNC/Cédula o teléfono..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ width: '100%', padding: '8px 12px 8px 36px', borderRadius: 10, border: '1px solid var(--line-2)', fontSize: 13 }}
              />
            </div>
            <span style={{ fontSize: 13, color: 'var(--muted)' }}>
              Mostrando <strong>{filteredRanking.length}</strong> clientes
            </span>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 14 }}>
              <thead>
                <tr style={{ background: 'var(--surface-2)', color: 'var(--ink-2)', borderBottom: '1px solid var(--line)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  <th style={{ padding: '12px 20px' }}>Cliente</th>
                  <th style={{ padding: '12px 16px' }}>Contacto</th>
                  <th style={{ padding: '12px 16px', textAlign: 'right' }}>Puntos Disponibles</th>
                  <th style={{ padding: '12px 16px', textAlign: 'right' }}>Valor en RD$</th>
                  <th style={{ padding: '12px 16px', textAlign: 'right' }}>Ganados / Canjeados</th>
                  <th style={{ padding: '12px 20px', textAlign: 'center' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredRanking.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: '48px 20px', textAlign: 'center', color: 'var(--muted)' }}>
                      <Gift size={36} color="var(--line-2)" style={{ margin: '0 auto 12px' }} />
                      <p style={{ margin: 0, fontWeight: 600 }}>No hay clientes registrados con puntos todavía.</p>
                      <p style={{ margin: '4px 0 0', fontSize: 13 }}>Los puntos se acumulan automáticamente al emitir facturas de venta.</p>
                    </td>
                  </tr>
                ) : (
                  filteredRanking.map((c: any, idx: number) => {
                    const cashVal = Number(c.points || 0) * Number(settings.point_value || 1.0);
                    return (
                      <tr key={c.id} style={{ borderBottom: '1px solid var(--surface-2)' }}>
                        <td style={{ padding: '14px 20px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div style={{
                              width: 28, height: 28, borderRadius: '50%',
                              background: idx === 0 ? 'var(--amber)' : idx === 1 ? 'var(--line)' : idx === 2 ? 'var(--amber-bg)' : 'var(--surface-2)',
                              color: idx === 0 ? 'var(--amber)' : idx === 1 ? 'var(--ink-2)' : idx === 2 ? 'var(--amber)' : 'var(--muted)',
                              display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 12
                            }}>
                              {idx + 1}
                            </div>
                            <div>
                              <strong style={{ color: 'var(--ink)', display: 'block' }}>{c.name}</strong>
                              {c.identification && (
                                <span style={{ fontSize: 12, color: 'var(--muted)' }}>RNC/Céd: {c.identification}</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '14px 16px', fontSize: 13, color: 'var(--muted)' }}>
                          {c.phone || c.email || '—'}
                        </td>
                        <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                          <span style={{ fontSize: 16, fontWeight: 800, color: 'var(--brand)' }}>
                            {Number(c.points).toLocaleString('es-DO')} pts
                          </span>
                        </td>
                        <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                          <strong style={{ color: 'var(--ink)' }}>{money(cashVal)}</strong>
                        </td>
                        <td style={{ padding: '14px 16px', textAlign: 'right', fontSize: 13 }}>
                          <span style={{ color: 'var(--green)', fontWeight: 600 }}>+{c.total_earned}</span>
                          {' / '}
                          <span style={{ color: 'var(--red)', fontWeight: 600 }}>-{c.total_redeemed}</span>
                        </td>
                        <td style={{ padding: '14px 20px', textAlign: 'center' }}>
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            <button
                              onClick={() => handleOpenClientHistory(c.id)}
                              className="btn secondary"
                              style={{ padding: '6px 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              title="Ver historial de transacciones"
                            >
                              <History size={13} /> Historial
                            </button>
                            <button hidden={!isAdmin}
                              onClick={() => {
                                setAdjustModal({ open: true, contact: c });
                                setAdjustPoints('');
                                setAdjustNotes('');
                              }}
                              className="btn secondary"
                              style={{ padding: '6px 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              title="Ajustar puntos manualmente"
                            >
                              <Coins size={13} /> Ajustar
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
      )}

      {/* Tab: Configuración */}
      {isAdmin && tab === 'settings' && (
        <div style={{ maxWidth: 640, background: 'var(--surface)', borderRadius: 16, border: '1px solid var(--line)', padding: 28, boxShadow: '0 2px 8px var(--surface-2)' }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 8px', color: 'var(--ink)' }}>
            Reglas del Programa de Fidelización
          </h2>
          <p style={{ margin: '0 0 24px', fontSize: 13, color: 'var(--muted)' }}>
            Define la tasa de acumulación de puntos por compras y el valor de canje en pesos dominicanos (RD$).
          </p>

          <form onSubmit={handleSaveSettings}>
            <div style={{ marginBottom: 20 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>
                <input
                  type="checkbox"
                  checked={settings.enabled === 1}
                  onChange={(e) => setSettings({ ...settings, enabled: e.target.checked ? 1 : 0 })}
                  style={{ width: 18, height: 18, accentColor: 'var(--brand)' }}
                />
                Programa de Puntos Habilitado y Activo
              </label>
              <p style={{ margin: '4px 0 0 28px', fontSize: 13, color: 'var(--muted)' }}>
                Si está activo, cada factura de venta acumulará automáticamente puntos para el cliente.
              </p>
            </div>

            <div style={{ marginBottom: 20 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 6 }}>
                Gasto requerido para ganar 1 punto (en RD$)
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 14, color: 'var(--muted)' }}>RD$</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={settings.points_per_amount}
                  onChange={(e) => setSettings({ ...settings, points_per_amount: Number(e.target.value) })}
                  style={{ width: 140, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 14, fontWeight: 600 }}
                  required
                />
                <span style={{ fontSize: 13, color: 'var(--muted)' }}>= 1 punto de recompensa</span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>
                Ejemplo: Con 100, una compra de RD$ 1,500 otorga 15 puntos.
              </p>
            </div>

            <div style={{ marginBottom: 20 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 6 }}>
                Valor de cada punto al canjear (en RD$)
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13, color: 'var(--muted)' }}>1 punto = RD$</span>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={settings.point_value}
                  onChange={(e) => setSettings({ ...settings, point_value: Number(e.target.value) })}
                  style={{ width: 140, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 14, fontWeight: 600 }}
                  required
                />
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>
                Ejemplo: Si vale RD$ 1.00, canjear 50 puntos otorga un descuento de RD$ 50.00.
              </p>
            </div>

            <div style={{ marginBottom: 28 }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 6 }}>
                Mínimo de puntos requeridos para canje
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={settings.min_redeem_points}
                onChange={(e) => setSettings({ ...settings, min_redeem_points: Number(e.target.value) })}
                style={{ width: 140, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 14, fontWeight: 600 }}
                required
              />
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted)' }}>
                Evita canjes por importes insignificantes exigiendo un saldo acumulado mínimo.
              </p>
            </div>

            <button type="submit" disabled={savingSettings} className="btn primary" style={{ background: 'var(--brand)', borderColor: 'var(--brand)', padding: '10px 20px', fontWeight: 700 }}>
              {savingSettings ? 'Guardando...' : 'Guardar Configuración'}
            </button>
          </form>
        </div>
      )}

      {/* Modal Ajuste Manual de Puntos */}
      {adjustModal.open && adjustModal.contact && (
        <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay-bg)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: 'var(--surface)', borderRadius: 16, maxWidth: 440, width: '100%', padding: 24, boxShadow: '0 8px 30px var(--line)' }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 18, fontWeight: 700, color: 'var(--ink)' }}>
              Ajuste Manual de Puntos
            </h3>
            <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--muted)' }}>
              Cliente: <strong>{adjustModal.contact.name}</strong> (Balance actual: {adjustModal.contact.points} pts)
            </p>

            <form onSubmit={handleAdjustSubmit}>
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                  Cantidad de Puntos (usa signo negativo '-' para restar)
                </label>
                <input
                  type="number"
                  step="1"
                  placeholder="Ej: 50 o -20"
                  value={adjustPoints}
                  onChange={(e) => setAdjustPoints(e.target.value)}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 15, fontWeight: 700 }}
                  required
                  autoFocus
                />
              </div>

              <div style={{ marginBottom: 20 }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                  Motivo o Justificación del Ajuste
                </label>
                <textarea
                  rows={2}
                  placeholder="Ej: Compensación por atención especial o premio de aniversario"
                  value={adjustNotes}
                  onChange={(e) => setAdjustNotes(e.target.value)}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--line-2)', fontSize: 13 }}
                  required
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setAdjustModal({ open: false, contact: null })}
                  className="btn secondary"
                  disabled={savingAdjust}
                >
                  Cancelar
                </button>
                <button type="submit" disabled={savingAdjust} className="btn primary" style={{ background: 'var(--brand)', borderColor: 'var(--brand)' }}>
                  {savingAdjust ? 'Guardando...' : 'Aplicar Ajuste'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Historial de Transacciones del Cliente */}
      {clientHistoryModal.open && (
        <div style={{ position: 'fixed', inset: 0, background: 'var(--overlay-bg)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: 'var(--surface)', borderRadius: 16, maxWidth: 620, width: '100%', maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 30px var(--line)' }}>
            <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--surface-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: 'var(--ink)' }}>
                  Historial de Puntos
                </h3>
                {clientHistoryModal.data && (
                  <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--muted)' }}>
                    {clientHistoryModal.data.contact_name} · Balance actual:{' '}
                    <strong style={{ color: 'var(--brand)' }}>{clientHistoryModal.data.loyalty_points} pts</strong> (
                    {money(clientHistoryModal.data.cash_equivalent)})
                  </p>
                )}
              </div>
              <button
                onClick={() => setClientHistoryModal({ open: false, data: null, loading: false })}
                style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--muted)' }}
              >
                ✕
              </button>
            </div>

            <div style={{ padding: 24, overflowY: 'auto', flex: 1 }}>
              {clientHistoryModal.loading ? (
                <div style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>Cargando transacciones...</div>
              ) : !clientHistoryModal.data?.transactions?.length ? (
                <div style={{ textAlign: 'center', padding: 32, color: 'var(--muted)' }}>
                  No hay movimientos registrados para este cliente.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {clientHistoryModal.data.transactions.map((tx: any) => {
                    const isEarned = tx.type === 'earned';
                    const isRedeemed = tx.type === 'redeemed';
                    return (
                      <div
                        key={tx.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: 12,
                          background: 'var(--surface-2)',
                          borderRadius: 12,
                          border: '1px solid var(--line)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <div
                            style={{
                              width: 32,
                              height: 32,
                              borderRadius: '50%',
                              background: isEarned ? 'var(--green-bg)' : isRedeemed ? 'var(--red-bg)' : 'var(--blue-bg)',
                              color: isEarned ? 'var(--green)' : isRedeemed ? 'var(--red)' : 'var(--blue)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {isEarned ? <ArrowUpRight size={18} /> : isRedeemed ? <ArrowDownRight size={18} /> : <Coins size={16} />}
                          </div>
                          <div>
                            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)', display: 'block' }}>
                              {tx.notes || (isEarned ? 'Puntos ganados por compra' : isRedeemed ? 'Canje en compra' : 'Ajuste manual')}
                            </span>
                            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                              {fdate(tx.date)} {tx.doc_number ? `· Doc ${tx.doc_number}` : ''}
                            </span>
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <span
                            style={{
                              fontSize: 15,
                              fontWeight: 800,
                              color: isEarned ? 'var(--green)' : isRedeemed ? 'var(--red)' : 'var(--blue)',
                            }}
                          >
                            {tx.points > 0 ? `+${tx.points}` : tx.points} pts
                          </span>
                          {tx.amount_equivalent > 0 && (
                            <div style={{ fontSize: 12, color: 'var(--muted)' }}>{money(tx.amount_equivalent)}</div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
export default Loyalty;
