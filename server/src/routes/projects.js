import crypto from 'node:crypto';
import { Router } from 'express';
import { all, get, insert, run, tx } from '../db.js';
import { h, HttpError, round2 } from '../lib.js';
import { boundedNumber, isoDate } from '../module-validation.js';
import { auditLog } from '../audit-log.js';
import { NOT_OPENING } from '../lib/opening.js';
import { listHardCap, setPageHeaders } from '../pagination.js';

// NM3: el proyecto no genera asientos ni documentos. Sus cifras se leen del libro y de los
// documentos existentes a través de su centro de costo propio.
export const projects = Router();

const STATUSES = ['planning', 'active', 'on_hold', 'completed', 'canceled'];
const FINAL = new Set(['completed', 'canceled']);
const TRANSITIONS = {
  planning: ['active', 'canceled'],
  active: ['on_hold', 'completed', 'canceled'],
  on_hold: ['active', 'completed', 'canceled'],
  completed: [],
  canceled: [],
};

const idOf = (value, label = 'Registro') => {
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
const optionalDate = (value, label) => (value == null || value === '' ? null : isoDate(value, label));
function loadProject(cid, id) {
  const p = get('SELECT * FROM projects WHERE id=? AND company_id=?', idOf(id, 'Proyecto'), cid);
  if (!p) throw new HttpError(404, 'Proyecto no encontrado.');
  return p;
}
function loadVersion(cid, project, vid) {
  const v = get('SELECT * FROM project_budget_versions WHERE id=? AND company_id=? AND project_id=?', idOf(vid, 'Versión'), cid, project.id);
  if (!v) throw new HttpError(404, 'Versión no encontrada.');
  return v;
}
function checkContact(cid, id) {
  if (id == null || id === '') return null;
  const c = get('SELECT id, is_client, active FROM contacts WHERE id=? AND company_id=?', Number(id), cid);
  if (!c) throw new HttpError(404, 'Cliente no encontrado.');
  if (!c.is_client || !c.active) throw new HttpError(400, 'El cliente del proyecto debe ser un cliente activo.');
  return c.id;
}
function checkManager(cid, id) {
  if (id == null || id === '') return null;
  const u = get('SELECT id FROM users WHERE id=? AND company_id=?', Number(id), cid);
  if (!u) throw new HttpError(404, 'Responsable no encontrado.');
  return u.id;
}
function checkDates(start, end) {
  if (start && end && end < start) throw new HttpError(400, 'La fecha final no puede ser anterior a la inicial.');
}
const log = (req, action, entityId, before, after) =>
  auditLog(req.cid, { userId: req.user.id, ip: req.ip, action, entity: 'project', entityId, before, after });

/** Rechaza usar el centro de costo de un proyecto cerrado en un documento nuevo o al cambiarlo. */
export function assertCostCenterOpen(cid, costCenterId, previousId = null) {
  if (!costCenterId || Number(costCenterId) === Number(previousId)) return;
  const p = get('SELECT status FROM projects WHERE company_id=? AND cost_center_id=?', cid, Number(costCenterId));
  if (p && FINAL.has(p.status)) throw new HttpError(400, 'El proyecto está cerrado: no admite imputaciones nuevas.');
}
export const costCenterHasProject = (cid, costCenterId) =>
  !!get('SELECT 1 FROM projects WHERE company_id=? AND cost_center_id=?', cid, Number(costCenterId));

// ---------- Cifras ----------
function versionTotals(cid, versionId) {
  if (!versionId) return { cost: 0, price: 0 };
  const v = get('SELECT total_cost, total_price FROM project_budget_versions WHERE id=? AND company_id=?', versionId, cid);
  return { cost: v?.total_cost || 0, price: v?.total_price || 0 };
}
function physicalProgress(cid, project) {
  if (!project.current_version_id) return 0;
  const row = get(`SELECT SUM(l.total_cost) weight,
      SUM(l.total_cost * COALESCE((SELECT g.physical_pct FROM project_progress g WHERE g.company_id=l.company_id AND g.project_id=?
        AND g.line_key=l.line_key ORDER BY g.date DESC, g.id DESC LIMIT 1), 0)) weighted
    FROM project_budget_lines l WHERE l.company_id=? AND l.version_id=?`, project.id, cid, project.current_version_id);
  return row?.weight ? round2(row.weighted / row.weight) : 0;
}
function dateFilter(alias, from, to, params) {
  let sql = '';
  if (from) { sql += ` AND ${alias}.date>=?`; params.push(from); }
  if (to) { sql += ` AND ${alias}.date<=?`; params.push(to); }
  return sql;
}
function figures(cid, project, { from = null, to = null, detail = false } = {}) {
  const cc = project.cost_center_id;
  const budget = versionTotals(cid, project.current_version_id);
  const committedRows = all(`SELECT id, number, date, total FROM purchase_docs
    WHERE company_id=? AND cost_center_id=? AND doc_type='purchase_order' AND status='open' ORDER BY date, id`, cid, cc);
  const pActual = [cid, cc];
  const actualRows = all(`SELECT e.ref_type, e.ref_id, e.date, e.description, ROUND(SUM(l.debit - l.credit), 2) amount,
      CASE e.ref_type WHEN 'purchase' THEN (SELECT x.doc_type FROM purchase_docs x WHERE x.id=e.ref_id AND x.company_id=e.company_id)
        WHEN 'sales' THEN (SELECT x.doc_type FROM sales_docs x WHERE x.id=e.ref_id AND x.company_id=e.company_id) END doc_type
    FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id
    WHERE e.company_id=? AND l.cost_center_id=? AND a.type IN ('cost','expense')${dateFilter('e', from, to, pActual)}
    GROUP BY e.id ORDER BY e.date, e.id`, ...pActual);
  const pPaid = [cid, cc];
  const paidRows = all(`SELECT p.id payment_id, p.number, p.date, d.id doc_id, d.doc_type, d.number doc_number, ROUND(SUM(a.amount), 2) amount
    FROM payment_allocations a JOIN payments p ON p.id=a.payment_id JOIN purchase_docs d ON d.id=a.purchase_doc_id
    WHERE p.company_id=? AND d.cost_center_id=? AND p.status<>'void' AND d.status<>'void'${dateFilter('p', from, to, pPaid)}
    GROUP BY p.id, d.id ORDER BY p.date, p.id`, ...pPaid);
  const pInv = [cid, cc];
  const invoicedRows = all(`SELECT d.id, d.doc_type, d.number, d.date, CASE WHEN d.doc_type='credit_note' THEN -d.total ELSE d.total END amount
    FROM sales_docs d WHERE d.${NOT_OPENING} AND d.company_id=? AND d.cost_center_id=?
      AND d.doc_type IN ('invoice','sales_debit_note','credit_note') AND d.status NOT IN ('void','draft')${dateFilter('d', from, to, pInv)}
    ORDER BY d.date, d.id`, ...pInv);
  const sum = (rows, key = 'amount') => round2(rows.reduce((s, r) => s + (r[key] || 0), 0));
  const actual = sum(actualRows), invoiced = sum(invoicedRows);
  const out = {
    budget_cost: budget.cost, budget_price: budget.price,
    committed: sum(committedRows, 'total'), actual_cost: actual, paid: sum(paidRows), invoiced,
    physical_progress: physicalProgress(cid, project),
    financial_progress: budget.cost ? round2((actual / budget.cost) * 100) : null,
    margin_budget: round2(budget.price - budget.cost), margin_actual: round2(invoiced - actual),
  };
  if (detail) out.detail = { committed: committedRows, actual_cost: actualRows, paid: paidRows, invoiced: invoicedRows };
  return out;
}

// ---------- Proyectos ----------
projects.get('/', h((req, res) => {
  const where = ['1=1'], params = [];
  if (req.query.status) { if (!STATUSES.includes(req.query.status)) throw new HttpError(400, 'Estado no válido.'); where.push('p.status=?'); params.push(req.query.status); }
  if (req.query.contact_id) { where.push('p.contact_id=?'); params.push(Number(req.query.contact_id)); }
  if (req.query.q) { where.push('(p.code LIKE ? OR p.name LIKE ?)'); params.push(`%${req.query.q}%`, `%${req.query.q}%`); }
  if (req.query.archived !== '1') where.push('p.archived_at IS NULL');
  const total = get(`SELECT COUNT(*) n FROM projects p WHERE p.company_id=? AND ${where.join(' AND ')}`, req.cid, ...params).n;
  const paged = req.query.limit !== undefined;
  const limit = paged ? Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 1)) : listHardCap(1000);
  const offset = paged ? Math.max(0, Number.parseInt(req.query.offset, 10) || 0) : 0;
  // Una sola consulta agregada por página: presupuesto vigente, costo real y avance físico.
  const rows = all(`SELECT p.*, c.name contact_name, u.name manager_name,
      COALESCE(v.total_cost, 0) budget_cost, COALESCE(v.total_price, 0) budget_price,
      COALESCE((SELECT ROUND(SUM(l.debit - l.credit), 2) FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
        JOIN accounts a ON a.id=l.account_id WHERE e.company_id=p.company_id AND l.cost_center_id=p.cost_center_id
        AND a.type IN ('cost','expense')), 0) actual_cost,
      COALESCE((SELECT ROUND(SUM(bl.total_cost * COALESCE((SELECT g.physical_pct FROM project_progress g WHERE g.company_id=bl.company_id
          AND g.project_id=p.id AND g.line_key=bl.line_key ORDER BY g.date DESC, g.id DESC LIMIT 1), 0)) / NULLIF(SUM(bl.total_cost), 0), 2)
        FROM project_budget_lines bl WHERE bl.company_id=p.company_id AND bl.version_id=p.current_version_id), 0) physical_progress
    FROM projects p LEFT JOIN contacts c ON c.id=p.contact_id LEFT JOIN users u ON u.id=p.manager_user_id
    LEFT JOIN project_budget_versions v ON v.id=p.current_version_id
    WHERE p.company_id=? AND ${where.join(' AND ')} ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`, req.cid, ...params, limit, offset);
  setPageHeaders(res, total);
  res.json(rows);
}));

projects.post('/', h((req, res) => {
  const b = req.body || {};
  const id = tx(() => {
    const code = text(b.code, 'El código', 30, { required: true });
    const name = text(b.name, 'El nombre', 150, { required: true });
    if (get('SELECT 1 FROM projects WHERE company_id=? AND code=?', req.cid, code)) throw new HttpError(409, 'Ya existe un proyecto con ese código.');
    const start = optionalDate(b.start_date, 'Fecha inicial'), end = optionalDate(b.end_date, 'Fecha final');
    checkDates(start, end);
    const costCenterId = insert('cost_centers', { company_id: req.cid, code, name: `Proyecto ${code} · ${name}`.slice(0, 200), active: 1 });
    const projectId = insert('projects', {
      company_id: req.cid, code, name, description: text(b.description, 'La descripción', 2000),
      contact_id: checkContact(req.cid, b.contact_id), manager_user_id: checkManager(req.cid, b.manager_user_id),
      start_date: start, end_date: end, status: 'planning', cost_center_id: costCenterId, created_by: req.user.id,
    });
    insert('project_budget_versions', { company_id: req.cid, project_id: projectId, version_no: 1, status: 'draft', created_by: req.user.id });
    log(req, 'project.created', projectId, null, { code, name, cost_center_id: costCenterId });
    return projectId;
  });
  res.status(201).json(loadProject(req.cid, id));
}));

projects.get('/:id', h((req, res) => {
  const p = loadProject(req.cid, req.params.id);
  const versions = all('SELECT * FROM project_budget_versions WHERE company_id=? AND project_id=? ORDER BY version_no DESC', req.cid, p.id);
  res.json({ ...p, versions });
}));

projects.put('/:id', h((req, res) => {
  const b = req.body || {};
  tx(() => {
    const p = loadProject(req.cid, req.params.id);
    if (Object.hasOwn(b, 'code') && b.code !== p.code) throw new HttpError(400, 'El código del proyecto no se puede cambiar.');
    const next = {
      name: Object.hasOwn(b, 'name') ? text(b.name, 'El nombre', 150, { required: true }) : p.name,
      description: Object.hasOwn(b, 'description') ? text(b.description, 'La descripción', 2000) : p.description,
      contact_id: Object.hasOwn(b, 'contact_id') ? checkContact(req.cid, b.contact_id) : p.contact_id,
      manager_user_id: Object.hasOwn(b, 'manager_user_id') ? checkManager(req.cid, b.manager_user_id) : p.manager_user_id,
      start_date: Object.hasOwn(b, 'start_date') ? optionalDate(b.start_date, 'Fecha inicial') : p.start_date,
      end_date: Object.hasOwn(b, 'end_date') ? optionalDate(b.end_date, 'Fecha final') : p.end_date,
      status: p.status, end_date_actual: p.end_date_actual,
    };
    checkDates(next.start_date, next.end_date);
    if (Object.hasOwn(b, 'status') && b.status !== p.status) {
      if (!STATUSES.includes(b.status) || !TRANSITIONS[p.status].includes(b.status))
        throw new HttpError(400, `No se puede pasar de «${p.status}» a «${b.status}».`);
      next.status = b.status;
      if (FINAL.has(b.status)) {
        next.end_date_actual = p.end_date_actual || new Date().toISOString().slice(0, 10);
        run('UPDATE cost_centers SET active=0 WHERE id=? AND company_id=?', p.cost_center_id, req.cid);
      }
    }
    run(`UPDATE projects SET name=?, description=?, contact_id=?, manager_user_id=?, start_date=?, end_date=?, status=?, end_date_actual=?
      WHERE id=? AND company_id=?`, next.name, next.description, next.contact_id, next.manager_user_id, next.start_date, next.end_date,
    next.status, next.end_date_actual, p.id, req.cid);
    if (FINAL.has(next.status) || next.name !== p.name)
      run('UPDATE cost_centers SET name=? WHERE id=? AND company_id=?', `Proyecto ${p.code} · ${next.name}`.slice(0, 200), p.cost_center_id, req.cid);
    log(req, next.status !== p.status ? 'project.status_changed' : 'project.updated', p.id,
      { status: p.status, name: p.name }, { status: next.status, name: next.name });
  });
  res.json(loadProject(req.cid, req.params.id));
}));

projects.post('/:id/archive', h((req, res) => {
  tx(() => {
    const p = loadProject(req.cid, req.params.id);
    if (!FINAL.has(p.status)) throw new HttpError(409, 'Solo se archivan proyectos completados o cancelados.');
    if (p.archived_at) return;
    run("UPDATE projects SET archived_at=datetime('now') WHERE id=? AND company_id=?", p.id, req.cid);
    log(req, 'project.archived', p.id, null, { archived: true });
  });
  res.json(loadProject(req.cid, req.params.id));
}));

projects.get('/:id/summary', h((req, res) => {
  const p = loadProject(req.cid, req.params.id);
  const from = optionalDate(req.query.from, 'Desde'), to = optionalDate(req.query.to, 'Hasta');
  res.json(figures(req.cid, p, { from, to, detail: req.query.detail === '1' }));
}));

// ---------- Presupuesto ----------
function versionContent(cid, versionId) {
  const chapters = all('SELECT * FROM project_budget_chapters WHERE company_id=? AND version_id=? ORDER BY sort, id', cid, versionId);
  const lines = all('SELECT * FROM project_budget_lines WHERE company_id=? AND version_id=? ORDER BY sort, id', cid, versionId);
  return chapters.map((c) => ({ ...c, lines: lines.filter((l) => l.chapter_id === c.id) }));
}
function writeContent(cid, versionId, chapters) {
  run('DELETE FROM project_budget_lines WHERE company_id=? AND version_id=?', cid, versionId);
  run('DELETE FROM project_budget_chapters WHERE company_id=? AND version_id=?', cid, versionId);
  let cost = 0, price = 0;
  for (const c of chapters) {
    const chapterId = insert('project_budget_chapters', { company_id: cid, version_id: versionId, code: c.code, name: c.name, sort: c.sort });
    for (const l of c.lines) {
      insert('project_budget_lines', { company_id: cid, version_id: versionId, chapter_id: chapterId, ...l });
      cost += l.total_cost; price += l.total_price;
    }
  }
  run('UPDATE project_budget_versions SET total_cost=?, total_price=? WHERE id=? AND company_id=?', round2(cost), round2(price), versionId, cid);
}
function normalizeContent(body) {
  const chapters = body?.chapters;
  if (!Array.isArray(chapters) || chapters.length > 500) throw new HttpError(400, 'El presupuesto admite hasta 500 capítulos.');
  const keys = new Set();
  let count = 0;
  return chapters.map((c, ci) => {
    if (!Array.isArray(c?.lines)) throw new HttpError(400, `Capítulo ${ci + 1}: faltan las partidas.`);
    count += c.lines.length;
    if (count > 5000) throw new HttpError(400, 'El presupuesto admite hasta 5.000 partidas.');
    return {
      code: text(c.code, `Capítulo ${ci + 1}: el código`, 30, { required: true }),
      name: text(c.name, `Capítulo ${ci + 1}: el nombre`, 300, { required: true }),
      sort: Number.isSafeInteger(Number(c.sort)) ? Number(c.sort) : ci,
      lines: c.lines.map((l, li) => {
        const where = `Capítulo ${ci + 1}, partida ${li + 1}`;
        const lineKey = l?.line_key == null || l.line_key === '' ? crypto.randomUUID() : text(l.line_key, `${where}: la clave`, 64);
        if (keys.has(lineKey)) throw new HttpError(400, `${where}: clave de partida repetida.`);
        keys.add(lineKey);
        const quantity = boundedNumber(l?.quantity, `${where}: cantidad`, { min: 0.01, max: 1e9 });
        const unitCost = boundedNumber(l?.unit_cost, `${where}: costo unitario`, { min: 0, max: 1e9 });
        const unitPrice = boundedNumber(l?.unit_price, `${where}: precio unitario`, { min: 0, max: 1e9 });
        return {
          line_key: lineKey, code: text(l?.code, `${where}: el código`, 30, { required: true }),
          description: text(l?.description, `${where}: la descripción`, 300, { required: true }),
          unit: text(l?.unit, `${where}: la unidad`, 20, { required: true }),
          quantity, unit_cost: unitCost, unit_price: unitPrice,
          total_cost: round2(quantity * unitCost), total_price: round2(quantity * unitPrice),
          sort: Number.isSafeInteger(Number(l?.sort)) ? Number(l.sort) : li,
        };
      }),
    };
  });
}

projects.get('/:id/versions/compare', h((req, res) => {
  const p = loadProject(req.cid, req.params.id);
  const a = loadVersion(req.cid, p, req.query.a), b = loadVersion(req.cid, p, req.query.b);
  const lines = (v) => new Map(all('SELECT * FROM project_budget_lines WHERE company_id=? AND version_id=?', req.cid, v.id).map((l) => [l.line_key, l]));
  const la = lines(a), lb = lines(b);
  const fields = ['code', 'description', 'unit', 'quantity', 'unit_cost', 'unit_price', 'total_cost', 'total_price'];
  const pick = (l) => (l ? Object.fromEntries(fields.map((f) => [f, l[f]])) : null);
  const changes = [];
  for (const key of new Set([...la.keys(), ...lb.keys()])) {
    const x = la.get(key), y = lb.get(key);
    const type = !x ? 'added' : !y ? 'removed' : fields.some((f) => x[f] !== y[f]) ? 'changed' : null;
    if (type) changes.push({ line_key: key, type, a: pick(x), b: pick(y) });
  }
  res.json({ a: { id: a.id, version_no: a.version_no, total_cost: a.total_cost, total_price: a.total_price },
    b: { id: b.id, version_no: b.version_no, total_cost: b.total_cost, total_price: b.total_price }, changes });
}));

projects.get('/:id/versions/:vid', h((req, res) => {
  const p = loadProject(req.cid, req.params.id);
  const v = loadVersion(req.cid, p, req.params.vid);
  res.json({ ...v, chapters: versionContent(req.cid, v.id) });
}));

projects.put('/:id/versions/:vid', h((req, res) => {
  const chapters = normalizeContent(req.body);
  tx(() => {
    const p = loadProject(req.cid, req.params.id);
    const v = loadVersion(req.cid, p, req.params.vid);
    if (v.status !== 'draft') throw new HttpError(409, 'Solo se puede editar la versión en borrador.');
    if (FINAL.has(p.status)) throw new HttpError(409, 'El proyecto está cerrado.');
    writeContent(req.cid, v.id, chapters);
    if (Object.hasOwn(req.body, 'label')) run('UPDATE project_budget_versions SET label=? WHERE id=? AND company_id=?', text(req.body.label, 'La etiqueta', 100), v.id, req.cid);
  });
  const p = loadProject(req.cid, req.params.id);
  const v = loadVersion(req.cid, p, req.params.vid);
  res.json({ ...v, chapters: versionContent(req.cid, v.id) });
}));

projects.post('/:id/versions', h((req, res) => {
  const id = tx(() => {
    const p = loadProject(req.cid, req.params.id);
    if (FINAL.has(p.status)) throw new HttpError(409, 'El proyecto está cerrado.');
    if (get("SELECT 1 FROM project_budget_versions WHERE company_id=? AND project_id=? AND status='draft'", req.cid, p.id))
      throw new HttpError(409, 'Ya hay una versión en borrador.');
    if (!p.current_version_id) throw new HttpError(409, 'Aprueba primero la versión inicial.');
    const max = get('SELECT MAX(version_no) n FROM project_budget_versions WHERE company_id=? AND project_id=?', req.cid, p.id).n;
    const vid = insert('project_budget_versions', { company_id: req.cid, project_id: p.id, version_no: max + 1, status: 'draft', created_by: req.user.id });
    writeContent(req.cid, vid, versionContent(req.cid, p.current_version_id).map((c) => ({
      code: c.code, name: c.name, sort: c.sort,
      lines: c.lines.map(({ line_key, code, description, unit, quantity, unit_cost, unit_price, total_cost, total_price, sort }) =>
        ({ line_key, code, description, unit, quantity, unit_cost, unit_price, total_cost, total_price, sort })),
    })));
    log(req, 'project.version_created', p.id, null, { version_no: max + 1 });
    return vid;
  });
  const p = loadProject(req.cid, req.params.id);
  res.status(201).json({ ...loadVersion(req.cid, p, id), chapters: versionContent(req.cid, id) });
}));

projects.post('/:id/versions/:vid/approve', h((req, res) => {
  tx(() => {
    const p = loadProject(req.cid, req.params.id);
    const v = loadVersion(req.cid, p, req.params.vid);
    if (v.status !== 'draft') throw new HttpError(409, 'Solo se aprueba la versión en borrador.');
    if (FINAL.has(p.status)) throw new HttpError(409, 'El proyecto está cerrado.');
    if (!get('SELECT 1 FROM project_budget_lines WHERE company_id=? AND version_id=?', req.cid, v.id))
      throw new HttpError(400, 'La versión debe tener al menos una partida.');
    const reason = text(req.body?.reason, 'El motivo', 1000);
    if (v.version_no > 1 && !reason) throw new HttpError(400, 'Indica el motivo del cambio de presupuesto.');
    run("UPDATE project_budget_versions SET status='superseded' WHERE company_id=? AND project_id=? AND status='approved'", req.cid, p.id);
    run("UPDATE project_budget_versions SET status='approved', reason=?, approved_by=?, approved_at=datetime('now') WHERE id=? AND company_id=?",
      reason, req.user.id, v.id, req.cid);
    run('UPDATE projects SET current_version_id=? WHERE id=? AND company_id=?', v.id, p.id, req.cid);
    log(req, 'project.version_approved', p.id, { current_version_id: p.current_version_id },
      { current_version_id: v.id, version_no: v.version_no, total_cost: v.total_cost, total_price: v.total_price, reason });
  });
  const p = loadProject(req.cid, req.params.id);
  res.json(loadVersion(req.cid, p, req.params.vid));
}));

// ---------- Avance ----------
projects.get('/:id/progress', h((req, res) => {
  const p = loadProject(req.cid, req.params.id);
  res.json(all('SELECT * FROM project_progress WHERE company_id=? AND project_id=? ORDER BY date DESC, id DESC LIMIT 5000', req.cid, p.id));
}));

projects.post('/:id/progress', h((req, res) => {
  const b = req.body || {};
  const id = tx(() => {
    const p = loadProject(req.cid, req.params.id);
    if (!['active', 'on_hold'].includes(p.status)) throw new HttpError(409, 'Solo se registra avance en proyectos activos o en pausa.');
    const lineKey = text(b.line_key, 'La partida', 64, { required: true });
    if (!p.current_version_id || !get('SELECT 1 FROM project_budget_lines WHERE company_id=? AND version_id=? AND line_key=?', req.cid, p.current_version_id, lineKey))
      throw new HttpError(400, 'La partida no existe en el presupuesto vigente.');
    const pct = boundedNumber(b.physical_pct, 'Avance', { min: 0, max: 100 });
    const progressId = insert('project_progress', {
      company_id: req.cid, project_id: p.id, line_key: lineKey, date: isoDate(b.date, 'Fecha'), physical_pct: pct,
      note: text(b.note, 'La nota', 500), created_by: req.user.id,
    });
    log(req, 'project.progress_recorded', p.id, null, { line_key: lineKey, physical_pct: pct, date: b.date });
    return progressId;
  });
  res.status(201).json(get('SELECT * FROM project_progress WHERE id=? AND company_id=?', id, req.cid));
}));
