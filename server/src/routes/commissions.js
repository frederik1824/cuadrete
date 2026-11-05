import { NOT_OPENING } from '../lib/opening.js';
import { atomic, tenantParent, isoDate } from '../module-validation.js';
import { Router } from 'express';
import { all, get, run } from '../db.js';
import { h, HttpError, round2, today } from '../lib.js';
import { auditLog } from '../audit-log.js';

export const commissions = Router();

commissions.put('/sellers/:id/commission', h(atomic((req, res) => {
  const sellerId = Number(req.params.id);
  const user = get('SELECT id, name, company_id FROM users WHERE id=? AND company_id=?', sellerId, req.cid);
  if (!user) throw new HttpError(404, 'Usuario vendedor no encontrado.');

  const pct = Number(req.body.commission_pct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    throw new HttpError(400, 'El porcentaje de comisión debe estar entre 0% y 100%.');
  }

  const basis = String(req.body.commission_basis || 'collected');
  if (!['collected', 'invoiced'].includes(basis)) {
    throw new HttpError(400, 'La base de comisión debe ser "collected" (cobrado) o "invoiced" (facturado).');
  }

  run('UPDATE users SET commission_pct=?, commission_basis=? WHERE id=? AND company_id=?', round2(pct), basis, sellerId, req.cid);

  auditLog(req.cid, {
    userId: req.user.id,
    action: 'updated',
    entity: 'seller_commission',
    entityId: sellerId,
    after: { commission_pct: round2(pct), commission_basis: basis },
  });

  res.json({ ok: true, commission_pct: round2(pct), commission_basis: basis });
})));

commissions.get('/commissions', h((req, res) => {
  const now = new Date();
  const defaultFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const from = isoDate(req.query.from || defaultFrom);
  const to = isoDate(req.query.to || today());
  if (from > to) throw new HttpError(400, 'Rango de fechas inválido.');
  const requestedBasis = req.query.basis || 'collected'; // 'collected' | 'invoiced' | 'seller_default'
  const filterSellerId = req.query.seller_id ? Number(req.query.seller_id) : null;

  if (!['collected', 'invoiced', 'seller_default'].includes(requestedBasis)) throw new HttpError(400, 'Base de comisión inválida.');
  if (req.query.seller_id) tenantParent('users', req.query.seller_id, req.cid);

  // Retrieve active sellers with their configured commission profiles
  const sellers = all(
    `SELECT id, name, email, COALESCE(commission_pct, 0) commission_pct, COALESCE(commission_basis, 'collected') commission_basis FROM users WHERE company_id=? AND active=1 ORDER BY name`,
    req.cid
  );

  const sellerByName = new Map();
  const sellerById = new Map();
  for (const s of sellers) {
    sellerByName.set(s.name.trim().toLowerCase(), s);
    sellerById.set(s.id, s);
  }

  function resolveSeller(sellerStr) {
    if (!sellerStr) return null;
    const str = String(sellerStr).trim();
    if (sellerByName.has(str.toLowerCase())) return sellerByName.get(str.toLowerCase());
    const numId = Number(str);
    if (Number.isInteger(numId) && sellerById.has(numId)) return sellerById.get(numId);
    return null;
  }

  const lines = [];

  // 1. Invoiced transactions
  const invoiceDocs = all(`
    SELECT d.id, d.date, d.doc_type, d.number, d.seller, d.contact_id, c.name contact_name,
           ROUND(CASE WHEN d.doc_type='credit_note' THEN -1 ELSE 1 END * (d.subtotal - d.discount), 2) net_subtotal,
           d.total doc_total
    FROM sales_docs d
    JOIN contacts c ON c.id = d.contact_id AND c.company_id=d.company_id
    WHERE d.${NOT_OPENING} AND d.company_id = ? AND d.doc_type IN ('invoice', 'sales_debit_note', 'credit_note')
      AND d.status NOT IN ('void', 'draft')
      AND d.date BETWEEN ? AND ?
    ORDER BY d.date, d.id
  `, req.cid, from, to);

  // 2. Collected transactions (payments and advance applications applied to invoices)
  const collections = all(`
    SELECT p.id payment_id, p.number payment_number, p.date, p.method, a.amount alloc_amount,
           d.id doc_id, d.number doc_number, d.subtotal doc_subtotal, d.discount doc_discount, d.total doc_total, d.seller,
           c.name contact_name
    FROM payments p
    JOIN payment_allocations a ON a.payment_id = p.id
    JOIN sales_docs d ON d.id = a.sales_doc_id AND d.company_id=p.company_id
    JOIN contacts c ON c.id = d.contact_id AND c.company_id=d.company_id
    WHERE d.${NOT_OPENING} AND p.company_id = ? AND p.direction = 'in' AND p.status <> 'void' AND d.status NOT IN ('void','draft') AND d.doc_type IN ('invoice','sales_debit_note')
      AND p.date BETWEEN ? AND ?
    ORDER BY p.date, p.id
  `, req.cid, from, to);

  const advances = all(`
    SELECT p.id payment_id, p.number payment_number, app.date, p.method, app.amount alloc_amount,
           d.id doc_id, d.number doc_number, d.subtotal doc_subtotal, d.discount doc_discount, d.total doc_total, d.seller,
           c.name contact_name
    FROM advance_applications app
    JOIN payments p ON p.id = app.payment_id AND p.company_id=app.company_id
    JOIN sales_docs d ON d.id = app.sales_doc_id AND d.company_id=app.company_id
    JOIN contacts c ON c.id = d.contact_id AND c.company_id=d.company_id
    WHERE d.${NOT_OPENING} AND app.company_id = ? AND p.direction = 'in' AND p.status <> 'void' AND d.status NOT IN ('void','draft') AND d.doc_type IN ('invoice','sales_debit_note')
      AND app.date BETWEEN ? AND ?
    ORDER BY app.date, app.id
  `, req.cid, from, to);

  const allCollections = [...collections, ...advances];

  // Map to build report rows based on requested or seller default basis
  for (const s of sellers) {
    if (filterSellerId && s.id !== filterSellerId) continue;

    const effectiveBasis = requestedBasis === 'seller_default' ? s.commission_basis : requestedBasis;
    const rate = Number(s.commission_pct) || 0;

    if (effectiveBasis === 'invoiced') {
      for (const d of invoiceDocs) {
        const docSeller = resolveSeller(d.seller);
        if (docSeller && docSeller.id === s.id) {
          const baseAmount = round2(d.net_subtotal);
          const commissionAmount = round2(baseAmount * (rate / 100));
          lines.push({
            seller_id: s.id,
            seller_name: s.name,
            basis: 'invoiced',
            date: d.date,
            doc_id: d.id,
            doc_number: d.number,
            doc_type: d.doc_type,
            contact_name: d.contact_name,
            ref_number: d.number,
            base_amount: baseAmount,
            commission_pct: rate,
            commission_amount: commissionAmount,
          });
        }
      }
    } else {
      // collected
      for (const c of allCollections) {
        const docSeller = resolveSeller(c.seller);
        if (docSeller && docSeller.id === s.id) {
          const total = Number(c.doc_total);
          const netRatio = total > 0 ? Math.max(0, Number(c.doc_subtotal - c.doc_discount)) / total : 0;
          const netCollected = round2(Number(c.alloc_amount) * netRatio);
          const commissionAmount = round2(netCollected * (rate / 100));
          lines.push({
            seller_id: s.id,
            seller_name: s.name,
            basis: 'collected',
            date: c.date,
            doc_id: c.doc_id,
            doc_number: c.doc_number,
            doc_type: 'payment',
            contact_name: c.contact_name,
            ref_number: c.payment_number,
            method: c.method,
            base_amount: netCollected,
            commission_pct: rate,
            commission_amount: commissionAmount,
          });
        }
      }
    }
  }

  // Also include sellers with zero activity so user can see them and adjust rates
  const sellerSummaryMap = new Map();
  for (const s of sellers) {
    if (filterSellerId && s.id !== filterSellerId) continue;
    sellerSummaryMap.set(s.id, {
      seller_id: s.id,
      seller_name: s.name,
      email: s.email,
      commission_pct: s.commission_pct,
      commission_basis: s.commission_basis,
      effective_basis: requestedBasis === 'seller_default' ? s.commission_basis : requestedBasis,
      total_base: 0,
      total_commission: 0,
      transaction_count: 0,
    });
  }

  for (const line of lines) {
    const sum = sellerSummaryMap.get(line.seller_id);
    if (sum) {
      sum.total_base = round2(sum.total_base + line.base_amount);
      sum.total_commission = round2(sum.total_commission + line.commission_amount);
      sum.transaction_count += 1;
    }
  }

  const sellerSummaries = Array.from(sellerSummaryMap.values()).sort((a, b) => b.total_commission - a.total_commission);

  const kpis = {
    total_base: round2(lines.reduce((acc, l) => acc + l.base_amount, 0)),
    total_commission: round2(lines.reduce((acc, l) => acc + l.commission_amount, 0)),
    transactions_count: lines.length,
    sellers_count: sellerSummaries.filter((s) => s.total_base > 0 || s.commission_pct > 0).length,
  };

  res.json({
    from,
    to,
    basis: requestedBasis,
    kpis,
    sellers: sellerSummaries,
    lines,
  });
}));
