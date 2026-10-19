import { get } from './db.js';
import { MODULES, LEVELS, SYSTEM_PROFILES } from './profile-defaults.js';

export { MODULES, LEVELS, SYSTEM_PROFILES };
const allWrite = SYSTEM_PROFILES[0].permissions;

// Las rutas se evalúan de arriba abajo; las rutas específicas prevalecen sobre las generales.
export const ROUTE_MODULES = [
  ['/api/auth', 'auth'], ['/api/health', 'public'], ['/api/subscription', 'subscription'], ['/api/support', 'support'], ['/api/tours', 'tours'],
  ['/api/pos', 'pos'], ['/api/inventory-adjustments', 'inventory'], ['/api/dgii', 'contacts'],
  ['/api/fixed-assets', 'fixed_assets'], ['/api/ecf/wizard', 'ecf'], ['/api/ecf', 'ecf'],
  ['/api/sales', 'sales'], ['/api/returns', 'sales'], ['/api/purchases', 'purchases'],
  ['/api/sellers', 'sales'],
  ['/api/payments/in', 'sales'], ['/api/payments/out', 'purchases'], ['/api/payments', 'sales'],
  ['/api/advances/in', 'sales'], ['/api/advances/out', 'purchases'], ['/api/bank-accounts', 'banks'], ['/api/bank-transactions', 'banks'], ['/api/bank-reconciliation', 'banks'],
  ['/api/accounting', 'accounting'], ['/api/reports/summary', 'dashboard'], ['/api/reports/dashboard', 'dashboard'], ['/api/reports', 'reports'],
  ['/api/recurring', 'sales'],
  ['/api/delivery', 'settings'], ['/api/mail-settings', 'settings'],
  ['/api/backups', 'settings'],
  ['/api/company', 'settings'], ['/api/users', 'settings'], ['/api/team-activity', 'settings'], ['/api/profiles', 'settings'],
  ['/api/taxes', 'settings'], ['/api/retentions', 'settings'], ['/api/number-templates', 'settings'], ['/api/expense-categories', 'settings'], ['/api/cost-centers', 'settings'], ['/api/print-settings', 'settings'],
  ['/api/contacts', 'contacts'], ['/api/items', 'inventory'], ['/api/item-categories', 'inventory'], ['/api/variant-attributes', 'inventory'], ['/api/warehouses', 'inventory'], ['/api/price-lists', 'inventory'],
  ['/api/catalog', 'inventory'], ['/api/inventory', 'inventory'], ['/api/search', 'search'],
  ['/api/import-center', 'inventory'],
];

function isPrefix(path, prefix) { return path === prefix || path.startsWith(`${prefix}/`); }
function profileFor(user) {
  if (user.profile_id) {
    const row = get('SELECT id, name, permissions FROM role_profiles WHERE id=? AND company_id=?', user.profile_id, user.company_id);
    if (row) return { id: row.id, name: row.name, permissions: JSON.parse(row.permissions || '{}') };
  }
  const name = user.role === 'cashier' ? 'Cajero' : user.role === 'user' ? 'Usuario (acceso completo)' : 'Administrador';
  const p = SYSTEM_PROFILES.find((item) => item.name === name);
  return { id: null, name, permissions: p.permissions };
}
export function resolvePermissions(user) {
  if (user.role === 'admin') return { ...allWrite };
  const profile = profileFor(user);
  return Object.fromEntries(MODULES.map((key) => [key, LEVELS.includes(profile.permissions[key]) ? profile.permissions[key] : 'none']));
}
export function resolveProfile(user) {
  if (user.profile_id) {
    const row = get('SELECT id, name FROM role_profiles WHERE id=? AND company_id=?', user.profile_id, user.company_id);
    if (row) return { id: row.id, name: row.name };
  }
  return { ...profileFor(user), permissions: undefined };
}

const sharedLookupPaths = ['/api/items', '/api/item-categories', '/api/variant-attributes', '/api/warehouses', '/api/price-lists', '/api/taxes', '/api/retentions', '/api/number-templates', '/api/expense-categories', '/api/cost-centers', '/api/bank-accounts', '/api/sellers', '/api/print-settings', '/api/company'];
function canUseSharedLookup(path, permissions) {
  if (!sharedLookupPaths.some((prefix) => isPrefix(path, prefix))) return false;
  const enabled = MODULES.filter((key) => permissions[key] !== 'none');
  return enabled.length > 0 && !(enabled.length === 1 && enabled[0] === 'pos');
}
export function requirePermission(req, res, next) {
  if (req.path.startsWith('/legal/') || req.path.startsWith('/account/')) return next();
  if (req.path === '/tours' || req.path.startsWith('/tours/')) return next();
  if (req.path === '/notifications' || req.path.startsWith('/notifications/')) return next();
  if (req.user?.role === 'admin') return next();
  const path = `/api${req.path}`;
  // Estas áreas tienen autorización propia: plataforma exige superadministrador + 2FA;
  // soporte cliente siempre filtra cada operación por req.cid.
  if (isPrefix(path, '/api/platform') || isPrefix(path, '/api/support') || isPrefix(path, '/api/subscription')) return next();
  const match = ROUTE_MODULES.find(([prefix]) => isPrefix(path, prefix));
  if (match?.[1] === 'subscription' || match?.[1] === 'support') return next();
  if (match?.[1] === 'public' || match?.[1] === 'auth') return next();
  if (!match) return res.status(403).json({ error: 'No tienes permiso para esta sección.' });
  const level = req.method === 'GET' || req.method === 'HEAD' ? 'read' : 'write';
  const permissions = resolvePermissions(req.user);
  if (match[1] === 'dashboard') {
    if (level === 'read' && ['sales', 'purchases', 'reports'].some((key) => permissions[key] !== 'none')) return next();
    return res.status(403).json({ error: 'No tienes permiso para esta sección.' });
  }
  if (match[1] === 'search') {
    const enabled = MODULES.filter((key) => permissions[key] !== 'none');
    if (level === 'read' && enabled.length > 0 && !(enabled.length === 1 && enabled[0] === 'pos')) return next();
    return res.status(403).json({ error: 'No tienes permiso para esta sección.' });
  }
  let module = match[1];
  if (path.startsWith('/api/import-center')) {
    const kind = req.params?.kind || req.body?.kind || req.query?.kind;
    const batchKind = !kind && req.params?.id ? get('SELECT kind FROM import_batches WHERE id=? AND company_id=?', req.params.id, req.cid)?.kind : null;
    const selectedKind = kind || batchKind;
    if (!selectedKind && req.method === 'GET' && path === '/api/import-center/batches') {
      const userPermissions = resolvePermissions(req.user);
      const enabled = ['contacts', 'inventory', 'banks', 'accounting'].some((key) => LEVELS.indexOf(userPermissions[key] || 'none') >= LEVELS.indexOf('read'));
      if (enabled) return next();
    }
    module = selectedKind === 'contacts' ? 'contacts' : ['banks'].includes(selectedKind) ? 'banks' : ['opening_receivables', 'opening_payables'].includes(selectedKind) ? 'accounting' : 'inventory';
    if (['opening_receivables', 'opening_payables'].includes(selectedKind) && req.user.role !== 'admin') return res.status(403).json({ error: 'Solo un administrador puede importar saldos iniciales.' });
  }
  if (path.startsWith('/api/recurring')) module = (req.query.kind || req.body?.kind) === 'bill' || (req.query.kind || req.body?.kind) === 'payment_out' ? 'purchases' : 'sales';
  if (path.startsWith('/api/advances/')) module = path.split('/')[3] === 'out' ? 'purchases' : 'sales';
  if (canUseSharedLookup(path, permissions) && level === 'read') return next();
  if (LEVELS.indexOf(permissions[module] || 'none') >= LEVELS.indexOf(level)) return next();
  res.status(403).json({ error: 'No tienes permiso para esta sección.' });
}
