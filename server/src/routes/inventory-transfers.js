import { boundedAuditPayload, derivedSnapshot } from '../audit-snapshot.js';
import { atomic, boundedNumber, tenantParent, isoDate } from '../module-validation.js';
import { Router } from 'express';
import { all, get, insert, run, tx } from '../db.js';
import { auditLog } from '../audit-log.js';
import { addMovement, h, HttpError, removeMovements, resolveTemplate, round2, takeNumber, today } from '../lib.js';
import { listHardCap, setTruncatedHeaders } from '../pagination.js';

export const inventoryTransfers = Router();

function loadTransfer(cid, id) {
  const transfer = get(`
    SELECT t.*,
           wf.name from_warehouse_name,
           wt.name to_warehouse_name,
           uc.name created_by_name,
           ur.name received_by_name,
           (SELECT COUNT(*) FROM warehouse_transfer_lines l WHERE l.transfer_id=t.id) line_count,
           (SELECT COALESCE(SUM(l.quantity),0) FROM warehouse_transfer_lines l WHERE l.transfer_id=t.id) total_units
    FROM warehouse_transfers t
    JOIN warehouses wf ON wf.id = t.from_warehouse_id AND wf.company_id=t.company_id
    JOIN warehouses wt ON wt.id = t.to_warehouse_id AND wt.company_id=t.company_id
    LEFT JOIN users uc ON uc.id = t.created_by
    LEFT JOIN users ur ON ur.id = t.received_by
    WHERE t.id = ? AND t.company_id = ?
  `, id, cid);

  if (!transfer) throw new HttpError(404, 'Traslado de almacén no encontrado.');

  transfer.lines = all(`
    SELECT l.*, i.name item_name, i.reference, i.unit, i.cost current_cost
    FROM warehouse_transfer_lines l
    JOIN items i ON i.id = l.item_id
    JOIN warehouse_transfers t ON t.id=l.transfer_id AND t.company_id=i.company_id
    WHERE l.transfer_id = ? AND t.company_id = ?
    ORDER BY l.id
  `, id, cid);

  return transfer;
}

inventoryTransfers.get('/', h((req, res) => {
  for (const field of ['from_warehouse_id', 'to_warehouse_id']) if (req.query[field]) tenantParent('warehouses', req.query[field], req.cid);
  let sql = `
    SELECT t.*,
           wf.name from_warehouse_name,
           wt.name to_warehouse_name,
           uc.name created_by_name,
           ur.name received_by_name,
           (SELECT COUNT(*) FROM warehouse_transfer_lines l WHERE l.transfer_id=t.id) line_count,
           (SELECT COALESCE(SUM(l.quantity),0) FROM warehouse_transfer_lines l WHERE l.transfer_id=t.id) total_units
    FROM warehouse_transfers t
    JOIN warehouses wf ON wf.id = t.from_warehouse_id AND wf.company_id=t.company_id
    JOIN warehouses wt ON wt.id = t.to_warehouse_id AND wt.company_id=t.company_id
    LEFT JOIN users uc ON uc.id = t.created_by
    LEFT JOIN users ur ON ur.id = t.received_by
    WHERE t.company_id = ?
  `;
  let countSql = 'SELECT COUNT(*) count FROM warehouse_transfers t WHERE t.company_id = ?';
  const params = [req.cid];

  if (req.query.status && req.query.status !== 'all') {
    sql += ' AND t.status = ?';
    countSql += ' AND t.status = ?';
    params.push(req.query.status);
  }
  if (req.query.from_warehouse_id) {
    sql += ' AND t.from_warehouse_id = ?';
    countSql += ' AND t.from_warehouse_id = ?';
    params.push(req.query.from_warehouse_id);
  }
  if (req.query.to_warehouse_id) {
    sql += ' AND t.to_warehouse_id = ?';
    countSql += ' AND t.to_warehouse_id = ?';
    params.push(req.query.to_warehouse_id);
  }
  if (req.query.from) {
    sql += ' AND t.date >= ?';
    countSql += ' AND t.date >= ?';
    params.push(req.query.from);
  }
  if (req.query.to) {
    sql += ' AND t.date <= ?';
    countSql += ' AND t.date <= ?';
    params.push(req.query.to);
  }
  if (req.query.q) {
    const q = `%${String(req.query.q).trim()}%`;
    sql += ' AND (t.number LIKE ? OR t.notes LIKE ?)';
    countSql += ' AND (t.number LIKE ? OR t.notes LIKE ?)';
    params.push(q, q);
  }

  const cap = listHardCap();
  const total = get(countSql, ...params).count;
  const rows = all(sql + ' ORDER BY t.date DESC, t.id DESC LIMIT ?', ...params, cap);

  if (total > cap) {
    setTruncatedHeaders(res, total, { route: '/inventory-transfers', companyId: req.cid, limit: cap });
  }

  res.json({ rows, total });
}));

inventoryTransfers.get('/:id', h((req, res) => {
  res.json(loadTransfer(req.cid, req.params.id));
}));

inventoryTransfers.post('/', h(atomic((req, res) => {
  const body = req.body || {};
  const date = isoDate(body.date || today());
  const fromWhId = Number(body.from_warehouse_id);
  const toWhId = Number(body.to_warehouse_id);
  const notes = String(body.notes || '').trim() || null;
  const lines = body.lines;

  tenantParent('warehouses', fromWhId, req.cid);
  tenantParent('warehouses', toWhId, req.cid);
  if (!fromWhId || !get('SELECT 1 FROM warehouses WHERE id=? AND company_id=? AND active=1', fromWhId, req.cid)) {
    throw new HttpError(400, 'Almacén de origen inválido o inactivo.');
  }
  if (!toWhId || !get('SELECT 1 FROM warehouses WHERE id=? AND company_id=? AND active=1', toWhId, req.cid)) {
    throw new HttpError(400, 'Almacén de destino inválido o inactivo.');
  }
  if (fromWhId === toWhId) {
    throw new HttpError(400, 'El almacén de destino no puede ser el mismo que el de origen.');
  }
  if (!Array.isArray(lines) || !lines.length || lines.length > 200) {
    throw new HttpError(400, 'Agrega al menos un producto a trasladar.');
  }

  const fromWh = get('SELECT name FROM warehouses WHERE id=? AND company_id=?', fromWhId, req.cid);
  const toWh = get('SELECT name FROM warehouses WHERE id=? AND company_id=?', toWhId, req.cid);

  const transferId = tx(() => {
    // Generate transfer number
    let number;
    try {
      const template = resolveTemplate(req.cid, 'transfer');
      number = takeNumber(req.cid, template, date);
    } catch {
      const seq = get("SELECT COALESCE(MAX(CAST(SUBSTR(number,4) AS INTEGER)),0)+1 n FROM warehouse_transfers WHERE company_id=?", req.cid).n;
      number = `TR-${String(seq).padStart(6, '0')}`;
    }

    const seen = new Set();
    const preparedLines = lines.map((l) => {
      const itemId = Number(l.item_id);
      const qty = boundedNumber(l.quantity, 'Cantidad', { min: 0.01, max: 1000000 });
      tenantParent('items', itemId, req.cid);
      if (!Number.isInteger(itemId) || !Number.isFinite(qty) || qty <= 0) {
        throw new HttpError(400, 'Cada línea debe contener un producto y una cantidad mayor que cero.');
      }
      if (seen.has(itemId)) {
        throw new HttpError(400, 'No repitas el mismo producto en diferentes líneas.');
      }
      seen.add(itemId);

      const item = get("SELECT * FROM items WHERE id=? AND company_id=? AND type='product' AND track_inventory=1 AND active=1", itemId, req.cid);
      if (!item) {
        throw new HttpError(400, 'Solo puedes trasladar productos inventariables activos.');
      }

      // Check stock in origin warehouse
      const stock = get('SELECT COALESCE(SUM(quantity),0) q FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=?', req.cid, item.id, fromWhId).q;
      if (!item.allow_negative && round2(stock) < round2(qty) - 0.0001) {
        throw new HttpError(400, `Stock insuficiente para "${item.name}" en almacén ${fromWh?.name}: disponible ${round2(stock)}, requerido ${round2(qty)}.`);
      }

      const unitCost = round2(Math.max(0, Number(item.cost) || 0));
      return { item, quantity: round2(qty), unitCost };
    });

    const newTransferId = insert('warehouse_transfers', {
      company_id: req.cid,
      number,
      date,
      from_warehouse_id: fromWhId,
      to_warehouse_id: toWhId,
      status: 'in_transit',
      notes,
      created_by: req.user.id,
    });

    for (const line of preparedLines) {
      insert('warehouse_transfer_lines', {
        transfer_id: newTransferId,
        item_id: line.item.id,
        quantity: line.quantity,
        unit_cost: line.unitCost,
      });

      // Deduct from origin warehouse
      addMovement(req.cid, {
        item_id: line.item.id,
        date,
        quantity: -line.quantity,
        unit_cost: line.unitCost,
        ref_type: 'transfer',
        ref_id: newTransferId,
        warehouse_id: fromWhId,
        note: `Traslado ${number} hacia ${toWh?.name || 'Destino'}`,
      });
    }

    auditLog(req.cid, {
      userId: req.user.id,
      action: 'created',
      entity: 'warehouse_transfer',
      entityId: newTransferId,
      after: { number, from_warehouse_id: fromWhId, to_warehouse_id: toWhId, lines: preparedLines.length },
    });

    return newTransferId;
  });

  res.json({ ok: true, id: transferId });
})));

inventoryTransfers.post('/:id/receive', h(atomic((req, res) => {
  const transfer = get('SELECT * FROM warehouse_transfers WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!transfer) throw new HttpError(404, 'Traslado de almacén no encontrado.');
  if (transfer.status === 'received') throw new HttpError(400, 'Este traslado ya fue recibido anteriormente.');
  if (transfer.status === 'void') throw new HttpError(400, 'No puedes recibir un traslado que ha sido anulado.');

  const fromWh = get('SELECT name FROM warehouses WHERE id=? AND company_id=?', transfer.from_warehouse_id, req.cid);
  const lines = all('SELECT * FROM warehouse_transfer_lines WHERE transfer_id=?', transfer.id);
  if (!lines.length || lines.length > 200) throw new HttpError(400, 'El traslado no tiene productos asociados.');

  tx(() => {
    const receiveDate = today();
    for (const line of lines) {
      // Add positive stock into destination warehouse
      addMovement(req.cid, {
        item_id: line.item_id,
        date: receiveDate,
        quantity: line.quantity,
        unit_cost: line.unit_cost,
        ref_type: 'transfer',
        ref_id: transfer.id,
        warehouse_id: transfer.to_warehouse_id,
        note: `Recepción traslado ${transfer.number} desde ${fromWh?.name || 'Origen'}`,
      });
    }

    run(
      "UPDATE warehouse_transfers SET status='received', received_by=?, received_at=datetime('now') WHERE id=? AND company_id=?",
      req.user.id, transfer.id, req.cid
    );

    auditLog(req.cid, {
      userId: req.user.id,
      action: 'received',
      entity: 'warehouse_transfer',
      entityId: transfer.id,
      after: { status: 'received', number: transfer.number },
    });
  });

  res.json({ ok: true });
})));

inventoryTransfers.post('/:id/void', h(atomic((req, res) => {
  const transfer = get('SELECT * FROM warehouse_transfers WHERE id=? AND company_id=?', req.params.id, req.cid);
  if (!transfer) throw new HttpError(404, 'Traslado de almacén no encontrado.');
  if (transfer.status === 'void') throw new HttpError(400, 'Este traslado ya se encuentra anulado.');

  tx(() => {
    // No retirar del destino unidades que ya fueron consumidas.
    if (transfer.status === 'received') {
      const lines = all('SELECT * FROM warehouse_transfer_lines WHERE transfer_id=?', transfer.id);
      for (const line of lines) {
        const item = tenantParent('items', line.item_id, req.cid);
        const stock = get('SELECT COALESCE(SUM(quantity),0) q FROM inventory_movements WHERE company_id=? AND item_id=? AND warehouse_id=?', req.cid, item.id, transfer.to_warehouse_id).q;
        if (!item.allow_negative && round2(stock) < line.quantity) throw new HttpError(409, 'No hay existencias suficientes en destino para anular el traslado.');
      }
    }
    // Revert all movements (both origin deduction and destination addition if received)
    const auditBefore = boundedAuditPayload({ ...transfer, derived: derivedSnapshot(req.cid, [{ refType: 'transfer', refId: transfer.id }]) });
    removeMovements(req.cid, 'transfer', transfer.id);

    run("UPDATE warehouse_transfers SET status='void' WHERE id=? AND company_id=?", transfer.id, req.cid);

    auditLog(req.cid, {
      userId: req.user.id,
      action: 'voided',
      entity: 'warehouse_transfer',
      entityId: transfer.id,
      before: auditBefore,
      after: boundedAuditPayload({ status: 'void', number: transfer.number }),
    });
  });

  res.json({ ok: true });
})));
