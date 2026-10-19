import { Router } from 'express';
import { all, get, run } from '../db.js';

export const TOUR_IDS = ['bienvenida', 'facturacion', 'contactos', 'inventario', 'pos', 'reportes', 'configuracion'];
const STATUSES = new Set(['new', 'in_progress', 'completed', 'skipped', 'dismissed']);
export const tours = Router();

tours.get('/', (req, res) => {
  const rows = all('SELECT tour_id AS id, status, step, updated_at FROM tour_progress WHERE user_id=? ORDER BY tour_id', req.user.id);
  res.json(rows);
});

tours.put('/:id', (req, res) => {
  const { id } = req.params;
  const { status, step } = req.body || {};
  if (!/^[a-z0-9-]{1,40}$/.test(id) || !TOUR_IDS.includes(id)) return res.status(400).json({ error: 'La guía indicada no existe.' });
  if (!STATUSES.has(status)) return res.status(400).json({ error: 'El estado de la guía no es válido.' });
  if (!Number.isInteger(step) || step < 0 || step > 50) return res.status(400).json({ error: 'El paso debe ser un entero entre 0 y 50.' });
  const updatedAt = new Date().toISOString();
  run(`INSERT INTO tour_progress(user_id,tour_id,status,step,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(user_id,tour_id) DO UPDATE SET status=excluded.status,step=excluded.step,updated_at=excluded.updated_at`, req.user.id, id, status, step, updatedAt);
  res.json(get('SELECT tour_id AS id,status,step,updated_at FROM tour_progress WHERE user_id=? AND tour_id=?', req.user.id, id));
});
