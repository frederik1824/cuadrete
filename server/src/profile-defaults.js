export const MODULES = ['sales', 'purchases', 'contacts', 'inventory', 'banks', 'accounting', 'reports', 'settings', 'pos', 'fixed_assets', 'ecf', 'payroll', 'projects', 'apu', 'hospitality'];
export const LEVELS = ['none', 'read', 'write'];

const allWrite = Object.fromEntries(MODULES.map((key) => [key, 'write']));
const make = (overrides = {}) => ({
  ...Object.fromEntries(MODULES.map((key) => [key, 'none'])),
  ...overrides,
});

export const SYSTEM_PROFILES = [
  { name: 'Administrador', description: 'Acceso total.', permissions: allWrite, immutable: true },
  { name: 'Contador', description: 'Gestión contable y consulta de documentos.', permissions: make({ accounting: 'write', reports: 'write', banks: 'write', fixed_assets: 'write', payroll: 'write', sales: 'read', purchases: 'read', contacts: 'read', inventory: 'read' }) },
  { name: 'Vendedor', description: 'Gestión de ventas.', permissions: make({ sales: 'write', contacts: 'write', inventory: 'read' }) },
  { name: 'Cajero', description: 'Acceso al punto de venta.', permissions: make({ pos: 'write', hospitality: 'write' }) },
  { name: 'Solo lectura', description: 'Consulta general.', permissions: make(Object.fromEntries(MODULES.filter((key) => !['settings', 'payroll'].includes(key)).map((key) => [key, 'read']))) },
  { name: 'Usuario (acceso completo)', description: 'Compatibilidad para usuarios existentes.', permissions: allWrite },
];
