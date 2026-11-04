import { lookupRegistry } from '../rnc-registry.js';
import { Router } from 'express';
import { all, get } from '../db.js';
import { h, HttpError } from '../lib.js';
import { normalizeIdentification, validateIdentification } from '../dgii.js';

export const dgii = Router();

dgii.get('/rnc/:rnc', h((req, res) => {
  const rnc = normalizeIdentification(req.params.rnc);
  const validation = validateIdentification(rnc, rnc.length === 11 ? 'Cédula' : 'RNC');
  if (!validation.valid)
    throw new HttpError(400, 'El RNC/Cédula ingresado no es válido según el algoritmo de la DGII.');

  const registered = lookupRegistry(rnc);
  if (registered) return res.json({ ...registered, commercial_name: registered.name, source: 'dgii' });

  const company = get('SELECT rnc,name,trade_name,regime FROM companies WHERE id=?', req.cid);
  if (company && normalizeIdentification(company.rnc) === rnc) {
    return res.json({ rnc, name: company.name, commercial_name: company.trade_name || company.name, status: 'ACTIVO', regime: 'GENERAL', source: 'local' });
  }
  const contact = all('SELECT name,identification FROM contacts WHERE company_id=? AND active=1 AND identification IS NOT NULL ORDER BY id', req.cid)
    .find((c) => normalizeIdentification(c.identification) === rnc);
  if (contact)
    return res.json({ rnc, name: contact.name, commercial_name: contact.name, status: 'ACTIVO', regime: 'GENERAL', source: 'local' });
  res.json({ rnc, name: null, commercial_name: null, status: 'NO_ENCONTRADO', regime: null, source: 'local' });
}));
