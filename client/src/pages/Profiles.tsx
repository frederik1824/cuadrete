import { useState } from 'react';
import {
  ShieldCheck, Shield, Users, Plus, Copy, Pencil, Trash2, CheckCircle2, Lock,
  TrendingUp, ShoppingCart, Contact, Package, Landmark, BookOpen, BarChart3,
  Settings as SettingsIcon, Store, Building, FileCheck, Info
} from 'lucide-react';
import { api } from '../lib/api';
import { useFetch, Loading, Modal, Field, ErrorBox, useConfirm, useToast } from '../components/ui';

interface ModuleDef {
  key: string;
  label: string;
  description: string;
  icon: any;
}

const MODULES_DEF: ModuleDef[] = [
  { key: 'sales', label: 'Ventas e ingresos', description: 'Facturas, cotizaciones, conduces y cobros de clientes.', icon: TrendingUp },
  { key: 'purchases', label: 'Compras y gastos', description: 'Facturas de proveedores, órdenes y pagos a suplidores.', icon: ShoppingCart },
  { key: 'contacts', label: 'Clientes y suplidores', description: 'Directorio comercial, RNC y cuentas corrientes.', icon: Contact },
  { key: 'inventory', label: 'Inventario', description: 'Productos, servicios, variantes, existencias y costos.', icon: Package },
  { key: 'banks', label: 'Bancos y tesorería', description: 'Cuentas bancarias, cajas chicas y conciliación.', icon: Landmark },
  { key: 'accounting', label: 'Contabilidad', description: 'Catálogo de cuentas, asientos de diario y periodos.', icon: BookOpen },
  { key: 'reports', label: 'Centro de Reportes', description: 'Reportes financieros, administrativos y formatos 606/607.', icon: BarChart3 },
  { key: 'settings', label: 'Configuración general', description: 'Empresa, numeraciones NCF, impuestos y usuarios.', icon: SettingsIcon },
  { key: 'pos', label: 'Punto de venta (POS)', description: 'Terminal de caja, apertura/cierre de turnos y tickets.', icon: Store },
  { key: 'fixed_assets', label: 'Activos fijos', description: 'Bienes de la empresa, depreciaciones y bajas.', icon: Building },
  { key: 'ecf', label: 'Facturación electrónica', description: 'Emisión y recepción de comprobantes e-CF ante DGII.', icon: FileCheck },
  { key: 'projects', label: 'Proyectos', description: 'Proyectos, presupuestos y avance (si el módulo está contratado).', icon: Building },
  { key: 'apu', label: 'Análisis de precios (APU)', description: 'Análisis de precios unitarios y cuadrillas (si el módulo está contratado).', icon: Building },
  { key: 'hospitality', label: 'Restaurante y bar', description: 'Mesas, pedidos, comandas y cobro de cuentas (si el módulo está contratado).', icon: Store },
];

const empty = () => Object.fromEntries(MODULES_DEF.map((m) => [m.key, 'none']));

export default function Profiles() {
  const { data, reload } = useFetch<any[]>('/profiles');
  const { data: users } = useFetch<any[]>('/users');
  const [edit, setEdit] = useState<any>(null);
  const [error, setError] = useState('');
  const { confirm, dialog } = useConfirm();
  const toast = useToast();

  const begin = (p?: any) => {
    setError('');
    setEdit(p ? { ...p, permissions: { ...empty(), ...p.permissions } } : { name: '', description: '', permissions: empty() });
  };

  const save = async () => {
    try {
      if (edit.id) await api.put(`/profiles/${edit.id}`, edit);
      else await api.post('/profiles', edit);
      setEdit(null);
      reload();
      toast('Perfil guardado con éxito');
    } catch (e: any) {
      setError(e.message);
    }
  };

  const remove = async (p: any) => {
    if (!(await confirm(`¿Eliminar el perfil "${p.name}"? Los usuarios asociados perderán su asignación actual.`))) return;
    try {
      await api.del(`/profiles/${p.id}`);
      reload();
      toast('Perfil eliminado');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const duplicate = (p: any) => begin({ ...p, id: undefined, name: `${p.name} (copia)`, is_system: 0 });

  if (!data) return <Loading />;

  return (
    <div className="stack" style={{ gap: 20 }}>
      {/* Barra superior con contexto */}
      <div className="card card-pad profile-top-bar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ width: 42, height: 42, borderRadius: 'var(--radius-md)', background: '#E0F2FE', color: '#0284C7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ShieldCheck size={22} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, color: 'var(--slate-900)' }}>Control de Accesos y Perfiles</h3>
            <p className="muted small" style={{ margin: '2px 0 0' }}>
              Define qué secciones puede consultar, modificar o administrar cada miembro de tu equipo.
            </p>
          </div>
        </div>
        <button className="btn primary" aria-label="Crear perfil" onClick={() => begin()} style={{ gap: 6, fontWeight: 600 }}>
          <Plus size={16} /> Nuevo perfil
        </button>
      </div>

      {/* Tabla de perfiles */}
      <div className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Perfil</th>
                <th>Descripción</th>
                <th>Usuarios asignados</th>
                <th>Tipo de rol</th>
                <th className="right">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {data.map((p) => {
                const assignedUsersCount = (users || []).filter((u) => u.profile_id === p.id).length;
                const isAdminProfile = p.name === 'Administrador';

                return (
                  <tr key={p.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div style={{
                          width: 34, height: 34, borderRadius: 'var(--radius-sm)',
                          background: p.is_system ? '#EFF6FF' : '#F1F5F9',
                          color: p.is_system ? '#1D4ED8' : 'var(--slate-700)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          border: `1px solid ${p.is_system ? '#BFDBFE' : '#CBD5E1'}`
                        }}>
                          {p.is_system ? <Shield size={17} /> : <Users size={17} />}
                        </div>
                        <div>
                          <strong style={{ fontSize: 14, color: 'var(--slate-900)' }}>{p.name}</strong>
                          {isAdminProfile && (
                            <span className="badge blue" style={{ marginLeft: 8, fontSize: 10, padding: '1px 6px' }}>Acceso total</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="muted small" style={{ fontSize: 13, lineHeight: 1.4 }}>
                        {p.description || 'Sin descripción'}
                      </span>
                    </td>
                    <td>
                      <span className="badge" style={{ background: 'var(--surface-2)', border: '1px solid #E2E8F0', color: 'var(--slate-700)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <Users size={12} color="#64748B" /> {assignedUsersCount} {assignedUsersCount === 1 ? 'usuario' : 'usuarios'}
                      </span>
                    </td>
                    <td>
                      {p.is_system ? (
                        <span className="badge blue" style={{ gap: 4 }}>
                          <Lock size={11} /> Sistema
                        </span>
                      ) : (
                        <span className="badge gray">Personalizado</span>
                      )}
                    </td>
                    <td className="right nowrap">
                      <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                        <button
                          className="btn ghost sm"
                          aria-label={`Duplicar ${p.name}`}
                          onClick={() => duplicate(p)}
                          style={{ gap: 4 }}
                          title="Duplicar perfil"
                        >
                          <Copy size={13} /> Duplicar
                        </button>
                        <button
                          className="btn ghost sm"
                          aria-label={`Editar ${p.name}`}
                          disabled={isAdminProfile}
                          onClick={() => begin(p)}
                          style={{ gap: 4 }}
                          title={isAdminProfile ? 'El perfil Administrador no es editable' : 'Editar permisos'}
                        >
                          <Pencil size={13} /> Editar
                        </button>
                        {!p.is_system && (
                          <button
                            className="btn ghost icon sm danger"
                            aria-label={`Eliminar ${p.name}`}
                            onClick={() => remove(p)}
                            title="Eliminar perfil"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal de Creación / Edición con Matriz de Permisos */}
      {edit && (
        <Modal
          title={edit.id ? `Editar perfil: ${edit.name}` : 'Crear nuevo perfil'}
          onClose={() => setEdit(null)}
          footer={
            <>
              <button className="btn" onClick={() => setEdit(null)}>Cancelar</button>
              <button className="btn primary" aria-label="Guardar perfil" onClick={save} style={{ fontWeight: 600 }}>
                Guardar perfil
              </button>
            </>
          }
        >
          <div className="stack" style={{ gap: 20 }}>
            <ErrorBox error={error} />

            {edit.name === 'Administrador' && (
              <div className="alert info" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Info size={18} />
                <div>
                  <strong>Perfil de sistema no modificable:</strong> El perfil Administrador cuenta con permisos amplios de edición que no se pueden modificar desde esta pantalla.
                </div>
              </div>
            )}

            <div className="grid g2" style={{ gap: 14 }}>
              <Field label="Nombre del perfil *">
                <input
                  className="input"
                  placeholder="Ej. Vendedor de mostrador, Contador externo"
                  value={edit.name}
                  onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                  disabled={edit.name === 'Administrador'}
                  required
                />
              </Field>
              <Field label="Descripción">
                <input
                  className="input"
                  placeholder="Breve detalle de las responsabilidades asignadas"
                  value={edit.description || ''}
                  onChange={(e) => setEdit({ ...edit, description: e.target.value })}
                  disabled={edit.name === 'Administrador'}
                />
              </Field>
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: 15, color: 'var(--slate-900)' }}>Matriz de Permisos por Módulo</h4>
                  <p className="muted small" style={{ margin: '2px 0 0' }}>
                    Selecciona el nivel de acceso permitido para cada una de las 11 áreas del sistema.
                  </p>
                </div>
              </div>

              <div className="profile-matrix-modern">
                {MODULES_DEF.map((mod) => {
                  const Icon = mod.icon;
                  const currentLevel = edit.permissions[mod.key] || 'none';
                  const isNone = currentLevel === 'none';
                  const isRead = currentLevel === 'read';
                  const isWrite = currentLevel === 'write';

                  return (
                    <div
                      key={mod.key}
                      className={`profile-module-card ${isWrite ? 'level-write' : isRead ? 'level-read' : 'level-none'}`}
                    >
                      <div className="profile-module-header">
                        <div className="profile-module-icon">
                          <Icon size={17} />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <strong style={{ fontSize: 13, color: 'var(--slate-900)' }}>{mod.label}</strong>
                          <div className="muted small" style={{ lineHeight: 1.3, fontSize: 11, marginTop: 2 }}>
                            {mod.description}
                          </div>
                        </div>
                      </div>

                      <fieldset className="profile-segmented-control" style={{ border: 'none', padding: 0, margin: 0 }}>
                        <legend className="visually-hidden">{mod.label}</legend>
                        <label className={`profile-segment-option ${isNone ? 'selected' : ''}`}>
                          <input
                            type="radio"
                            name={`perm-${mod.key}`}
                            aria-label={`${mod.label}: Ninguno`}
                            checked={isNone}
                            disabled={edit.name === 'Administrador'}
                            onChange={() => setEdit({ ...edit, permissions: { ...edit.permissions, [mod.key]: 'none' } })}
                          />
                          <span>Ninguno</span>
                        </label>
                        <label className={`profile-segment-option ${isRead ? 'selected' : ''}`}>
                          <input
                            type="radio"
                            name={`perm-${mod.key}`}
                            aria-label={`${mod.label}: Lectura`}
                            checked={isRead}
                            disabled={edit.name === 'Administrador'}
                            onChange={() => setEdit({ ...edit, permissions: { ...edit.permissions, [mod.key]: 'read' } })}
                          />
                          <span>Lectura</span>
                        </label>
                        <label className={`profile-segment-option ${isWrite ? 'selected' : ''}`}>
                          <input
                            type="radio"
                            name={`perm-${mod.key}`}
                            aria-label={`${mod.label}: Edición`}
                            checked={isWrite}
                            disabled={edit.name === 'Administrador'}
                            onChange={() => setEdit({ ...edit, permissions: { ...edit.permissions, [mod.key]: 'write' } })}
                          />
                          <span>Edición</span>
                        </label>
                      </fieldset>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {dialog}
    </div>
  );
}
