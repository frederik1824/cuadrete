import { Router } from 'express';
import { all, get, insert, update, run } from '../db.js';
import { h, HttpError } from '../lib.js';
import { requireAdmin } from './auth.js';
import { LEVELS, MODULES } from '../permissions.js';

export const profiles = Router();
profiles.use(requireAdmin);

function validate(body) {
  if (!body?.name || typeof body.name !== 'string' || !body.name.trim()) throw new HttpError(400, 'El nombre del perfil es obligatorio.');
  if (!body.permissions || typeof body.permissions !== 'object' || Array.isArray(body.permissions)) throw new HttpError(400, 'Los permisos del perfil son inválidos.');
  for (const [key, value] of Object.entries(body.permissions)) {
    if (!MODULES.includes(key) || !LEVELS.includes(value)) throw new HttpError(400, 'El módulo o nivel de permiso es inválido.');
  }
  return { name: body.name.trim(), description: body.description || '', permissions: JSON.stringify(Object.fromEntries(MODULES.map((key) => [key, body.permissions[key] || 'none']))) };
}
profiles.get('/', h((req, res) => res.json(all('SELECT id,name,description,permissions,is_system,created_at FROM role_profiles WHERE company_id=? ORDER BY is_system DESC,name', req.cid).map((p) => ({ ...p, permissions: JSON.parse(p.permissions) })))));
profiles.post('/', h((req, res) => {
  const data = validate(req.body);
  if (get('SELECT id FROM role_profiles WHERE company_id=? AND name=?', req.cid, data.name)) throw new HttpError(409, 'Ya existe un perfil con ese nombre.');
  const id = insert('role_profiles', { ...data, company_id: req.cid, is_system: 0 });
  res.status(201).json({ ...get('SELECT * FROM role_profiles WHERE id=?', id), permissions: JSON.parse(data.permissions) });
}));
profiles.put('/:id', h((req, res) => {
  const current = get('SELECT * FROM role_profiles WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!current) throw new HttpError(404, 'Perfil no encontrado.');
  if (current.name === 'Administrador') throw new HttpError(400, 'El perfil Administrador no se puede editar.');
  const data = validate(req.body);
  if (get('SELECT id FROM role_profiles WHERE company_id=? AND name=? AND id<>?', req.cid, data.name, current.id)) throw new HttpError(409, 'Ya existe un perfil con ese nombre.');
  update('role_profiles', current.id, data, req.cid);
  res.json({ ...get('SELECT * FROM role_profiles WHERE id=?', current.id), permissions: JSON.parse(data.permissions) });
}));
profiles.delete('/:id', h((req, res) => {
  const current = get('SELECT * FROM role_profiles WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!current) throw new HttpError(404, 'Perfil no encontrado.');
  if (current.is_system) throw new HttpError(400, 'Los perfiles de sistema no se pueden eliminar.');
  if (get('SELECT id FROM users WHERE profile_id=? LIMIT 1', current.id)) throw new HttpError(409, 'No se puede eliminar un perfil asignado a usuarios.');
  run('DELETE FROM role_profiles WHERE id=? AND company_id=?', current.id, req.cid);
  res.json({ ok: true });
}));
