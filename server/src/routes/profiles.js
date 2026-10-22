import { Router } from 'express';
import { all, get, insert, update, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import { h, HttpError } from '../lib.js';
import { requireAdmin } from './auth.js';
import { listHardCap, setTruncatedHeaders } from '../pagination.js';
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
profiles.get('/', h((req, res) => {
  const cap = listHardCap();
  const total = get('SELECT COUNT(*) count FROM role_profiles WHERE company_id=?', req.cid).count;
  const rows = all('SELECT id,name,description,permissions,is_system,created_at FROM role_profiles WHERE company_id=? ORDER BY is_system DESC,name LIMIT ?', req.cid, cap).map((p) => ({ ...p, permissions: JSON.parse(p.permissions) }));
  if (total > cap) setTruncatedHeaders(res, total, { route: '/profiles', companyId: req.cid, limit: cap });
  res.json(rows);
}));
profiles.post('/', h((req, res) => {
  const data = validate(req.body);
  if (get('SELECT id FROM role_profiles WHERE company_id=? AND name=?', req.cid, data.name)) throw new HttpError(409, 'Ya existe un perfil con ese nombre.');
  const id = tx(() => {
    const profileId = insert('role_profiles', { ...data, company_id: req.cid, is_system: 0 });
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'created', entity: 'role_profile', entityId: profileId,
      after: get('SELECT id,name,description,permissions,is_system FROM role_profiles WHERE id=? AND company_id=?', profileId, req.cid) });
    return profileId;
  });
  res.status(201).json({ ...get('SELECT * FROM role_profiles WHERE id=?', id), permissions: JSON.parse(data.permissions) });
}));
profiles.put('/:id', h((req, res) => {
  const current = get('SELECT * FROM role_profiles WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!current) throw new HttpError(404, 'Perfil no encontrado.');
  if (current.name === 'Administrador') throw new HttpError(400, 'El perfil Administrador no se puede editar.');
  const data = validate(req.body);
  if (get('SELECT id FROM role_profiles WHERE company_id=? AND name=? AND id<>?', req.cid, data.name, current.id)) throw new HttpError(409, 'Ya existe un perfil con ese nombre.');
  tx(() => {
    update('role_profiles', current.id, data, req.cid);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'updated', entity: 'role_profile', entityId: current.id,
      before: { id: current.id, name: current.name, description: current.description, permissions: current.permissions, is_system: current.is_system },
      after: get('SELECT id,name,description,permissions,is_system FROM role_profiles WHERE id=? AND company_id=?', current.id, req.cid) });
  });
  res.json({ ...get('SELECT * FROM role_profiles WHERE id=?', current.id), permissions: JSON.parse(data.permissions) });
}));
profiles.delete('/:id', h((req, res) => {
  const current = get('SELECT * FROM role_profiles WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!current) throw new HttpError(404, 'Perfil no encontrado.');
  if (current.is_system) throw new HttpError(400, 'Los perfiles de sistema no se pueden eliminar.');
  if (get('SELECT id FROM users WHERE profile_id=? LIMIT 1', current.id)) throw new HttpError(409, 'No se puede eliminar un perfil asignado a usuarios.');
  tx(() => {
    run('DELETE FROM role_profiles WHERE id=? AND company_id=?', current.id, req.cid);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'deleted', entity: 'role_profile', entityId: current.id,
      before: { id: current.id, name: current.name, description: current.description, permissions: current.permissions, is_system: current.is_system } });
  });
  res.json({ ok: true });
}));
