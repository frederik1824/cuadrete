import { all, run } from './db.js';
import { HttpError, round2 } from './lib.js';

export function validatePriceTiers(priceTiers) {
  if (!Array.isArray(priceTiers) || priceTiers.length > 10) throw new HttpError(400, 'Agrega como máximo 10 escalas de precio.');
  const tiers = priceTiers.map((tier) => ({
    min_quantity: Number(tier.min_quantity),
    max_quantity: tier.max_quantity === '' || tier.max_quantity == null ? null : Number(tier.max_quantity),
    price: Number(tier.price),
  })).sort((a, b) => a.min_quantity - b.min_quantity);
  let previous = null;
  for (const tier of tiers) {
    if (!Number.isFinite(tier.min_quantity) || tier.min_quantity <= 0 || !Number.isFinite(tier.price) || tier.price < 0 ||
      (tier.max_quantity !== null && (!Number.isFinite(tier.max_quantity) || tier.max_quantity < tier.min_quantity)))
      throw new HttpError(400, 'Cada escala requiere cantidad mayor que cero, precio no negativo y un máximo válido.');
    if (previous && (tier.min_quantity <= previous.min_quantity || previous.max_quantity === null || tier.min_quantity <= previous.max_quantity))
      throw new HttpError(400, 'Las escalas no pueden solaparse y sus mínimos deben crecer.');
    previous = tier;
  }
  return tiers;
}

export function priceForQuantity(item, quantity) {
  const qty = Number(quantity);
  const tiers = Array.isArray(item?.price_tiers) ? item.price_tiers : [];
  const tier = tiers.find((row) => qty >= Number(row.min_quantity) && (row.max_quantity == null || qty <= Number(row.max_quantity)));
  return round2(tier ? tier.price : item?.price || 0);
}

export function tierPriceForQuantity(item, quantity) {
  const qty = Number(quantity);
  const tier = (Array.isArray(item?.price_tiers) ? item.price_tiers : []).find((row) =>
    qty >= Number(row.min_quantity) && (row.max_quantity == null || qty <= Number(row.max_quantity)));
  return tier ? round2(tier.price) : null;
}

export function replacePriceTiers(companyId, itemId, value) {
  const tiers = validatePriceTiers(value);
  run('DELETE FROM item_price_tiers WHERE item_id=? AND company_id=?', itemId, companyId);
  for (const tier of tiers) run(
    'INSERT INTO item_price_tiers (company_id,item_id,min_quantity,max_quantity,price) VALUES (?,?,?,?,?)',
    companyId, itemId, tier.min_quantity, tier.max_quantity, round2(tier.price),
  );
  return all('SELECT id,min_quantity,max_quantity,price FROM item_price_tiers WHERE item_id=? AND company_id=? ORDER BY min_quantity ASC', itemId, companyId);
}
