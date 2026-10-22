import { Router } from 'express';
import { all, get, tx } from '../db.js';
import { h, HttpError, recalcSalesDoc, round2, today } from '../lib.js';
import { createSalesDoc } from './sales.js';
import { createPayment } from './money.js';

/**
 * Devoluciones de ventas (fuera del punto de venta): sobre una factura —pagada, parcial o pendiente— el cliente devuelve
 * productos. Se emite la nota de crédito (repone inventario y revierte la venta) y, si el cliente ya había pagado de más,
 * lo sobrante se REEMBOLSA (salida de caja/banco) o se deja como CRÉDITO A FAVOR (anticipo del cliente aplicable a otra factura).
 */
export const returns = Router();

const METHODS = ['cash', 'transfer', 'check', 'card', 'other'];
const returnedQty = (invoiceId, itemId) => get(
  `SELECT COALESCE(SUM(l.quantity),0) n FROM sales_doc_lines l JOIN sales_docs n ON n.id=l.doc_id
   WHERE n.related_id=? AND n.doc_type='credit_note' AND n.status<>'void' AND l.item_id IS ?`, invoiceId, itemId).n;

function loadInvoice(cid, id) {
  const inv = get(`SELECT d.*, c.name contact_name FROM sales_docs d JOIN contacts c ON c.id=d.contact_id
    WHERE d.id=? AND d.company_id=? AND d.doc_type='invoice'`, id, cid);
  if (!inv) throw new HttpError(404, 'Factura no encontrada.');
  if (['void', 'draft'].includes(inv.status)) throw new HttpError(400, 'La factura está anulada o en borrador: no admite devoluciones.');
  return inv;
}

function returnableLines(inv) {
  const lines = all('SELECT l.*, i.name item_name FROM sales_doc_lines l LEFT JOIN items i ON i.id=l.item_id WHERE l.doc_id=? ORDER BY l.id', inv.id);
  return lines.map((l) => {
    const returned = round2(returnedQty(inv.id, l.item_id));
    const soldOfItem = lines.filter((x) => x.item_id === l.item_id).reduce((s, x) => s + x.quantity, 0);
    const poolLeft = Math.max(0, soldOfItem - returned);
    return {
      line_id: l.id, item_id: l.item_id, description: l.description || l.item_name || 'Producto', quantity: l.quantity, returned,
      available: round2(Math.min(l.quantity, poolLeft)), price: l.price, discount_pct: l.discount_pct, tax_rate: l.tax_rate,
    };
  });
}

returns.get('/invoice/:id', h((req, res) => {
  const inv = loadInvoice(req.cid, req.params.id);
  const accounts = all(`SELECT id, name, type FROM bank_accounts WHERE company_id=? AND active=1 ORDER BY type DESC, name`, req.cid);
  res.json({
    invoice: { id: inv.id, number: inv.number, date: inv.date, contact_id: inv.contact_id, contact_name: inv.contact_name, total: inv.total, paid: inv.paid, pending: round2(inv.total - inv.paid) },
    lines: returnableLines(inv), accounts,
  });
}));

returns.post('/invoice/:id', h((req, res) => {
  const b = req.body || {};
  const cid = req.cid;
  const inv = loadInvoice(cid, req.params.id);
  const available = new Map(returnableLines(inv).map((l) => [l.line_id, l]));
  const requested = (Array.isArray(b.lines) ? b.lines : []).filter((x) => Number(x.quantity) > 0);
  if (!requested.length) throw new HttpError(400, 'Indica los productos a devolver.');
  const usedByItem = new Map();
  const lines = requested.map((x) => {
    const src = available.get(Number(x.line_id));
    if (!src) throw new HttpError(400, 'Línea de factura inválida.');
    const q = round2(Number(x.quantity));
    const key = src.item_id ?? `l${src.line_id}`;
    const used = (usedByItem.get(key) || 0) + q;
    usedByItem.set(key, used);
    if (q > src.available + 0.0001 || used > src.available + 0.0001)
      throw new HttpError(400, `La cantidad a devolver de "${src.description}" supera lo vendido (disponible: ${src.available}).`);
    const row = get('SELECT * FROM sales_doc_lines WHERE id=? AND doc_id=?', src.line_id, inv.id);
    let tax_ids = [];
    try { tax_ids = JSON.parse(row.taxes || '[]').map((t) => t.tax_id); } catch { /* formato inválido */ }
    if (!tax_ids.length && row.tax_id) tax_ids = [row.tax_id];
    return { item_id: row.item_id, description: row.description || src.description, quantity: q, price: row.price, discount_pct: row.discount_pct, tax_ids };
  });
  const resolution = b.resolution === 'credit' ? 'credit' : 'refund';
  const method = b.method || 'cash';
  if (!METHODS.includes(method)) throw new HttpError(400, 'Método de reembolso inválido.');
  const date = b.date || today();
  const pending = round2(inv.total - inv.paid);

  const result = tx(() => {
    // Numeración de la nota: electrónica (E34) si la factura lo fue; si no, la predeterminada (B04).
    const wantPrefix = /^E\d{2}/.test(inv.number || '') ? 'E34' : null;
    const template = wantPrefix ? get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='credit_note' AND prefix=? AND active=1", cid, wantPrefix) : null;
    const cn = createSalesDoc(cid, req.user.id, 'credit_note', {
      contact_id: inv.contact_id, related_id: inv.id, warehouse_id: inv.warehouse_id, lines, pos_refund: true, date,
      template_id: template?.id, notes: b.reason || 'Devolución de mercancía',
    }, { ip: req.ip });
    const credit = get('SELECT id, number, total FROM sales_docs WHERE id=?', cn);
    // Lo que la nota no alcanza a descontar del saldo pendiente es dinero que el cliente ya pagó: se reembolsa o queda como crédito.
    const excess = round2(Math.max(0, credit.total - Math.max(0, pending)));
    let refundPayment = null; let advance = null;
    if (excess > 0.004) {
      const account = get('SELECT id FROM bank_accounts WHERE id=? AND company_id=? AND active=1', Number(b.account_id) || null, cid);
      if (!account) throw new HttpError(400, 'Selecciona la caja o cuenta de donde sale el reembolso.');
      refundPayment = createPayment(cid, req.user.id, 'out', {
        contact_id: inv.contact_id, account_id: account.id, date, method,
        notes: `Reembolso ${credit.number || ''}`.trim(), allocations: [{ refund_doc_id: cn, amount: excess }],
      });
      if (resolution === 'credit') {
        // El dinero no sale realmente: se reingresa como anticipo del cliente (crédito a favor) por el mismo monto.
        advance = createPayment(cid, req.user.id, 'in', {
          advance: true, contact_id: inv.contact_id, account_id: account.id, date, method, amount: excess,
          notes: `Crédito a favor por devolución ${credit.number || ''}`.trim(),
        });
      }
    }
    recalcSalesDoc(inv.id);
    return { credit_note_id: cn, number: credit.number, total: credit.total, excess, resolution: excess > 0.004 ? resolution : 'none', refund_payment_id: refundPayment, advance_payment_id: advance };
  });
  res.status(201).json(result);
}));
