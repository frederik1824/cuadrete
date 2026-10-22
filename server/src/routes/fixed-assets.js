import { Router } from 'express';
import { all, get, insert, run, tx } from '../db.js';
import { h, HttpError, round2 } from '../lib.js';
import { assertPeriodOpen, writeEntry } from '../ledger.js';
import { listHardCap, setTruncatedHeaders } from '../pagination.js';

export const fixedAssets = Router();

const RATES = { '1': 0.05, '2': 0.25, '3': 0.15 };
const CATEGORIES = new Set(Object.keys(RATES));
const METHODS = new Set(['fiscal', 'useful_life']);
const accountDefaults = (cid) => ({
  asset_account_id: get('SELECT id FROM accounts WHERE company_id=? AND code=?', cid, '1201')?.id,
  depreciation_account_id: get('SELECT id FROM accounts WHERE company_id=? AND code=?', cid, '1202')?.id,
  expense_account_id: get('SELECT id FROM accounts WHERE company_id=? AND code=?', cid, '6901')?.id,
});

function validateAssetInput(cid, body) {
  const b = body || {};
  const name = String(b.name || '').trim();
  const category = String(b.category || '2');
  const date = String(b.purchase_date || '');
  const purchaseCost = Number(b.purchase_cost);
  const residual = Number(b.residual_value || 0);
  const life = Number(b.useful_life_months || 48);
  const method = String(b.depreciation_method || 'fiscal');
  if (!name) throw new HttpError(400, 'El nombre del activo es obligatorio.');
  if (!CATEGORIES.has(category)) throw new HttpError(400, 'La categoría debe ser 1, 2 o 3.');
  if (!Number.isFinite(purchaseCost) || purchaseCost <= 0 || !Number.isFinite(residual) || residual < 0 || residual > purchaseCost)
    throw new HttpError(400, 'El costo y el valor residual no son válidos.');
  if (!Number.isInteger(life) || life < 1 || life > 1200) throw new HttpError(400, 'La vida útil debe estar entre 1 y 1200 meses.');
  if (!METHODS.has(method)) throw new HttpError(400, 'El método debe ser fiscal o por vida útil.');
  assertPeriodOpen(cid, date);
  const defaults = accountDefaults(cid);
  const accounts = {
    asset_account_id: b.asset_account_id ? Number(b.asset_account_id) : defaults.asset_account_id,
    depreciation_account_id: b.depreciation_account_id ? Number(b.depreciation_account_id) : defaults.depreciation_account_id,
    expense_account_id: b.expense_account_id ? Number(b.expense_account_id) : defaults.expense_account_id,
  };
  const assetAccount = get('SELECT * FROM accounts WHERE id=? AND company_id=?', accounts.asset_account_id, cid);
  const depreciationAccount = get('SELECT * FROM accounts WHERE id=? AND company_id=?', accounts.depreciation_account_id, cid);
  const expenseAccount = get('SELECT * FROM accounts WHERE id=? AND company_id=?', accounts.expense_account_id, cid);
  if (!assetAccount || assetAccount.type !== 'asset' || !depreciationAccount || depreciationAccount.type !== 'asset' || !expenseAccount || !['expense', 'cost'].includes(expenseAccount.type))
    throw new HttpError(400, 'Configura cuentas válidas para costo, depreciación acumulada y gasto de depreciación.');
  return {
    name, code: String(b.code || '').trim() || null, category, purchase_date: date,
    purchase_cost: round2(purchaseCost), residual_value: round2(residual), useful_life_months: life,
    depreciation_method: method, ...accounts,
    status: purchaseCost <= residual ? 'fully_depreciated' : 'active',
  };
}

function assetList(cid, id) {
  const row = get(
    `SELECT f.*, a.name asset_account_name, d.name depreciation_account_name, e.name expense_account_name
     FROM fixed_assets f LEFT JOIN accounts a ON a.id=f.asset_account_id
     LEFT JOIN accounts d ON d.id=f.depreciation_account_id LEFT JOIN accounts e ON e.id=f.expense_account_id
     WHERE f.company_id=? AND f.id=?`, cid, id);
  if (!row) throw new HttpError(404, 'Activo fijo no encontrado.');
  return row;
}

fixedAssets.get('/', h((req, res) => {
  const cap = listHardCap();
  const total = get('SELECT COUNT(*) count FROM fixed_assets WHERE company_id=?', req.cid).count;
  const rows = all(
    `SELECT f.*, a.name asset_account_name, d.name depreciation_account_name, e.name expense_account_name
     FROM fixed_assets f LEFT JOIN accounts a ON a.id=f.asset_account_id
     LEFT JOIN accounts d ON d.id=f.depreciation_account_id LEFT JOIN accounts e ON e.id=f.expense_account_id
     WHERE f.company_id=? ORDER BY f.status, f.name LIMIT ?`, req.cid, cap);
  if (total > cap) setTruncatedHeaders(res, total, { route: '/fixed-assets', companyId: req.cid, limit: cap });
  res.json(rows);
}));

fixedAssets.post('/', h((req, res) => {
  const data = validateAssetInput(req.cid, req.body);
  const id = tx(() => insert('fixed_assets', { company_id: req.cid, ...data }));
  res.status(201).json(assetList(req.cid, id));
}));

fixedAssets.post('/depreciation/run', h((req, res) => {
  const period = String(req.body?.period || '');
  const monthMatch = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period);
  const yearMatch = /^(\d{4})$/.exec(period);
  if (!monthMatch && !yearMatch) throw new HttpError(400, 'El período debe tener el formato YYYY-MM o YYYY.');
  const annual = !!yearMatch;
  const year = Number((monthMatch || yearMatch)[1]);
  const month = annual ? 12 : Number(monthMatch[2]);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const date = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  const result = tx(() => {
    assertPeriodOpen(req.cid, date);
    const assets = all("SELECT * FROM fixed_assets WHERE company_id=? AND status='active' AND purchase_date<=? ORDER BY id", req.cid, date);
    let posted = 0, skipped = 0, total = 0;
    const entries = [];
    for (const asset of assets) {
      const number = `DEP-${asset.id}-${period}`;
      if (get("SELECT id FROM journal_entries WHERE company_id=? AND ref_type='fixed_asset_depreciation' AND ref_id=? AND number=?", req.cid, asset.id, number)) {
        skipped++;
        continue;
      }
      const depreciable = round2(asset.purchase_cost - asset.residual_value);
      const remaining = round2(depreciable - asset.depreciated_amount);
      if (remaining <= 0) {
        run("UPDATE fixed_assets SET status='fully_depreciated' WHERE id=? AND company_id=?", asset.id, req.cid);
        skipped++;
        continue;
      }
      const amountForPeriod = asset.depreciation_method === 'useful_life'
        ? (depreciable / asset.useful_life_months) * (annual ? 12 : 1)
        : asset.purchase_cost * RATES[asset.category] * (annual ? 1 : 1 / 12);
      const amount = round2(Math.min(remaining, amountForPeriod));
      if (amount <= 0) { skipped++; continue; }
      const entryId = writeEntry(req.cid, {
        date, description: `Depreciación ${period} · ${asset.name}`, number, ref_type: 'fixed_asset_depreciation', ref_id: asset.id, created_by: req.user.id,
        lines: [
          { account_id: asset.expense_account_id, debit: amount, credit: 0, description: `Gasto de depreciación · ${asset.name}` },
          { account_id: asset.depreciation_account_id, debit: 0, credit: amount, description: `Depreciación acumulada · ${asset.name}` },
        ],
      });
      const accumulated = round2(asset.depreciated_amount + amount);
      const status = accumulated >= depreciable - 0.005 ? 'fully_depreciated' : 'active';
      run('UPDATE fixed_assets SET depreciated_amount=?, status=? WHERE id=? AND company_id=?', Math.min(accumulated, depreciable), status, asset.id, req.cid);
      entries.push({ asset_id: asset.id, amount, entry_id: entryId });
      total = round2(total + amount);
      posted++;
    }
    return { period, frequency: annual ? 'annual' : 'monthly', posted, skipped, total, entries };
  });
  res.status(201).json({ ok: true, ...result });
}));

fixedAssets.get('/:id', h((req, res) => res.json(assetList(req.cid, Number(req.params.id)))));
