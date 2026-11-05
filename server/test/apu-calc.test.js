import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeApu, resourceCost } from '../src/lib/apu-calc.js';

test('APU: costo por recurso', () => {
  const cases = [
    [{ type: 'material', quantity: 0.25, unit_cost: 4000, waste_pct: 0 }, 1000],
    [{ type: 'material', quantity: 0.25, unit_cost: 4000, waste_pct: 5 }, 1050],
    [{ type: 'material', quantity: 1, unit_cost: 100, waste_pct: 99 }, 199],
    [{ type: 'transport', quantity: 0.1, unit_cost: 333.33, waste_pct: 0 }, 33.333],
    [{ type: 'subcontract', quantity: 1, unit_cost: 12.5 }, 12.5],
    [{ type: 'tool', quantity: 2, unit_cost: 3.125 }, 6.25],
    [{ type: 'labor', daily_cost: 1500, yield_per_day: 12 }, 125],
    [{ type: 'crew', daily_cost: 4000, yield_per_day: 3 }, 1333.3333],
    [{ type: 'equipment', daily_cost: 9000, yield_per_day: 40 }, 225],
  ];
  for (const [r, expected] of cases) assert.equal(resourceCost(r), expected, JSON.stringify(r));
  assert.throws(() => resourceCost({ type: 'otro' }), /desconocido/);
});

test('APU: análisis completo, porcentajes y base de la utilidad', () => {
  const resources = [
    { type: 'material', quantity: 0.25, unit_cost: 4000, waste_pct: 5 }, // 1050
    { type: 'labor', daily_cost: 1500, yield_per_day: 12 },               // 125
    { type: 'crew', daily_cost: 4000, yield_per_day: 8 },                 // 500
    { type: 'equipment', daily_cost: 9000, yield_per_day: 40 },           // 225
  ];
  const base = computeApu(resources, { indirect_pct: 10, admin_pct: 5, profit_pct: 10, tools_pct_of_labor: 4 });
  assert.equal(base.tools_cost, 25);            // 4 % de (125 + 500)
  assert.equal(base.direct_cost, 1925);
  assert.equal(base.indirect_cost, 192.5);
  assert.equal(base.admin_cost, 96.25);
  assert.equal(base.profit, 221.38);            // 10 % de 2213.75 (subtotal, por defecto)
  assert.equal(base.unit_price, 2435.13);
  const direct = computeApu(resources, { indirect_pct: 10, admin_pct: 5, profit_pct: 10, tools_pct_of_labor: 4, profit_base: 'direct' });
  assert.equal(direct.profit, 192.5);           // 10 % de 1925
  assert.equal(direct.unit_price, 2406.25);
  const none = computeApu(resources, {});
  assert.equal(none.unit_price, 1900);          // sin porcentajes impuestos: precio = costo directo
});

test('APU: redondeo — líneas a 4 decimales, total a 2', () => {
  const r = computeApu([
    { type: 'crew', daily_cost: 1000, yield_per_day: 3 },  // 333.3333
    { type: 'crew', daily_cost: 1000, yield_per_day: 3 },  // 333.3333
    { type: 'crew', daily_cost: 1000, yield_per_day: 3 },  // 333.3333
  ]);
  assert.deepEqual(r.lines.map((l) => l.line_cost), [333.3333, 333.3333, 333.3333]);
  assert.equal(r.direct_cost, 1000);            // 999.9999 → 1000.00
  assert.equal(computeApu([]).unit_price, 0);
});

test('APU: la copia del cliente (recálculo en pantalla) da lo mismo que el servidor', async () => {
  const client = await import('../../client/src/lib/apu-calc.ts');
  const resources = [
    { type: 'material', quantity: 0.333, unit_cost: 1234.56, waste_pct: 7.5 },
    { type: 'transport', quantity: 0.1, unit_cost: 333.33, waste_pct: 0 },
    { type: 'labor', daily_cost: 1850, yield_per_day: 7 },
    { type: 'crew', daily_cost: 5333.33, yield_per_day: 3 },
    { type: 'equipment', daily_cost: 9000, yield_per_day: 11 },
  ];
  for (const pct of [{}, { indirect_pct: 12.5, admin_pct: 4, profit_pct: 9, tools_pct_of_labor: 3 }, { indirect_pct: 12.5, admin_pct: 4, profit_pct: 9, profit_base: 'direct' }]) {
    const s = computeApu(resources, pct), c = client.computeApu(resources, pct);
    assert.deepEqual(c.lines, s.lines.map((l) => l.line_cost));
    for (const k of ['tools_cost', 'direct_cost', 'indirect_cost', 'admin_cost', 'profit', 'unit_price']) assert.equal(c[k], s[k], k);
  }
});
