import { all } from './db.js';
import { HttpError } from './lib.js';

// Módulos contratables por empresa. Independientes de plan, rol y modo Simple/Avanzado.
export const CONTRACTABLE_MODULES = [
  { key: 'projects', label: 'Proyectos y presupuestos' },
  { key: 'apu', label: 'Análisis de precios unitarios (APU)' },
  { key: 'hospitality_restaurant', label: 'POS restaurante' },
  { key: 'hospitality_bar', label: 'POS bar' },
];
const LABELS = new Map(CONTRACTABLE_MODULES.map((m) => [m.key, m.label]));
export const isModuleKey = (key) => LABELS.has(key);

export function companyModules(cid) {
  const enabled = new Set(all('SELECT module_key FROM company_modules WHERE company_id=? AND enabled=1', cid).map((r) => r.module_key));
  return Object.fromEntries(CONTRACTABLE_MODULES.map((m) => [m.key, enabled.has(m.key)]));
}

/** Deja pasar si la empresa tiene activa al menos una de las claves. */
export function requireModule(...keys) {
  if (!keys.length || keys.some((k) => !isModuleKey(k))) throw new Error(`requireModule: módulo desconocido (${keys.join(', ')})`);
  const label = keys.map((k) => LABELS.get(k)).join(' o ');
  return (req, _res, next) => {
    const active = companyModules(req.cid);
    if (keys.some((k) => active[k])) return next();
    next(new HttpError(403, `Módulo no contratado: ${label}. Contacta a soporte para activarlo.`));
  };
}
