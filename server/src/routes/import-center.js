import { isoDate, boundedNumber } from '../module-validation.js';
import { createOpeningDraft } from './opening-balances.js';
import { auditLog } from '../audit-log.js';
import { boundedAuditPayload, derivedSnapshot } from '../audit-snapshot.js';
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
  due_date: ['vencimiento'], original_amount: ['importe_original'], source_doc_type: ['tipo_origen'], source_currency: ['moneda'], source_exchange_rate: ['tasa'],
  name: [
    'nombre', 'name', 'razon_social', 'cliente', 'proveedor', 'nombre_comercial',
    'nombre_del_cliente', 'nombre_del_proveedor', 'nombre_del_producto', 'nombre_de_la_cuenta',
    'contacto', 'tercero', 'nombre_o_razon_social', 'nombre_razon_social', 'producto_servicio',
    'cuenta', 'cuenta_bancaria', 'banco'
  ],
  identification: [
    'identificacion', 'rnc', 'cedula', 'documento', 'numero_de_identificacion',
    'nit', 'nit_cedula', 'identificacion_del_cliente', 'identificacion_del_proveedor',
    'rnc_cedula', 'rnc_o_cedula', 'cedula_o_rnc', 'rnc_cliente', 'rnc_proveedor', 'cedula_rnc',
    'no_documento', 'no_identificacion'
  ],
  id_type: [
    'tipo_identificacion', 'tipo_documento', 'id_type', 'tipo_de_identificacion',
    'tipo_de_documento', 'tipo_doc', 'tipo_id'
  ],
  email: [
    'correo', 'email', 'e_mail', 'correo_electronico', 'email_contacto', 'e_mail_contacto',
    'correo_del_cliente', 'correo_del_proveedor'
  ],
  phone: [
    'telefono', 'celular', 'phone', 'telefono_1', 'telefono_2', 'telefono_principal',
    'telefono_movil', 'movil', 'tel', 'whatsapp', 'fax'
  ],
  address: [
    'direccion', 'address', 'direccion_principal', 'domicilio', 'ubicacion', 'direccion_de_entrega'
  ],
  city: [
    'ciudad', 'city', 'municipio', 'provincia', 'sector', 'pais'
  ],
  reference: [
    'referencia', 'sku', 'codigo', 'codigo_producto', 'item', 'codigo_de_barra',
    'codigo_de_producto', 'referencia_sku', 'codigo_item'
  ],
  price: [
    'precio', 'precio_de_venta', 'price', 'precio_1', 'precio_general', 'precio_unitario',
    'valor_unitario', 'precio_base'
  ],
  cost: [
    'costo', 'cost', 'costo_inicial', 'costo_promedio', 'costo_unitario', 'costo_de_compra'
  ],
  quantity: [
    'existencia', 'cantidad', 'stock', 'inventario_inicial', 'inventario_disponible',
    'cantidad_inicial', 'existencia_actual', 'unidades', 'stock_actual'
  ],
  warehouse: [
    'almacen', 'warehouse', 'bodega', 'sucursal', 'deposito', 'almacen_principal'
  ],
  item_type: [
    'tipo_item', 'tipo_producto', 'item_type', 'tipo_de_producto', 'tipo_de_item',
    'categoria_de_producto', 'tipo', 'categoria'
  ],
  date: [
    'fecha', 'date', 'fecha_de_emision', 'fecha_emision', 'fecha_de_factura',
    'fecha_factura', 'fecha_inicial', 'fecha_de_creacion', 'fecha_apertura', 'fecha_y_hora'
  ],
  number: [
    'numero', 'numero_documento', 'factura', 'numero_de_factura', 'consecutivo',
    'folio', 'ncf', 'numero_factura', 'factura_proveedor', 'doc_numero'
  ],
  balance: [
    'saldo', 'monto', 'balance', 'saldo_pendiente', 'por_cobrar', 'por_pagar',
    'total_por_cobrar', 'total_por_pagar', 'balance_pendiente', 'saldo_inicial', 'monto_pendiente',
    'valor', 'total'
  ],
  type: [
    'tipo', 'tipo_contacto', 'tipo_de_contacto', 'es_cliente', 'es_proveedor', 'clasificacion'
  ],
  notes: [
    'notas', 'nota', 'observaciones', 'observacion', 'descripcion', 'asociaciones', 'detalle'
  ],
};
const normalize = (value) => String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s/-]+/g, '_');

function resolveAlias(header, kind) {
  const norm = normalize(header);
  if (kind === 'banks') {
    if (['cuenta', 'nombre_de_la_cuenta', 'banco'].includes(norm)) return 'name';
    if (['cliente', 'tercero'].includes(norm)) return 'contact';
    if (['valor', 'monto', 'saldo', 'saldo_inicial'].includes(norm)) return 'balance';
  }
  if (kind === 'products') {
    if (['producto_servicio', 'articulo', 'producto'].includes(norm)) return 'name';
    if (['costo_promedio', 'costo_unitario', 'costo'].includes(norm)) return 'cost';
    if (['categoria', 'tipo_producto'].includes(norm)) return 'item_type';
    if (norm === 'total') return 'total';
  }
  if (kind === 'contacts') {
    if (['nombre_razon_social', 'nombre_o_razon_social', 'cliente', 'proveedor'].includes(norm)) return 'name';
    if (['rnc_cedula', 'rnc_o_cedula', 'cedula_o_rnc'].includes(norm)) return 'identification';
    if (['tipo_de_identificacion', 'tipo_identificacion'].includes(norm)) return 'id_type';
  }
  return Object.keys(aliases).find((key) => aliases[key].includes(norm)) || norm;
}

function parseCsv(input, mapping = {}, kind = null) {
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
  const sourceColumns = headers.map((header) => resolveAlias(header, kind));
  const columns = sourceColumns.map((key) => mapping[key] || key);
  const rows = records.slice(1).map((cells, index) => {
    const entry = { _row: index + 2 };
    for (let i = 0; i < headers.length; i++) entry[headers[i]] = cells[i] || '';
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      const val = cells[i] || '';
      if (!entry[col] || val) entry[col] = val;
    }
    return entry;
  });
  if (rows.length > 5000) throw new HttpError(400, 'El archivo supera el límite de 5 000 filas.');
  return { rows, columns };
}

function sourceRows(body) {
  const parsed = rawSourceRows(body);
  for (const row of parsed.rows) if (row.date) row.date = toIsoDate(row.date);
  return parsed;
}

function rawSourceRows(body) {
  const kind = body.kind || null;
  if (typeof body.csv === 'string') return parseCsv(body.csv, body.mapping, kind);
  if (typeof body.xlsx === 'string') {
    let rows;
    try { rows = readXlsx(Buffer.from(body.xlsx, 'base64')); } catch (error) { throw new HttpError(400, error.message); }
    if (rows.length < 2) throw new HttpError(400, 'El XLSX debe incluir encabezados y filas.');
    const headers = rows[0].map(normalize);
    const sourceColumns = headers.map((header) => resolveAlias(header, kind));
    const columns = sourceColumns.map((key) => body.mapping?.[key] || key);
    const parsedRows = rows.slice(1).map((cells, index) => {
      const entry = { _row: index + 2 };
      for (let i = 0; i < headers.length; i++) entry[headers[i]] = cells[i] || '';
      for (let i = 0; i < columns.length; i++) {
        const col = columns[i];
        const val = cells[i] || '';
        if (!entry[col] || val) entry[col] = val;
      }
      return entry;
    });
    return { columns, rows: parsedRows };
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

function numeric(value, label, allowNegative = false) {
  const number = parseNumber(value);
  if (!Number.isFinite(number) || (!allowNegative && number < 0)) throw new HttpError(400, `${label} debe ser un número válido.`);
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
    const required = kind === 'products' ? [] : kind === 'stock' ? ['reference', 'quantity'] : kind === 'banks' ? ['name', 'balance'] : ['opening_receivables', 'opening_payables'].includes(kind) ? ['identification', 'date', 'number', 'balance'] : [];
    for (const field of required) if (String(row[field] ?? '').trim() === '') errors.push({ column: field, message: 'Este campo es obligatorio.' });
    if (row.date && !/^\d{4}-\d{2}-\d{2}$/.test(String(row.date))) errors.push({ column: 'date', message: 'La fecha debe tener el formato AAAA-MM-DD.' });
    if (kind === 'contacts' && row.identification && !['pasaporte', 'passport', 'otro', 'final', 'consumidor_final', 'sin_identificacion', 'ninguno'].includes(normalize(row.id_type))) {
      try {
        const normId = normalizeIdentification(row.identification);
        if (normId === '000000000') {
          row.id_type = 'Otro';
        } else {
          assertValidIdentification(row.identification, ['cedula', 'cédula'].includes(normalize(row.id_type)) || /^\d{11}$/.test(normId) ? 'Cédula' : 'RNC');
        }
      } catch (error) {
        // Una identificación inválida no se importa: alimenta los formatos 606/607. Solo el código genérico 000000000 pasa como «Otro».
        errors.push({ column: 'identification', message: error.message });
      }
    }
    if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) errors.push({ column: 'email', message: 'El correo no es válido.' });
    for (const field of ['price', 'cost', 'quantity', 'balance']) if (row[field] !== undefined && row[field] !== '') {
      try { numeric(row[field], field, kind === 'banks' && field === 'balance'); } catch (error) { errors.push({ column: field, message: error.message }); }
    }
    const natural = kind === 'contacts' ? normalizeIdentification(row.identification) : String(row.reference || '').trim().toLowerCase();
    if (natural && natural !== '000000000' && seen.has(natural)) errors.push({ column: kind === 'contacts' ? 'identification' : 'reference', message: 'Valor duplicado dentro del archivo.' });
    if (natural && natural !== '000000000') seen.add(natural);
    if (kind === 'contacts' && natural && natural !== '000000000' && get('SELECT 1 FROM contacts WHERE company_id=? AND identification=?', cid, normalizeIdentification(row.identification))) {
      row._existing = true;
    }
    if (kind === 'products' && natural && get('SELECT 1 FROM items WHERE company_id=? AND reference=?', cid, row.reference)) row._existing = true;
    if (['opening_receivables', 'opening_payables'].includes(kind) && row.identification && row.number && !get('SELECT 1 FROM contacts WHERE company_id=? AND identification=?', cid, normalizeIdentification(row.identification)))
      errors.push({ column: 'identification', message: 'No existe un cliente o proveedor con esa identificación en esta empresa.' });
    if (['opening_receivables', 'opening_payables'].includes(kind)) {
      const check = (column, fn) => { try { fn(); } catch (error) { errors.push({ column, message: error.message }); } };
      check('date', () => isoDate(row.date));
      check('balance', () => {
        const balance = boundedNumber(parseNumber(row.balance), 'Saldo', { min: 0.01 });
        const original = boundedNumber(parseNumber(row.original_amount || row.balance), 'Importe original', { min: 0.01 });
        if (balance > original) throw new HttpError(400, 'El saldo supera el importe original.');
      });
      check('due_date', () => {
        const due = isoDate(toIsoDate(row.due_date || row.date));
        if (due < row.date) throw new HttpError(400, 'El vencimiento es anterior al origen.');
      });
      check('identification', () => {
        const c = get('SELECT active,is_client,is_provider FROM contacts WHERE company_id=? AND identification=?', cid, normalizeIdentification(row.identification));
        if (!c?.active || !c[kind === 'opening_receivables' ? 'is_client' : 'is_provider']) throw new HttpError(400, 'El contacto debe estar activo y tener el rol correcto.');
      });
    }
    return { row, errors };
  });
}

const templates = {
  contacts: ['nombre,tipo,identificacion,correo,telefono,direccion', 'Contacto de ejemplo,cliente,000000000,cliente@example.invalid,,"Dirección de ejemplo"'],
  products: ['nombre,referencia,precio,costo,existencia', 'Artículo de ejemplo,ART-001,100,60,5'],
  stock: ['referencia,almacen,existencia,costo', 'ART-001,Principal,5,60'],
  banks: ['nombre,fecha,saldo', 'Cuenta principal,2026-01-01,10000'],
  opening_receivables: ['identificacion,fecha,numero,saldo,vencimiento,importe_original,tipo_origen,moneda,tasa', '000000000,2026-01-01,AP-EJEMPLO,2500,2026-01-31,2500,factura,DOP,1'],
  opening_payables: ['identificacion,fecha,numero,saldo,vencimiento,importe_original,tipo_origen,moneda,tasa', '000000000,2026-01-01,CP-EJEMPLO,1200,2026-01-31,1200,factura,DOP,1'],
};

const alegraTemplates = {
  contacts: [
    'Nombre,Tipo de identificación,Identificación,Correo electrónico,Teléfono 1,Dirección,Ciudad,Tipo',
    'Comercial Caribe SRL,RNC,131234567,contacto@caribe.com,8095550101,"Av. 27 de Febrero #100",Santo Domingo,Cliente',
    'Distribuidora Nacional,RNC,101000000,compras@distribuidora.com,8095550202,"Zona Industrial",Santiago,Proveedor',
  ],
  products: [
    'Nombre,Referencia,Precio de venta,Costo inicial,Inventario disponible,Tipo de producto',
    'Laptop Pro 15",LAP-001,45000,32000,10,Producto',
    'Mouse Óptico,MOU-002,850,450,25,Producto',
    'Servicio de Consultoría,SERV-001,2500,0,0,Servicio',
  ],
  opening_receivables: [
    'Identificación del cliente,Número de factura,Fecha de emisión,Saldo pendiente',
    '131234567,FAC-0001,2026-10-15,18500',
  ],
  opening_payables: [
    'Identificación del proveedor,Número de factura,Fecha de emisión,Saldo pendiente',
    '101000000,FAC-PROV-901,2026-10-10,12400',
  ],
  stock: [
    'Referencia,Almacén,Existencia,Costo',
    'LAP-001,Principal,10,32000',
  ],
  banks: [
    'Nombre de la cuenta,Fecha,Saldo inicial',
    'Banco Popular Dominicano,2026-10-01,150000',
  ],
};

importCenter.get('/import-center/templates/:kind', h((req, res) => {
  const isAlegra = req.query.preset === 'alegra';
  const lines = (isAlegra ? alegraTemplates[req.params.kind] : null) || templates[req.params.kind];
  if (!lines) throw new HttpError(404, 'No existe una plantilla para ese tipo de importación.');
  const filename = isAlegra ? `plantilla-alegra-${req.params.kind}.csv` : `plantilla-${req.params.kind}.csv`;
  res.json({ filename, csv: `\uFEFF${lines.join('\n')}\n` });
}));

importCenter.get('/import-center/migration-summary', h((req, res) => {
  const contactsCount = get('SELECT COUNT(*) c FROM contacts WHERE company_id=?', req.cid)?.c || 0;
  const clientsCount = get('SELECT COUNT(*) c FROM contacts WHERE company_id=? AND is_client=1', req.cid)?.c || 0;
  const providersCount = get('SELECT COUNT(*) c FROM contacts WHERE company_id=? AND is_provider=1', req.cid)?.c || 0;
  const itemsCount = get('SELECT COUNT(*) c FROM items WHERE company_id=? AND active=1', req.cid)?.c || 0;
  const stockMovements = get('SELECT COUNT(*) c FROM inventory_movements WHERE company_id=?', req.cid)?.c || 0;
  const receivables = get("SELECT COUNT(*) c, COALESCE(SUM(total-paid),0) s FROM sales_docs WHERE company_id=? AND doc_type='invoice' AND opening_batch_id IS NOT NULL AND status<>'void'", req.cid);
  const payables = get("SELECT COUNT(*) c, COALESCE(SUM(total-paid),0) s FROM purchase_docs WHERE company_id=? AND doc_type='bill' AND opening_batch_id IS NOT NULL AND status<>'void'", req.cid);
  const banksCount = get('SELECT COUNT(*) c FROM bank_accounts WHERE company_id=? AND active=1', req.cid)?.c || 0;
  const lastBatch = get('SELECT id,kind,filename,rows_ok,rows_skipped,created_at FROM import_batches WHERE company_id=? ORDER BY id DESC LIMIT 1', req.cid);
  res.json({
    contacts: { total: contactsCount, clients: clientsCount, providers: providersCount },
    items: { total: itemsCount, stockEntries: stockMovements },
    receivables: { count: receivables?.c || 0, total: receivables?.s || 0 },
    payables: { count: payables?.c || 0, total: payables?.s || 0 },
    banks: { count: banksCount },
    lastBatch,
  });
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
    const existing = idno && idno !== '000000000' ? get('SELECT * FROM contacts WHERE company_id=? AND identification=?', cid, idno) : null;
    const idType = row.id_type ? String(row.id_type).trim() : (/^\d{11}$/.test(idno) ? 'Cédula' : (idno ? 'RNC' : 'Otro'));
    const identification = ['rnc', 'cedula'].includes(normalize(idType)) ? idno : String(row.identification || '').trim();
    const normType = normalize(row.type);
    const isClient = normType === 'proveedor' ? 0 : 1;
    const isProvider = normType === 'proveedor' || normType.includes('proveedor') || normType === 'ambos' ? 1 : 0;
    const phone = [row.phone, row.celular, row.telefono_1, row.telefono_2].filter(Boolean).map((s) => String(s).trim()).find(Boolean) || null;
    const addressCombined = [row.address, row.city, row.municipio, row.provincia].filter(Boolean).map((s) => String(s).trim()).filter((v, i, a) => a.indexOf(v) === i).join(', ') || null;
    const values = { company_id: cid, name: String(row.name).trim(), id_type: idType, identification: identification || null, email: row.email || null, phone, address: addressCombined, is_client: isClient, is_provider: isProvider };
    if (existing) { remember(batchId, cid, 'contacts', existing.id, existing); run('UPDATE contacts SET name=?,id_type=?,email=?,phone=?,address=?,is_client=?,is_provider=? WHERE id=? AND company_id=?', values.name, values.id_type, values.email, values.phone, values.address, values.is_client, values.is_provider, existing.id, cid); }
    else remember(batchId, cid, 'contacts', insert('contacts', values));
  } else if (kind === 'products') {
    const reference = String(row.reference || '').trim(); const existing = reference ? get('SELECT * FROM items WHERE company_id=? AND reference=?', cid, reference) : null;
    const itemType = normalize(row.item_type) === 'servicio' || normalize(row.item_type) === 'service' ? 'service' : 'product';
    const cost = row.cost !== undefined && row.cost !== '' ? numeric(row.cost, 'Costo') : 0;
    const price = row.price !== undefined && row.price !== '' ? numeric(row.price, 'Precio') : cost;
    const quantity = row.quantity ? numeric(row.quantity, 'Existencia') : 0;
    const allowNegative = 0;
    const values = { name: String(row.name).trim(), reference: reference || null, price, cost };
    let itemId;
    if (existing) { itemId = existing.id; remember(batchId, cid, 'items', itemId, existing); run('UPDATE items SET name=?,price=?,cost=?,allow_negative=MAX(allow_negative,?) WHERE id=? AND company_id=?', values.name, values.price, values.cost, allowNegative, itemId, cid); }
    else { itemId = insert('items', { company_id: cid, type: itemType, track_inventory: itemType === 'product' ? 1 : 0, allow_negative: allowNegative, ...values }); remember(batchId, cid, 'items', itemId); }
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
  }
}

importCenter.post('/import-center/confirm', h((req, res) => {
  const { kind, filename = null } = req.body || {};
  if (!templates[kind]) throw new HttpError(400, 'Tipo de importación no válido.');
  const { rows } = sourceRows(req.body || {});
  const validated = validateRows(req.cid, kind, rows);
  const accepted = validated.filter((entry) => !entry.errors.length);
  let openingBatchId;
  const batchId = tx(() => {
    const errors = validated.flatMap(({ row, errors: rowErrors }) => rowErrors.map((error) => ({ row: row._row, ...error })));
    const id = insert('import_batches', { company_id: req.cid, user_id: req.user.id, kind, filename, rows_ok: accepted.length, rows_skipped: rows.length - accepted.length, status: 'applied', errors_json: JSON.stringify(errors) });
    assertBatchKindAllowed(req, kind);
    if (['opening_receivables', 'opening_payables'].includes(kind)) {
      openingBatchId = createOpeningDraft(req.cid, req.user.id, { kind: kind === 'opening_receivables' ? 'receivable' : 'payable', cut_off_date: req.body.cut_off_date || today() });
      const lines = accepted.map(({ row }) => ({
        contact_id: get('SELECT id FROM contacts WHERE company_id=? AND identification=?', req.cid, normalizeIdentification(row.identification)).id,
        source_reference: String(row.number).trim(), source_date: row.date,
        due_date: toIsoDate(row.due_date || row.date), source_doc_type: row.source_doc_type || 'factura',
        balance: numeric(row.balance, 'Saldo'), original_amount: numeric(row.original_amount || row.balance, 'Importe original'),
        source_currency: row.source_currency || null, source_exchange_rate: row.source_exchange_rate ? numeric(row.source_exchange_rate, 'Tasa') : null,
      }));
      run('UPDATE opening_balance_batches SET draft_lines_json=? WHERE company_id=? AND id=?', JSON.stringify(lines), req.cid, openingBatchId);
      remember(id, req.cid, 'opening_balance_batches', openingBatchId);
    } else for (const { row } of accepted) applyRow(req.cid, id, kind, row, req.user.id);
    return id;
  });
  res.status(201).json({ opening_batch_id: openingBatchId, id: batchId, rows_ok: accepted.length, rows_skipped: rows.length - accepted.length });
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
  for (const row of rows) if (row.table_name === 'opening_balance_batches') {
    const opening = get('SELECT status FROM opening_balance_batches WHERE company_id=? AND id=?', req.cid, row.record_id);
    if (opening && opening.status !== 'draft') throw new HttpError(409, 'Usa el reverso desde Saldos iniciales.');
  }
  for (const row of rows) if (row.table_name === 'contacts' && row.action === 'created' && get('SELECT 1 FROM sales_docs WHERE company_id=? AND contact_id=? UNION SELECT 1 FROM purchase_docs WHERE company_id=? AND contact_id=?', req.cid, row.record_id, req.cid, row.record_id))
    throw new HttpError(409, 'No se puede deshacer: un cliente o proveedor del lote ya tiene documentos.');
  for (const row of rows) if (row.table_name === 'items' && row.action === 'created' && get('SELECT 1 FROM sales_doc_lines WHERE item_id=? UNION SELECT 1 FROM purchase_doc_lines WHERE item_id=?', row.record_id, row.record_id))
    throw new HttpError(409, 'No se puede deshacer: un artículo del lote ya se usa en documentos.');
  tx(() => {
    const before = boundedAuditPayload({ ...batch,
      inventory_movements: rows.filter((r) => r.table_name === 'inventory_movements' && !(r.action === 'updated' && r.before_json))
        .map((r) => get('SELECT * FROM inventory_movements WHERE company_id=? AND id=?', req.cid, r.record_id)).filter(Boolean),
      documents: rows.filter((r) => ['sales_docs', 'purchase_docs', 'bank_accounts'].includes(r.table_name)).map((r) => ({
        table: r.table_name, id: r.record_id, derived: derivedSnapshot(req.cid, [{
          refType: r.table_name === 'sales_docs' ? 'sales' : r.table_name === 'purchase_docs' ? 'purchase' : 'bank_opening', refId: r.record_id }]) })) });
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
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'undone', entity: 'import', entityId: batch.id,
      before, after: boundedAuditPayload({ id: batch.id, status: 'undone' }) });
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

