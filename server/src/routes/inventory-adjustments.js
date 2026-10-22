import { Router } from 'express';
import { all, defaultWarehouse, get, insert, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import { addMovement, h, HttpError, round2, today } from '../lib.js';
import { assertPeriodOpen, post } from '../ledger.js';
import { listHardCap, setTruncatedHeaders } from '../pagination.js';

export const inventoryAdjustments = Router();
const REASONS = ['conteo_fisico', 'merma', 'danio', 'sobrante', 'otro'];

function loadAdjustment(cid, id) {
  const adjustment = get(`SELECT a.*, w.name warehouse_name, u.name created_by_name FROM inventory_adjustments a
    JOIN warehouses w ON w.id=a.warehouse_id LEFT JOIN users u ON u.id=a.created_by
    WHERE a.id=? AND a.company_id=?`, id, cid);
  if (!adjustment) throw new HttpError(404, 'Ajuste de inventario no encontrado.');
  adjustment.lines = all(`SELECT l.*, i.name item_name, i.reference FROM inventory_adjustment_lines l
    JOIN items i ON i.id=l.item_id WHERE l.adjustment_id=? ORDER BY l.id`, id);
  adjustment.journal_entry = get('SELECT id,date,number,description,ref_type,ref_id FROM journal_entries WHERE company_id=? AND ref_type=\'adjustment\' AND ref_id=? ORDER BY id DESC LIMIT 1', cid, -Number(id)) || null;
  if (adjustment.journal_entry) adjustment.journal_entry.lines = all(`SELECT l.*, a.code account_code, a.name account_name
    FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.entry_id=? ORDER BY l.id`, adjustment.journal_entry.id);
  return adjustment;
}

inventoryAdjustments.get('/stock', h((req, res) => {
  const warehouseId = Number(req.query.warehouse_id) || defaultWarehouse(req.cid);
  if (!warehouseId || !get('SELECT 1 FROM warehouses WHERE id=? AND company_id=? AND active=1', warehouseId, req.cid))
    throw new HttpError(400, 'Almacén inválido.');
  const cap = listHardCap();
  const total = get("SELECT COUNT(*) count FROM items i WHERE i.company_id=? AND i.type='product' AND i.track_inventory=1 AND i.active=1 AND i.has_variants=0", req.cid).count;
  const rows = all(`SELECT i.id,i.name,i.reference,i.unit,i.cost,
      COALESCE((SELECT SUM(m.quantity) FROM inventory_movements m WHERE m.company_id=i.company_id AND m.item_id=i.id AND m.warehouse_id=?),0) system_qty
    FROM items i WHERE i.company_id=? AND i.type='product' AND i.track_inventory=1 AND i.active=1 AND i.has_variants=0
    ORDER BY i.name LIMIT ?`, warehouseId, req.cid, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/inventory-adjustments/stock', companyId: req.cid, limit: cap });
  res.json(rows);
}));

inventoryAdjustments.get('/', h((req, res) => {
  let sql = `SELECT a.*, w.name warehouse_name, u.name created_by_name,
    (SELECT COUNT(*) FROM inventory_adjustment_lines l WHERE l.adjustment_id=a.id) line_count,
    (SELECT COALESCE(SUM(total_cost),0) FROM inventory_adjustment_lines l WHERE l.adjustment_id=a.id) total_cost
    FROM inventory_adjustments a JOIN warehouses w ON w.id=a.warehouse_id LEFT JOIN users u ON u.id=a.created_by
    WHERE a.company_id=?`;
  let countSql = 'SELECT COUNT(*) count FROM inventory_adjustments a WHERE a.company_id=?';
  const params = [req.cid];
  if (req.query.from) { sql += ' AND a.date>=?'; countSql += ' AND a.date>=?'; params.push(req.query.from); }
  if (req.query.to) { sql += ' AND a.date<=?'; countSql += ' AND a.date<=?'; params.push(req.query.to); }
  if (req.query.warehouse_id) { sql += ' AND a.warehouse_id=?'; countSql += ' AND a.warehouse_id=?'; params.push(req.query.warehouse_id); }
  const cap = listHardCap();
  const total = get(countSql, ...params).count;
  const rows = all(sql + ' ORDER BY a.date DESC,a.id DESC LIMIT ?', ...params, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/inventory-adjustments', companyId: req.cid, limit: cap });
  res.json(rows);
}));

inventoryAdjustments.get('/:id', h((req, res) => res.json(loadAdjustment(req.cid, req.params.id))));

inventoryAdjustments.post('/', h((req, res) => {
  const body = req.body || {};
  const date = body.date || today();
  const warehouseId = Number(body.warehouse_id) || defaultWarehouse(req.cid);
  const reason = String(body.reason || '');
  const lines = body.lines;
  if (!REASONS.includes(reason)) throw new HttpError(400, 'Selecciona un motivo válido para el ajuste.');
  if (!warehouseId || !get('SELECT 1 FROM warehouses WHERE id=? AND company_id=? AND active=1', warehouseId, req.cid))
    throw new HttpError(400, 'Almacén inválido.');
  if (!Array.isArray(lines) || !lines.length) throw new HttpError(400, 'Agrega al menos un producto al ajuste.');

  const id = tx(() => {
    assertPeriodOpen(req.cid, date);
    const seen = new Set();
    const prepared = lines.map((line) => {
      const itemId = Number(line.item_id), counted = Number(line.counted_qty);
      if (!Number.isInteger(itemId) || !Number.isFinite(counted) || counted < 0)
        throw new HttpError(400, 'Cada línea debe tener un producto y una cantidad contada válida.');
      if (seen.has(itemId)) throw new HttpError(400, 'No repitas productos en el mismo ajuste.');
      seen.add(itemId);
      const item = get("SELECT * FROM items WHERE id=? AND company_id=? AND type='product' AND track_inventory=1 AND active=1 AND has_variants=0", itemId, req.cid);
      if (!item) throw new HttpError(400, 'Solo puedes ajustar productos inventariables activos.');
      const system = get('SELECT COALESCE(SUM(quantity),0) qty FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=?', req.cid, item.id, warehouseId);
      const systemQty = round2(system.qty), countedQty = round2(counted), diffQty = round2(countedQty - systemQty);
      const unitCost = round2(Math.max(0, Number(item.cost) || 0));
      return { item, systemQty, countedQty, diffQty, unitCost, totalCost: round2(Math.abs(diffQty) * unitCost) };
    });
    const sequence = get("SELECT COALESCE(MAX(CAST(SUBSTR(number,4) AS INTEGER)),0)+1 n FROM inventory_adjustments WHERE company_id=?", req.cid).n;
    const number = `AJ-${String(sequence).padStart(6, '0')}`;
    const adjustmentId = insert('inventory_adjustments', {
      company_id: req.cid, warehouse_id: warehouseId, number, date, reason,
      notes: String(body.notes || '').trim() || null, created_by: req.user.id,
    });
    for (const line of prepared) {
      insert('inventory_adjustment_lines', {
        adjustment_id: adjustmentId, item_id: line.item.id, system_qty: line.systemQty, counted_qty: line.countedQty,
        diff_qty: line.diffQty, unit_cost: line.unitCost, total_cost: line.totalCost,
      });
      if (line.diffQty) addMovement(req.cid, {
        item_id: line.item.id, date, quantity: line.diffQty, unit_cost: line.unitCost, ref_type: 'adjustment',
        ref_id: -adjustmentId, note: `Ajuste ${number} · ${reason}`, warehouse_id: warehouseId,
      });
    }
    post(req.cid, 'adjustment', -adjustmentId);
    auditLog(req.cid, { userId: req.user.id, ip: req.ip, action: 'created', entity: 'inventory_adjustment', entityId: adjustmentId,
      after: get('SELECT id,number,date,reason,warehouse_id FROM inventory_adjustments WHERE id=? AND company_id=?', adjustmentId, req.cid) });
    return adjustmentId;
  });
  res.status(201).json(loadAdjustment(req.cid, id));
}));
