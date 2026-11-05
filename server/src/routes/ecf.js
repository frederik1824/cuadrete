import { NOT_OPENING } from '../lib/opening.js';
/**
 * Facturación electrónica (e-CF) — República Dominicana.
 *
 * Genera el XML del comprobante, lo firma con el certificado digital (.p12) de la empresa (XMLDSig RSA-SHA256),
 * calcula el código de seguridad y la URL del timbre (QR), y envía/consulta el comprobante en los servicios de la DGII.
 *
 * IMPORTANTE: la estructura del XML y los endpoints siguen la documentación pública de la DGII; deben validarse en el
 * ambiente de pruebas (TesteCF) y en la certificación (CerteCF) antes de operar en producción.
 */
import { Router, raw } from 'express';
import { DOMParser } from '@xmldom/xmldom';
import forge from 'node-forge';
import { SignedXml } from 'xml-crypto';
import { all, get, insert, run, tx } from '../db.js';
import { h, HttpError, round2, lineTaxes } from '../lib.js';
import { requireAdmin } from './auth.js';
import { createPurchaseDoc } from './purchases.js';
import { assertValidIdentification } from '../dgii.js';
import { decryptSecret, encryptSecret } from '../secrets.js';

export const ecf = Router();

const DGII_BASE = process.env.DGII_BASE || 'https://ecf.dgii.gov.do';
export const ENVIRONMENTS = { testecf: 'Pruebas (TesteCF)', certecf: 'Certificación (CerteCF)', ecf: 'Producción (eCF)' };

export const settingsOf = (cid) => {
  const settings = JSON.parse(get('SELECT ecf_settings FROM companies WHERE id=?', cid)?.ecf_settings || '{}');
  for (const field of ['cert_p12', 'cert_password']) settings[field] = decryptSecret(settings[field]);
  return settings;
};

export const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const ddmmyyyy = (iso) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '');
export const n2 = (v) => round2(v).toFixed(2);
export const tag = (name, value) => (value === null || value === undefined || value === '' ? '' : `<${name}>${esc(value)}</${name}>`);
export const inboxBody = raw({ type: ['application/xml', 'text/xml', 'multipart/form-data'], limit: '5mb' });

function decodeXml(value) {
  return String(value || '').replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
}
export function xmlField(xml, name) {
  try {
    const doc = new DOMParser({ errorHandler: { warning() {}, error() {}, fatalError() {} } }).parseFromString(String(xml || ''), 'text/xml');
    const nodes = doc.getElementsByTagName('*');
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes.item(i);
      if (node.localName === name || node.nodeName === name || node.nodeName.endsWith(`:${name}`)) return decodeXml(node.textContent);
    }
  } catch { /* Si el XML es inválido, se conserva la búsqueda compatible anterior. */ }
  const re = new RegExp(`<(?:(?:[\\w.-]+):)?${name}\\b[^>]*>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${name}\\s*>`, 'i');
  return decodeXml(xml.match(re)?.[1]);
}
export function xmlUploadValue(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && req.body.xml) return String(req.body.xml);
  let rawXml = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : typeof req.body === 'string' ? req.body : '';
  const boundary = req.headers['content-type']?.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (boundary && rawXml) {
    const mark = `--${boundary[1] || boundary[2]}`;
    const parts = rawXml.split(mark);
    const file = parts.find((part) => /content-disposition:[^\r\n]*filename=/i.test(part));
    if (file) rawXml = file.replace(/^[\s\S]*?\r?\n\r?\n/, '').replace(/\r?\n--?\s*$/, '').replace(/\r?\n$/, '');
  }
  return rawXml.trim();
}
export function parseEcfInbox(xml) {
  if (!xml || !/<(?:[\w.-]+:)?ECF\b/i.test(xml)) throw new HttpError(400, 'Envía un XML válido de e-CF.');
  const rnc = xmlField(xml, 'RNCEmisor').replace(/\D/g, '');
  const name = xmlField(xml, 'RazonSocialEmisor');
  const ncf = xmlField(xml, 'eNCF').toUpperCase();
  const rawDate = xmlField(xml, 'FechaEmision');
  const date = /^\d{2}-\d{2}-\d{4}$/.test(rawDate) ? `${rawDate.slice(6)}-${rawDate.slice(3, 5)}-${rawDate.slice(0, 2)}` : rawDate.slice(0, 10);
  const subtotal = Number(String(xmlField(xml, 'MontoGravadoTotal') || xmlField(xml, 'MontoTotal')).replace(/,/g, ''));
  const itbis = Number(String(xmlField(xml, 'TotalITBIS') || 0).replace(/,/g, ''));
  const total = Number(String(xmlField(xml, 'MontoTotal')).replace(/,/g, ''));
  if (!rnc || !name || !ncf || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(subtotal) || !Number.isFinite(itbis) || !Number.isFinite(total))
    throw new HttpError(400, 'El XML no contiene los datos obligatorios del e-CF.');
  assertValidIdentification(rnc, 'RNC');
  if (!/^(?:B\d{2}\d{8}|E\d{2}\d{10})$/.test(ncf)) throw new HttpError(400, 'El e-NCF del XML no tiene un formato válido.');
  return { rnc, name, ncf, date, subtotal: round2(subtotal), itbis: round2(itbis), total: round2(total) };
}

function commercialAcknowledgment(cid, supplier, ncf, cert) {
  const company = get('SELECT rnc, name FROM companies WHERE id=?', cid);
  const xml = `<?xml version="1.0" encoding="utf-8"?><AcuseRecibo><Version>1.0</Version>${tag('RNCEmisor', (company.rnc || '').replace(/\D/g, ''))}${tag('RNCComprador', (supplier.identification || '').replace(/\D/g, ''))}${tag('eNCF', ncf)}${tag('Estado', 1)}${tag('FechaHoraAcuse', nowDGII())}</AcuseRecibo>`;
  return cert ? signXml(xml, cert).signed : xml;
}

export function nowDGII() {
  const d = new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// Indicador de facturación: 1 = ITBIS 18%, 2 = ITBIS 16%, 3 = ITBIS 0%, 4 = exento, 0 = no facturable
function indicatorOf(l) {
  const taxes = lineTaxes(l);
  if (taxes.some((t) => t.type === 'No facturable')) return 0;
  const itbis = taxes.find((t) => t.type === 'ITBIS');
  if (!itbis) return 4;
  return itbis.rate === 18 ? 1 : itbis.rate === 16 ? 2 : 3;
}

/** Construye el XML (sin firmar) del e-CF a partir de una factura o nota de crédito. */
export function buildXml(cid, docId, signDate) {
  const d = get(
    `SELECT d.*, c.name c_name, c.identification c_id, c.id_type c_type, c.address c_address, c.email c_email,
       t.valid_until, r.number r_number, r.date r_date
     FROM sales_docs d JOIN contacts c ON c.id=d.contact_id LEFT JOIN number_templates t ON t.id=d.template_id
     LEFT JOIN sales_docs r ON r.id=d.related_id WHERE d.${NOT_OPENING} AND d.id=? AND d.company_id=?`, docId, cid);
  if (!d) throw new HttpError(404, 'Documento no encontrado.');
  if (!d.number || !/^E\d{12}$/.test(d.number)) throw new HttpError(400, 'El documento no tiene una numeración e-CF (E31, E32, E34…).');
  const company = get('SELECT * FROM companies WHERE id=?', cid);
  if (!company.rnc) throw new HttpError(400, 'Configura el RNC de la empresa para emitir comprobantes electrónicos.');
  const lines = all(`SELECT l.*, i.name item_name, i.type item_type FROM sales_doc_lines l LEFT JOIN items i ON i.id=l.item_id WHERE l.doc_id=? ORDER BY l.id`, docId);
  const tipo = d.number.slice(1, 3);
  const g = { 1: 0, 2: 0, 3: 0, 4: 0 }, t = { 1: 0, 2: 0 };
  for (const l of lines) {
    const ind = indicatorOf(l);
    if (ind) g[ind] += l.subtotal;
    const itbis = lineTaxes(l).find((x) => x.type === 'ITBIS');
    if ((ind === 1 || ind === 2) && itbis) t[ind] += itbis.amount;
  }
  const gravado = round2(g[1] + g[2] + g[3]);
  const items = lines.map((l, i) => `
    <Item>
      ${tag('NumeroLinea', i + 1)}
      ${tag('IndicadorFacturacion', indicatorOf(l))}
      ${tag('NombreItem', (l.item_name || l.description || 'Ítem').slice(0, 80))}
      ${tag('IndicadorBienoServicio', l.item_type === 'service' ? 2 : 1)}
      ${tag('DescripcionItem', l.description && l.description !== l.item_name ? l.description.slice(0, 1000) : '')}
      ${tag('CantidadItem', round2(l.quantity))}
      ${tag('PrecioUnitarioItem', n2(l.price))}
      ${l.discount_pct ? tag('DescuentoMonto', n2(l.quantity * l.price - l.subtotal)) : ''}
      ${tag('MontoItem', n2(l.subtotal))}
    </Item>`).join('');
  const reference = tipo === '34' || tipo === '33' ? `
  <InformacionReferencia>
    ${tag('NCFModificado', d.r_number)}
    ${tag('FechaNCFModificado', ddmmyyyy(d.r_date))}
    ${tag('CodigoModificacion', 3)}
  </InformacionReferencia>` : '';
  const comprador = d.c_id ? `
    <Comprador>
      ${tag('RNCComprador', d.c_id.replace(/\D/g, ''))}
      ${tag('RazonSocialComprador', d.c_name)}
      ${tag('CorreoComprador', d.c_email)}
      ${tag('DireccionComprador', d.c_address)}
    </Comprador>` : `
    <Comprador>${tag('RazonSocialComprador', d.c_name)}</Comprador>`;
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<ECF>
  <Encabezado>
    <Version>1.0</Version>
    <IdDoc>
      ${tag('TipoeCF', tipo)}
      ${tag('eNCF', d.number)}
      ${tipo !== '34' ? tag('FechaVencimientoSecuencia', ddmmyyyy(d.valid_until)) : ''}
      ${tipo === '34' ? tag('IndicadorNotaCredito', 0) : ''}
      ${tag('IndicadorMontoGravado', 0)}
      ${tag('TipoIngresos', d.income_type || '01')}
      ${tag('TipoPago', d.payment_method === 'cash' ? 1 : 2)}
      ${d.payment_method !== 'cash' ? tag('FechaLimitePago', ddmmyyyy(d.due_date)) : ''}
    </IdDoc>
    <Emisor>
      ${tag('RNCEmisor', company.rnc.replace(/\D/g, ''))}
      ${tag('RazonSocialEmisor', company.name)}
      ${tag('NombreComercial', company.trade_name)}
      ${tag('DireccionEmisor', company.address || 'N/D')}
      ${tag('CorreoEmisor', company.email)}
      ${tag('FechaEmision', ddmmyyyy(d.date))}
    </Emisor>${comprador}
    <Totales>
      ${gravado ? tag('MontoGravadoTotal', n2(gravado)) : ''}
      ${g[1] ? tag('MontoGravadoI1', n2(g[1])) : ''}
      ${g[2] ? tag('MontoGravadoI2', n2(g[2])) : ''}
      ${g[3] ? tag('MontoGravadoI3', n2(g[3])) : ''}
      ${g[4] ? tag('MontoExento', n2(g[4])) : ''}
      ${g[1] ? tag('ITBIS1', 18) : ''}
      ${g[2] ? tag('ITBIS2', 16) : ''}
      ${g[3] ? tag('ITBIS3', 0) : ''}
      ${t[1] + t[2] ? tag('TotalITBIS', n2(t[1] + t[2])) : ''}
      ${g[1] ? tag('TotalITBIS1', n2(t[1])) : ''}
      ${g[2] ? tag('TotalITBIS2', n2(t[2])) : ''}
      ${d.isc || d.tip || d.other_tax ? tag('MontoImpuestoAdicional', n2((d.isc || 0) + (d.tip || 0) + (d.other_tax || 0))) : ''}
      ${tag('MontoTotal', n2(d.total))}
      ${d.itbis_withheld ? tag('TotalITBISRetenido', n2(d.itbis_withheld)) : ''}
      ${d.isr_withheld ? tag('TotalISRRetencion', n2(d.isr_withheld)) : ''}
    </Totales>
  </Encabezado>
  <DetallesItems>${items}
  </DetallesItems>${reference}
  ${tag('FechaHoraFirma', signDate)}
</ECF>`;
  // Compactar espacios vacíos de etiquetas omitidas
  return { xml: xml.replace(/>\s+</g, '><').trim(), doc: d, company };
}

/** Lee el certificado .p12 de la empresa. */
export function loadCertificate(settings) {
  if (!settings.cert_p12) throw new HttpError(400, 'Sube el certificado digital (.p12) en Configuración → Facturación electrónica.');
  try {
    const der = forge.util.decode64(settings.cert_p12);
    const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), settings.cert_password || '');
    const keyBag = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0]
      || p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag]?.[0];
    const certBag = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag]?.[0];
    if (!keyBag || !certBag) throw new Error('sin llave o certificado');
    return {
      privateKey: forge.pki.privateKeyToPem(keyBag.key),
      certPem: forge.pki.certificateToPem(certBag.cert),
      subject: certBag.cert.subject.attributes.map((a) => `${a.shortName}=${a.value}`).join(', '),
      validTo: certBag.cert.validity.notAfter.toISOString().slice(0, 10),
    };
  } catch {
    throw new HttpError(400, 'No se pudo abrir el certificado. Verifica el archivo .p12 y su contraseña.');
  }
}

/** Firma (XMLDSig enveloped, RSA-SHA256) un documento XML completo. */
export function signXml(xml, cert) {
  const sig = new SignedXml({
    privateKey: cert.privateKey,
    publicCert: cert.certPem,
    signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    canonicalizationAlgorithm: 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
  });
  sig.addReference({
    xpath: '/*',
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature'],
    isEmptyUri: true,
  });
  sig.computeSignature(xml.replace(/^<\?xml[^>]*>\s*/, ''));
  const signed = sig.getSignedXml();
  const value = signed.match(/<SignatureValue>([^<]+)<\/SignatureValue>/)?.[1] || '';
  return { signed: `<?xml version="1.0" encoding="utf-8"?>${signed}`, securityCode: value.slice(0, 6) };
}

/** URL del timbre (QR) para consulta pública del comprobante. */
export function timbreUrl(doc, company, env = 'ecf') {
  if (!doc.ecf_security_code || !doc.ecf_signed_at) return null;
  const fc = doc.number.startsWith('E32') && doc.total < 250000;
  const p = new URLSearchParams({
    RncEmisor: (company.rnc || '').replace(/\D/g, ''),
    ...(fc ? {} : { RncComprador: (doc.contact_identification || '').replace(/\D/g, '') }),
    ENCF: doc.number,
    ...(fc ? {} : { FechaEmision: ddmmyyyy(doc.date) }),
    MontoTotal: n2(doc.total),
    ...(fc ? {} : { FechaFirma: doc.ecf_signed_at }),
    CodigoSeguridad: doc.ecf_security_code,
  });
  return fc ? `https://fc.dgii.gov.do/${env}/ConsultaTimbreFC?${p}` : `${DGII_BASE}/${env}/ConsultaTimbre?${p}`;
}

const log = (cid, docId, event, detail) => insert('ecf_events', { company_id: cid, sales_doc_id: docId, event, detail: detail ? String(detail).slice(0, 2000) : null });

// ---------- Configuración ----------
ecf.get('/settings', h((req, res) => {
  const s = settingsOf(req.cid);
  let cert = null;
  if (s.cert_p12) { try { const c = loadCertificate(s); cert = { subject: c.subject, valid_to: c.validTo }; } catch (e) { cert = { error: e.message }; } }
  res.json({ enabled: !!s.enabled, environment: s.environment || 'testecf', environments: ENVIRONMENTS, has_certificate: !!s.cert_p12, cert });
}));

ecf.put('/settings', requireAdmin, h((req, res) => {
  const cur = settingsOf(req.cid);
  const b = req.body || {};
  const next = { ...cur };
  if (b.environment !== undefined) {
    if (!ENVIRONMENTS[b.environment]) throw new HttpError(400, 'Ambiente inválido.');
    next.environment = b.environment;
  }
  if (b.cert_p12 !== undefined) next.cert_p12 = b.cert_p12 ? String(b.cert_p12).replace(/^data:[^,]*,/, '') : null;
  if (b.cert_password !== undefined) next.cert_password = b.cert_password;
  if (next.cert_p12 && (b.cert_p12 !== undefined || b.cert_password !== undefined)) loadCertificate(next); // valida
  if (b.enabled !== undefined) next.enabled = !!b.enabled;
  tx(() => {
    const stored = { ...next };
    for (const field of ['cert_p12', 'cert_password']) stored[field] = encryptSecret(stored[field]);
    run('UPDATE companies SET ecf_settings=? WHERE id=?', JSON.stringify(stored), req.cid);
    // Activar / desactivar numeraciones electrónicas
    run(`UPDATE number_templates SET active=? WHERE company_id=? AND prefix LIKE 'E%' AND is_fiscal=1`, next.enabled ? 1 : 0, req.cid);
  });
  res.json({ ok: true });
}));

// ---------- Recepción y aprobación comercial de e-CF de proveedores ----------
/** e-CF recibidos por el servicio web del receptor y pendientes de aprobación. */
ecf.get('/received', h((req, res) => {
  res.json(all(`SELECT id, rnc_emisor, name_emisor, encf, date, total, status, purchase_doc_id, received_at FROM ecf_received
    WHERE company_id=? ORDER BY CASE status WHEN 'received' THEN 0 ELSE 1 END, received_at DESC LIMIT 200`, req.cid));
}));

ecf.get('/received/:id/xml', h((req, res) => {
  const row = get('SELECT xml FROM ecf_received WHERE id=? AND company_id=?', Number(req.params.id), req.cid);
  if (!row) throw new HttpError(404, 'Comprobante recibido no encontrado.');
  res.json({ xml: row.xml });
}));

ecf.post('/inbox/upload', inboxBody, h((req, res) => {
  const extracted = parseEcfInbox(xmlUploadValue(req));
  const providerId = tx(() => {
    const found = all('SELECT id, identification FROM contacts WHERE company_id=? AND identification IS NOT NULL', req.cid)
      .find((c) => c.identification.replace(/\D/g, '') === extracted.rnc);
    if (found) {
      run('UPDATE contacts SET is_provider=1 WHERE id=?', found.id);
      return found.id;
    }
    return insert('contacts', {
      company_id: req.cid, name: extracted.name, id_type: 'RNC', identification: extracted.rnc, is_client: 0, is_provider: 1,
    });
  });
  res.status(201).json({ ...extracted, provider_id: providerId, contact_id: providerId });
}));

ecf.post('/inbox/approve', h((req, res) => {
  const b = req.body || {};
  const contact = get('SELECT * FROM contacts WHERE id=? AND company_id=?', Number(b.contact_id), req.cid);
  if (!contact) throw new HttpError(400, 'Selecciona un proveedor válido.');
  const ncf = String(b.ncf || '').trim().toUpperCase();
  if (!/^(?:B\d{2}\d{8}|E\d{2}\d{10})$/.test(ncf)) throw new HttpError(400, 'El NCF no tiene un formato válido.');
  const date = String(b.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'La fecha del comprobante no es válida.');
  const expected = { subtotal: Number(b.subtotal), itbis: Number(b.itbis), total: Number(b.total) };
  if (Object.values(expected).some((v) => !Number.isFinite(v) || v < 0)) throw new HttpError(400, 'Los montos del comprobante no son válidos.');
  if (!Array.isArray(b.items) || !b.items.length) throw new HttpError(400, 'Agrega al menos una línea de detalle antes de aprobar.');

  const settings = settingsOf(req.cid);
  const cert = settings.cert_p12 ? loadCertificate(settings) : null;
  const acknowledgment = cert ? commercialAcknowledgment(req.cid, contact, ncf, cert) : null;
  const id = tx(() => {
    const defaultCategory = get('SELECT id FROM expense_categories WHERE company_id=? ORDER BY id LIMIT 1', req.cid)?.id
      || insert('expense_categories', { company_id: req.cid, name: 'Gastos generales', dgii_type: '02' });
    const lines = b.items.map((line) => ({
      item_id: line.item_id ? Number(line.item_id) : null,
      category_id: line.category_id ? Number(line.category_id) : (line.item_id ? null : defaultCategory),
      description: String(line.description || line.name || 'Detalle de e-CF'),
      quantity: Number(line.quantity ?? 1),
      price: Number(line.price ?? (Number(line.subtotal) / Number(line.quantity || 1))),
      discount_pct: Number(line.discount_pct || 0), tax_id: line.tax_id ? Number(line.tax_id) : null,
    }));
    const docId = createPurchaseDoc(req.cid, req.user.id, 'bill', {
      contact_id: contact.id, ncf, date, lines, expense_type: b.expense_type || '02', notes: b.notes || 'Recibida y aprobada desde la bandeja e-CF',
    });
    const created = get('SELECT subtotal, tax, total FROM purchase_docs WHERE id=?', docId);
    if (Math.abs(round2(created.subtotal - expected.subtotal)) > 0.01 || Math.abs(round2(created.tax - expected.itbis)) > 0.01 || Math.abs(round2(created.total - expected.total)) > 0.01)
      throw new HttpError(400, 'Los montos de las líneas no coinciden con los totales validados del comprobante.');
    return docId;
  });
  run(`UPDATE ecf_received SET status='approved', purchase_doc_id=? WHERE company_id=? AND encf=? AND rnc_emisor=?`,
    id, req.cid, ncf, (contact.identification || '').replace(/\D/g, ''));
  res.status(201).json({ ok: true, purchase_doc_id: id, ncf, acknowledgement_xml: acknowledgment });
}));

// ---------- Operaciones sobre un comprobante ----------
function docOf(cid, id) {
  const d = get(`SELECT * FROM sales_docs WHERE ${NOT_OPENING} AND id=? AND company_id=?`, id, cid);
  if (!d || !d.ecf_status) throw new HttpError(404, 'El documento no es un comprobante electrónico.');
  if (d.status === 'draft' || d.status === 'void') throw new HttpError(400, 'El documento está en borrador o anulado.');
  return d;
}

/** Descarga el XML (firmado si ya existe, si no la versión sin firmar). */
ecf.get('/:id/xml', h((req, res) => {
  const d = docOf(req.cid, req.params.id);
  const xml = d.ecf_xml || buildXml(req.cid, d.id, nowDGII()).xml;
  const rnc = (get('SELECT rnc FROM companies WHERE id=?', req.cid).rnc || '').replace(/\D/g, '');
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${rnc}${d.number}.xml"`);
  res.send(xml);
}));

ecf.post('/:id/sign', h((req, res) => {
  const d = docOf(req.cid, req.params.id);
  if (['sent', 'accepted', 'conditional'].includes(d.ecf_status)) throw new HttpError(400, 'El comprobante ya fue enviado a la DGII.');
  const cert = loadCertificate(settingsOf(req.cid));
  const signDate = nowDGII();
  const { xml } = buildXml(req.cid, d.id, signDate);
  const { signed, securityCode } = signXml(xml, cert);
  run(`UPDATE sales_docs SET ecf_xml=?, ecf_security_code=?, ecf_signed_at=?, ecf_status='signed' WHERE id=?`, signed, securityCode, signDate, d.id);
  log(req.cid, d.id, 'Firmado', `Código de seguridad ${securityCode}`);
  res.json({ ok: true, security_code: securityCode });
}));

async function dgiiToken(cid, settings) {
  const env = settings.environment || 'testecf';
  const cert = loadCertificate(settings);
  const seedRes = await fetch(`${DGII_BASE}/${env}/autenticacion/api/autenticacion/semilla`);
  if (!seedRes.ok) throw new HttpError(502, `La DGII no respondió la semilla (${seedRes.status}).`);
  const seed = await seedRes.text();
  const { signed } = signXml(seed, cert);
  const form = new FormData();
  form.append('xml', new Blob([signed], { type: 'text/xml' }), 'semilla.xml');
  const tokRes = await fetch(`${DGII_BASE}/${env}/autenticacion/api/autenticacion/validarsemilla`, { method: 'POST', body: form });
  const tok = await tokRes.json().catch(() => ({}));
  if (!tokRes.ok || !tok.token) throw new HttpError(502, `La DGII rechazó la autenticación: ${tok.mensaje || tokRes.status}`);
  return { token: tok.token, env };
}

ecf.post('/:id/send', h(async (req, res) => {
  const d = docOf(req.cid, req.params.id);
  if (d.ecf_status !== 'signed' && d.ecf_status !== 'rejected') throw new HttpError(400, 'Firma el comprobante antes de enviarlo.');
  const settings = settingsOf(req.cid);
  if (!settings.enabled) throw new HttpError(400, 'Habilita la facturación electrónica en Configuración.');
  const rnc = (get('SELECT rnc FROM companies WHERE id=?', req.cid).rnc || '').replace(/\D/g, '');
  try {
    const { token, env } = await dgiiToken(req.cid, settings);
    const form = new FormData();
    form.append('xml', new Blob([d.ecf_xml], { type: 'text/xml' }), `${rnc}${d.number}.xml`);
    const r = await fetch(`${DGII_BASE}/${env}/recepcion/api/facturaselectronicas`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` } });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.trackId) throw new HttpError(502, `La DGII no aceptó el envío: ${JSON.stringify(body).slice(0, 300) || r.status}`);
    run(`UPDATE sales_docs SET ecf_status='sent', ecf_track_id=? WHERE id=?`, body.trackId, d.id);
    log(req.cid, d.id, 'Enviado a la DGII', `TrackId ${body.trackId} (${ENVIRONMENTS[env]})`);
    res.json({ ok: true, track_id: body.trackId });
  } catch (e) {
    log(req.cid, d.id, 'Error de envío', e.message);
    throw e instanceof HttpError ? e : new HttpError(502, `No fue posible comunicarse con la DGII: ${e.message}`);
  }
}));

ecf.post('/:id/check', h(async (req, res) => {
  const d = docOf(req.cid, req.params.id);
  if (!d.ecf_track_id) throw new HttpError(400, 'El comprobante no se ha enviado.');
  const settings = settingsOf(req.cid);
  try {
    const { token, env } = await dgiiToken(req.cid, settings);
    const r = await fetch(`${DGII_BASE}/${env}/consultaresultado/api/consultas/estado?trackid=${encodeURIComponent(d.ecf_track_id)}`,
      { headers: { Authorization: `Bearer ${token}` } });
    const body = await r.json().catch(() => ({}));
    const estado = String(body.estado || '').toLowerCase();
    const status = estado.includes('rechaz') ? 'rejected' : estado.includes('condicional') ? 'conditional' : estado.includes('acept') ? 'accepted' : 'sent';
    run('UPDATE sales_docs SET ecf_status=? WHERE id=?', status, d.id);
    log(req.cid, d.id, `Consulta: ${body.estado || 'en proceso'}`, (body.mensajes || []).map((m) => m.valor || m.mensaje || JSON.stringify(m)).join(' | '));
    res.json({ ok: true, status, response: body });
  } catch (e) {
    log(req.cid, d.id, 'Error de consulta', e.message);
    throw e instanceof HttpError ? e : new HttpError(502, `No fue posible comunicarse con la DGII: ${e.message}`);
  }
}));
