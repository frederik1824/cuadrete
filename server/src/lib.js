import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { get, all, run, insert } from './db.js';
import { recordActivity, touchActivity } from './analytics/events.js';

export class HttpError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    if (code) this.code = code;
    if (details) this.details = details;
  }
}

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const today = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};
export const addDays = (date, days) => {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
};

const scrypt = promisify(crypto.scrypt);

export async function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = (await scrypt(password, salt, 64)).toString('hex');
  return `${salt}:${hash}`;
}

export async function verifyPassword(password, stored) {
  try {
    if (typeof stored !== 'string') return false;
    const [salt, hash, extra] = stored.split(':');
    if (!salt || !hash || extra || !/^[\da-f]{128}$/i.test(hash)) return false;
    const test = await scrypt(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return test.length === expected.length && crypto.timingSafeEqual(test, expected);
  } catch { return false; }
}

export const newToken = () => crypto.randomBytes(32).toString('hex');
export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

/** Escoge una numeración: la indicada o la predeterminada del tipo. */
export function resolveTemplate(cid, docType, templateId) {
  const t = templateId
    ? get('SELECT * FROM number_templates WHERE id=? AND company_id=?', templateId, cid)
    : get(
        'SELECT * FROM number_templates WHERE company_id=? AND doc_type=? AND active=1 ORDER BY is_default DESC, id LIMIT 1',
        cid,
        docType
      );
  if (!t) throw new HttpError(400, `No hay una numeración configurada para este documento (${docType}).`);
  return t;
}

/** Consume el siguiente número de una numeración y lo devuelve formateado. */
export function takeNumber(cid, template, date) {
  const t = get('SELECT * FROM number_templates WHERE id=? AND company_id=?', template.id, cid);
  if (!t.active) throw new HttpError(400, `La numeración "${t.name}" está inactiva.`);
  if (t.end_number && t.next_number > t.end_number)
    throw new HttpError(400, `La numeración "${t.name}" llegó a su número final. Solicita nuevos NCF a la DGII.`);
  if (t.valid_until && date && date > t.valid_until)
    throw new HttpError(400, `La numeración "${t.name}" venció el ${t.valid_until}.`);
  run('UPDATE number_templates SET next_number = next_number + 1 WHERE id=?', t.id);
  return t.prefix + String(t.next_number).padStart(t.digits, '0');
}

/** Calcula los totales de líneas de documento. */
/** Impuestos de una línea (compatibilidad con líneas antiguas de un solo impuesto). */
export function lineTaxes(l) {
  if (l.taxes) { try { return JSON.parse(l.taxes); } catch { /* formato inválido */ } }
  return l.tax_id && l.tax_amount ? [{ tax_id: l.tax_id, type: 'ITBIS', rate: l.tax_rate, amount: l.tax_amount, creditable: 1 }] : [];
}

const TYPE_KEY = { ITBIS: 'itbis', ISC: 'isc', 'Propina legal': 'tip' };

/**
 * Calcula líneas con uno o varios impuestos (l.tax_ids o l.tax_id).
 * Todos los impuestos se calculan sobre la base neta de descuento.
 */
export function computeLines(cid, lines) {
  if (!Array.isArray(lines) || !lines.length) throw new HttpError(400, 'Agrega al menos un ítem al documento.');
  let subtotal = 0, discount = 0, tax = 0;
  const byType = { itbis: 0, isc: 0, tip: 0, other_tax: 0, itbis_to_cost: 0 };
  const out = lines.map((l) => {
    const quantity = Number(l.quantity) || 0;
    const price = Number(l.price) || 0;
    const discount_pct = Math.min(100, Math.max(0, Number(l.discount_pct) || 0));
    if (quantity <= 0) throw new HttpError(400, 'La cantidad de cada ítem debe ser mayor que cero.');
    // El servidor no confía en lo que envía la pantalla: nada de precios negativos, infinitos ni cantidades absurdas.
    if (!Number.isFinite(quantity) || quantity > 1e6) throw new HttpError(400, 'La cantidad de un ítem es demasiado grande.');
    if (!Number.isFinite(price) || price < 0 || price > 1e9) throw new HttpError(400, 'El precio de un ítem debe estar entre 0 y 1,000,000,000.');
    if (l.item_id) {
      const it = get('SELECT has_variants, name FROM items WHERE id=? AND company_id=?', l.item_id, cid);
      if (!it) throw new HttpError(400, 'Ítem inválido.');
      if (it.has_variants) throw new HttpError(400, `Selecciona una variante de "${it.name}".`);
    }
    if (l.category_id && !get('SELECT 1 FROM expense_categories WHERE id=? AND company_id=?', l.category_id, cid))
      throw new HttpError(400, 'Categoría de gasto inválida.');
    const ids = [...new Set((Array.isArray(l.tax_ids) && l.tax_ids.length ? l.tax_ids : l.tax_id ? [l.tax_id] : []).map(Number))];
    const gross = round2(quantity * price);
    const disc = round2((gross * discount_pct) / 100);
    const sub = round2(gross - disc);
    const taxes = ids.map((id) => {
      const t = get('SELECT * FROM taxes WHERE id=? AND company_id=?', id, cid);
      if (!t) throw new HttpError(400, 'Impuesto inválido.');
      return { tax_id: t.id, name: t.name, type: t.type, rate: t.percentage, creditable: t.creditable, amount: round2((sub * t.percentage) / 100) };
    });
    if (taxes.filter((t) => t.type === 'ITBIS' || t.type === 'Exento' || t.type === 'No facturable').length > 1)
      throw new HttpError(400, 'Una línea solo puede tener un ITBIS (o Exento / No facturable).');
    const tax_amount = round2(taxes.reduce((s, t) => s + t.amount, 0));
    for (const t of taxes) {
      byType[TYPE_KEY[t.type] || 'other_tax'] += t.amount;
      if (t.type === 'ITBIS' && !t.creditable) byType.itbis_to_cost += t.amount;
    }
    subtotal += gross;
    discount += disc;
    tax += tax_amount;
    const itbis = taxes.find((t) => t.type === 'ITBIS');
    return {
      item_id: l.item_id || null,
      category_id: l.category_id || null,
      description: l.description || '',
      quantity,
      price,
      discount_pct,
      tax_id: taxes[0]?.tax_id || null,
      tax_rate: itbis ? itbis.rate : 0,
      subtotal: sub,
      tax_amount,
      total: round2(sub + tax_amount),
      taxes: taxes.length ? JSON.stringify(taxes) : null,
    };
  });
  subtotal = round2(subtotal);
  discount = round2(discount);
  tax = round2(tax);
  for (const k of Object.keys(byType)) byType[k] = round2(byType[k]);
  return { lines: out, subtotal, discount, tax, total: round2(subtotal - discount + tax), byType };
}

/** Recalcula la existencia de un ítem a partir de sus movimientos. */
export const SQL_ITEM_STOCK_TOTAL = 'SELECT COALESCE(SUM(quantity),0) q FROM inventory_movements WHERE company_id=? AND item_id=?';
export const SQL_ITEM_STOCK_BY_WAREHOUSE = 'SELECT COALESCE(SUM(quantity),0) q FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=?';
export function recalcItemQty(itemId) {
  const item = get('SELECT company_id FROM items WHERE id=?', itemId);
  if (!item) return;
  const r = get(SQL_ITEM_STOCK_TOTAL, item.company_id, itemId);
  run('UPDATE items SET quantity=? WHERE id=?', round2(r.q), itemId);
}

/** Tipo de referencia de inventario según el documento. */
export const MOVE_REF = { invoice: 'sale', credit_note: 'credit_note', remission: 'remission', bill: 'purchase', minor_expense: 'purchase', debit_note: 'debit_note' };

const MOVE_LABEL = { sale: 'Venta', remission: 'Conduce', credit_note: 'Devolución', purchase: 'Compra', debit_note: 'Devolución a proveedor', adjustment: 'Ajuste', transfer: 'Transferencia' };

/**
 * Registra un movimiento de inventario.
 * - Combos (kits): se descompone en sus componentes.
 * - Productos sin "venta en negativo": valida existencia en el almacén.
 * - Entradas de compra/ajuste recalculan el costo promedio ponderado.
 */
export function addMovement(cid, { item_id, date, quantity, unit_cost = 0, ref_type, ref_id, note, warehouse_id }, depth = 0) {
  if (!Number.isFinite(Number(quantity)) || Number(quantity) === 0) return;
  const item = get('SELECT * FROM items WHERE id=? AND company_id=?', item_id, cid);
  if (!item) return;
  const wh = warehouse_id || get('SELECT id FROM warehouses WHERE company_id=? AND is_default=1', cid)?.id;
  if (item.type === 'kit') {
    if (depth > 3) throw new HttpError(400, 'Los combos no pueden anidarse más de 3 niveles.');
    for (const c of all('SELECT * FROM kit_components WHERE kit_id=?', item.id))
      addMovement(cid, { item_id: c.item_id, date, quantity: quantity * c.quantity, ref_type, ref_id, note: `${note || ''} (combo ${item.name})`, warehouse_id: wh }, depth + 1);
    return;
  }
  if (item.type !== 'product' || !item.track_inventory) return;
  if (quantity < 0 && !item.allow_negative) {
    const stock = get(SQL_ITEM_STOCK_BY_WAREHOUSE, cid, item.id, wh).q;
    if (stock + quantity < -0.0001) {
      const w = get('SELECT name FROM warehouses WHERE id=?', wh);
      throw new HttpError(400, `No hay suficiente "${item.name}" en el almacén ${w?.name || ''}: disponible ${round2(stock)}, requerido ${round2(-quantity)}.`);
    }
  }
  // Costo promedio ponderado para entradas
  if (quantity > 0 && (ref_type === 'purchase' || ref_type === 'adjustment') && unit_cost > 0) {
    const q0 = Math.max(0, item.quantity);
    const newCost = q0 + quantity > 0 ? (q0 * item.cost + quantity * unit_cost) / (q0 + quantity) : unit_cost;
    run('UPDATE items SET cost=? WHERE id=?', round2(newCost), item_id);
  }
  insert('inventory_movements', {
    company_id: cid, item_id, date, quantity, warehouse_id: wh,
    unit_cost: quantity < 0 || ref_type === 'transfer' ? item.cost : unit_cost || item.cost,
    ref_type, ref_id, note: note || MOVE_LABEL[ref_type] || null,
  });
  recalcItemQty(item_id);
  const ownInventoryOperation = ['adjustment', 'transfer'].includes(ref_type);
  touchActivity(cid, 'inventory', { significant: ownInventoryOperation, countOp: ownInventoryOperation });
  if (ownInventoryOperation) recordActivity(cid, 'first_inventory', { module: 'inventory', dedupeKey: 'milestone:first_inventory' });
}

export function removeMovements(cid, refType, refId) {
  const items = all('SELECT DISTINCT item_id FROM inventory_movements WHERE company_id=? AND ref_type=? AND ref_id=?', cid, refType, refId);
  run('DELETE FROM inventory_movements WHERE company_id=? AND ref_type=? AND ref_id=?', cid, refType, refId);
  for (const { item_id } of items) recalcItemQty(item_id);
}

/** Recalcula lo pagado/acreditado y el estado de una factura de venta. */
export function recalcSalesDoc(id) {
  const d = get('SELECT * FROM sales_docs WHERE id=?', id);
  if (!d) return;
  if (d.doc_type === 'credit_note' && d.related_id) return recalcSalesDoc(d.related_id);
  if (!['invoice', 'sales_debit_note'].includes(d.doc_type)) return;
  const p = get(
    `SELECT COALESCE(SUM(a.amount),0) s FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
     WHERE a.sales_doc_id=? AND p.status<>'void'`,
    id
  ).s;
  const advances = get(`SELECT COALESCE(SUM(a.amount),0) s FROM advance_applications a
    JOIN payments p ON p.id=a.payment_id WHERE a.sales_doc_id=? AND p.status<>'void'`, id).s;
  const c = get(
    `SELECT COALESCE(SUM(total),0) s FROM sales_docs WHERE related_id=? AND doc_type='credit_note' AND status<>'void'`,
    id
  ).s;
  // Reembolsos (pagos salientes) de esas notas de crédito: devuelven lo cobrado
  const r = get(
    `SELECT COALESCE(SUM(a.amount),0) s FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
     JOIN sales_docs n ON n.id=a.sales_doc_id
     WHERE n.related_id=? AND n.doc_type='credit_note' AND n.status<>'void' AND p.direction='out' AND p.status<>'void'`,
    id
  ).s;
  const paid = round2(p + advances + c - r + (d.itbis_withheld || 0) + (d.isr_withheld || 0));
  let status = d.status;
  if (status !== 'void' && status !== 'draft') status = paid >= d.total - 0.005 ? 'closed' : 'open';
  run('UPDATE sales_docs SET paid=?, status=? WHERE id=?', paid, status, id);
}

export function recalcPurchaseDoc(id) {
  const d = get('SELECT * FROM purchase_docs WHERE id=?', id);
  if (!d || !['bill', 'minor_expense'].includes(d.doc_type)) return;
  const p = get(
    `SELECT COALESCE(SUM(a.amount),0) s FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
     WHERE a.purchase_doc_id=? AND p.status<>'void'`,
    id
  ).s;
  const advances = get(`SELECT COALESCE(SUM(a.amount),0) s FROM advance_applications a
    JOIN payments p ON p.id=a.payment_id WHERE a.purchase_doc_id=? AND p.status<>'void'`, id).s;
  const c = get(
    `SELECT COALESCE(SUM(total),0) s FROM purchase_docs WHERE related_id=? AND doc_type='debit_note' AND status<>'void'`,
    id
  ).s;
  const paid = round2(p + advances + c + d.itbis_withheld + d.isr_withheld);
  let status = d.status;
  if (status !== 'void' && status !== 'draft') status = paid >= d.total - 0.005 ? 'closed' : 'open';
  run('UPDATE purchase_docs SET paid=?, status=? WHERE id=?', paid, status, id);
}

/** Envuelve handlers async de express para capturar errores. */
export const h = (fn) => (req, res, next) => {
  try {
    const r = fn(req, res, next);
    if (r && typeof r.catch === 'function') r.catch(next);
  } catch (e) {
    next(e);
  }
};

export function pick(obj, keys) {
  const o = {};
  for (const k of keys) if (obj[k] !== undefined) o[k] = obj[k] === '' ? null : obj[k];
  return o;
}

/**
 * Retenciones de un documento. body.retentions = [{ retention_id, amount? }].
 * ITBIS: % sobre el ITBIS del documento · ISR: % sobre el subtotal neto.
 * Si no se envían retenciones se respetan los montos manuales itbis_withheld / isr_withheld.
 */
export function resolveRetentions(cid, b, calc) {
  if (!Array.isArray(b.retentions)) {
    return { rows: null, itbis_withheld: round2(Number(b.itbis_withheld) || 0), isr_withheld: round2(Number(b.isr_withheld) || 0) };
  }
  const net = round2(calc.subtotal - calc.discount);
  const rows = b.retentions.filter((r) => r.retention_id).map((r) => {
    const ret = get('SELECT * FROM retentions WHERE id=? AND company_id=?', r.retention_id, cid);
    if (!ret) throw new HttpError(400, 'Retención inválida.');
    const base = ret.type === 'ITBIS' ? calc.byType.itbis : net;
    const amount = r.amount !== undefined && r.amount !== null && r.amount !== '' ? round2(Number(r.amount)) : round2((base * ret.percentage) / 100);
    if (amount < 0 || amount > base + 0.005) throw new HttpError(400, `La retención "${ret.name}" no puede superar su base (${round2(base)}).`);
    return { retention_id: ret.id, name: ret.name, type: ret.type, percentage: ret.percentage, base, amount };
  });
  const sum = (t) => round2(rows.filter((r) => r.type === t).reduce((s, r) => s + r.amount, 0));
  return { rows, itbis_withheld: sum('ITBIS'), isr_withheld: sum('ISR') };
}

export function saveRetentions(kind, docId, rows) {
  if (!rows) return;
  run('DELETE FROM doc_retentions WHERE doc_kind=? AND doc_id=?', kind, docId);
  for (const r of rows) insert('doc_retentions', { doc_kind: kind, doc_id: docId, ...r });
}
