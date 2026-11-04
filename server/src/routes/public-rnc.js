import { Router } from 'express';
import { h, HttpError } from '../lib.js';
import { isValidRnc } from '../dgii.js';
import { lookupRegistry } from '../rnc-registry.js';
import { limit } from './auth.js';

export const publicRnc = Router();
publicRnc.get('/rnc/:rnc', h((req, res) => {
  limit(`rnc-public:${req.ip}`, 30, 10 * 60 * 1000, res);
  const rnc = req.params.rnc;
  if (!/^\d{9}$/.test(rnc)) throw new HttpError(400, 'La búsqueda pública solo admite RNC de empresa (9 dígitos).');
  if (!isValidRnc(rnc)) throw new HttpError(400, 'El RNC ingresado no es válido según el algoritmo de la DGII.');
  const row = lookupRegistry(rnc);
  res.json({ rnc, found: Boolean(row), name: row?.name ?? null, status: row?.status ?? null });
}));
