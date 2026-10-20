import { Router } from 'express';
import { h, HttpError } from '../lib.js';
import { audit, requirePlatformAdmin } from './auth.js';
import {
  collectResourceUsage,
  getResourceSeries,
  getResourceSummary,
  getTopCompanies,
} from '../analytics/resources.js';

export const platformResources = Router();
platformResources.use(requirePlatformAdmin);

const STATES = ['new', 'active', 'follow_up', 'at_risk', 'inactive', 'prolonged_inactive'];

platformResources.get('/summary', h((_req, res) => {
  res.json({
    estimate_note: 'Los bytes por empresa son estimaciones proporcionales a sus filas.',
    ...getResourceSummary(),
  });
}));

platformResources.get('/top', h((req, res) => {
  const state = String(req.query.state || '');
  if (state && !STATES.includes(state)) throw new HttpError(400, 'Estado no válido.');
  const by = String(req.query.by || 'bytes');
  if (!['bytes', 'rows', 'ops', 'attachments'].includes(by)) throw new HttpError(400, 'Orden no válido.');
  res.json({ companies: getTopCompanies({ by, state, limit: req.query.limit }) });
}));

platformResources.get('/timeseries', h((req, res) => {
  res.json({ series: getResourceSeries(req.query.days) });
}));

platformResources.post('/collect', h((req, res) => {
  const result = collectResourceUsage();
  audit(req, 'platform.analytics.resources_collected', null,
    { companies: result.companies, rows_total: result.rows_total });
  res.json({ ok: true, ...result });
}));
