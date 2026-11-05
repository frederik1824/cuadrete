import { lookupOdooAddress, odooStatus } from '../odoo-lookup.js';
import { limit } from './auth.js';
import { lookupRegistry, suggestRegistry } from '../rnc-registry.js';
import { Router } from 'express';
import { all, get } from '../db.js';
import { h, HttpError } from '../lib.js';
import { normalizeIdentification, validateIdentification } from '../dgii.js';

export const dgii = Router();

dgii.get('/rnc-suggest', h((req, res) => {
  limit(`rnc-suggest:${req.cid}`, 600, 600000, res);
  const prefix = String(req.query.q || '').replace(/\D/g, '');
  if (!/^\d{3,8}$/.test(prefix)) return res.json({ items: [] });
  const contacts = new Set(all('SELECT identification FROM contacts WHERE company_id=? AND active=1 AND identification IS NOT NULL', req.cid)
    .map((contact) => normalizeIdentification(contact.identification)));
  res.json({ items: suggestRegistry(prefix).map(({ rnc, name, status }) => ({
    rnc, name, status, registered: contacts.has(normalizeIdentification(rnc)),
  })) });
}));

dgii.get('/rnc/:rnc', h(async (req, res) => {
  const rnc = normalizeIdentification(req.params.rnc);
  const validation = validateIdentification(rnc, rnc.length === 11 ? 'Cédula' : 'RNC');
  if (!validation.valid)
    throw new HttpError(400, 'El RNC/Cédula ingresado no es válido según el algoritmo de la DGII.');

  let enrichment;
  if (rnc.length === 9 && odooStatus().enabled) {
    let allowed = true;
    try { limit(`odoo:${req.cid}`, 60, 3600000, { set() {} }); } catch (error) {
      if (error.status !== 429) throw error;
      allowed = false;
    }
    if (allowed) {
      const address = await lookupOdooAddress(rnc);
      if (address) enrichment = { source: 'odoo', ...address };
    }
  }
  const send = (data) => res.json(enrichment ? { ...data, enrichment } : data);
  const registered = lookupRegistry(rnc);
  if (registered) return send({ ...registered, commercial_name: registered.name, source: 'dgii' });

  const company = get('SELECT rnc,name,trade_name,regime FROM companies WHERE id=?', req.cid);
  if (company && normalizeIdentification(company.rnc) === rnc) {
    return send({ rnc, name: company.name, commercial_name: company.trade_name || company.name, status: 'ACTIVO', regime: 'GENERAL', source: 'local' });
  }
  const contact = all('SELECT name,identification FROM contacts WHERE company_id=? AND active=1 AND identification IS NOT NULL ORDER BY id', req.cid)
    .find((c) => normalizeIdentification(c.identification) === rnc);
  if (contact)
    return send({ rnc, name: contact.name, commercial_name: contact.name, status: 'ACTIVO', regime: 'GENERAL', source: 'local' });
  send({ rnc, name: null, commercial_name: null, status: 'NO_ENCONTRADO', regime: null, source: 'local' });
}));
