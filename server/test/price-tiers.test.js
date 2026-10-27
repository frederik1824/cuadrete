import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceForQuantity, validatePriceTiers } from '../src/price-tiers.js';

test('priceForQuantity aplica escala coincidente y precio base fuera de los rangos', () => {
  const item = { price: 18, price_tiers: [{ min_quantity: 5, max_quantity: 9, price: 15 }, { min_quantity: 10, max_quantity: null, price: 12 }] };
  assert.equal(priceForQuantity(item, 4), 18);
  assert.equal(priceForQuantity(item, 5), 15);
  assert.equal(priceForQuantity(item, 10), 12);
});

test('validatePriceTiers rechaza rangos solapados', () => {
  assert.throws(() => validatePriceTiers([
    { min_quantity: 2, max_quantity: 5, price: 10 },
    { min_quantity: 5, max_quantity: null, price: 9 },
  ]), { status: 400 });
});
