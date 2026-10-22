import { Router } from 'express';
import { all, get, insert, run, tx } from '../db.js';
import { h, HttpError, addMovement, today } from '../lib.js';
import { assertValidIdentification, normalizeIdentification } from '../dgii.js';
import { post } from '../ledger.js';
import { readXlsx } from '../xlsx.js';
import { resolvePermissions } from '../permissions.js';
import { listHardCap, setTruncatedHeaders } from '../pagination.js';
import { recordActivity, touchActivity } from '../analytics/events.js';

export const importCenter = Router();

const aliases = {
  name: ['nombre', 'name', 'razon_social', 'cliente', 'proveedor'], identification: ['identificacion', 'rnc', 'cedula', 'documento'], id_type: ['tipo_identificacion', 'tipo_documento', 'id_type'],
  email: ['correo', 'email', 'e_mail'], phone: ['telefono', 'celular', 'phone'], address: ['direccion', 'address'],
  reference: ['referencia', 'sku', 'codigo', 'codigo_producto', 'item'], price: ['precio', 'precio_de_venta', 'price'],
  cost: ['costo', 'cost'], quantity: ['existencia', 'cantidad', 'stock'], warehouse: ['almacen', 'warehouse'], item_type: ['tipo_item', 'tipo_producto', 'item_type'],
  date: ['fecha', 'date'], number: ['numero', 'numero_documento', 'factura'], balance: ['saldo', 'monto', 'balance'],
  type: ['tipo', 'tipo_contacto'],
};
const normalize = (value) => String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s/-]+/g, '_');

function parseCsv(input, mapping = {}) {
  let text = String(input || '').replace(/^\uFEFF/, '');
  if (!text.trim()) throw new HttpError(400, 'El archivo está vacío.');
  if (Buffer.byteLength(text, 'utf8') > 5 * 1024 * 1024) throw new HttpError(400, 'El archivo supera el límite de 5 MB.');
  const first = text.split(/\r?\n/, 1)[0];
  const delimiter = [';', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const records = []; let row = []; let value = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && text[i + 1] === '"' && quoted) { value += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === delimiter && !quoted) { row.push(value.trim()); value = ''; }
    else if (ch === '\n' && !quoted) { row.push(value.replace(/\r$/, '').trim()); if (row.some(Boolean)) records.push(row); row = []; value = ''; }
    else value += ch;
  }
  row.push(value.trim()); if (row.some(Boolean)) records.push(row);
  if (records.length < 2) throw new HttpError(400, 'El archivo debe incluir encabezados y al menos una fila.');
  const headers = records[0].map(normalize);
  const sourceColumns = headers.map((header) => Object.keys(aliases).find((key) => aliases[key].includes(header)) || header);
  const columns = sourceColumns.map((key) => mapping[key] || key);
  const rows = records.slice(1).map((cells, index) => ({ ...Object.fromEntries(columns.map((key, i) => [key, cells[i] || ''])), _row: index + 2 }));
  if (rows.length > 5000) throw new HttpError(400, 'El archivo supera el límite de 5 000 filas.');
  return { rows, columns };
}

function sourceRows(body) {
  const parsed = rawSourceRows(body);
  for (const row of parsed.rows) if (row.date) row.date = toIsoDate(row.date);
  return parsed;
}

function rawSourceRows(body) {
  if (typeof body.csv === 'string') return parseCsv(body.csv, body.mapping);
  if (typeof body.xlsx === 'string') {
    let rows;
    try { rows = readXlsx(Buffer.from(body.xlsx, 'base64')); } catch (error) { throw new HttpError(400, error.message); }
    if (rows.length < 2) throw new HttpError(400, 'El XLSX debe incluir encabezados y filas.');
    const columns = rows[0].map((header) => {
      const key = Object.keys(aliases).find((alias) => aliases[alias].includes(normalize(header))) || normalize(header);
      return body.mapping?.[key] || key;
    });
    return { columns, rows: rows.slice(1).map((cells, index) => ({ ...Object.fromEntries(columns.map((key, i) => [key, cells[i] || ''])), _row: index + 2 })) };
  }
  if (Array.isArray(body.rows)) return { rows: body.rows.map((row, index) => ({ ...row, _row: index + 2 })), columns: Object.keys(body.rows[0] || {}) };
  throw new HttpError(400, 'Envía un archivo CSV o XLSX.');
}

/** Acepta 1250.5, 1,250.50, 1.250,50, «RD$ 1 250,5». El último separador es el decimal. */
function parseNumber(value) {
  let text = String(value ?? '').trim().replace(/[^\d,.\-]/g, '');
  const lastComma = text.lastIndexOf(','); const lastDot = text.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? ',' : '.';
    text = text.replaceAll(decimal === ',' ? '.' : ',', '').replace(decimal, '.');
  } else if (lastComma >= 0) {
    text = /,\d{1,2}$/.test(text) && text.indexOf(',') === lastComma ? text.replace(',', '.') : text.replaceAll(',', '');
  }
  return Number(text);
}

function numeric(value, label) {
  const number = parseNumber(value);
  if (!Number.isFinite(number) || number < 0) throw new HttpError(400, `${label} debe ser un número válido.`);
  return number;
}

/** Fechas de Excel y de uso común en RD: AAAA-MM-DD, DD/MM/AAAA, DD-MM-AAAA y números de serie de Excel. */
function toIsoDate(value) {
  const text = String(value ?? '').trim();
  if (!text) return text;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const dmy = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(text)) * 86400000);
    return date.toISOString().slice(0, 10);
  }
  return text;
}

function validateRows(cid, kind, rows) {
  const seen = new Set();
  return rows.map((row) => {
    const errors = [];
    const name = String(row.name || '').trim();
    if (['contacts', 'products'].includes(kind) && !name) errors.push({ column: 'name', message: 'El nombre es obligatorio.' });
    const required = kind === 'products' ? ['price'] : kind === 'stock' ? ['reference', 'quantity'] : kind === 'banks' ? ['name', 'balance'] : ['opening_receivables', 'opening_payables'].includes(kind) ? ['identification', 'date', 'number', 'balance'] : [];
    for (const field of required) if (String(row[field] ?? '').trim() === '') errors.push({ column: field, message: 'Este campo es obligatorio.' });
    if (row.date && !/^\d{4}-\d{2}-\d{2}$/.test(String(row.date))) errors.push({ column: 'date', message: 'La fecha debe tener el formato AAAA-MM-DD.' });
    if (kind === 'contacts' && row.identification && !['pasaporte', 'passport'].includes(normalize(row.id_type))) {
      try { assertValidIdentification(row.identification, ['cedula', 'cédula'].includes(normalize(row.id_type)) || /^\d{11}$/.test(normalizeIdentification(row.identification)) ? 'Cédula' : 'RNC'); }
      catch (error) { errors.push({ column: 'identification', message: error.message }); }
    }
    if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) errors.push({ column: 'email', message: 'El correo no es válido.' });
    for (const field of ['price', 'cost', 'quantity', 'balance']) if (row[field] !== undefined && row[field] !== '') {
      try { numeric(row[field], field); } catch (error) { errors.push({ column: field, message: error.message }); }
    }
    const natural = kind === 'contacts' ? normalizeIdentification(row.identification) : String(row.reference || '').trim().toLowerCase();
    if (natural && seen.has(natural)) errors.push({ column: kind === 'contacts' ? 'identification' : 'reference', message: 'Valor duplicado dentro del archivo.' });
    if (natural) seen.add(natural);
    if (kind === 'contacts' && natural && get('SELECT 1 FROM contacts WHERE company_id=? AND identification=?', cid, normalizeIdentification(row.identification))) {
      row._existing = true;
    }
    if (kind === 'products' && natural && get('SELECT 1 FROM items WHERE company_id=? AND reference=?', cid, row.reference)) row._existing = true;
    if (['opening_receivables', 'opening_payables'].includes(kind) && row.identification && row.number && !get('SELECT 1 FROM contacts WHERE company_id=? AND identification=?', cid, normalizeIdentification(row.identification)))
      errors.push({ column: 'identification', message: 'No existe un cliente o proveedor con esa identificación en esta empresa.' });
    return { row, errors };
  });
}

const templates = {
  contacts: ['nombre,tipo,identificacion,correo,telefono,direccion', 'Contacto de ejemplo,cliente,000000000,cliente@example.invalid,,"Dirección de ejemplo"'],
  products: ['nombre,referencia,precio,costo,existencia', 'Artículo de ejemplo,ART-001,100,60,5'],
  stock: ['referencia,almacen,existencia,costo', 'ART-001,Principal,5,60'],
  banks: ['nombre,fecha,saldo', 'Cuenta principal,2026-01-01,10000'],
  opening_receivables: ['identificacion,fecha,numero,saldo', '000000000,2026-01-01,AP-EJEMPLO,2500'],
  opening_payables: ['identificacion,fecha,numero,saldo', '000000000,2026-01-01,CP-EJEMPLO,1200'],
};

importCenter.get('/import-center/templates/:kind', h((req, res) => {
  const lines = templates[req.params.kind];
  if (!lines) throw new HttpError(404, 'No existe una plantilla para ese tipo de importación.');
  res.json({ filename: `plantilla-${req.params.kind}.csv`, csv: `\uFEFF${lines.join('\n')}\n` });
}));

importCenter.get('/import-center/onboarding', h((req, res) => {
  const state = get('SELECT state,completed FROM onboarding_state WHERE company_id=?', req.cid);
  res.json(state ? { ...JSON.parse(state.state), completed: Boolean(state.completed) } : { completed: false, steps: {} });
}));

importCenter.put('/import-center/onboarding', h((req, res) => {
  const current = get('SELECT state FROM onboarding_state WHERE company_id=?', req.cid);
  const state = { ...(current ? JSON.parse(current.state) : {}), ...(req.body || {}) };
  const requiredSteps = ['company', 'numbering', 'import', 'team', 'invoice'];
  const completed = requiredSteps.every((key) => Boolean(state.steps?.[key]));
  tx(() => run(`INSERT INTO onboarding_state(company_id,state,completed,updated_at) VALUES(?,?,?,datetime('now'))
    ON CONFLICT(company_id) DO UPDATE SET state=excluded.state,completed=excluded.completed,updated_at=excluded.updated_at`, req.cid, JSON.stringify(state), completed ? 1 : 0));
  res.json({ ...state, completed });
}));

importCenter.post('/import-center/preview', h((req, res) => {
  const { kind } = req.body || {};
  if (!templates[kind]) throw new HttpError(400, 'Tipo de importación no válido.');
  const parsed = sourceRows(req.body || {});
  const validated = validateRows(req.cid, kind, parsed.rows);
  const errors = validated.flatMap(({ row, errors }) => errors.map((error) => ({ row: row._row, ...error })));
  res.json({ kind, rows: validated.length, valid: validated.filter((item) => !item.errors.length).length,
    invalid: validated.filter((item) => item.errors.length).length, columns: parsed.columns,
    mapping: Object.fromEntries(parsed.columns.map((key) => [key, key])), preview: validated.slice(0, 10).map(({ row, errors: rowErrors }) => ({ ...row, errors: rowErrors })), errors });
}));

function remember(batchId, cid, table, id, before = null) {
  insert('import_batch_rows', { batch_id: batchId, company_id: cid, table_name: table, record_id: id, action: before ? 'updated' : 'created', before_json: before ? JSON.stringify(before) : null });
}

function applyRow(cid, batchId, kind, row, userId) {
  if (kind === 'contacts') {
    const idno = normalizeIdentification(row.identification);
    const existing = idno ? get('SELECT * FROM contacts WHERE company_id=? AND identification=?', cid, idno) : null;
    const idType = row.id_type ? String(row.id_type).trim() : (/^\d{11}$/.test(idno) ? 'Cédula' : 'RNC');
    const identification = ['rnc', 'cedula'].includes(normalize(idType)) ? idno : String(row.identification || '').trim();
    const values = { company_id: cid, name: String(row.name).trim(), id_type: idType, identification: identification || null, email: row.email || null, phone: row.phone || null, address: row.address || null, is_client: normalize(row.type) !== 'proveedor' ? 1 : 0, is_provider: normalize(row.type) === 'proveedor' ? 1 : 0 };
    if (existing) { remember(batchId, cid, 'contacts', existing.id, existing); run('UPDATE contacts SET name=?,id_type=?,email=?,phone=?,address=?,is_client=?,is_provider=? WHERE id=? AND company_id=?', values.name, values.id_type, values.email, values.phone, values.address, values.is_client, values.is_provider, existing.id, cid); }
    else remember(batchId, cid, 'contacts', insert('contacts', values));
  } else if (kind === 'products') {
    const reference = String(row.reference || '').trim(); const existing = reference ? get('SELECT * FROM items WHERE company_id=? AND reference=?', cid, reference) : null;
    const itemType = normalize(row.item_type) === 'servicio' || normalize(row.item_type) === 'service' ? 'service' : 'product';
    const values = { name: String(row.name).trim(), reference: reference || null, price: numeric(row.price || 0, 'Precio'), cost: numeric(row.cost || 0, 'Costo') };
    let itemId;
    if (existing) { itemId = existing.id; remember(batchId, cid, 'items', itemId, existing); run('UPDATE items SET name=?,price=?,cost=? WHERE id=? AND company_id=?', values.name, values.price, values.cost, itemId, cid); }
    else { itemId = insert('items', { company_id: cid, type: itemType, track_inventory: itemType === 'product' ? 1 : 0, allow_negative: 0, ...values }); remember(batchId, cid, 'items', itemId); }
    const quantity = row.quantity ? numeric(row.quantity, 'Existencia') : 0;
    if (quantity > 0 && itemType === 'product' && !existing) {
      const warehouse = get('SELECT id FROM warehouses WHERE company_id=? AND is_default=1', cid);
      if (!warehouse) throw new HttpError(400, 'No existe un almacén predeterminado para registrar existencias.');
      const ref = Date.now() * 1000 + Number(row._row || 0);
      const movementId = insert('inventory_movements', { company_id: cid, item_id: itemId, date: today(), quantity, unit_cost: values.cost, ref_type: 'adjustment', ref_id: ref, note: 'Cantidad inicial importada', warehouse_id: warehouse.id });
      touchActivity(cid, 'inventory', { significant: true });
      recordActivity(cid, 'first_inventory', { module: 'inventory', dedupeKey: 'milestone:first_inventory' });
      remember(batchId, cid, 'inventory_movements', movementId);
      post(cid, 'adjustment', ref);
      for (const entry of all("SELECT id FROM journal_entries WHERE company_id=? AND ref_type='adjustment' AND ref_id=?", cid, ref)) remember(batchId, cid, 'journal_entries', entry.id);
    }
  } else if (kind === 'stock') {
    const item = get('SELECT id,cost FROM items WHERE company_id=? AND reference=?', cid, String(row.reference || '').trim());
    if (!item) throw new HttpError(400, `No existe el artículo ${row.reference}.`);
    const warehouse = get('SELECT id FROM warehouses WHERE company_id=? AND name=? COLLATE NOCASE', cid, row.warehouse || 'Principal') || get('SELECT id FROM warehouses WHERE company_id=? AND is_default=1', cid);
    if (!warehouse) throw new HttpError(400, 'No existe un almacén para registrar existencias.');
    const ref = -insert('inventory_adjustments', { company_id: cid, warehouse_id: warehouse.id, number: `IMP-${Date.now()}-${row._row}`, date: today(), reason: 'Existencia inicial', created_by: userId });
    const movementId = insert('inventory_movements', { company_id: cid, item_id: item.id, date: today(), quantity: numeric(row.quantity, 'Existencia'), unit_cost: numeric(row.cost || item.cost, 'Costo'), ref_type: 'adjustment', ref_id: ref, note: 'Importación inicial', warehouse_id: warehouse.id });
    touchActivity(cid, 'inventory', { significant: true });
    recordActivity(cid, 'first_inventory', { module: 'inventory', dedupeKey: 'milestone:first_inventory' });
    remember(batchId, cid, 'inventory_movements', movementId);
    post(cid, 'adjustment', ref);
    remember(batchId, cid, 'inventory_adjustments', -ref);
    for (const entry of all("SELECT id FROM journal_entries WHERE company_id=? AND ref_type='adjustment' AND ref_id=?", cid, ref)) remember(batchId, cid, 'journal_entries', entry.id);
  } else if (kind === 'banks') {
    const amount = numeric(row.balance, 'Saldo');
    const existing = get('SELECT * FROM bank_accounts WHERE company_id=? AND name=? COLLATE NOCASE', cid, row.name);
    let accountId;
    if (existing) { accountId = existing.id; remember(batchId, cid, 'bank_accounts', accountId, existing); run('UPDATE bank_accounts SET initial_balance=?,initial_date=? WHERE id=? AND company_id=?', amount, row.date || today(), accountId, cid); }
    else { accountId = insert('bank_accounts', { company_id: cid, name: String(row.name).trim(), initial_balance: amount, initial_date: row.date || today() }); remember(batchId, cid, 'bank_accounts', accountId); }
    post(cid, 'bank_opening', accountId);
    for (const entry of all("SELECT id FROM journal_entries WHERE company_id=? AND ref_type='bank_opening' AND ref_id=?", cid, accountId)) remember(batchId, cid, 'journal_entries', entry.id);
  } else {
    const contact = get('SELECT id FROM contacts WHERE company_id=? AND identification=?', cid, normalizeIdentification(row.identification));
    if (!contact) throw new HttpError(400, `No existe un cliente o proveedor con la identificación ${row.identification}.`);
    const amount = numeric(row.balance, 'Saldo'); const date = row.date || today(); const number = String(row.number || '').trim();
    const sales = kind === 'opening_receivables';
    const table = sales ? 'sales_docs' : 'purchase_docs';
    const existing = get(`SELECT * FROM ${table} WHERE company_id=? AND contact_id=? AND number=? AND doc_type=? AND notes='Documento de saldo inicial' AND status<>'void'`, cid, contact.id, number, sales ? 'invoice' : 'bill');
    const docValues = { subtotal: amount, total: amount, date, notes: 'Documento de saldo inicial' };
    let id;
    if (existing) {
      id = existing.id;
      remember(batchId, cid, table, id, existing);
      run(`UPDATE ${table} SET subtotal=?,total=?,date=?,notes=? WHERE id=? AND company_id=?`, amount, amount, date, docValues.notes, id, cid);
    } else {
      id = insert(table, { company_id: cid, doc_type: sales ? 'invoice' : 'bill', number, contact_id: contact.id, date, status: 'open', subtotal: amount, total: amount, paid: 0, notes: docValues.notes, created_by: userId });
    }
    const linesTable = sales ? 'sales_doc_lines' : 'purchase_doc_lines';
    const line = get(`SELECT * FROM ${linesTable} WHERE doc_id=? AND description='Saldo inicial' ORDER BY id LIMIT 1`, id);
    const lineValues = { description: 'Saldo inicial', quantity: 1, price: amount, subtotal: amount, total: amount, tax_rate: 0, tax_amount: 0 };
    if (line) {
      remember(batchId, cid, linesTable, line.id, line);
      run(`UPDATE ${linesTable} SET description=?,quantity=1,price=?,subtotal=?,total=?,tax_rate=0,tax_amount=0 WHERE id=?`, lineValues.description, amount, amount, amount, line.id);
    } else insert(linesTable, { doc_id: id, ...lineValues });
    if (!existing) remember(batchId, cid, table, id);
    post(cid, sales ? 'sales' : 'purchase', id);
    for (const entry of all('SELECT id FROM journal_entries WHERE company_id=? AND ref_type=? AND ref_id=?', cid, sales ? 'sales' : 'purchase', id)) remember(batchId, cid, 'journal_entries', entry.id);
  }
}

importCenter.post('/import-center/confirm', h((req, res) => {
  const { kind, filename = null } = req.body || {};
  if (!templates[kind]) throw new HttpError(400, 'Tipo de importación no válido.');
  const { rows } = sourceRows(req.body || {});
  const validated = validateRows(req.cid, kind, rows);
  const accepted = validated.filter((entry) => !entry.errors.length);
  const batchId = tx(() => {
    const errors = validated.flatMap(({ row, errors: rowErrors }) => rowErrors.map((error) => ({ row: row._row, ...error })));
    const id = insert('import_batches', { company_id: req.cid, user_id: req.user.id, kind, filename, rows_ok: accepted.length, rows_skipped: rows.length - accepted.length, status: 'applied', errors_json: JSON.stringify(errors) });
    for (const { row } of accepted) applyRow(req.cid, id, kind, row, req.user.id);
    return id;
  });
  res.status(201).json({ id: batchId, rows_ok: accepted.length, rows_skipped: rows.length - accepted.length });
}));

importCenter.get('/import-center/batches', h((req, res) => {
  const cap = listHardCap();
  const total = get('SELECT COUNT(*) count FROM import_batches WHERE company_id=?', req.cid).count;
  const rows = all('SELECT id,kind,filename,rows_ok,rows_skipped,status,created_at,undone_at FROM import_batches WHERE company_id=? ORDER BY id DESC LIMIT ?', req.cid, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/import-center/batches', companyId: req.cid, limit: cap });
  res.json(rows);
}));

// El permiso depende del tipo del lote; el middleware global no conoce el id del lote, así que se comprueba aquí.
function assertBatchKindAllowed(req, kind) {
  if (['opening_receivables', 'opening_payables'].includes(kind) && req.user.role !== 'admin') throw new HttpError(403, 'Solo un administrador puede gestionar saldos iniciales.');
  const module = kind === 'contacts' ? 'contacts' : kind === 'banks' ? 'banks' : ['opening_receivables', 'opening_payables'].includes(kind) ? 'accounting' : 'inventory';
  if (req.user.role !== 'admin' && resolvePermissions(req.user)[module] !== 'write') throw new HttpError(403, 'No tienes permiso para esta sección.');
}

importCenter.post('/import-center/batches/:id/undo', h((req, res) => {
  const batch = get('SELECT * FROM import_batches WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!batch || batch.status !== 'applied') throw new HttpError(404, 'No se encontró un lote activo.');
  assertBatchKindAllowed(req, batch.kind);
  const rows = all('SELECT * FROM import_batch_rows WHERE batch_id=? AND company_id=? ORDER BY id DESC', batch.id, req.cid);
  for (const row of rows) if (row.table_name === 'contacts' && row.action === 'created' && get('SELECT 1 FROM sales_docs WHERE company_id=? AND contact_id=? UNION SELECT 1 FROM purchase_docs WHERE company_id=? AND contact_id=?', req.cid, row.record_id, req.cid, row.record_id))
    throw new HttpError(409, 'No se puede deshacer: un cliente o proveedor del lote ya tiene documentos.');
  for (const row of rows) if (row.table_name === 'items' && row.action === 'created' && get('SELECT 1 FROM sales_doc_lines WHERE item_id=? UNION SELECT 1 FROM purchase_doc_lines WHERE item_id=?', row.record_id, row.record_id))
    throw new HttpError(409, 'No se puede deshacer: un artículo del lote ya se usa en documentos.');
  tx(() => {
    for (const row of rows) {
      if (row.action === 'updated' && row.before_json) {
        const previous = JSON.parse(row.before_json); const fields = Object.keys(previous).filter((key) => key !== 'id' && key !== 'company_id');
        if (['sales_doc_lines', 'purchase_doc_lines'].includes(row.table_name)) {
          const parent = row.table_name === 'sales_doc_lines' ? 'sales_docs' : 'purchase_docs';
          run(`UPDATE ${row.table_name} SET ${fields.map((field) => `${field}=?`).join(',')} WHERE id=? AND doc_id IN (SELECT id FROM ${parent} WHERE company_id=?)`, ...fields.map((field) => previous[field]), row.record_id, req.cid);
        } else run(`UPDATE ${row.table_name} SET ${fields.map((field) => `${field}=?`).join(',')} WHERE id=? AND company_id=?`, ...fields.map((field) => previous[field]), row.record_id, req.cid);
      } else if (row.table_name === 'inventory_movements') run('DELETE FROM inventory_movements WHERE id=? AND company_id=?', row.record_id, req.cid);
      else run(`DELETE FROM ${row.table_name} WHERE id=? AND company_id=?`, row.record_id, req.cid);
    }
    for (const row of rows.filter((entry) => entry.action === 'updated')) {
      if (row.table_name === 'sales_docs') post(req.cid, 'sales', row.record_id);
      if (row.table_name === 'purchase_docs') post(req.cid, 'purchase', row.record_id);
      if (row.table_name === 'bank_accounts') post(req.cid, 'bank_opening', row.record_id);
    }
    run("UPDATE import_batches SET status='undone',undone_at=datetime('now') WHERE id=? AND company_id=?", batch.id, req.cid);
  });
  res.json({ ok: true });
}));

importCenter.get('/import-center/batches/:id/errors.csv', h((req, res) => {
  const batch = get('SELECT id,kind,errors_json FROM import_batches WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!batch) throw new HttpError(404, 'No se encontró el lote.');
  assertBatchKindAllowed(req, batch.kind);
  const safe = (value) => { const text = String(value ?? ''); return /^[=+\-@]/.test(text) ? `'${text}` : text; };
  const lines = ['fila,columna,error', ...JSON.parse(batch.errors_json || '[]').map((error) => [error.row, safe(error.column), safe(error.message)].map((value) => `"${String(value).replace(/"/g, '""')}"`).join(','))];
  res.type('text/csv').send(`\uFEFF${lines.join('\n')}\n`);
}));

