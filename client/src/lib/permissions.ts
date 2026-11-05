import { useAuth, ModuleKey } from './auth';

export type PermissionLevel = 'none' | 'read' | 'write';
const order: PermissionLevel[] = ['none', 'read', 'write'];
export function canUser(user: ReturnType<typeof useAuth>['user'], module: ModuleKey, level: PermissionLevel = 'read') {
  if (user?.role === 'admin') return true;
  return order.indexOf(user?.permissions?.[module] || 'none') >= order.indexOf(level);
}
export function useCan() {
  const { user } = useAuth();
  return (module: ModuleKey, level: PermissionLevel = 'read') => canUser(user, module, level);
}
export function moduleForPath(path: string): ModuleKey | 'dashboard' | null {
  if (path === '/') return 'dashboard';
  if (path.startsWith('/ingresos')) return 'sales';
  if (path.startsWith('/gastos')) return 'purchases';
  if (path.startsWith('/contactos') || path.startsWith('/fidelizacion')) return 'contacts';
  if (path.startsWith('/inventario') || path.startsWith('/promociones')) return 'inventory';
  if (path.startsWith('/servicios')) return 'sales';
  if (path.startsWith('/bancos')) return 'banks';
  if (path.startsWith('/contabilidad/activos-fijos')) return 'fixed_assets';
  if (path.startsWith('/contabilidad')) return 'accounting';
  if (path.startsWith('/reportes')) return 'reports';
  if (path.startsWith('/configuracion')) return 'settings';
  if (path === '/pos' || path.startsWith('/pos/') || path.startsWith('/punto-de-venta')) return 'pos';
  if (path.startsWith('/habilitacion-facturacion-electronica')) return 'ecf';
  if (path.startsWith('/nomina')) return 'payroll';
  if (path.startsWith('/proyectos')) return 'projects';
  if (path === '/apu' || path.startsWith('/apu/')) return 'apu';
  if (path.startsWith('/hosteleria')) return 'hospitality';
  return null;
}
export function firstAccessiblePath(user: ReturnType<typeof useAuth>['user']) {
  if (user?.role === 'admin') return '/';
  const order: [ModuleKey, string][] = [['sales','/ingresos'],['purchases','/gastos'],['payroll','/nomina'],['contacts','/contactos'],['inventory','/inventario'],['banks','/bancos'],['accounting','/contabilidad'],['reports','/reportes'],['settings','/configuracion'],['pos','/pos'],['fixed_assets','/contabilidad/activos-fijos'],['ecf','/habilitacion-facturacion-electronica']];
  return order.find(([key]) => canUser(user,key))?.[1] || '/pos';
}
export function isDashboardAccessible(user: ReturnType<typeof useAuth>['user']) {
  return user?.role === 'admin' || (['sales','purchases','reports'] as ModuleKey[]).some((key) => canUser(user,key));
}

export function adminOnlyPath(path: string) {
  return /^\/(?:contabilidad\/saldos-iniciales|inventario\/promociones|promociones|reportes\/(?:comisiones|liquidacion-comisiones))(?:\/|$)/.test(path);
}
