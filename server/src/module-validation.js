import { get, tx } from './db.js';
import { HttpError, round2 } from './lib.js';

// Límites compartidos por los módulos añadidos; se validan antes de redondear.
// decimals: precisión con la que se normaliza (2 para dinero y cantidades; 4 para rendimientos y costos por unidad base del APU).
export function boundedNumber(value, label, { min = 0, max = 1e9, integer = false, decimals = 2 } = {}) {
  const n = Number(value);
  if (value === null || value === '' || typeof value === 'boolean' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n)))
    throw new HttpError(400, `${label}: valor inválido (de ${min} a ${max}).`);
  const f = 10 ** decimals, rounded = Math.round((n + Number.EPSILON) * f) / f;
  if (rounded < min) throw new HttpError(400, `${label}: cantidad demasiado pequeña.`);
  return rounded;
}
const PARENTS = new Set(['users', 'contacts', 'items', 'warehouses', 'sales_docs', 'payments', 'item_categories']);
export function tenantParent(table, id, cid) {
  if (!PARENTS.has(table)) throw new Error('Tabla de referencia no permitida.');
  if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) throw new HttpError(404, 'Registro no encontrado.');
  const row = get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, Number(id), cid);
  if (!row) throw new HttpError(404, 'Registro no encontrado.');
  return row;
}
export function isoDate(value, label = 'Fecha') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    throw new HttpError(400, `${label} inválida.`);
  return value;
}

// La respuesta se emite después de COMMIT, nunca antes de confirmar la operación.
export function atomic(handler) {
  return (req, res) => {
    let status = 200, body;
    const response = { status(code) { status = code; return response; }, json(value) { body = value; return response; } };
    tx(() => handler(req, response));
    return res.status(status).json(body);
  };
}
