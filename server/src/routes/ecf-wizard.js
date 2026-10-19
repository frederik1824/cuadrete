/**
 * Asistente de habilitación manual como emisor electrónico (e-CF) ante la DGII.
 *
 * Asistente manual de habilitación: 6 pasos y 13 sub-pasos
 * (postulación → pruebas de simulación → representaciones impresas → URL de producción →
 * declaración jurada → roles y NCF). Las acciones en el portal de la DGII las hace el usuario;
 * aquí se le entregan los datos a copiar, se firman sus XML con el certificado de la empresa y se
 * generan los comprobantes de simulación (XML firmado y representación impresa en PDF).
 */
import { Router } from 'express';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { all, get, run, tx } from '../db.js';
import { h, HttpError, round2 } from '../lib.js';
import { encryptSecret } from '../secrets.js';
import { requireAdmin } from './auth.js';
import { ddmmyyyy, loadCertificate, n2, nowDGII, settingsOf, signXml, tag, timbreUrl } from './ecf.js';

export const ecfWizard = Router();

/** Sub-pasos del asistente en el orden configurado. */
export const SUBSTEPS = [
  'postulation-creation', 'postulation-sign-and-send', 'postulation-validation',
  'test-data-creation', 'ecf-simulation-tests-send', 'consumption-invoice-send',
  'printed-representations-send', 'printed-representations-validation',
  'production-services-urls',
  'sworn-declaration-creation', 'sworn-declaration-sign-and-send',
  'roles-assignment', 'ncf-creation',
];

// Sub-pasos que exigen que el usuario confirme haber hecho la acción en el portal de la DGII
const NEEDS_CONFIRMATION = {
  'postulation-sign-and-send': 'Confirma haber enviado el documento de postulación firmado a la DGII.',
  'postulation-validation': 'Confirma que la DGII aceptó tu postulación.',
  'ecf-simulation-tests-send': 'Confirma que la DGII recibió tus pruebas de simulación.',
  'consumption-invoice-send': 'Confirma que subiste con éxito la factura al portal de la DGII.',
  'printed-representations-validation': 'Confirma que la DGII ya aprobó las representaciones impresas enviadas.',
  'sworn-declaration-sign-and-send': 'Confirma haber enviado el documento de declaración jurada firmado a la DGII.',
  'roles-assignment': 'Por favor delega los roles al representante legal para continuar.',
};
// Sub-pasos que exigen haber firmado un XML antes de continuar
const NEEDS_SIGNATURE = { 'postulation-sign-and-send': 'postulation', 'sworn-declaration-sign-and-send': 'affidavit' };

const TAX_RATES = { none: null, itbis18: 18, itbis16: 16, itbis0: 0 };

/** Comprobantes del set de simulación y su representación impresa. */
export const SIMULATION_DOCS = [
  { key: 'E31', tipo: '31', seq: 1, label: 'Representación para comprobante tipo 31', title: 'Factura de crédito fiscal electrónica' },
  { key: 'E32', tipo: '32', seq: 1, label: 'Representación para comprobante tipo 32 >= RD$250mil', title: 'Factura de consumo electrónica', large: true },
  { key: 'E32-FC', tipo: '32', seq: 2, label: 'Representación para comprobante tipo 32 < RD$250mil', title: 'Factura de consumo electrónica' },
  { key: 'E33', tipo: '33', seq: 1, label: 'Representación para comprobante tipo 33', title: 'Nota de débito electrónica', ref: true },
  { key: 'E34', tipo: '34', seq: 1, label: 'Representación para comprobante tipo 34', title: 'Nota de crédito electrónica', ref: true },
  { key: 'E41', tipo: '41', seq: 1, label: 'Representación para comprobante tipo 41', title: 'Comprobante electrónico de compras' },
  { key: 'E43', tipo: '43', seq: 1, label: 'Representación para comprobante tipo 43', title: 'Comprobante electrónico para gastos menores', indicator: 4, noBuyer: true },
  { key: 'E44', tipo: '44', seq: 1, label: 'Representación para comprobante tipo 44', title: 'Comprobante electrónico para regímenes especiales', indicator: 4 },
  { key: 'E45', tipo: '45', seq: 1, label: 'Representación para comprobante tipo 45', title: 'Comprobante electrónico gubernamental' },
  { key: 'E46', tipo: '46', seq: 1, label: 'Representación para comprobante tipo 46', title: 'Comprobante electrónico para exportaciones', indicator: 3 },
  { key: 'E47', tipo: '47', seq: 1, label: 'Representación para comprobante tipo 47', title: 'Comprobante electrónico para pagos al exterior', indicator: 4, noBuyer: true },
];

const emptyState = () => ({
  current: SUBSTEPS[0], completed: [], signed: {}, test_item: null, ncf_configured: [], started_at: new Date().toISOString(), finished_at: null,
});

function stateOf(cid) {
  const raw = get('SELECT ecf_wizard FROM companies WHERE id=?', cid)?.ecf_wizard;
  if (!raw) return emptyState();
  try { return { ...emptyState(), ...JSON.parse(raw) }; } catch { return emptyState(); }
}
const saveState = (cid, s) => run('UPDATE companies SET ecf_wizard=? WHERE id=?', JSON.stringify(s), cid);

const rncOf = (company) => (company.rnc || '').replace(/\D/g, '');

/** Datos que el usuario copia en el portal de la DGII (Emisor Electrónico → Crear postulación). */
function providerData(req, company) {
  const base = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const serviceUrl = `${base}/api/public/ecf/${rncOf(company) || 'RNC'}`.replace(/^https?:\/\//, '');
  return {
    software: {
      type: process.env.ECF_SOFTWARE_TYPE || 'PROPIO',
      name: process.env.ECF_SOFTWARE_NAME || 'Devs_ERP',
      version: process.env.ECF_SOFTWARE_VERSION || '1',
    },
    urls: { reception: serviceUrl, commercial_approval: serviceUrl, authentication: serviceUrl },
    // Con software propio la empresa es su propio proveedor electrónico
    provider: {
      rnc: process.env.ECF_PROVIDER_RNC || rncOf(company),
      name: process.env.ECF_PROVIDER_NAME || company.name,
      trade_name: process.env.ECF_PROVIDER_TRADE_NAME || company.trade_name || company.name,
    },
  };
}

function validTestItem(d) {
  const item = {
    name: String(d?.name || '').trim(),
    price: Number(d?.price),
    tax: String(d?.tax || ''),
    type: String(d?.type || ''),
  };
  if (!item.name) throw new HttpError(400, 'El nombre detallado es requerido');
  if (d?.price === '' || d?.price == null) throw new HttpError(400, 'El precio de venta es requerido');
  if (!Number.isFinite(item.price) || item.price <= 0) throw new HttpError(400, 'El precio debe ser un número válido');
  if (!(item.tax in TAX_RATES)) throw new HttpError(400, 'La tarifa ITBIS es requerida');
  if (!['product', 'service'].includes(item.type)) throw new HttpError(400, 'El tipo de producto o servicio es requerido');
  return item;
}

/** Sugerencia de ítem de prueba a partir del catálogo de la empresa. */
function suggestedItem(cid) {
  const it = get(`SELECT i.name, i.price, i.type, t.type tax_type, t.percentage FROM items i LEFT JOIN taxes t ON t.id=i.tax_id
    WHERE i.company_id=? AND i.active=1 AND i.price>0 AND i.parent_id IS NULL ORDER BY i.id LIMIT 1`, cid);
  if (!it) return null;
  const tax = it.tax_type !== 'ITBIS' ? 'none' : it.percentage === 18 ? 'itbis18' : it.percentage === 16 ? 'itbis16' : 'itbis0';
  return { name: it.name, price: it.price, type: it.type === 'service' ? 'service' : 'product', tax };
}

/** Calcula montos de un comprobante de simulación. */
function simulationDoc(spec, item) {
  const rate = TAX_RATES[item.tax];
  const indicator = spec.indicator ?? (rate === null ? 4 : rate === 18 ? 1 : rate === 16 ? 2 : 3);
  const effRate = indicator === 1 ? 18 : indicator === 2 ? 16 : 0;
  const unitTotal = item.price * (1 + effRate / 100);
  const quantity = spec.large ? Math.max(1, Math.ceil(250000 / unitTotal)) : 1;
  const subtotal = round2(item.price * quantity);
  const itbis = round2(subtotal * effRate / 100);
  return {
    ...spec, indicator, rate: effRate, quantity, subtotal, itbis, total: round2(subtotal + itbis),
    number: `E${spec.tipo}${String(spec.seq).padStart(10, '0')}`,
  };
}

function simulationXml(company, d, item, signDate) {
  const rnc = rncOf(company);
  const today = new Date().toISOString().slice(0, 10);
  const validUntil = `${new Date().getFullYear() + 1}-12-31`;
  const g = d.indicator;
  const totals = [
    g !== 4 ? tag('MontoGravadoTotal', n2(d.subtotal)) : '',
    g !== 4 ? tag(`MontoGravadoI${g}`, n2(d.subtotal)) : tag('MontoExento', n2(d.subtotal)),
    g !== 4 ? tag(`ITBIS${g}`, d.rate) : '',
    g === 1 || g === 2 ? tag('TotalITBIS', n2(d.itbis)) + tag(`TotalITBIS${g}`, n2(d.itbis)) : '',
    tag('MontoTotal', n2(d.total)),
  ].join('');
  const buyer = d.noBuyer ? '' : d.key === 'E32-FC' || d.key === 'E32'
    ? `<Comprador>${tag('RazonSocialComprador', 'Consumidor final')}</Comprador>`
    : `<Comprador>${tag('RNCComprador', rnc)}${tag('RazonSocialComprador', company.name)}</Comprador>`;
  const reference = d.ref
    ? `<InformacionReferencia>${tag('NCFModificado', 'E310000000001')}${tag('FechaNCFModificado', ddmmyyyy(today))}${tag('CodigoModificacion', 3)}</InformacionReferencia>`
    : '';
  return `<?xml version="1.0" encoding="utf-8"?><ECF><Encabezado><Version>1.0</Version><IdDoc>${tag('TipoeCF', d.tipo)}${tag('eNCF', d.number)}`
    + `${d.tipo !== '34' ? tag('FechaVencimientoSecuencia', ddmmyyyy(validUntil)) : ''}${d.tipo === '34' ? tag('IndicadorNotaCredito', 0) : ''}`
    + `${tag('IndicadorMontoGravado', 0)}${tag('TipoIngresos', '01')}${tag('TipoPago', 1)}</IdDoc>`
    + `<Emisor>${tag('RNCEmisor', rnc)}${tag('RazonSocialEmisor', company.name)}${tag('NombreComercial', company.trade_name)}`
    + `${tag('DireccionEmisor', company.address || 'N/D')}${tag('CorreoEmisor', company.email)}${tag('FechaEmision', ddmmyyyy(today))}</Emisor>`
    + `${buyer}<Totales>${totals}</Totales></Encabezado><DetallesItems><Item>${tag('NumeroLinea', 1)}${tag('IndicadorFacturacion', g)}`
    + `${tag('NombreItem', item.name.slice(0, 80))}${tag('IndicadorBienoServicio', item.type === 'service' ? 2 : 1)}${tag('CantidadItem', d.quantity)}`
    + `${tag('PrecioUnitarioItem', n2(item.price))}${tag('MontoItem', n2(d.subtotal))}</Item></DetallesItems>${reference}${tag('FechaHoraFirma', signDate)}</ECF>`;
}

/** Firma un comprobante del set de simulación con el certificado de la empresa. */
function signedSimulation(cid, key) {
  const s = stateOf(cid);
  if (!s.test_item) throw new HttpError(400, 'Completa los datos del producto o servicio de prueba primero.');
  const spec = SIMULATION_DOCS.find((x) => x.key === key);
  if (!spec) throw new HttpError(404, 'Comprobante de simulación no encontrado.');
  const company = get('SELECT * FROM companies WHERE id=?', cid);
  if (!rncOf(company)) throw new HttpError(400, 'Configura el RNC de la empresa para generar los comprobantes de simulación.');
  const cert = loadCertificate(settingsOf(cid));
  const d = simulationDoc(spec, s.test_item);
  const signDate = nowDGII();
  const { signed, securityCode } = signXml(simulationXml(company, d, s.test_item, signDate), cert);
  return { company, d, item: s.test_item, signed, securityCode, signDate };
}

function sendFile(res, content, type, filename) {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(content);
}

const nf = new Intl.NumberFormat('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n) => `RD$ ${nf.format(Number(n) || 0)}`;

async function simulationPdf({ company, d, item, securityCode, signDate }) {
  const today = new Date().toISOString().slice(0, 10);
  const url = timbreUrl({
    number: d.number, total: d.total, date: today, contact_identification: d.noBuyer || d.key.startsWith('E32') ? '' : rncOf(company),
    ecf_security_code: securityCode, ecf_signed_at: signDate,
  }, company, 'certecf');
  const qr = url ? await QRCode.toBuffer(url, { margin: 0, width: 220 }) : null;
  return await new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'LETTER', margin: 50 });
    const chunks = [];
    pdf.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject);
    pdf.fontSize(16).font('Helvetica-Bold').text(company.name);
    pdf.fontSize(10).font('Helvetica').text(`RNC ${rncOf(company)}`).text(company.address || '').moveDown();
    pdf.fontSize(13).font('Helvetica-Bold').text(d.title);
    pdf.fontSize(10).font('Helvetica').text(`e-NCF: ${d.number}`).text(`Fecha de emisión: ${ddmmyyyy(today)}`)
      .text('Documento de simulación — sin validez fiscal').moveDown();
    const y = pdf.y;
    pdf.font('Helvetica-Bold').text('Descripción', 50, y).text('Cant.', 300, y).text('Precio', 360, y).text('Monto', 460, y);
    pdf.font('Helvetica').text(item.name, 50, y + 16, { width: 240 }).text(String(d.quantity), 300, y + 16)
      .text(money(item.price), 360, y + 16).text(money(d.subtotal), 460, y + 16);
    pdf.moveDown(2).text(`Subtotal: ${money(d.subtotal)}`, 360).text(`ITBIS: ${money(d.itbis)}`, 360)
      .font('Helvetica-Bold').text(`Total: ${money(d.total)}`, 360).font('Helvetica');
    if (qr) pdf.image(qr, 50, pdf.y + 20, { width: 110 });
    pdf.text(`Código de seguridad: ${securityCode}`, 180, pdf.y + 30).text(`Fecha de firma digital: ${signDate}`, 180);
    pdf.end();
  });
}

// ---------- Estado del asistente ----------
ecfWizard.get('/', h((req, res) => {
  const company = get('SELECT * FROM companies WHERE id=?', req.cid);
  const settings = settingsOf(req.cid);
  const s = stateOf(req.cid);
  res.json({
    state: s,
    substeps: SUBSTEPS,
    ...providerData(req, company),
    company: { name: company.name, rnc: rncOf(company) },
    has_certificate: !!settings.cert_p12,
    enabled: !!settings.enabled,
    suggested_item: s.test_item ? null : suggestedItem(req.cid),
    simulation_docs: SIMULATION_DOCS.map(({ key, label }) => ({ key, label })),
    ecf_templates: all(`SELECT id, name, prefix, next_number, valid_until, end_number FROM number_templates
      WHERE company_id=? AND is_fiscal=1 AND prefix LIKE 'E%' ORDER BY prefix`, req.cid),
  });
}));

ecfWizard.post('/continue', requireAdmin, h((req, res) => {
  const s = stateOf(req.cid);
  const b = req.body || {};
  const cur = s.current;
  if (s.finished_at) throw new HttpError(400, 'La habilitación ya fue completada.');
  if (cur === 'ncf-creation') throw new HttpError(400, 'Configura tus NCF y haz clic en Finalizar.');
  if (NEEDS_SIGNATURE[cur] && !s.signed[NEEDS_SIGNATURE[cur]]) throw new HttpError(400, 'Firma y descarga el archivo XML antes de continuar.');
  if (NEEDS_CONFIRMATION[cur] && b.confirmed !== true) throw new HttpError(400, NEEDS_CONFIRMATION[cur]);
  if (cur === 'test-data-creation') s.test_item = validTestItem(b.data);
  if (!s.completed.includes(cur)) s.completed.push(cur);
  s.current = SUBSTEPS[SUBSTEPS.indexOf(cur) + 1];
  saveState(req.cid, s);
  res.json({ ok: true, state: s });
}));

ecfWizard.post('/back', requireAdmin, h((req, res) => {
  const s = stateOf(req.cid);
  const i = SUBSTEPS.indexOf(s.current);
  if (i <= 0 || s.finished_at) throw new HttpError(400, 'No hay un paso anterior.');
  s.current = SUBSTEPS[i - 1];
  saveState(req.cid, s);
  res.json({ ok: true, state: s });
}));

/** Reinicia las pruebas de simulación (si la DGII rechaza la factura de consumo). */
ecfWizard.post('/reset-simulation', requireAdmin, h((req, res) => {
  const s = stateOf(req.cid);
  const from = SUBSTEPS.indexOf('test-data-creation');
  if (SUBSTEPS.indexOf(s.current) < from || s.finished_at) throw new HttpError(400, 'Las pruebas de simulación aún no han iniciado.');
  s.current = 'test-data-creation';
  s.completed = s.completed.filter((id) => SUBSTEPS.indexOf(id) < from);
  saveState(req.cid, s);
  res.json({ ok: true, state: s });
}));

ecfWizard.post('/restart', requireAdmin, h((req, res) => {
  const s = emptyState();
  saveState(req.cid, s);
  res.json({ ok: true, state: s });
}));

/** Firma el XML de la postulación o de la declaración jurada generado en el portal de la DGII. */
ecfWizard.post('/sign', requireAdmin, h((req, res) => {
  const b = req.body || {};
  const kind = b.kind === 'affidavit' ? 'affidavit' : b.kind === 'postulation' ? 'postulation' : null;
  if (!kind) throw new HttpError(400, 'Tipo de documento inválido.');
  const xml = String(b.xml || '').replace(/^﻿/, '').trim();
  if (!xml.startsWith('<') || !xml.endsWith('>')) throw new HttpError(400, 'El archivo debe ser un XML válido.');
  const cert = loadCertificate(settingsOf(req.cid));
  let signed;
  try { ({ signed } = signXml(xml, cert)); } catch { throw new HttpError(400, 'No se pudo firmar el archivo. Verifica que sea el XML descargado del portal de la DGII.'); }
  const s = stateOf(req.cid);
  s.signed[kind] = true;
  saveState(req.cid, s);
  res.json({ ok: true, xml: signed });
}));

ecfWizard.get('/simulation/:key/xml', h((req, res) => {
  const r = signedSimulation(req.cid, req.params.key);
  sendFile(res, r.signed, 'application/xml; charset=utf-8', `${rncOf(r.company)}${r.d.number}${r.d.key === 'E32-FC' ? '-FC' : ''}.xml`);
}));

ecfWizard.get('/simulation/:key/pdf', h(async (req, res) => {
  const r = signedSimulation(req.cid, req.params.key);
  sendFile(res, await simulationPdf(r), 'application/pdf', `${rncOf(r.company)}${r.d.number}${r.d.key === 'E32-FC' ? '-FC' : ''}.pdf`);
}));

/** Configura la secuencia autorizada de un tipo de e-CF (último paso). */
ecfWizard.post('/ncf', requireAdmin, h((req, res) => {
  const b = req.body || {};
  const t = get(`SELECT * FROM number_templates WHERE id=? AND company_id=? AND is_fiscal=1 AND prefix LIKE 'E%'`, Number(b.template_id), req.cid);
  if (!t) throw new HttpError(400, 'El tipo es requerido');
  const next = Number(b.initial_number);
  if (!Number.isInteger(next) || next < 1) throw new HttpError(400, 'El número inicial es requerido');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.due_date || ''))) throw new HttpError(400, 'La fecha de vencimiento es requerida');
  const s = stateOf(req.cid);
  tx(() => {
    run('UPDATE number_templates SET next_number=?, valid_until=? WHERE id=?', next, b.due_date, t.id);
    if (!s.ncf_configured.includes(t.id)) s.ncf_configured.push(t.id);
    saveState(req.cid, s);
  });
  res.status(201).json({ ok: true, state: s });
}));

/** Finaliza: activa la facturación electrónica en producción y las numeraciones E. */
ecfWizard.post('/finish', requireAdmin, h((req, res) => {
  const s = stateOf(req.cid);
  if (s.current !== 'ncf-creation') throw new HttpError(400, 'Completa los pasos anteriores antes de finalizar.');
  if (!s.ncf_configured.length) throw new HttpError(400, 'Configura al menos una numeración e-CF para finalizar.');
  const settings = { ...settingsOf(req.cid), enabled: true, environment: 'ecf' };
  const stored = { ...settings };
  for (const field of ['cert_p12', 'cert_password']) stored[field] = encryptSecret(stored[field]);
  tx(() => {
    run('UPDATE companies SET ecf_settings=? WHERE id=?', JSON.stringify(stored), req.cid);
    run(`UPDATE number_templates SET active=1 WHERE company_id=? AND prefix LIKE 'E%' AND is_fiscal=1`, req.cid);
    s.completed.push('ncf-creation');
    s.finished_at = new Date().toISOString();
    saveState(req.cid, s);
  });
  res.json({ ok: true, state: s });
}));
