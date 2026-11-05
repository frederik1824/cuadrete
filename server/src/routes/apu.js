import { Router } from 'express';
import { all, get, insert, run, tx } from '../db.js';
import { h, HttpError } from '../lib.js';
import { boundedNumber } from '../module-validation.js';
import { auditLog } from '../audit-log.js';
import { setPageHeaders } from '../pagination.js';
import { BY_QUANTITY, RESOURCE_TYPES, computeApu, round2 } from '../lib/apu-calc.js';

// NM4: análisis de precios unitarios. Las versiones aprobadas no cambian; un cambio de precios crea
// un borrador nuevo. Las cifras las calcula siempre el servidor con lib/apu-calc.js.
export const apu = Router();

const idOf = (value, label) => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(404, `${label} no encontrado.`);
  return id;
};
function text(value, label, max, { required = false } = {}) {
  const v = value == null ? '' : String(value).trim();
  if (required && !v) throw new HttpError(400, `${label} es obligatorio.`);
  if (v.length > max) throw new HttpError(400, `${label} admite hasta ${max} caracteres.`);
  return v || null;
}
const log = (req, action, entityId, before, after) =>
  auditLog(req.cid, { userId: req.user.id, ip: req.ip, action, entity: 'apu', entityId, before, after });
function loadAnalysis(cid, id) {
  const a = get('SELECT * FROM apu_analyses WHERE id=? AND company_id=?', idOf(id, 'Análisis'), cid);
  if (!a) throw new HttpError(404, 'Análisis no encontrado.');
  return a;
}
function loadVersion(cid, analysis, vid) {
  const v = get('SELECT * FROM apu_versions WHERE id=? AND company_id=? AND analysis_id=?', idOf(vid, 'Versión'), cid, analysis.id);
  if (!v) throw new HttpError(404, 'Versión no encontrada.');
  return v;
}
const resourcesOf = (cid, versionId) => all('SELECT * FROM apu_resources WHERE company_id=? AND version_id=? ORDER BY sort, id', cid, versionId);
const withResources = (cid, v) => ({ ...v, resources: resourcesOf(cid, v.id) });

const pctField = (value, label) => boundedNumber(value ?? 0, label, { min: 0, max: 1000 });
function normalizePercentages(body, current = {}) {
  const pick = (k) => (Object.hasOwn(body || {}, k) ? body[k] : current[k]);
  const profitBase = pick('profit_base') ?? 'subtotal';
  if (!['subtotal', 'direct'].includes(profitBase)) throw new HttpError(400, 'Base de la utilidad no válida.');
  return {
    indirect_pct: pctField(pick('indirect_pct'), 'Indirectos (%)'),
    admin_pct: pctField(pick('admin_pct'), 'Administración (%)'),
    profit_pct: pctField(pick('profit_pct'), 'Utilidad (%)'),
    tools_pct_of_labor: pctField(pick('tools_pct_of_labor'), 'Herramientas (% de mano de obra)'),
    profit_base: profitBase,
  };
}
function normalizeResources(cid, list) {
  if (!Array.isArray(list) || list.length > 300) throw new HttpError(400, 'El análisis admite hasta 300 recursos.');
  return list.map((r, i) => {
    const where = `Recurso ${i + 1}`;
    if (!RESOURCE_TYPES.includes(r?.type)) throw new HttpError(400, `${where}: tipo no válido.`);
    let itemId = null, crewId = null;
    if (r.item_id != null && r.item_id !== '') {
      itemId = get('SELECT id FROM items WHERE id=? AND company_id=?', Number(r.item_id), cid)?.id;
      if (!itemId) throw new HttpError(404, `${where}: artículo no encontrado.`);
    }
    if (r.crew_id != null && r.crew_id !== '') {
      crewId = get('SELECT id FROM apu_crews WHERE id=? AND company_id=?', Number(r.crew_id), cid)?.id;
      if (!crewId) throw new HttpError(404, `${where}: cuadrilla no encontrada.`);
    }
    const row = {
      type: r.type, item_id: itemId, crew_id: crewId,
      description: text(r.description, `${where}: la descripción`, 200, { required: true }),
      unit: text(r.unit, `${where}: la unidad`, 20, { required: true }),
      quantity: null, unit_cost: null, waste_pct: 0, daily_cost: null, yield_per_day: null, sort: i,
    };
    if (BY_QUANTITY.has(r.type)) {
      row.quantity = boundedNumber(r.quantity, `${where}: cantidad`, { min: 0, max: 1e9, decimals: 4 });
      row.unit_cost = boundedNumber(r.unit_cost, `${where}: costo unitario`, { min: 0, max: 1e9, decimals: 4 });
      row.waste_pct = boundedNumber(r.waste_pct ?? 0, `${where}: desperdicio (%)`, { min: 0, max: 99.99, decimals: 4 });
    } else {
      row.daily_cost = boundedNumber(r.daily_cost, `${where}: costo diario`, { min: 0, max: 1e9, decimals: 4 });
      row.yield_per_day = boundedNumber(r.yield_per_day, `${where}: rendimiento por día`, { min: 0.0001, max: 1e9, decimals: 4 });
    }
    return row;
  });
}
function writeVersion(cid, versionId, pct, resources) {
  const calc = computeApu(resources, pct);
  run('DELETE FROM apu_resources WHERE company_id=? AND version_id=?', cid, versionId);
  for (const line of calc.lines) insert('apu_resources', { ...line, company_id: cid, version_id: versionId });
  run(`UPDATE apu_versions SET indirect_pct=?, admin_pct=?, profit_pct=?, tools_pct_of_labor=?, profit_base=?, tools_cost=?, direct_cost=?,
      indirect_cost=?, admin_cost=?, profit=?, unit_price=? WHERE id=? AND company_id=?`,
  pct.indirect_pct, pct.admin_pct, pct.profit_pct, pct.tools_pct_of_labor, pct.profit_base, calc.tools_cost, calc.direct_cost,
  calc.indirect_cost, calc.admin_cost, calc.profit, calc.unit_price, versionId, cid);
}
const copyable = (r) => ({ type: r.type, item_id: r.item_id, crew_id: r.crew_id, description: r.description, unit: r.unit, quantity: r.quantity,
  unit_cost: r.unit_cost, waste_pct: r.waste_pct, daily_cost: r.daily_cost, yield_per_day: r.yield_per_day });
const percentagesOf = (v) => ({ indirect_pct: v.indirect_pct, admin_pct: v.admin_pct, profit_pct: v.profit_pct, tools_pct_of_labor: v.tools_pct_of_labor, profit_base: v.profit_base });

// ---------- Cuadrillas ----------
function normalizeCrew(body) {
  const members = body?.members;
  if (!Array.isArray(members) || !members.length || members.length > 50) throw new HttpError(400, 'La cuadrilla necesita entre 1 y 50 integrantes.');
  const rows = members.map((m, i) => ({
    role: text(m?.role, `Integrante ${i + 1}: el puesto`, 80, { required: true }),
    quantity: boundedNumber(m?.quantity, `Integrante ${i + 1}: cantidad`, { min: 0.01, max: 1000 }),
    daily_wage: boundedNumber(m?.daily_wage, `Integrante ${i + 1}: jornal diario`, { min: 0, max: 1e7 }),
  }));
  return { name: text(body?.name, 'El nombre', 100, { required: true }), members_json: JSON.stringify(rows),
    daily_cost: round2(rows.reduce((s, m) => s + m.quantity * m.daily_wage, 0)) };
}
apu.get('/crews', h((req, res) => res.json(all('SELECT * FROM apu_crews WHERE company_id=? ORDER BY active DESC, name LIMIT 1000', req.cid)
  .map((c) => ({ ...c, members: JSON.parse(c.members_json) })))));
apu.post('/crews', h((req, res) => {
  const crew = normalizeCrew(req.body);
  const id = tx(() => { const crewId = insert('apu_crews', { ...crew, company_id: req.cid }); log(req, 'apu.crew_created', crewId, null, crew); return crewId; });
  res.status(201).json(get('SELECT * FROM apu_crews WHERE id=? AND company_id=?', id, req.cid));
}));
apu.put('/crews/:id', h((req, res) => {
  const crew = normalizeCrew(req.body);
  const active = Object.hasOwn(req.body || {}, 'active') ? (req.body.active ? 1 : 0) : 1;
  tx(() => {
    const before = get('SELECT * FROM apu_crews WHERE id=? AND company_id=?', idOf(req.params.id, 'Cuadrilla'), req.cid);
    if (!before) throw new HttpError(404, 'Cuadrilla no encontrada.');
    // Cambiar la cuadrilla no altera los APU existentes: su costo diario quedó copiado en cada recurso.
    run("UPDATE apu_crews SET name=?, members_json=?, daily_cost=?, active=?, updated_at=datetime('now') WHERE id=? AND company_id=?",
      crew.name, crew.members_json, crew.daily_cost, active, before.id, req.cid);
    log(req, 'apu.crew_updated', before.id, { daily_cost: before.daily_cost }, { daily_cost: crew.daily_cost, active });
  });
  res.json(get('SELECT * FROM apu_crews WHERE id=? AND company_id=?', Number(req.params.id), req.cid));
}));

// ---------- Vista previa (sin escribir) ----------
apu.post('/preview', h((req, res) => {
  const resources = normalizeResources(req.cid, req.body?.resources || []);
  res.json(computeApu(resources, normalizePercentages(req.body)));
}));

// ---------- Análisis ----------
apu.get('/', h((req, res) => {
  const where = ['1=1'], params = [];
  if (req.query.q) { where.push('(a.code LIKE ? OR a.name LIKE ?)'); params.push(`%${req.query.q}%`, `%${req.query.q}%`); }
  if (req.query.category) { where.push('a.category=?'); params.push(String(req.query.category)); }
  if (req.query.archived !== '1') where.push('a.archived_at IS NULL');
  const total = get(`SELECT COUNT(*) n FROM apu_analyses a WHERE a.company_id=? AND ${where.join(' AND ')}`, req.cid, ...params).n;
  const limit = req.query.limit !== undefined ? Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 1)) : 1000;
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const rows = all(`SELECT a.*, v.version_no, v.unit_price, v.direct_cost, v.approved_at,
      (SELECT d.id FROM apu_versions d WHERE d.company_id=a.company_id AND d.analysis_id=a.id AND d.status='draft') draft_id
    FROM apu_analyses a LEFT JOIN apu_versions v ON v.id=a.current_version_id
    WHERE a.company_id=? AND ${where.join(' AND ')} ORDER BY a.code LIMIT ? OFFSET ?`, req.cid, ...params, limit, offset);
  setPageHeaders(res, total);
  res.json(rows);
}));

apu.post('/', h((req, res) => {
  const b = req.body || {};
  const id = tx(() => {
    const code = text(b.code, 'El código', 30, { required: true });
    if (get('SELECT 1 FROM apu_analyses WHERE company_id=? AND code=?', req.cid, code)) throw new HttpError(409, 'Ya existe un análisis con ese código.');
    const analysisId = insert('apu_analyses', { company_id: req.cid, code, name: text(b.name, 'El nombre', 200, { required: true }),
      category: text(b.category, 'La categoría', 80), unit: text(b.unit, 'La unidad', 20, { required: true }), created_by: req.user.id });
    const vid = insert('apu_versions', { company_id: req.cid, analysis_id: analysisId, version_no: 1, status: 'draft', created_by: req.user.id });
    writeVersion(req.cid, vid, normalizePercentages(b), normalizeResources(req.cid, b.resources || []));
    log(req, 'apu.created', analysisId, null, { code });
    return analysisId;
  });
  res.status(201).json(loadAnalysis(req.cid, id));
}));

apu.get('/:id', h((req, res) => {
  const a = loadAnalysis(req.cid, req.params.id);
  res.json({ ...a, versions: all('SELECT * FROM apu_versions WHERE company_id=? AND analysis_id=? ORDER BY version_no DESC', req.cid, a.id) });
}));

apu.put('/:id', h((req, res) => {
  const b = req.body || {};
  tx(() => {
    const a = loadAnalysis(req.cid, req.params.id);
    if (Object.hasOwn(b, 'code') && b.code !== a.code) throw new HttpError(400, 'El código del análisis no se puede cambiar.');
    run('UPDATE apu_analyses SET name=?, category=?, unit=? WHERE id=? AND company_id=?',
      Object.hasOwn(b, 'name') ? text(b.name, 'El nombre', 200, { required: true }) : a.name,
      Object.hasOwn(b, 'category') ? text(b.category, 'La categoría', 80) : a.category,
      Object.hasOwn(b, 'unit') ? text(b.unit, 'La unidad', 20, { required: true }) : a.unit, a.id, req.cid);
    log(req, 'apu.updated', a.id, { name: a.name, unit: a.unit }, { name: b.name, unit: b.unit });
  });
  res.json(loadAnalysis(req.cid, req.params.id));
}));

apu.post('/:id/archive', h((req, res) => {
  tx(() => {
    const a = loadAnalysis(req.cid, req.params.id);
    const archived = req.body?.archived === false ? null : new Date().toISOString();
    run('UPDATE apu_analyses SET archived_at=? WHERE id=? AND company_id=?', archived, a.id, req.cid);
    log(req, archived ? 'apu.archived' : 'apu.unarchived', a.id, null, { archived: !!archived });
  });
  res.json(loadAnalysis(req.cid, req.params.id));
}));

apu.post('/:id/duplicate', h((req, res) => {
  const b = req.body || {};
  const id = tx(() => {
    const source = loadAnalysis(req.cid, req.params.id);
    const fromVersion = b.version_id ? loadVersion(req.cid, source, b.version_id) : get('SELECT * FROM apu_versions WHERE id=? AND company_id=?', source.current_version_id
      || get("SELECT id FROM apu_versions WHERE company_id=? AND analysis_id=? AND status='draft'", req.cid, source.id)?.id, req.cid);
    const code = text(b.code, 'El código', 30, { required: true });
    if (get('SELECT 1 FROM apu_analyses WHERE company_id=? AND code=?', req.cid, code)) throw new HttpError(409, 'Ya existe un análisis con ese código.');
    const analysisId = insert('apu_analyses', { company_id: req.cid, code, name: text(b.name ?? `${source.name} (copia)`, 'El nombre', 200, { required: true }),
      category: source.category, unit: source.unit, created_by: req.user.id });
    const vid = insert('apu_versions', { company_id: req.cid, analysis_id: analysisId, version_no: 1, status: 'draft', created_by: req.user.id });
    writeVersion(req.cid, vid, percentagesOf(fromVersion), resourcesOf(req.cid, fromVersion.id).map(copyable));
    log(req, 'apu.duplicated', analysisId, null, { from_analysis: source.id, from_version: fromVersion.id });
    return analysisId;
  });
  res.status(201).json(loadAnalysis(req.cid, id));
}));

// ---------- Versiones ----------
apu.get('/:id/versions/:vid', h((req, res) => {
  const a = loadAnalysis(req.cid, req.params.id);
  res.json(withResources(req.cid, loadVersion(req.cid, a, req.params.vid)));
}));

apu.put('/:id/versions/:vid', h((req, res) => {
  tx(() => {
    const a = loadAnalysis(req.cid, req.params.id);
    const v = loadVersion(req.cid, a, req.params.vid);
    if (v.status !== 'draft') throw new HttpError(409, 'Solo se puede editar la versión en borrador.');
    writeVersion(req.cid, v.id, normalizePercentages(req.body, v), normalizeResources(req.cid, req.body?.resources ?? resourcesOf(req.cid, v.id).map(copyable)));
  });
  const a = loadAnalysis(req.cid, req.params.id);
  res.json(withResources(req.cid, loadVersion(req.cid, a, req.params.vid)));
}));

function newDraftFrom(req, a, transform = (r) => r) {
  if (get("SELECT 1 FROM apu_versions WHERE company_id=? AND analysis_id=? AND status='draft'", req.cid, a.id)) throw new HttpError(409, 'Ya hay una versión en borrador.');
  if (!a.current_version_id) throw new HttpError(409, 'Aprueba primero la versión inicial.');
  const current = get('SELECT * FROM apu_versions WHERE id=? AND company_id=?', a.current_version_id, req.cid);
  const max = get('SELECT MAX(version_no) n FROM apu_versions WHERE company_id=? AND analysis_id=?', req.cid, a.id).n;
  const vid = insert('apu_versions', { company_id: req.cid, analysis_id: a.id, version_no: max + 1, status: 'draft', created_by: req.user.id });
  const before = resourcesOf(req.cid, current.id);
  writeVersion(req.cid, vid, percentagesOf(current), before.map(copyable).map(transform));
  return { vid, before, current };
}

apu.post('/:id/versions', h((req, res) => {
  const vid = tx(() => {
    const a = loadAnalysis(req.cid, req.params.id);
    const { vid: created } = newDraftFrom(req, a);
    log(req, 'apu.version_created', a.id, null, { version_id: created });
    return created;
  });
  const a = loadAnalysis(req.cid, req.params.id);
  res.status(201).json(withResources(req.cid, loadVersion(req.cid, a, vid)));
}));

// Actualiza los costos de los insumos vinculados a artículos con el costo actual del inventario. Crea v+1.
apu.post('/:id/reprice', h((req, res) => {
  const result = tx(() => {
    const a = loadAnalysis(req.cid, req.params.id);
    const costs = new Map(all('SELECT id, cost FROM items WHERE company_id=?', req.cid).map((i) => [i.id, i.cost]));
    const { vid, before, current } = newDraftFrom(req, a, (r) => (r.item_id && BY_QUANTITY.has(r.type) && costs.has(r.item_id) ? { ...r, unit_cost: costs.get(r.item_id) } : r));
    const after = resourcesOf(req.cid, vid);
    // La copia conserva el orden: se compara posición a posición.
    const changes = after.filter((r, i) => r.unit_cost !== before[i]?.unit_cost)
      .map((r) => ({ description: r.description, from: before[r.sort]?.unit_cost ?? null, to: r.unit_cost }));
    const draft = get('SELECT unit_price FROM apu_versions WHERE id=? AND company_id=?', vid, req.cid);
    log(req, 'apu.repriced', a.id, { unit_price: current.unit_price }, { version_id: vid, unit_price: draft.unit_price, changes: changes.length });
    return { version_id: vid, unit_price_before: current.unit_price, unit_price_after: draft.unit_price, changes };
  });
  res.status(201).json(result);
}));

apu.post('/:id/versions/:vid/approve', h((req, res) => {
  tx(() => {
    const a = loadAnalysis(req.cid, req.params.id);
    const v = loadVersion(req.cid, a, req.params.vid);
    if (v.status !== 'draft') throw new HttpError(409, 'Solo se aprueba la versión en borrador.');
    if (!get('SELECT 1 FROM apu_resources WHERE company_id=? AND version_id=?', req.cid, v.id)) throw new HttpError(400, 'El análisis debe tener al menos un recurso.');
    const reason = text(req.body?.reason, 'El motivo', 1000);
    if (v.version_no > 1 && !reason) throw new HttpError(400, 'Indica el motivo del cambio.');
    run("UPDATE apu_versions SET status='superseded' WHERE company_id=? AND analysis_id=? AND status='approved'", req.cid, a.id);
    run("UPDATE apu_versions SET status='approved', reason=?, approved_by=?, approved_at=datetime('now') WHERE id=? AND company_id=?", reason, req.user.id, v.id, req.cid);
    run('UPDATE apu_analyses SET current_version_id=? WHERE id=? AND company_id=?', v.id, a.id, req.cid);
    log(req, 'apu.version_approved', a.id, { current_version_id: a.current_version_id }, { version_id: v.id, unit_price: v.unit_price, reason });
  });
  const a = loadAnalysis(req.cid, req.params.id);
  res.json(withResources(req.cid, loadVersion(req.cid, a, req.params.vid)));
}));
