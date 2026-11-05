import { boundedAuditPayload, derivedSnapshot } from '../audit-snapshot.js';
import { Router } from 'express';
import { costCenterHasProject } from './projects.js';
import { all, get, insert, update, run, tx, TAX_TYPES } from '../db.js';
import { auditLog } from '../audit-log.js';
import { h, HttpError, pick, hashPassword, addMovement, today, round2, newToken, hashToken } from '../lib.js';
import { requireAdmin } from './auth.js';
import { sendPlatformMail } from '../mailer.js';
import { resolvePermissions } from '../permissions.js';
import { post, bankLedgerAccount, categoryLedgerAccount } from '../ledger.js';
import { assertValidIdentification, normalizeIdentification } from '../dgii.js';
import { listHardCap, parsePaging, setPageHeaders, setTruncatedHeaders } from '../pagination.js';
import { assertUserSeatAvailable } from '../subscription.js';
import { imageUsage, normalizeProductImage } from '../images.js';
import { recordActivity, recordConfiguredIfReady } from '../analytics/events.js';
import { isValidSkin } from '../lib/ui-skins.js';
import { replacePriceTiers } from '../price-tiers.js';
import { creditCheck } from '../credit.js';

export const catalog = Router();

/**
 * CRUD genérico por empresa.
 * `list` permite personalizar la consulta del listado; `inUse` impide borrar registros referenciados.
 */
function crud(path, table, fields, { list, required = ['name'], inUse, adminOnly = false, beforeSave, afterSave, afterDelete, refs = {} } = {}) {
  const guard = adminOnly ? [requireAdmin] : [];
  // `refs` = { campo: tabla }: los ids recibidos deben pertenecer a la empresa (nunca a otra).
  const assertRefs = (req, data) => {
    for (const [field, refTable] of Object.entries(refs)) {
      const value = data[field];
      if (value == null || value === '') continue;
      if (!get(`SELECT 1 FROM ${refTable} WHERE id=? AND company_id=?`, value, req.cid)) throw new HttpError(400, 'Referencia inválida.');
    }
  };
  catalog.get(`/${path}`, h((req, res) => {
    if (['contacts', 'items'].includes(table)) return res.json(list(req));
    const cap = listHardCap();
    const values = list ? list(req) : all(`SELECT * FROM ${table} WHERE company_id=? ORDER BY id DESC LIMIT ?`, req.cid, cap);
    const total = get(`SELECT COUNT(*) count FROM ${table} WHERE company_id=?`, req.cid).count;
    if (total > cap) {
      setTruncatedHeaders(res, total, { route: `/${path}`, companyId: req.cid, limit: cap });
      return res.json(values.slice(0, cap));
    }
    res.json(values);
  }));
  catalog.get(`/${path}/:id`, h((req, res) => {
    const row = get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, req.params.id, req.cid);
    if (!row) throw new HttpError(404, 'Registro no encontrado.');
    res.json(row);
  }));
  catalog.post(`/${path}`, ...guard, h((req, res) => {
    const data = pick(req.body || {}, fields);
    for (const r of required) if (data[r] == null || data[r] === '') throw new HttpError(400, `El campo "${r}" es obligatorio.`);
    assertRefs(req, data);
    const id = tx(() => {
      beforeSave?.(req, data);
      const newId = insert(table, { ...data, company_id: req.cid });
      afterSave?.(req, newId);
      if (['items', 'number_templates', 'taxes'].includes(table)) auditLog(req.cid, { userId: req.user.id, ip: req.ip,
        action: 'created', entity: table === 'items' ? 'item' : table === 'number_templates' ? 'number_template' : 'tax', entityId: newId,
        after: get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, newId, req.cid) });
      if (table === 'items') {
        recordActivity(req.cid, 'first_item', { module: 'settings', userId: req.user.id, dedupeKey: 'milestone:first_item' });
        recordConfiguredIfReady(req.cid, req.user.id);
      } else if (table === 'contacts') {
        const contact = get('SELECT is_client,name,system_key FROM contacts WHERE id=? AND company_id=?', newId, req.cid);
        if (contact?.is_client && !contact.system_key && contact.name !== 'Consumidor final') {
          recordActivity(req.cid, 'first_contact', { module: 'settings', userId: req.user.id, dedupeKey: 'milestone:first_contact' });
          recordConfiguredIfReady(req.cid, req.user.id);
        }
      }
      return newId;
    });
    res.status(201).json(get(`SELECT * FROM ${table} WHERE id=?`, id));
  }));
  // Los ganchos beforeSave/afterSave/afterDelete/inUse consultan por id sin empresa: primero se exige que el registro sea de req.cid.
  const assertOwned = (req) => {
    if (!get(`SELECT 1 FROM ${table} WHERE id=? AND company_id=?`, req.params.id, req.cid)) throw new HttpError(404, 'Registro no encontrado.');
  };
  catalog.put(`/${path}/:id`, ...guard, h((req, res) => {
    assertOwned(req);
    const data = pick(req.body || {}, fields);
    assertRefs(req, data);
    tx(() => {
      const before = ['items', 'number_templates', 'taxes'].includes(table) ? get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, req.params.id, req.cid) : null;
      beforeSave?.(req, data, req.params.id);
      update(table, req.params.id, data, req.cid);
      afterSave?.(req, Number(req.params.id));
      if (before) auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'updated',
        entity: table === 'items' ? 'item' : table === 'number_templates' ? 'number_template' : 'tax', entityId: Number(req.params.id),
        before, after: get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, req.params.id, req.cid) });
    });
    res.json(get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, req.params.id, req.cid));
  }));
  catalog.delete(`/${path}/:id`, ...guard, h((req, res) => {
    assertOwned(req);
    const msg = inUse?.(req.params.id);
    if (msg) throw new HttpError(409, msg);
    tx(() => {
      const before = ['items', 'number_templates', 'taxes'].includes(table) ? get(`SELECT * FROM ${table} WHERE id=? AND company_id=?`, req.params.id, req.cid) : null;
      afterDelete?.(req, Number(req.params.id));
      run(`DELETE FROM ${table} WHERE id=? AND company_id=?`, req.params.id, req.cid);
      if (before) auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'deleted',
        entity: table === 'items' ? 'item' : table === 'number_templates' ? 'number_template' : 'tax', entityId: Number(req.params.id), before });
    });
    res.json({ ok: true });
  }));
}

const used = (sql, msg) => (id) => (get(sql, id) ? msg : null);

// Resumen del directorio con los mismos filtros del listado.
catalog.get('/contacts/summary', h((req, res) => {
  const { type, q } = req.query;
  let where = 'c.company_id=?';
  const params = [req.cid];
  if (type === 'client') where += ' AND c.is_client=1';
  if (type === 'provider') where += ' AND c.is_provider=1';
  if (q) {
    where += ' AND (c.name LIKE ? OR c.identification LIKE ? OR c.email LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const summary = get(`SELECT COUNT(*) count,
    COALESCE(SUM(c.is_client),0) clients,
    COALESCE(SUM(c.is_provider),0) providers,
    COALESCE(SUM((SELECT COALESCE(SUM(total-paid),0) FROM sales_docs
      WHERE contact_id=c.id AND doc_type IN ('invoice','sales_debit_note') AND status='open')),0) receivable,
    COALESCE(SUM((SELECT COALESCE(SUM(total-paid),0) FROM purchase_docs
      WHERE contact_id=c.id AND doc_type='bill' AND status='open')),0) payable
    FROM contacts c WHERE ${where}`, ...params);
  res.json(summary);
}));

const ITEM_IMPORT_HEADERS = 'nombre,sku,codigo_barra,precio,costo,tasa_itbis,tipo,categoria,cantidad_inicial';
const normalizeHeader = (s) => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s/-]+/g, '_');

function csvRow(line, delimiter) {
  const cells = []; let value = ''; let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"' && quoted) { value += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === delimiter && !quoted) { cells.push(value.trim()); value = ''; }
    else value += ch;
  }
  cells.push(value.trim());
  return cells;
}

function parseItemsCsv(csv) {
  const text = csv.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delimiter = [',', ';', '\t'].sort((a, b) => csvRow(firstLine, b).length - csvRow(firstLine, a).length)[0];
  const records = []; let record = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && text[i + 1] === '"' && quoted) { record += '""'; i++; }
    else if (ch === '"') { quoted = !quoted; record += ch; }
    else if (ch === '\n' && !quoted) { if (record.trim()) records.push(record.replace(/\r$/, '')); record = ''; }
    else record += ch;
  }
  if (record.trim()) records.push(record.replace(/\r$/, ''));
  if (records.length < 2) throw new HttpError(400, 'El CSV debe incluir encabezados y al menos una fila.');
  const headers = csvRow(records[0], delimiter).map(normalizeHeader);
  const aliases = { nombre: 'name', name: 'name', sku: 'sku', codigo_barra: 'barcode', barcode: 'barcode', precio: 'price', price: 'price', costo: 'cost', cost: 'cost', tasa_itbis: 'tax_rate', tax_rate: 'tax_rate', tipo: 'type', type: 'type', categoria: 'category', category: 'category', cantidad_inicial: 'initial_quantity', initial_quantity: 'initial_quantity' };
  const columns = headers.map((h) => aliases[h] || h);
  if (!columns.includes('name') || !columns.includes('price')) throw new HttpError(400, 'El CSV debe incluir las columnas nombre y precio.');
  return records.slice(1).map((line, i) => {
    const cells = csvRow(line, delimiter); const row = {};
    columns.forEach((key, j) => { if (key) row[key] = cells[j] ?? ''; });
    row._row = i + 2;
    return row;
  });
}

function numeric(value, label, { optional = false, min = 0, max = Infinity } = {}) {
  if ((value == null || String(value).trim() === '') && optional) return null;
  let s = String(value ?? '').trim().replace(/[^\d,.-]/g, '');
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (s.includes(',')) s = /,\d{3}$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${label} debe ser un número entre ${min} y ${Number.isFinite(max) ? max : '∞'}.`);
  return n;
}

// SKU (referencia) y código de barras no pueden repetirse dentro de una empresa. La comparación ignora mayúsculas y
// espacios sobrantes; los vacíos no cuentan. Incluye productos inactivos y variantes (siguen ocupando el código).
const cleanCode = (value) => String(value ?? '').trim() || null;
const CODE_FIELDS = [['reference', 'SKU'], ['barcode', 'código de barras']];

function findItemByCode(cid, column, value, exceptId = null) {
  return get(`SELECT id, name FROM items WHERE company_id=? AND lower(trim(${column}))=lower(?) AND id<>?`,
    cid, value, exceptId ?? 0);
}

export function assertUniqueItemCodes(cid, data, exceptId = null) {
  for (const [column, label] of CODE_FIELDS) {
    if (!(column in data)) continue;
    data[column] = cleanCode(data[column]);
    if (!data[column]) continue;
    const clash = findItemByCode(cid, column, data[column], exceptId);
    if (clash) throw new HttpError(409, `El ${label} "${data[column]}" ya está en uso por el producto "${clash.name}".`);
  }
}

function nextFreeReference(cid, base, start) {
  let n = start;
  while (findItemByCode(cid, 'reference', `${base}-${n}`)) n += 1;
  return n;
}

function importItemRows(cid, rows) {
  const result = { total: rows.length, imported: 0, updated: 0, failed: 0, errors: [] };
  let stockRef = Math.max(Date.now() * 1000, Number(get("SELECT COALESCE(MAX(ref_id),0) n FROM inventory_movements WHERE ref_type='adjustment'")?.n || 0) + 1);
  rows.forEach((raw, index) => {
    const row = { ...raw };
    const name = String(row.name || '').trim();
    const errorRow = Number(row._row) || index + 1;
    try {
      if (!name) throw new HttpError(400, 'El nombre es obligatorio.');
      const price = numeric(row.price, 'El precio');
      const cost = numeric(row.cost, 'El costo', { optional: true }) ?? 0;
      const taxRate = numeric(row.tax_rate, 'La tasa ITBIS', { optional: true, max: 100 });
      const initialQty = numeric(row.initial_quantity, 'La cantidad inicial', { optional: true }) ?? 0;
      const type = String(row.type || 'product').trim().toLowerCase() || 'product';
      if (!['product', 'service'].includes(type)) throw new HttpError(400, 'El tipo debe ser product o service.');
      const sku = String(row.sku || '').trim() || null;
      const barcode = String(row.barcode || '').trim() || null;
      const categoryName = String(row.category || '').trim();
      const category = categoryName ? get('SELECT id FROM item_categories WHERE company_id=? AND name=? COLLATE NOCASE', cid, categoryName) : null;
      const existing = sku ? get('SELECT * FROM items WHERE company_id=? AND lower(trim(reference))=lower(?)', cid, sku) : null;
      if (barcode) {
        const clash = findItemByCode(cid, 'barcode', barcode, existing?.id ?? null);
        if (clash) throw new HttpError(409, `El código de barras "${barcode}" ya está en uso por el producto "${clash.name}".`);
      }
      tx(() => {
        const categoryId = category?.id || (categoryName ? insert('item_categories', { company_id: cid, name: categoryName }) : null);
        const tax = taxRate === null ? null : get('SELECT id FROM taxes WHERE company_id=? AND ABS(percentage-?)<0.0001 ORDER BY type=\'ITBIS\' DESC, id LIMIT 1', cid, taxRate);
        const itemId = existing ? existing.id : insert('items', {
          company_id: cid, type, name, reference: sku, barcode, category_id: categoryId,
          price, cost, tax_id: tax?.id || null, tax_ids: tax ? JSON.stringify([tax.id]) : null,
          track_inventory: type === 'product' ? 1 : 0,
        });
        if (existing) update('items', itemId, {
          price, cost, barcode, category_id: categoryId, tax_id: tax?.id || null,
          tax_ids: tax ? JSON.stringify([tax.id]) : null,
        }, cid);
        if (initialQty > 0 && (existing?.type || type) === 'product') {
          const warehouseId = get('SELECT id FROM warehouses WHERE company_id=? AND is_default=1', cid)?.id;
          if (!warehouseId) throw new HttpError(400, 'La empresa no tiene un almacén predeterminado.');
          const ref = stockRef++;
          addMovement(cid, { item_id: itemId, date: today(), quantity: initialQty, unit_cost: cost, ref_type: 'adjustment', ref_id: ref, note: 'Cantidad inicial', warehouse_id: warehouseId });
          post(cid, 'adjustment', ref);
        }
      });
      if (existing) result.updated++; else result.imported++;
    } catch (e) {
      result.failed++;
      result.errors.push({ row: errorRow, name, error: e instanceof HttpError ? e.message : 'No se pudo importar esta fila.' });
    }
  });
  return result;
}

catalog.get('/catalog/items/template', h((_req, res) => {
  res.json({ filename: 'plantilla-productos.csv', csv: `${ITEM_IMPORT_HEADERS}\n` });
}));

catalog.post('/catalog/items/import', h((req, res) => {
  const body = req.body || {};
  let rows;
  if (typeof body === 'string') rows = parseItemsCsv(body);
  else if (typeof body.csv === 'string') rows = parseItemsCsv(body.csv);
  else if (Array.isArray(body.items)) rows = body.items.map((item, i) => ({
    ...item,
    name: item.name ?? item.nombre, barcode: item.barcode ?? item.codigo_barra,
    price: item.price ?? item.precio, cost: item.cost ?? item.costo,
    tax_rate: item.tax_rate ?? item.tasa_itbis, type: item.type ?? item.tipo,
    category: item.category ?? item.categoria,
    initial_quantity: item.initial_quantity ?? item.cantidad_inicial,
    _row: i + 1,
  }));
  else throw new HttpError(400, 'Envía un archivo CSV, el texto CSV o una lista items.');
  if (!rows.length) throw new HttpError(400, 'El archivo no contiene filas para importar.');
  res.json(importItemRows(req.cid, rows));
}));

crud('contacts', 'contacts',
  ['is_client', 'is_provider', 'name', 'id_type', 'identification', 'email', 'phone', 'phone2', 'mobile', 'address', 'city',
    'payment_term_days', 'credit_limit', 'grace_days', 'block_on_overdue', 'default_template_id', 'notes', 'active', 'price_list_id'],
  {
    refs: { price_list_id: 'price_lists', default_template_id: 'number_templates' },
    beforeSave: (req, data, id) => {
      const previous = id ? get('SELECT identification,id_type FROM contacts WHERE id=? AND company_id=?', id, req.cid) : null;
      const identification = data.identification === undefined ? previous?.identification : data.identification;
      const idType = data.id_type || previous?.id_type || 'RNC';
      const changed = !previous || (data.identification !== undefined && normalizeIdentification(data.identification) !== normalizeIdentification(previous.identification))
        || (data.id_type !== undefined && data.id_type !== previous.id_type);
      if (changed && String(identification || '').trim()) assertValidIdentification(identification, idType);
    },
    list: (req) => {
      const { type, q } = req.query;
      const fromSql = 'contacts c';
      let whereSql = 'c.company_id=?';
      const p = [req.cid];
      if (type === 'client') whereSql += ' AND c.is_client=1';
      if (type === 'provider') whereSql += ' AND c.is_provider=1';
      if (q) { whereSql += ' AND (c.name LIKE ? OR c.identification LIKE ? OR c.email LIKE ?)'; p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      const select = `SELECT c.*,
        (SELECT COALESCE(SUM(total-paid),0) FROM sales_docs WHERE contact_id=c.id AND doc_type IN ('invoice','sales_debit_note') AND status='open') receivable,
        (SELECT COALESCE(SUM(total-paid),0) FROM purchase_docs WHERE contact_id=c.id AND doc_type='bill' AND status='open') payable`;
      const page = parsePaging(req.query, { sortWhitelist: { name: 'c.name', identification: 'c.identification', receivable: 'receivable', payable: 'payable', id: 'c.id' }, defaultOrder: 'c.name', unpagedLimit: 10000 });
      const count = get(`SELECT COUNT(*) count FROM ${fromSql} WHERE ${whereSql}`, ...p).count;
      if (page.paged) setPageHeaders(req.res, count);
      else if (count > page.limit) setTruncatedHeaders(req.res, count, { route: '/contacts', companyId: req.cid, limit: page.limit });
      const pagingParams = page.paged ? [page.limit, page.offset] : [];
      return all(`${select} FROM ${fromSql} WHERE ${whereSql} ORDER BY ${page.orderBy}`, ...p, ...pagingParams);
    },
    inUse: (id) =>
      get('SELECT 1 FROM sales_docs WHERE contact_id=? UNION SELECT 1 FROM purchase_docs WHERE contact_id=? UNION SELECT 1 FROM payments WHERE contact_id=?', id, id, id)
        ? 'El cliente o proveedor tiene documentos asociados. Puedes desactivarlo en lugar de eliminarlo.'
        : null,
  });

catalog.get('/contacts/:id/credit-status', h((req, res) => {
  const status = creditCheck(req.cid, req.params.id);
  if (!status) throw new HttpError(404, 'Contacto no encontrado.');
  res.json(status);
}));

// Resumen del catálogo con los mismos filtros del listado.
catalog.get('/items/summary', h((req, res) => {
  const { q, type } = req.query;
  let whereSql = 'i.company_id=?';
  const params = [req.cid];
  if (type) { whereSql += ' AND i.type=?'; params.push(type); }
  if (q) {
    whereSql += ' AND (i.name LIKE ? OR i.reference LIKE ? OR i.barcode LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const summary = get(`SELECT COUNT(*) count,
    COALESCE(SUM(CASE WHEN i.type='product' AND i.parent_id IS NULL THEN 1 ELSE 0 END),0) products,
    COALESCE(SUM(CASE WHEN i.type='service' THEN 1 ELSE 0 END),0) services,
    COALESCE(SUM(CASE WHEN i.type='kit' THEN 1 ELSE 0 END),0) kits,
    COALESCE(SUM(CASE WHEN i.type='product' AND i.track_inventory=1 THEN i.quantity*i.cost ELSE 0 END),0) inventory_value,
    COALESCE(SUM(CASE WHEN i.type='product' AND i.track_inventory=1 AND i.min_quantity IS NOT NULL AND i.quantity<=i.min_quantity THEN 1 ELSE 0 END),0) low_stock,
    COALESCE(SUM(CASE WHEN i.type='product' AND i.track_inventory=1 AND i.quantity<=0 THEN 1 ELSE 0 END),0) out_of_stock
    FROM items i WHERE ${whereSql}`, ...params);
  res.json(summary);
}));

// Exportación completa del catálogo con los mismos filtros del listado, sin paginación.
catalog.get('/items/export', h((req, res) => {
  const { q, type } = req.query;
  let where = 'i.company_id=?';
  const params = [req.cid];
  if (type) { where += ' AND i.type=?'; params.push(type); }
  if (q) { where += ' AND (i.name LIKE ? OR i.reference LIKE ? OR i.barcode LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const count = get(`SELECT COUNT(*) count FROM items i WHERE ${where}`, ...params).count;
  if (count > 20000) return res.status(413).json({ error: 'La exportación supera el límite de 20 000 productos. Aplica filtros e inténtalo de nuevo.' });
  const rows = all(`SELECT i.id, i.name, i.reference, i.type, c.name category_name, i.unit, i.price, i.cost,
      t.percentage tax_rate, i.quantity, i.active,
      EXISTS(SELECT 1 FROM item_images im WHERE im.item_id=i.id AND im.company_id=i.company_id) has_image,
      i.parent_id
    FROM items i LEFT JOIN item_categories c ON c.id=i.category_id LEFT JOIN taxes t ON t.id=i.tax_id
    WHERE ${where} ORDER BY i.id`, ...params);
  const headers = ['id', 'nombre', 'referencia', 'tipo', 'categoría', 'unidad', 'precio', 'costo', 'impuesto %', 'existencia', 'activo', 'tiene imagen', 'variante'];
  const safe = (value) => {
    if (value == null) return '';
    const text = String(value);
    return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  };
  const cell = (value) => `"${safe(value).replace(/"/g, '""')}"`;
  const csv = [headers, ...rows.map((r) => [r.id, r.name, r.reference, r.type, r.category_name, r.unit, r.price, r.cost, r.tax_rate, r.quantity,
    r.active ? 'Sí' : 'No', r.has_image ? 'Sí' : 'No', r.parent_id ? 'Sí' : 'No'])]
    .map((row) => row.map(cell).join(';')).join('\r\n');
  const date = new Date().toISOString().slice(0, 10);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="productos-${date}.csv"`);
  res.set('Cache-Control', 'no-store');
  res.send(`\uFEFF${csv}`);
}));

// Unidad de compra (p. ej. botella = 750 ml): ambos campos juntos o ninguno; el factor es positivo (NM8).
function validatePurchaseUnit(data) {
  if (data.purchase_unit === '') data.purchase_unit = null;
  if (data.purchase_factor === '' || data.purchase_factor === 0) data.purchase_factor = null;
  if (data.purchase_factor != null) {
    const f = Number(data.purchase_factor);
    if (!Number.isFinite(f) || f <= 0 || f > 1e6) throw new HttpError(400, 'El factor de la unidad de compra debe ser mayor que cero.');
    if (!String(data.purchase_unit || '').trim()) throw new HttpError(400, 'Indica el nombre de la unidad de compra (botella, caja…).');
  } else if (data.purchase_unit) throw new HttpError(400, 'Indica cuántas unidades base trae la unidad de compra.');
}
crud('items', 'items',
  ['type', 'name', 'reference', 'barcode', 'description', 'category_id', 'unit', 'price', 'price_includes_tax', 'cost',
    'tax_id', 'tax_ids', 'track_inventory', 'min_quantity', 'active', 'allow_negative', 'purchase_unit', 'purchase_factor'],
  {
    refs: { category_id: 'item_categories', tax_id: 'taxes' },
    list: (req) => {
      const { q, type } = req.query;
      const fromSql = 'items i LEFT JOIN taxes t ON t.id=i.tax_id LEFT JOIN item_categories c ON c.id=i.category_id LEFT JOIN items p ON p.id=i.parent_id';
      let whereSql = 'i.company_id=?';
      const p = [req.cid];
      if (type) { whereSql += ' AND i.type=?'; p.push(type); }
      if (q) { whereSql += ' AND (i.name LIKE ? OR i.reference LIKE ? OR i.barcode LIKE ?)'; p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      // Variantes justo debajo de su producto padre
      const select = 'SELECT i.*, t.percentage tax_rate, t.name tax_name, c.name category_name, p.name parent_name';
      const page = parsePaging(req.query, { sortWhitelist: { name: 'i.name', reference: 'i.reference', price: 'i.price', quantity: 'i.quantity', id: 'i.id' }, defaultOrder: 'COALESCE(p.name, i.name), i.parent_id IS NOT NULL, i.name', unpagedLimit: 10000 });
      const count = get(`SELECT COUNT(*) count FROM ${fromSql} WHERE ${whereSql}`, ...p).count;
      if (page.paged) setPageHeaders(req.res, count);
      else if (count > page.limit) setTruncatedHeaders(req.res, count, { route: '/items', companyId: req.cid, limit: page.limit });
      const pagingParams = page.paged ? [page.limit, page.offset] : [];
      const items = all(`${select} FROM ${fromSql} WHERE ${whereSql} ORDER BY ${page.orderBy}`, ...p, ...pagingParams);
      if (items.length) {
        const itemIds = items.map((i) => i.id);
        const tiers = all(`SELECT item_id, min_quantity, max_quantity, price FROM item_price_tiers WHERE company_id=? AND item_id IN (${itemIds.map(() => '?').join(',')}) ORDER BY min_quantity ASC`, req.cid, ...itemIds);
        const map = {};
        for (const t of tiers) {
          if (!map[t.item_id]) map[t.item_id] = [];
          map[t.item_id].push({ min_quantity: t.min_quantity, max_quantity: t.max_quantity, price: t.price });
        }
        for (const i of items) i.price_tiers = map[i.id] || [];
      }
      return items;
    },
    afterSave: (req, id) => {
      const itemId = Number(id?.id ?? id);
      if (Array.isArray(req.body?.price_tiers)) {
        replacePriceTiers(req.cid, itemId, req.body.price_tiers);
      }
    },
    beforeSave: (req, data, existing) => {
      // En PUT el tercer argumento es el id de la ruta; en POST no hay registro previo.
      assertUniqueItemCodes(req.cid, data, existing ? Number(existing?.id ?? existing) : null);
      validatePurchaseUnit(data);
      // Por defecto un producto nuevo no se vende sin existencias; vender en negativo se activa a propósito.
      if (!existing && data.allow_negative === undefined) data.allow_negative = 0;
      if (Array.isArray(data.tax_ids)) {
        data.tax_id = data.tax_ids[0] || null;
        data.tax_ids = data.tax_ids.length ? JSON.stringify(data.tax_ids.map(Number)) : null;
      }
    },
    inUse: used(
      'SELECT 1 FROM sales_doc_lines WHERE item_id=?1 UNION SELECT 1 FROM purchase_doc_lines WHERE item_id=?1',
      'El ítem tiene movimientos. Puedes desactivarlo en lugar de eliminarlo.'
    ),
  });

// Códigos repetidos que ya existían antes de exigir unicidad: el administrador puede corregirlos o desactivarlos.
catalog.get('/items-duplicates', h((req, res) => {
  const groups = [];
  for (const [column, label] of CODE_FIELDS) {
    const rows = all(`SELECT lower(trim(${column})) code, MIN(${column}) shown, COUNT(*) n FROM items
      WHERE company_id=? AND ${column} IS NOT NULL AND trim(${column})<>'' GROUP BY lower(trim(${column})) HAVING COUNT(*)>1
      ORDER BY n DESC, code LIMIT 200`, req.cid);
    for (const row of rows) {
      const items = all(`SELECT id, name, active FROM items WHERE company_id=? AND lower(trim(${column}))=? ORDER BY id`,
        req.cid, row.code);
      groups.push({ field: column, label, code: row.shown, items });
    }
  }
  res.json({ total: groups.length, groups });
}));

// Crear ítem con cantidad inicial
catalog.post('/items/:id/initial-stock', h((req, res) => {
  if (!get('SELECT 1 FROM items WHERE id=? AND company_id=?', req.params.id, req.cid)) throw new HttpError(404, 'Ítem no encontrado.');
  const { quantity, unit_cost } = req.body || {};
  if (Number(quantity) > 0) {
    tx(() => {
      const ref = Date.now();
      addMovement(req.cid, {
        item_id: Number(req.params.id), date: today(), quantity: Number(quantity),
        unit_cost: Number(unit_cost) || 0, ref_type: 'adjustment', ref_id: ref, note: 'Cantidad inicial',
      });
      post(req.cid, 'adjustment', ref);
    });
  }
  res.json(get('SELECT * FROM items WHERE id=? AND company_id=?', req.params.id, req.cid));
}));

crud('item-categories', 'item_categories', ['name', 'description'], {
  inUse: used('SELECT 1 FROM items WHERE category_id=?', 'La categoría tiene ítems asociados.'),
});

crud('taxes', 'taxes', ['name', 'percentage', 'type', 'description', 'active', 'creditable', 'sales_account_id', 'purchase_account_id'], {
  adminOnly: true,
  list: (req) => all(
    `SELECT t.*, sa.code || ' · ' || sa.name sales_account_name, pa.code || ' · ' || pa.name purchase_account_name FROM taxes t
     LEFT JOIN accounts sa ON sa.id=t.sales_account_id LEFT JOIN accounts pa ON pa.id=t.purchase_account_id
     WHERE t.company_id=? ORDER BY t.type='ITBIS' DESC, t.type, t.percentage DESC`, req.cid),
  beforeSave: (_req, data) => {
    if (data.type && !TAX_TYPES.includes(data.type)) throw new HttpError(400, 'Tipo de impuesto inválido.');
    if (['Exento', 'No facturable'].includes(data.type)) data.percentage = 0;
    if (data.percentage !== undefined && (Number(data.percentage) < 0 || Number(data.percentage) > 100)) throw new HttpError(400, 'El porcentaje debe estar entre 0 y 100.');
  },
  inUse: (id) => (get(`SELECT 1 FROM items WHERE tax_id=?1 OR (',' || replace(replace(COALESCE(tax_ids,''),'[',''),']','') || ',') LIKE '%,' || ?1 || ',%' UNION SELECT 1 FROM sales_doc_lines WHERE tax_id=?1 OR taxes LIKE '%"tax_id":' || ?1 || ',%' UNION SELECT 1 FROM purchase_doc_lines WHERE tax_id=?1 OR taxes LIKE '%"tax_id":' || ?1 || ',%'`, id)
    ? 'El impuesto ya se usó en ítems o documentos. Puedes desactivarlo.' : null),
});

crud('number-templates', 'number_templates',
  ['name', 'doc_type', 'prefix', 'digits', 'next_number', 'end_number', 'valid_until', 'is_fiscal', 'is_default', 'active'],
  {
    adminOnly: true,
    required: ['name', 'doc_type'],
    list: (req) => all('SELECT * FROM number_templates WHERE company_id=? ORDER BY doc_type, id', req.cid),
    beforeSave: (req, data) => {
      if (data.is_default && data.doc_type)
        run('UPDATE number_templates SET is_default=0 WHERE company_id=? AND doc_type=?', req.cid, data.doc_type);
    },
    inUse: used(
      'SELECT 1 FROM sales_docs WHERE template_id=?1 UNION SELECT 1 FROM purchase_docs WHERE template_id=?1',
      'La numeración ya fue usada. Puedes desactivarla.'
    ),
  });

crud('expense-categories', 'expense_categories', ['name', 'code', 'dgii_type'], {
  // Orden del formato 606: 01, 02, … 11 (no por antigüedad).
  list: (req) => all("SELECT * FROM expense_categories WHERE company_id=? ORDER BY CAST(COALESCE(NULLIF(code,''), dgii_type) AS INTEGER), name", req.cid),
  afterSave: (req, id) => {
    const cat = get('SELECT * FROM expense_categories WHERE id=?', id);
    const acc = categoryLedgerAccount(req.cid, cat);
    run('UPDATE accounts SET name=? WHERE id=?', cat.name, acc);
  },
  inUse: used(
    'SELECT 1 FROM purchase_doc_lines WHERE category_id=?1 UNION SELECT 1 FROM payment_allocations WHERE category_id=?1',
    'La categoría tiene gastos asociados.'
  ),
});

crud('bank-accounts', 'bank_accounts',
  ['name', 'type', 'bank_name', 'number', 'initial_balance', 'initial_date', 'description', 'active'],
  {
    afterSave: (req, id) => {
      const b = get('SELECT * FROM bank_accounts WHERE id=?', id);
      run('UPDATE accounts SET name=? WHERE id=?', b.name, bankLedgerAccount(req.cid, b));
      post(req.cid, 'bank_opening', id);
    },
    afterDelete: (req, id) => {
      const before = boundedAuditPayload({ ...get('SELECT * FROM bank_accounts WHERE company_id=? AND id=?', req.cid, id),
        derived: derivedSnapshot(req.cid, [{ refType: 'bank_opening', refId: id }]) });
      auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'deleted', entity: 'bank_account', entityId: id, before });
      run(`DELETE FROM journal_entries WHERE company_id=? AND ref_type='bank_opening' AND ref_id=?`, req.cid, id);
      const b = get('SELECT ledger_account_id FROM bank_accounts WHERE id=?', id);
      run('UPDATE bank_accounts SET ledger_account_id=NULL WHERE id=?', id);
      if (b?.ledger_account_id && !get('SELECT 1 FROM journal_lines WHERE account_id=?', b.ledger_account_id))
        run('DELETE FROM accounts WHERE id=?', b.ledger_account_id);
    },
    list: (req) => all(
      `SELECT b.*, b.initial_balance + COALESCE((SELECT SUM(amount) FROM bank_transactions WHERE account_id=b.id),0) balance
       FROM bank_accounts b WHERE b.company_id=? ORDER BY b.id`, req.cid),
    inUse: used('SELECT 1 FROM bank_transactions WHERE account_id=?', 'La cuenta tiene movimientos.'),
  });

// Empresa
catalog.get('/company', h((req, res) => res.json(get('SELECT id,name,trade_name,rnc,address,city,phone,email,website,currency,regime,invoice_terms,created_at,ui_mode,ui_mode_pending,ui_skin FROM companies WHERE id=?', req.cid))));
catalog.put('/company/ui-mode', requireAdmin, h((req, res) => {
  const mode = req.body?.mode;
  if (mode !== 'simple' && mode !== 'advanced') throw new HttpError(400, 'El modo debe ser simple o advanced.');
  const previousMode = get('SELECT ui_mode FROM companies WHERE id=?', req.cid)?.ui_mode;
  run('UPDATE companies SET ui_mode=?,ui_mode_pending=0 WHERE id=?', mode, req.cid);
  teamEvents(req.cid, req.user.id, 'cambió_modo_interfaz', { ui_mode: mode });
  if (previousMode !== mode) recordActivity(req.cid, 'mode_changed', { module: 'settings', userId: req.user.id, dedupeKey: `mode_changed:${new Date().toISOString()}`, meta: { to: mode } });
  res.json(get('SELECT ui_mode,ui_mode_pending FROM companies WHERE id=?', req.cid));
}));
catalog.put('/company/ui-skin', requireAdmin, h((req, res) => {
  const skin = req.body?.skin;
  if (!isValidSkin(skin)) throw new HttpError(400, 'El estilo visual debe ser default o flox.');
  run('UPDATE companies SET ui_skin=? WHERE id=?', skin, req.cid);
  teamEvents(req.cid, req.user.id, 'cambió_estilo_visual', { ui_skin: skin });
  res.json(get('SELECT ui_skin FROM companies WHERE id=?', req.cid));
}));
catalog.put('/company', requireAdmin, h((req, res) => {
  const data = pick(req.body || {}, ['name', 'trade_name', 'rnc', 'address', 'city', 'phone', 'email', 'website', 'currency', 'regime', 'invoice_terms']);
  const normalizedRnc = normalizeIdentification(data.rnc);
  if (normalizedRnc && all('SELECT id, rnc FROM companies WHERE rnc IS NOT NULL').some((company) => company.id !== req.cid && normalizeIdentification(company.rnc) === normalizedRnc))
    throw new HttpError(409, 'Ese RNC ya está registrado en otra cuenta. Si es tu empresa, contacta a soporte.');
  const keys = Object.keys(data);
  if (keys.length) tx(() => {
    const before = get('SELECT id,name,trade_name,rnc,address,city,phone,email,website,currency,regime,invoice_terms FROM companies WHERE id=?', req.cid);
    run(`UPDATE companies SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...keys.map((k) => data[k]), req.cid);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'updated', entity: 'company_fiscal_settings', entityId: req.cid, before, after: get('SELECT id,name,trade_name,rnc,address,city,phone,email,website,currency,regime,invoice_terms FROM companies WHERE id=?', req.cid) });
  });
  recordConfiguredIfReady(req.cid, req.user.id);
  res.json(get('SELECT id,name,trade_name,rnc,address,city,phone,email,website,currency,regime,invoice_terms,created_at FROM companies WHERE id=?', req.cid));
}));
catalog.put('/company/logo', requireAdmin, h((req, res) => {
  const { logo, pdf_logo } = req.body || {};
  if (logo && !validNewLogo(logo)) throw new HttpError(400, 'El logo debe ser PNG, JPG o WEBP válido y pesar hasta 200 KB.');
  if (pdf_logo && (!validNewLogo(pdf_logo) || !/^data:image\/(png|jpeg);/.test(pdf_logo))) throw new HttpError(400, 'La copia para documentos debe ser PNG o JPG válido.');
  run('UPDATE companies SET logo=?,logo_pdf=? WHERE id=?', logo || null, pdf_logo || null, req.cid);
  res.json({ ok: true });
}));

function validNewLogo(value) {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/.exec(String(value));
  if (!match) return false;
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > 200 * 1024 || bytes.toString('base64').replace(/=+$/, '') !== match[2].replace(/=+$/, '')) return false;
  let width = 0; let height = 0;
  let pngValid = false;
  if (match[1] === 'png' && bytes.length > 24 && bytes.toString('hex', 0, 8) === '89504e470d0a1a0a') {
    width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20);
    let offset = 8; let hasImageData = false; let hasEnd = false; pngValid = true;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset); const type = bytes.toString('ascii', offset + 4, offset + 8);
      const end = offset + 12 + length;
      if (end > bytes.length) { pngValid = false; break; }
      if (type === 'IDAT') hasImageData = true;
      if (pngCrc(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) { pngValid = false; break; }
      if (type === 'IEND') { hasEnd = length === 0 && end === bytes.length; break; }
      offset = end;
    }
    pngValid = pngValid && hasImageData && hasEnd;
  } else if (match[1] === 'webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.length >= 30) {
    const kind = bytes.toString('ascii', 12, 16);
    if (kind === 'VP8X') { width = 1 + bytes.readUIntLE(24, 3); height = 1 + bytes.readUIntLE(27, 3); }
    if (kind === 'VP8L' && bytes[20] === 0x2f) {
      width = 1 + (((bytes[22] & 0x3f) << 8) | bytes[21]);
      height = 1 + (((bytes[24] & 0x0f) << 10) | (bytes[23] << 2) | ((bytes[22] & 0xc0) >> 6));
    }
    if (kind === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      width = bytes.readUInt16LE(26) & 0x3fff; height = bytes.readUInt16LE(28) & 0x3fff;
    }
  } else if (match[1] === 'jpeg' && bytes.length >= 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9) {
    for (let i = 2; i + 9 < bytes.length;) {
      if (bytes[i] !== 0xff) { i += 1; continue; }
      const marker = bytes[i + 1]; const length = bytes.readUInt16BE(i + 2);
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        height = bytes.readUInt16BE(i + 5); width = bytes.readUInt16BE(i + 7); break;
      }
      if (length < 2) break;
      i += length + 2;
    }
  }
  return width > 0 && height > 0 && width <= 10000 && height <= 10000 && (match[1] !== 'png' || pngValid)
    && (match[1] !== 'webp' || bytes.readUInt32LE(4) === bytes.length - 8);
}

function pngCrc(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Usuarios
catalog.get('/sellers', h((req, res) => {
  const cap = listHardCap();
  const total = get('SELECT COUNT(*) count FROM users WHERE company_id=? AND active=1', req.cid).count;
  const rows = all("SELECT id, name FROM users WHERE company_id=? AND active=1 ORDER BY name LIMIT ?", req.cid, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/sellers', companyId: req.cid, limit: cap });
  res.json(rows);
}));
catalog.get('/users', h((req, res) => {
  const cap = listHardCap();
  const total = get('SELECT COUNT(*) count FROM users WHERE company_id=?', req.cid).count;
  const rows = all(`SELECT u.id, u.name, u.email, u.role, u.active, u.profile_id, p.name profile_name, u.created_at,
    COALESCE(u.commission_pct, 0) commission_pct, COALESCE(u.commission_basis, 'collected') commission_basis,
    (SELECT expires_at FROM user_invitations i WHERE i.user_id=u.id AND i.used_at IS NULL AND julianday(i.expires_at)>julianday('now') ORDER BY i.id DESC LIMIT 1) invitation_expires_at,
    EXISTS(SELECT 1 FROM user_invitations i WHERE i.user_id=u.id) has_invitation,
    (u.email_verified_at IS NOT NULL) accepted_invitation,
    (SELECT MAX(created_at) FROM sessions s WHERE s.user_id=u.id) last_access,
    EXISTS(SELECT 1 FROM user_mfa m WHERE m.user_id=u.id AND m.enabled_at IS NOT NULL) mfa_enabled
    FROM users u LEFT JOIN role_profiles p ON p.id=u.profile_id WHERE u.company_id=? ORDER BY u.id LIMIT ?`, req.cid, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/users', companyId: req.cid, limit: cap });
  res.json(rows);
}));
const teamEvents = (cid, actor, action, detail) => insert('company_events', { company_id: cid, actor_user_id: actor, action, detail: JSON.stringify(detail) });
catalog.get('/team-activity', requireAdmin, h((req, res) => res.json(all(`SELECT e.id,e.action,e.detail,e.created_at,u.name actor_name FROM company_events e LEFT JOIN users u ON u.id=e.actor_user_id WHERE e.company_id=? ORDER BY e.id DESC LIMIT 50`, req.cid).map((row) => ({ ...row, detail: JSON.parse(row.detail || '{}') })))));
catalog.post('/users', requireAdmin, h(async (req, res) => {
  assertUserSeatAvailable(req.cid);
  const { name, email, password, role } = req.body || {};
  if (!name || !email) throw new HttpError(400, 'Nombre y correo son obligatorios.');
  const mail = String(email).trim().toLowerCase();
  if (get('SELECT id FROM users WHERE email=?', mail)) throw new HttpError(409, 'Ya existe un usuario con ese correo.');
  if (role && !['admin', 'user', 'cashier'].includes(role)) throw new HttpError(400, 'Rol inválido.');
  let profileId = req.body?.profile_id;
  if (profileId != null) {
    const profile = get('SELECT id,name FROM role_profiles WHERE id=? AND company_id=?', profileId, req.cid);
    if (!profile) throw new HttpError(400, 'El perfil no pertenece a esta empresa.');
    if (profile.name === 'Administrador' && role && role !== 'admin') throw new HttpError(400, 'El rol no coincide con el perfil.');
  }
  if (profileId == null) {
    const defaultName = role === 'admin' ? 'Administrador' : role === 'cashier' ? 'Cajero' : 'Usuario (acceso completo)';
    profileId = get('SELECT id FROM role_profiles WHERE company_id=? AND name=?', req.cid, defaultName)?.id ?? null;
  }
  const selected = profileId == null ? null : get('SELECT name FROM role_profiles WHERE id=? AND company_id=?', profileId, req.cid);
  const finalRole = selected?.name === 'Administrador' ? 'admin' : selected?.name === 'Cajero' ? 'cashier' : role === 'admin' ? 'user' : role || 'user';
  if (selected?.name !== 'Administrador' && role === 'admin') throw new HttpError(400, 'Asigna el perfil Administrador para otorgar acceso de administrador.');
  if (password && (String(password).length < 8 || [mail, String(name).trim().toLowerCase()].includes(String(password).toLowerCase()))) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres y ser distinta del correo y del nombre.');
  const token = password ? null : newToken();
  if (token) limitInvites(req.cid);
  const passwordHash = await hashPassword(password || newToken());
  const id = tx(() => {
    const userId = insert('users', { company_id: req.cid, name: String(name).trim(), email: mail, password_hash: passwordHash, role: finalRole, profile_id: profileId ?? null, active: password ? 1 : 0, email_verified_at: password ? new Date().toISOString() : null });
    if (token) insert('user_invitations', { user_id: userId, token_hash: hashToken(token), expires_at: new Date(Date.now() + 7 * 86400000).toISOString(), created_by: req.user.id });
    teamEvents(req.cid, req.user.id, token ? 'invitó' : 'creó_usuario', { user_id: userId, email: mail });
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: token ? 'invited' : 'created', entity: 'user', entityId: userId,
      after: get('SELECT id,name,email,role,active,profile_id FROM users WHERE id=? AND company_id=?', userId, req.cid) });
    return userId;
  });
  if (token) sendInvitation(id, mail, token, false);
  res.status(201).json({ ...get('SELECT id, name, email, role, active, profile_id FROM users WHERE id=?', id), ...(token && !platformMailConfigured() ? { invite_url: invitationUrl(token) } : {}) });
}));
catalog.put('/users/:id', requireAdmin, h((req, res) => {
  const data = pick(req.body || {}, ['name', 'role', 'active', 'profile_id']);
  if (data.role && !['admin', 'user', 'cashier'].includes(data.role)) throw new HttpError(400, 'Rol inválido.');
  if (data.profile_id !== undefined) {
    const profile = get('SELECT id,name FROM role_profiles WHERE id=? AND company_id=?', data.profile_id, req.cid);
    if (!profile) throw new HttpError(400, 'El perfil no pertenece a esta empresa.');
    data.role = profile.name === 'Administrador' ? 'admin' : profile.name === 'Cajero' ? 'cashier' : 'user';
  } else if (data.role) {
    const profileName = data.role === 'admin' ? 'Administrador' : data.role === 'cashier' ? 'Cajero' : 'Usuario (acceso completo)';
    data.profile_id = get('SELECT id FROM role_profiles WHERE company_id=? AND name=?', req.cid, profileName)?.id ?? null;
  }
  const target = get(`SELECT u.id,u.role,u.active,
    EXISTS(SELECT 1 FROM user_invitations i WHERE i.user_id=u.id) has_invitation,
    (u.email_verified_at IS NOT NULL) accepted_invitation
    FROM users u WHERE u.id=? AND u.company_id=?`, req.params.id, req.cid);
  if (!target) throw new HttpError(404, 'Usuario no encontrado.');
  if (target.role === 'admin' && (data.active === 0 || (data.role && data.role !== 'admin')) && all("SELECT id FROM users WHERE company_id=? AND role='admin' AND active=1", req.cid).length <= 1)
    throw new HttpError(400, 'La empresa debe conservar al menos un administrador.');
  if (Number(req.params.id) === req.user.id && (data.active === 0 || (data.role && data.role !== 'admin')))
    throw new HttpError(400, 'No puedes desactivarte ni quitarte el rol de administrador.');
  if (!target.active && Number(data.active) === 1 && target.has_invitation && !target.accepted_invitation)
    throw new HttpError(400, 'Esta cuenta debe aceptar una invitación antes de activarse.');
  // Reactivar un usuario ocupa un cupo del plan.
  if (!target.active && Number(data.active) === 1) assertUserSeatAvailable(req.cid);
  if (data.active !== undefined && Number(data.active) === 1) data.active = 1;
  tx(() => {
    const before = get('SELECT id,name,email,role,active,profile_id FROM users WHERE id=? AND company_id=?', req.params.id, req.cid);
    update('users', req.params.id, data, req.cid);
    if (data.active === 0) run('DELETE FROM sessions WHERE user_id=?', req.params.id);
    if (data.role) teamEvents(req.cid, req.user.id, 'cambió_perfil', { user_id: Number(req.params.id), role: data.role });
    if (target.active !== 0 && data.active === 0) teamEvents(req.cid, req.user.id, 'desactivó', { user_id: Number(req.params.id) });
    if (target.active === 0 && data.active === 1) teamEvents(req.cid, req.user.id, 'reactivó', { user_id: Number(req.params.id) });
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: data.active === 0 ? 'deactivated' : 'updated', entity: 'user', entityId: Number(req.params.id),
      before, after: get('SELECT id,name,email,role,active,profile_id FROM users WHERE id=? AND company_id=?', req.params.id, req.cid) });
  });
  res.json(get('SELECT id, name, email, role, active, profile_id FROM users WHERE id=? AND company_id=?', req.params.id, req.cid));
}));
const inviteHits = new Map();
function limitInvites(cid) {
  const now = Date.now(); const hits = (inviteHits.get(cid) || []).filter((time) => now - time < 3600000);
  if (hits.length >= 20) throw new HttpError(429, 'Se alcanzó el límite de 20 invitaciones por hora.');
  hits.push(now); inviteHits.set(cid, hits);
}
function invitationUrl(token) { return `${String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '')}/aceptar-invitacion?token=${encodeURIComponent(token)}`; }
function platformMailConfigured() { return Boolean(process.env.PLATFORM_SMTP_HOST && (process.env.PLATFORM_SMTP_FROM || process.env.PLATFORM_SMTP_USER)); }
function sendInvitation(userId, email, token, resend) {
  const url = invitationUrl(token);
  sendPlatformMail({ to: email, subject: 'Invitación a CUÁDRATE', template: {
    preheader: 'Crea tu contraseña y activa tu acceso a CUÁDRATE.',
    title: 'Te invitaron a CUÁDRATE',
    paragraphs: ['Te invitaron a usar CUÁDRATE con tu empresa.', 'Crea tu contraseña para activar tu acceso.'],
    button: { label: 'Aceptar invitación', url },
    note: 'Esta invitación vence en 7 días. Si no esperabas este mensaje, puedes ignorarlo.' } }).catch((error) => console.error('[correo de plataforma] no se pudo enviar:', error.message));
  return { userId, url, resend };
}
catalog.post('/users/:id/resend-invitation', requireAdmin, h((req, res) => {
  const user = get('SELECT id,email,active FROM users WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!user) throw new HttpError(404, 'Usuario no encontrado.');
  if (user.active) throw new HttpError(400, 'El usuario ya está activo.');
  limitInvites(req.cid);
  const token = newToken();
  tx(() => { run('UPDATE user_invitations SET used_at=datetime(\'now\') WHERE user_id=? AND used_at IS NULL', user.id); insert('user_invitations', { user_id: user.id, token_hash: hashToken(token), expires_at: new Date(Date.now() + 7 * 86400000).toISOString(), created_by: req.user.id }); teamEvents(req.cid, req.user.id, 'reenvió_invitación', { user_id: user.id }); });
  const { url } = sendInvitation(user.id, user.email, token, true);
  res.json({ ok: true, ...(!platformMailConfigured() ? { invite_url: url } : {}) });
}));
catalog.post('/users/:id/reset-password', requireAdmin, h((req, res) => {
  const user = get('SELECT id,email FROM users WHERE id=? AND company_id=? AND active=1', req.params.id, req.cid);
  if (!user) throw new HttpError(404, 'Usuario no encontrado.');
  const token = newToken();
  tx(() => { run('UPDATE password_resets SET used_at=datetime(\'now\') WHERE user_id=? AND used_at IS NULL', user.id); insert('password_resets', { user_id: user.id, token_hash: hashToken(token), expires_at: new Date(Date.now() + 3600000).toISOString() }); run('DELETE FROM sessions WHERE user_id=?', user.id); teamEvents(req.cid, req.user.id, 'restableció_contraseña', { user_id: user.id }); });
  const url = `${String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '')}/restablecer?token=${encodeURIComponent(token)}`;
  sendPlatformMail({ to: user.email, subject: 'Restablece tu contraseña de CUÁDRATE', template: {
    preheader: 'Un administrador de tu empresa solicitó restablecer tu contraseña.',
    title: 'Restablece tu contraseña',
    paragraphs: ['Un administrador de tu empresa solicitó restablecer tu contraseña de CUÁDRATE.'],
    button: { label: 'Crear una contraseña nueva', url },
    note: 'Este enlace vence en 1 hora y solo puede usarse una vez.' } }).catch((error) => console.error('[correo de plataforma] no se pudo enviar:', error.message));
  // Sin SMTP de plataforma el correo no sale: el administrador recibe el enlace para entregarlo por otro medio.
  res.json({ ok: true, ...(!platformMailConfigured() ? { reset_url: url } : {}) });
}));

// Búsqueda global (barra superior)
catalog.get('/search', h((req, res) => {
  const q = `%${String(req.query.q || '').trim()}%`;
  if (q.length < 4) return res.json([]);
  const permissions = resolvePermissions(req.user);
  const out = [];
  if (permissions.contacts !== 'none') out.push(...all(`SELECT id, name title, COALESCE(identification,'') sub, 'contact' kind FROM contacts WHERE company_id=? AND (name LIKE ? OR identification LIKE ?) LIMIT 5`, req.cid, q, q));
  if (permissions.inventory !== 'none') out.push(...all(`SELECT id, name title, COALESCE(reference,'') sub, 'item' kind FROM items WHERE company_id=? AND (name LIKE ? OR reference LIKE ?) LIMIT 5`, req.cid, q, q));
  if (permissions.sales !== 'none') out.push(...all(`SELECT d.id, d.number title, c.name sub, d.doc_type kind FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
            WHERE d.company_id=? AND (d.number LIKE ? OR c.name LIKE ?) ORDER BY d.id DESC LIMIT 6`, req.cid, q, q));
  if (permissions.purchases !== 'none') out.push(...all(`SELECT d.id, COALESCE(d.ncf, d.number) title, c.name sub, d.doc_type kind FROM purchase_docs d JOIN contacts c ON c.id=d.contact_id
            WHERE d.company_id=? AND (d.number LIKE ? OR d.ncf LIKE ? OR c.name LIKE ?) ORDER BY d.id DESC LIMIT 6`, req.cid, q, q, q));
  res.json(out);
}));


// ---------------- v0.3: inventario avanzado, centros de costo, impresión ----------------

/** Detalle de ítem: componentes del combo, variantes y existencias por almacén. */
catalog.get('/items/:id/detail', h((req, res) => {
  const item = get('SELECT * FROM items WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!item) throw new HttpError(404, 'Ítem no encontrado.');
  item.components = all(
    `SELECT k.item_id, k.quantity, i.name, i.cost, i.reference FROM kit_components k JOIN items i ON i.id=k.item_id WHERE k.kit_id=?`, item.id);
  item.variants = all('SELECT id, name, variant_label, reference, price, quantity, active FROM items WHERE parent_id=? ORDER BY name', item.id);
  item.stock = all(
    `SELECT w.id, w.name, COALESCE(SUM(m.quantity),0) quantity FROM warehouses w
     LEFT JOIN inventory_movements m ON m.warehouse_id=w.id AND m.item_id=? WHERE w.company_id=? GROUP BY w.id ORDER BY w.is_default DESC, w.name`,
    item.id, req.cid);
  item.price_tiers = all(
    'SELECT id, min_quantity, max_quantity, price FROM item_price_tiers WHERE item_id=? AND company_id=? ORDER BY min_quantity ASC',
    item.id, req.cid);
  res.json(item);
}));

catalog.get('/items/:id/price-tiers', h((req, res) => {
  const item = get('SELECT id FROM items WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!item) throw new HttpError(404, 'Ítem no encontrado.');
  res.json(all('SELECT id, min_quantity, max_quantity, price FROM item_price_tiers WHERE item_id=? AND company_id=? ORDER BY min_quantity ASC', item.id, req.cid));
}));

catalog.put('/items/:id/price-tiers', h((req, res) => {
  const item = get('SELECT id FROM items WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!item) throw new HttpError(404, 'Ítem no encontrado.');
  let tiers;
  tx(() => { tiers = replacePriceTiers(req.cid, item.id, req.body?.price_tiers || []); });
  res.json({ ok: true, price_tiers: tiers });
}));

// Imagen del producto: el servidor la reduce y la vuelve a codificar (ver images.js); la miniatura va en el listado y la versión mostrable aparte.
catalog.get('/items/:id/image', h((req, res) => {
  const row = get('SELECT data FROM item_images WHERE item_id=? AND company_id=?', req.params.id, req.cid);
  res.json({ image: row?.data || null });
}));
catalog.get('/images/usage', h((req, res) => res.json(imageUsage(req.cid))));
catalog.put('/items/:id/image', h(async (req, res) => {
  const item = get('SELECT id FROM items WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!item) throw new HttpError(404, 'Ítem no encontrado.');
  const { image, thumb } = await normalizeProductImage(req.body?.image);
  const usage = imageUsage(req.cid);
  const previous = get('SELECT LENGTH(data) bytes FROM item_images WHERE item_id=? AND company_id=?', item.id, req.cid)?.bytes || 0;
  if (usage.quota_bytes != null && usage.bytes - previous + image.length > usage.quota_bytes)
    throw new HttpError(409, `Llegaste al límite de almacenamiento de imágenes de tu plan (${Math.round(usage.quota_bytes / 1048576)} MB). Elimina imágenes que no uses o cambia de plan.`);
  tx(() => {
    run('DELETE FROM item_images WHERE item_id=? AND company_id=?', item.id, req.cid);
    insert('item_images', { company_id: req.cid, item_id: item.id, data: image });
    run('UPDATE items SET thumb=? WHERE id=? AND company_id=?', thumb, item.id, req.cid);
  });
  res.json({ ok: true, thumb });
}));
catalog.delete('/items/:id/image', h((req, res) => {
  const item = get('SELECT id FROM items WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!item) throw new HttpError(404, 'Ítem no encontrado.');
  run('DELETE FROM item_images WHERE item_id=? AND company_id=?', item.id, req.cid);
  run('UPDATE items SET thumb=NULL WHERE id=? AND company_id=?', item.id, req.cid);
  res.json({ ok: true });
}));

/** Componentes de un combo: [{ item_id, quantity }] */
catalog.put('/items/:id/components', h((req, res) => {
  const kit = get(`SELECT * FROM items WHERE id=? AND company_id=?`, req.params.id, req.cid);
  if (!kit || kit.type !== 'kit') throw new HttpError(400, 'El ítem no es un combo.');
  const comps = (req.body?.components || []).filter((c) => c.item_id && Number(c.quantity) > 0);
  if (!comps.length) throw new HttpError(400, 'Un combo necesita al menos un componente.');
  tx(() => {
    run('DELETE FROM kit_components WHERE kit_id=?', kit.id);
    let cost = 0;
    for (const c of comps) {
      const it = get('SELECT * FROM items WHERE id=? AND company_id=?', c.item_id, req.cid);
      if (!it || it.id === kit.id) throw new HttpError(400, 'Componente inválido.');
      if (it.type === 'kit' || it.has_variants) throw new HttpError(400, `"${it.name}" no puede ser componente de un combo.`);
      insert('kit_components', { kit_id: kit.id, item_id: it.id, quantity: Number(c.quantity) });
      cost += it.cost * Number(c.quantity);
    }
    run('UPDATE items SET cost=?, track_inventory=0 WHERE id=?', round2(cost), kit.id);
  });
  res.json({ ok: true });
}));

/** Genera variantes: { attributes: [{ name, values: [] }] } → combinaciones como ítems hijos. */
catalog.post('/items/:id/variants', h((req, res) => {
  const parent = get('SELECT * FROM items WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!parent || parent.type !== 'product' || parent.parent_id) throw new HttpError(400, 'Solo los productos pueden tener variantes.');
  const attrs = (req.body?.attributes || []).filter((a) => a.name && a.values?.length);
  if (!attrs.length) throw new HttpError(400, 'Selecciona al menos un atributo con valores.');
  let combos = [[]];
  for (const a of attrs) combos = combos.flatMap((c) => a.values.map((v) => [...c, v]));
  if (combos.length > 200) throw new HttpError(400, 'Demasiadas combinaciones (máximo 200).');
  const created = tx(() => {
    run('UPDATE items SET has_variants=1, track_inventory=0 WHERE id=?', parent.id);
    let n = 0;
    for (const c of combos) {
      const label = c.join(' / ');
      if (get('SELECT 1 FROM items WHERE parent_id=? AND variant_label=?', parent.id, label)) continue;
      if (parent.reference) n = nextFreeReference(req.cid, parent.reference, n + 1) - 1;
      insert('items', {
        company_id: req.cid, type: 'product', name: `${parent.name} - ${label}`, variant_label: label, parent_id: parent.id,
        reference: parent.reference ? `${parent.reference}-${++n}` : null, category_id: parent.category_id, unit: parent.unit,
        price: parent.price, cost: parent.cost, tax_id: parent.tax_id, track_inventory: 1, allow_negative: parent.allow_negative,
        description: parent.description,
      });
      n += 0;
    }
    return combos.length;
  });
  res.status(201).json({ ok: true, combinations: created });
}));

crud('variant-attributes', 'variant_attributes', ['name', 'options'], {
  list: (req) => all('SELECT * FROM variant_attributes WHERE company_id=? ORDER BY name', req.cid)
    .map((a) => ({ ...a, options: JSON.parse(a.options || '[]') })),
  beforeSave: (_req, data) => { if (Array.isArray(data.options)) data.options = JSON.stringify(data.options); },
});

// Almacenes
crud('warehouses', 'warehouses', ['name', 'address', 'notes', 'is_default', 'active'], {
  list: (req) => all(
    `SELECT w.*, (SELECT COALESCE(SUM(m.quantity * i.cost),0) FROM inventory_movements m JOIN items i ON i.id=m.item_id WHERE m.warehouse_id=w.id AND m.company_id=w.company_id) value,
       (SELECT COUNT(DISTINCT item_id) FROM inventory_movements WHERE warehouse_id=w.id AND company_id=w.company_id) items
     FROM warehouses w WHERE w.company_id=? ORDER BY w.is_default DESC, w.name`, req.cid),
  beforeSave: (req, data) => { if (data.is_default) run('UPDATE warehouses SET is_default=0 WHERE company_id=?', req.cid); },
  inUse: (id) => (get('SELECT 1 FROM inventory_movements WHERE warehouse_id=?', id) ? 'El almacén tiene movimientos de inventario.' : null),
});

/** Transferencia entre almacenes: { from_id, to_id, date, note, lines: [{ item_id, quantity }] } */
catalog.post('/warehouses/transfer', h((req, res) => {
  const { from_id, to_id, date, note, lines } = req.body || {};
  if (!from_id || !to_id || from_id === to_id) throw new HttpError(400, 'Selecciona almacenes de origen y destino distintos.');
  for (const id of [from_id, to_id]) if (!get('SELECT 1 FROM warehouses WHERE id=? AND company_id=?', id, req.cid)) throw new HttpError(400, 'Almacén inválido.');
  const ls = (lines || []).filter((l) => l.item_id && Number(l.quantity) > 0);
  if (!ls.length) throw new HttpError(400, 'Agrega al menos un producto a transferir.');
  tx(() => {
    const ref = Date.now();
    for (const l of ls) {
      const it = get('SELECT * FROM items WHERE id=? AND company_id=?', l.item_id, req.cid);
      if (!it || it.type !== 'product' || !it.track_inventory) throw new HttpError(400, 'Solo se transfieren productos inventariables.');
      const stock = get('SELECT COALESCE(SUM(quantity),0) q FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=?', req.cid, it.id, from_id).q;
      if (stock < Number(l.quantity) - 0.0001) throw new HttpError(400, `No hay suficiente "${it.name}" en el almacén de origen (disponible ${round2(stock)}).`);
      addMovement(req.cid, { item_id: it.id, date: date || today(), quantity: -Number(l.quantity), ref_type: 'transfer', ref_id: ref, note: note || 'Transferencia entre almacenes', warehouse_id: from_id });
      addMovement(req.cid, { item_id: it.id, date: date || today(), quantity: Number(l.quantity), ref_type: 'transfer', ref_id: ref, note: note || 'Transferencia entre almacenes', warehouse_id: to_id });
    }
  });
  res.status(201).json({ ok: true });
}));

// Listas de precios
crud('price-lists', 'price_lists', ['name', 'type', 'percentage', 'is_default', 'active'], {
  list: (req) => all(`SELECT l.*, (SELECT COUNT(*) FROM price_list_items WHERE list_id=l.id) items FROM price_lists l WHERE l.company_id=? ORDER BY l.is_default DESC, l.name`, req.cid),
  beforeSave: (req, data) => { if (data.is_default) run('UPDATE price_lists SET is_default=0 WHERE company_id=?', req.cid); },
  inUse: (id) => (get('SELECT 1 FROM price_lists WHERE id=? AND is_default=1', id) ? 'No puedes eliminar la lista principal.' : null),
});

/** Precios de una lista para todos los ítems (precio efectivo). */
catalog.get('/price-lists/:id/prices', h((req, res) => {
  const list = get('SELECT * FROM price_lists WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!list) throw new HttpError(404, 'Lista no encontrada.');
  const custom = Object.fromEntries(all('SELECT item_id, price FROM price_list_items WHERE list_id=?', list.id).map((r) => [r.item_id, r.price]));
  const items = all('SELECT id, name, reference, price FROM items WHERE company_id=? AND has_variants=0 ORDER BY name', req.cid);
  res.json({
    list,
    prices: items.map((i) => ({
      item_id: i.id, name: i.name, reference: i.reference, base: i.price,
      custom: custom[i.id] ?? null,
      price: list.is_default ? i.price : list.type === 'percentage' ? round2(i.price * (1 - list.percentage / 100)) : custom[i.id] ?? i.price,
    })),
  });
}));

catalog.put('/price-lists/:id/prices', h((req, res) => {
  const list = get('SELECT * FROM price_lists WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!list) throw new HttpError(404, 'Lista no encontrada.');
  tx(() => {
    for (const p of req.body?.prices || []) {
      if (!get('SELECT 1 FROM items WHERE id=? AND company_id=?', p.item_id, req.cid)) continue;
      if (p.price === null || p.price === '' || p.price === undefined) run('DELETE FROM price_list_items WHERE list_id=? AND item_id=?', list.id, p.item_id);
      else run('INSERT INTO price_list_items (list_id, item_id, price) VALUES (?,?,?) ON CONFLICT(list_id, item_id) DO UPDATE SET price=excluded.price', list.id, p.item_id, round2(p.price));
    }
  });
  res.json({ ok: true });
}));

// Centros de costo
const PROJECT_CC = 'Gestiona este centro de costo desde el proyecto.';
crud('cost-centers', 'cost_centers', ['code', 'name', 'description', 'active'], {
  // El centro de costo de un proyecto (NM3) solo se cambia desde el proyecto.
  beforeSave: (req, _data, id) => { if (costCenterHasProject(req.cid, id)) throw new HttpError(409, PROJECT_CC); },
  inUse: (id) => (get('SELECT 1 FROM projects WHERE cost_center_id=?', id) ? PROJECT_CC
    : used('SELECT 1 FROM sales_docs WHERE cost_center_id=?1 UNION SELECT 1 FROM purchase_docs WHERE cost_center_id=?1 UNION SELECT 1 FROM payments WHERE cost_center_id=?1',
      'El centro de costo tiene documentos asociados. Puedes desactivarlo.')(id)),
});

// Plantillas de impresión y logo
const PRINT_DEFAULTS = {
  template: 'classic',
  color: '#002D5D',
  show_logo: true,
  show_reference: true,
  show_discount: true,
  show_signatures: false,
  font_size: 13,
  // Opciones de Ticket Térmico POS (80mm y 58mm)
  ticket_width: '80mm',
  ticket_show_logo: true,
  ticket_show_qr: true,
  ticket_show_seller: true,
  ticket_show_taxes: true,
  ticket_font_size: 12,
  ticket_spacing: 'normal',
  ticket_footer_msg: '¡Gracias por su preferencia!',
  ticket_policy: '',
  ticket_auto_cut: true,
};
catalog.get('/print-settings', h((req, res) => {
  const c = get('SELECT print_settings FROM companies WHERE id=?', req.cid);
  res.json({ ...PRINT_DEFAULTS, ...JSON.parse(c.print_settings || '{}') });
}));
catalog.put('/print-settings', requireAdmin, h((req, res) => {
  const { logo, ...rest } = req.body || {};
  const settings = Object.fromEntries(Object.keys(PRINT_DEFAULTS).filter((k) => rest[k] !== undefined).map((k) => [k, rest[k]]));
  if (logo !== undefined) throw new HttpError(400, 'El logo se administra en Datos de la empresa.');
  const cur = JSON.parse(get('SELECT print_settings FROM companies WHERE id=?', req.cid).print_settings || '{}');
  run('UPDATE companies SET print_settings=? WHERE id=?', JSON.stringify({ ...cur, ...settings }), req.cid);
  res.json({ ok: true });
}));


// Retenciones (v0.4)
crud('retentions', 'retentions', ['name', 'type', 'percentage', 'description', 'account_id', 'active'], {
  adminOnly: true,
  list: (req) => all(`SELECT * FROM retentions WHERE company_id=? ORDER BY type DESC, percentage DESC, name`, req.cid),
  beforeSave: (_req, data) => {
    if (data.type && !['ITBIS', 'ISR'].includes(data.type)) throw new HttpError(400, 'Tipo de retención inválido.');
    if (data.percentage !== undefined && (Number(data.percentage) <= 0 || Number(data.percentage) > 100)) throw new HttpError(400, 'El porcentaje debe estar entre 0 y 100.');
  },
  inUse: used('SELECT 1 FROM doc_retentions WHERE retention_id=?', 'La retención ya se usó en documentos. Puedes desactivarla.'),
});
