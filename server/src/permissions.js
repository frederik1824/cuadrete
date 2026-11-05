import { get } from './db.js';
import { MODULES, LEVELS, SYSTEM_PROFILES } from './profile-defaults.js';

export { MODULES, LEVELS, SYSTEM_PROFILES };
// Inventario documental: requirePermission sigue eximiendo estos prefijos en ejecución.
export const EXEMPT_ROUTE_REGISTRY = [
  { method: 'GET', path: '/api/platform/rnc-registry', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'POST', path: '/api/platform/rnc-registry/import', guard: 'requirePlatformAdmin (router); MFA verificado; auditoría' },
  { method: 'GET', path: '/api/tours/', guard: 'requiere sesión; progreso propio por req.user.id' },
  { method: 'PUT', path: '/api/tours/:id', guard: 'requiere sesión; progreso propio por req.user.id' },
  { method: 'GET', path: '/api/notifications/', guard: 'requiere sesión; filtra por req.cid y req.user.id' },
  { method: 'POST', path: '/api/notifications/read', guard: 'requiere sesión; notificación de la empresa' },
  { method: 'POST', path: '/api/notifications/unread', guard: 'requiere sesión; notificación de la empresa' },
  { method: 'POST', path: '/api/notifications/dismiss', guard: 'requiere sesión; ids recalculados y ligados al usuario' },
  { method: 'GET', path: '/api/subscription/', guard: 'requiere sesión; datos propios de req.cid' },
  { method: 'GET', path: '/api/subscription/history', guard: 'requiere sesión; datos propios de req.cid' },
  { method: 'GET', path: '/api/subscription/plans', guard: 'requiere sesión' },
  { method: 'GET', path: '/api/subscription/payment-methods', guard: 'requiere sesión' },
  { method: 'GET', path: '/api/subscription/payments', guard: 'requiere sesión; filtra por req.cid' },
  { method: 'GET', path: '/api/subscription/payments/:id/receipt.pdf', guard: 'requiere sesión; pago propio de req.cid' },
  { method: 'POST', path: '/api/subscription/payments', guard: 'requiere sesión; registra pago propio de req.cid' },
  { method: 'GET', path: '/api/platform/audit', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/audit-chain/verify', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/companies/:id/audit-log', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/support/tickets', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/support/tickets/:id', guard: 'requirePlatformAdmin (router)' },
  { method: 'POST', path: '/api/platform/support/tickets/:id/messages', guard: 'requirePlatformAdmin (router)' },
  { method: 'PUT', path: '/api/platform/support/tickets/:id/status', guard: 'requirePlatformAdmin (router)' },
  { method: 'PUT', path: '/api/platform/support/tickets/:id/priority', guard: 'requirePlatformAdmin (router)' },
  { method: 'POST', path: '/api/platform/mail/test', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/health', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/metrics', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/billing/settings', guard: 'requirePlatformAdmin (router)' },
  { method: 'PUT', path: '/api/platform/billing/settings', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/billing/reports', guard: 'requirePlatformAdmin (router)' },
  { method: 'POST', path: '/api/platform/billing/reports/:id/review', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/payments/:id/receipt.pdf', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/pending-deletion', guard: 'requirePlatformAdmin (router)' },
  { method: 'POST', path: '/api/platform/companies/:id/purge', guard: 'requirePlatformAdmin (router); confirmación escrita ELIMINAR EMPRESA <id>' },
  { method: 'GET', path: '/api/platform/overview', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/companies', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/companies.csv', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/companies/:id', guard: 'requirePlatformAdmin (router)' },
  { method: 'PUT', path: '/api/platform/companies/:id/subscription', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/companies/:id/modules', guard: 'requirePlatformAdmin (router)' },
  { method: 'PUT', path: '/api/platform/companies/:id/modules', guard: 'requirePlatformAdmin (router); auditoría' },
  { method: 'POST', path: '/api/platform/companies/:id/payments', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/payments', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/plans', guard: 'requirePlatformAdmin (router)' },
  { method: 'PUT', path: '/api/platform/plans/:id', guard: 'requirePlatformAdmin (router)' },
  { method: 'POST', path: '/api/platform/analytics/resources/collect', guard: 'requirePlatformAdmin (router); MFA verificado; auditoría' },
  { method: 'GET', path: '/api/platform/analytics/resources/summary', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/resources/top', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/resources/timeseries', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'POST', path: '/api/platform/analytics/backfill', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'POST', path: '/api/platform/analytics/evaluate', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/settings', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'PUT', path: '/api/platform/analytics/settings', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/status', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/overview', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/funnel', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/timeseries', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/cohorts', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/modules', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/at-risk', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/analytics/companies/:id/health', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/retention/templates', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'PUT', path: '/api/platform/retention/templates/:key', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/retention/tasks', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'POST', path: '/api/platform/retention/tasks', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'POST', path: '/api/platform/retention/tasks/:id/close', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/retention/companies/:id', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'POST', path: '/api/platform/retention/companies/:id/preview', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'POST', path: '/api/platform/retention/companies/:id/send', guard: 'requirePlatformAdmin (router); MFA verificado' },
  { method: 'GET', path: '/api/platform/reviews', guard: 'requirePlatformAdmin (router)' },
  { method: 'POST', path: '/api/platform/reviews/:id/moderate', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/legal/status', guard: 'requiere sesión; aceptación propia de usuario y req.cid' },
  { method: 'POST', path: '/api/legal/accept', guard: 'requiere sesión; aceptación propia de usuario y req.cid' },
  { method: 'GET', path: '/api/account/status', guard: 'requiere sesión; datos propios de req.cid' },
  { method: 'GET', path: '/api/account/export', guard: 'companyAdmin; contraseña y límite de tasa' },
  { method: 'POST', path: '/api/account/delete', guard: 'companyAdmin; contraseña y confirmación' },
  { method: 'POST', path: '/api/account/close', guard: 'companyAdmin; contraseña y confirmación' },
  { method: 'POST', path: '/api/account/reopen', guard: 'companyAdmin; contraseña y confirmación' },
  { method: 'GET', path: '/api/platform/backups/', guard: 'requirePlatformAdmin (router)' },
  { method: 'POST', path: '/api/platform/backups/', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/platform/backups/:file/download', guard: 'requirePlatformAdmin (router)' },
  { method: 'GET', path: '/api/support/tickets', guard: 'requiere sesión; filtra por req.cid' },
  { method: 'POST', path: '/api/support/tickets', guard: 'requiere sesión; crea para req.cid y req.user.id' },
  { method: 'GET', path: '/api/support/tickets/:id', guard: 'requiere sesión; ticket filtrado por id y req.cid' },
  { method: 'POST', path: '/api/support/tickets/:id/messages', guard: 'requiere sesión; ticket filtrado por id y req.cid; autor req.user.id' },
  { method: 'POST', path: '/api/support/tickets/:id/close', guard: 'requiere sesión; ticket por req.cid' },
];
const allWrite = SYSTEM_PROFILES[0].permissions;

// Las rutas se evalúan de arriba abajo; las rutas específicas prevalecen sobre las generales.
export const ROUTE_MODULES = [
  ['/api/auth', 'auth'], ['/api/health', 'public'], ['/api/subscription', 'subscription'], ['/api/support', 'support'], ['/api/tours', 'tours'], ['/api/start-guide', 'settings'],
  ['/api/pos', 'pos'], ['/api/inventory-adjustments', 'inventory'], ['/api/inventory-transfers', 'inventory'], ['/api/dgii', 'contacts'],
  ['/api/loyalty', 'contacts'], ['/api/service-orders', 'sales'], ['/api/promotions', 'inventory'],
  ['/api/fixed-assets', 'fixed_assets'], ['/api/ecf/wizard', 'ecf'], ['/api/ecf', 'ecf'],
  ['/api/payroll', 'payroll'],
  ['/api/sales', 'sales'], ['/api/returns', 'sales'], ['/api/purchases', 'purchases'],
  ['/api/sellers', 'sales'], ['/api/commissions', 'reports'],
  ['/api/payment-reports', 'sales'],
  ['/api/payments/in', 'sales'], ['/api/payments/out', 'purchases'], ['/api/payments', 'sales'],
  ['/api/advances/in', 'sales'], ['/api/advances/out', 'purchases'], ['/api/bank-accounts', 'banks'], ['/api/bank-transactions', 'banks'], ['/api/bank-reconciliation', 'banks'],
  ['/api/opening-balances', 'accounting'], ['/api/projects', 'projects'], ['/api/apu', 'apu'], ['/api/hospitality', 'hospitality'], ['/api/accounting', 'accounting'], ['/api/reports/summary', 'dashboard'], ['/api/reports/dashboard', 'dashboard'], ['/api/reports', 'reports'],
  ['/api/recurring', 'sales'],
  ['/api/delivery', 'settings'], ['/api/mail-settings', 'settings'], ['/api/company/ui-skin', 'settings'],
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
  return enabled.length > 0 && !enabled.every((key) => POS_LIKE.has(key));
}
// El cajero y el mesero (hostelería) solo operan en caja: no heredan los listados compartidos.
const POS_LIKE = new Set(['pos', 'hospitality']);
export function requirePermission(req, res, next) {
  if (req.path.startsWith('/legal/') || req.path.startsWith('/account/')) return next();
  if (req.path === '/tours' || req.path.startsWith('/tours/')) return next();
  if (req.path === '/notifications' || req.path.startsWith('/notifications/')) return next();
  if (req.user?.role === 'admin') return next();
  const path = `/api${req.path}`;
  if (isPrefix(path, '/api/commissions') || /^\/api\/sellers\/[^/]+\/commission$/.test(path)
      || (isPrefix(path, '/api/promotions') && path !== '/api/promotions/active-list')
      || (isPrefix(path, '/api/loyalty') && req.method !== 'GET'))
    return res.status(403).json({ error: 'Esta operación requiere administración.' });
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
    if (level === 'read' && enabled.length > 0 && !enabled.every((key) => POS_LIKE.has(key))) return next();
    return res.status(403).json({ error: 'No tienes permiso para esta sección.' });
  }
  let module = path === '/api/promotions/active-list' ? 'pos' : match[1];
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
