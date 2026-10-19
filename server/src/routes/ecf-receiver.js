/**
 * Servicios web del receptor electrónico (públicos, sin sesión de Devs_ERP).
 *
 * La URL base que el asistente de habilitación entrega para la postulación es
 * `{PUBLIC_URL}/api/public/ecf/{RNC}`; la DGII y los demás emisores le agregan las rutas estándar:
 *   GET  /fe/autenticacion/api/semilla               → semilla XML a firmar
 *   POST /fe/autenticacion/api/validacioncertificado → valida la semilla firmada y entrega un token
 *   POST /fe/recepcion/api/ecf                       → recibe un e-CF y responde el acuse de recibo (ARECF)
 *   POST /fe/aprobacioncomercial/api/ecf             → recibe la aprobación comercial (ACECF) de un e-CF emitido
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { DOMParser } from '@xmldom/xmldom';
import xpath from 'xpath';
import { SignedXml } from 'xml-crypto';
import { all, get, insert, run } from '../db.js';
import { h, HttpError } from '../lib.js';
import { inboxBody, loadCertificate, nowDGII, settingsOf, signXml, tag, xmlField, xmlUploadValue } from './ecf.js';

export const ecfReceiver = Router({ mergeParams: true });

const SEED_TTL_MS = 5 * 60 * 1000;
const TOKEN_TTL_MS = 60 * 60 * 1000;
// Códigos de motivo de no recepción del acuse de recibo (ARECF)
const NOT_RECEIVED = { spec: 1, signature: 2, duplicate: 3, buyer: 4 };

const digits = (v) => String(v || '').replace(/\D/g, '');

/** Verifica la firma XMLDSig del documento con el certificado incluido en su KeyInfo. */
export function verifyXmlSignature(xml) {
  try {
    const certMatch = String(xml).match(/<(?:(?:[\w.-]+):)?X509Certificate\b[^>]*>([\s\S]{1,20000}?)<\/(?:(?:[\w.-]+):)?X509Certificate\s*>/i);
    if (!certMatch) return false;
    const pem = `-----BEGIN CERTIFICATE-----\n${certMatch[1].replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n')}\n-----END CERTIFICATE-----`;
    const certificate = new crypto.X509Certificate(pem);
    const now = Date.now();
    if (now < Date.parse(certificate.validFrom) || now > Date.parse(certificate.validTo)) return false;
    const rnc = digits(xmlField(xml, 'RNCEmisor'));
    const subjectRnc = certificate.subject.match(/(?:serialNumber|RNC)\s*=\s*([^\n,]+)/i)?.[1]?.replace(/\D/g, '');
    if (subjectRnc && rnc && subjectRnc !== rnc) return false;
    const caDir = process.env.ECF_TRUSTED_CA_PEM_DIR;
    if (caDir) {
      const trusted = fs.readdirSync(caDir).filter((file) => file.toLowerCase().endsWith('.pem')).map((file) => new crypto.X509Certificate(fs.readFileSync(path.join(caDir, file))));
      if (!trusted.some((ca) => certificate.checkIssued(ca) && certificate.verify(ca.publicKey))) return false;
    } else if (!verifyXmlSignature.warnedMissingCa) {
      console.warn('[e-CF] ECF_TRUSTED_CA_PEM_DIR no está configurada; no se valida la cadena de confianza del certificado.');
      verifyXmlSignature.warnedMissingCa = true;
    }
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const node = xpath.select("//*[local-name(.)='Signature' and namespace-uri(.)='http://www.w3.org/2000/09/xmldsig#']", doc)[0];
    if (!node) return false;
    const sig = new SignedXml({ getCertFromKeyInfo: () => pem });
    sig.loadSignature(node);
    return sig.checkSignature(xml);
  } catch {
    return false;
  }
}

/** Empresa receptora según el RNC de la URL; si hay varias con ese RNC, la que tiene certificado. */
function companyOf(req) {
  const rnc = digits(req.params.rnc);
  const matches = rnc ? all('SELECT id, rnc, name FROM companies WHERE rnc IS NOT NULL').filter((c) => digits(c.rnc) === rnc) : [];
  const company = matches.find((c) => settingsOf(c.id).cert_p12) || matches[0];
  if (!company) throw new HttpError(404, 'Receptor electrónico no encontrado.');
  return company;
}

function requireToken(req, company) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const row = token && get(`SELECT id FROM ecf_receiver_auth WHERE kind='token' AND value=? AND company_id=? AND expires_at > ?`,
    token, company.id, new Date().toISOString());
  if (!row) throw new HttpError(401, 'Token inválido o vencido.');
}

const sendXml = (res, xml, status = 200) => res.status(status).type('application/xml; charset=utf-8').send(xml);

// ---------- Autenticación ----------
ecfReceiver.get('/fe/autenticacion/api/semilla', h((req, res) => {
  const company = companyOf(req);
  const now = new Date();
  const value = crypto.randomBytes(48).toString('base64');
  run('DELETE FROM ecf_receiver_auth WHERE expires_at < ?', now.toISOString());
  insert('ecf_receiver_auth', { company_id: company.id, kind: 'seed', value, expires_at: new Date(now.getTime() + SEED_TTL_MS).toISOString() });
  sendXml(res, `<?xml version="1.0" encoding="utf-8"?><SemillaModel xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${tag('valor', value)}${tag('fecha', now.toISOString())}</SemillaModel>`);
}));

const validateSeed = h((req, res) => {
  const company = companyOf(req);
  const xml = xmlUploadValue(req);
  const value = xmlField(xml, 'valor');
  const now = new Date();
  const seed = value && get(`SELECT id FROM ecf_receiver_auth WHERE kind='seed' AND used=0 AND value=? AND company_id=? AND expires_at > ?`,
    value, company.id, now.toISOString());
  if (!seed) throw new HttpError(400, 'La semilla no es válida o ya venció.');
  // Cada semilla admite un solo intento, aunque la firma falle
  run('UPDATE ecf_receiver_auth SET used=1 WHERE id=?', seed.id);
  if (!verifyXmlSignature(xml)) throw new HttpError(400, 'La firma digital de la semilla no es válida.');
  const token = crypto.randomBytes(48).toString('hex');
  const expira = new Date(now.getTime() + TOKEN_TTL_MS);
  insert('ecf_receiver_auth', { company_id: company.id, kind: 'token', value: token, expires_at: expira.toISOString() });
  res.json({ token, expira: expira.toISOString(), expedido: now.toISOString() });
});
ecfReceiver.post('/fe/autenticacion/api/validacioncertificado', inboxBody, validateSeed);
ecfReceiver.post('/fe/autenticacion/api/validarsemilla', inboxBody, validateSeed);

// ---------- Recepción de e-CF ----------
ecfReceiver.post('/fe/recepcion/api/ecf', inboxBody, h((req, res) => {
  const company = companyOf(req);
  requireToken(req, company);
  const settings = settingsOf(company.id);
  if (!settings.cert_p12) throw new HttpError(503, 'El receptor no tiene un certificado digital configurado para firmar el acuse de recibo.');
  const cert = loadCertificate(settings);

  const xml = xmlUploadValue(req);
  const rncEmisor = digits(xmlField(xml, 'RNCEmisor'));
  const rncComprador = digits(xmlField(xml, 'RNCComprador'));
  const encf = xmlField(xml, 'eNCF').toUpperCase();
  let motivo = null;
  if (!/<(?:[\w.-]+:)?ECF\b/i.test(xml) || !rncEmisor || !/^E\d{12}$/.test(encf)) motivo = NOT_RECEIVED.spec;
  else if (!verifyXmlSignature(xml)) motivo = NOT_RECEIVED.signature;
  else if (rncComprador !== digits(company.rnc)) motivo = NOT_RECEIVED.buyer;
  else if (get('SELECT 1 FROM ecf_received WHERE company_id=? AND rnc_emisor=? AND encf=?', company.id, rncEmisor, encf)) motivo = NOT_RECEIVED.duplicate;

  const ack = `<?xml version="1.0" encoding="utf-8"?><ARECF><DetalleAcusedeRecibo><Version>1.0</Version>${tag('RNCEmisor', rncEmisor)}`
    + `${tag('RNCComprador', digits(company.rnc))}${tag('eNCF', encf)}${tag('Estado', motivo ? 1 : 0)}${motivo ? tag('CodigoMotivoNoRecibido', motivo) : ''}`
    + `${tag('FechaHoraAcuseRecibo', nowDGII())}</DetalleAcusedeRecibo></ARECF>`;
  const { signed } = signXml(ack, cert);
  if (!motivo) {
    const raw = xmlField(xml, 'FechaEmision');
    insert('ecf_received', {
      company_id: company.id, rnc_emisor: rncEmisor, name_emisor: xmlField(xml, 'RazonSocialEmisor') || null, encf,
      date: /^\d{2}-\d{2}-\d{4}$/.test(raw) ? `${raw.slice(6)}-${raw.slice(3, 5)}-${raw.slice(0, 2)}` : null,
      total: Number(xmlField(xml, 'MontoTotal').replace(/,/g, '')) || 0, xml, ack_xml: signed,
    });
  }
  sendXml(res, signed);
}));

// ---------- Aprobación comercial de e-CF emitidos ----------
ecfReceiver.post('/fe/aprobacioncomercial/api/ecf', inboxBody, h((req, res) => {
  const company = companyOf(req);
  requireToken(req, company);
  const xml = xmlUploadValue(req);
  const encf = xmlField(xml, 'eNCF').toUpperCase();
  const estado = xmlField(xml, 'Estado');
  if (!/<(?:[\w.-]+:)?ACECF\b/i.test(xml) || !/^E\d{12}$/.test(encf) || !['1', '2'].includes(estado))
    throw new HttpError(400, 'El XML de aprobación comercial no es válido.');
  if (digits(xmlField(xml, 'RNCEmisor')) !== digits(company.rnc)) throw new HttpError(400, 'El RNC emisor no corresponde a este receptor.');
  if (!verifyXmlSignature(xml)) throw new HttpError(400, 'La firma digital de la aprobación comercial no es válida.');
  const doc = get('SELECT id FROM sales_docs WHERE company_id=? AND number=?', company.id, encf);
  if (!doc) throw new HttpError(404, 'El e-NCF no corresponde a un comprobante emitido por este contribuyente.');
  const motivo = xmlField(xml, 'DetalleMotivoRechazo');
  insert('ecf_events', {
    company_id: company.id, sales_doc_id: doc.id,
    event: estado === '1' ? 'Aprobación comercial: aprobado' : 'Aprobación comercial: rechazado',
    detail: [`Comprador ${digits(xmlField(xml, 'RNCComprador'))}`, motivo].filter(Boolean).join(' — ').slice(0, 2000),
  });
  res.json({ ok: true, mensaje: 'Aprobación comercial recibida.' });
}));
