export const EVENT_TYPES = Object.freeze({
  REGISTERED: 'registered', CONFIGURED: 'configured', FIRST_SALE: 'first_sale',
  USER_REGISTERED: 'user_registered', FIRST_LOGIN: 'first_login', FIRST_ITEM: 'first_item', FIRST_CONTACT: 'first_contact',
  FIRST_PAYMENT: 'first_payment', FIRST_PURCHASE: 'first_purchase', FIRST_INVENTORY: 'first_inventory',
  FIRST_POS_SALE: 'first_pos_sale', PLAN_CHANGED: 'plan_changed', MODE_CHANGED: 'mode_changed',
  REACTIVATED: 'reactivated', FIRST_REPORT: 'first_report',
});
export const MODULES = Object.freeze({ SALES: 'sales', PAYMENTS: 'payments', PURCHASES: 'purchases', INVENTORY: 'inventory', POS: 'pos', REPORTS: 'reports', SETTINGS: 'settings' });
export const MODULE_BITS = Object.freeze({ sales:1, payments:2, purchases:4, inventory:8, pos:16, reports:32, settings:64 });
export const MODULE_LABELS = Object.freeze({
  sales: 'Ventas',
  payments: 'Cobros',
  purchases: 'Compras',
  inventory: 'Inventario',
  pos: 'Punto de venta',
  reports: 'Reportes',
  settings: 'Configuración',
});
export const SIGNIFICANT_MODULES = Object.freeze(['sales','payments','purchases','inventory','pos']);
const BUSINESS_DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit' });
export function businessDay(dateOrIso = new Date()) {
  const date = dateOrIso instanceof Date ? dateOrIso : new Date(dateOrIso);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = BUSINESS_DAY_FORMATTER.formatToParts(date);
  const part = (type) => parts.find((x) => x.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export const SIGNIFICANT_EVENTS = Object.freeze([EVENT_TYPES.FIRST_SALE, EVENT_TYPES.FIRST_PAYMENT, EVENT_TYPES.FIRST_PURCHASE, EVENT_TYPES.FIRST_INVENTORY, EVENT_TYPES.FIRST_POS_SALE]);
