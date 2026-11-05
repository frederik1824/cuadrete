// Copia de server/src/lib/apu-calc.js solo para el recálculo inmediato en pantalla (< 50 ms).
// El servidor recalcula al guardar y sus cifras son las válidas. Si cambian las fórmulas, cambiar ambos.
export type ApuResource = { type: string; quantity?: number | string | null; unit_cost?: number | string | null; waste_pct?: number | string | null; daily_cost?: number | string | null; yield_per_day?: number | string | null };
export type ApuPct = { indirect_pct?: number | string; admin_pct?: number | string; profit_pct?: number | string; tools_pct_of_labor?: number | string; profit_base?: 'subtotal' | 'direct' };
export const BY_QUANTITY = new Set(['material', 'tool', 'transport', 'subcontract']);
const LABOR = new Set(['labor', 'crew']);
const round = (n: number, d: number) => { const f = 10 ** d; return Math.round((n + Number.EPSILON) * f) / f; };
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function resourceCost(r: ApuResource) {
  if (BY_QUANTITY.has(r.type)) return round(num(r.quantity) * num(r.unit_cost) * (1 + num(r.waste_pct) / 100), 4);
  return num(r.yield_per_day) > 0 ? round(num(r.daily_cost) / num(r.yield_per_day), 4) : 0;
}
export function computeApu(resources: ApuResource[], pct: ApuPct) {
  const lines = resources.map(resourceCost);
  const labor = resources.reduce((s, r, i) => s + (LABOR.has(r.type) ? lines[i] : 0), 0);
  const tools = round((num(pct.tools_pct_of_labor) / 100) * labor, 4);
  const direct = round(lines.reduce((s, c) => s + c, 0) + tools, 2);
  const indirect = round(direct * num(pct.indirect_pct) / 100, 2);
  const admin = round(direct * num(pct.admin_pct) / 100, 2);
  const profit = round((pct.profit_base === 'direct' ? direct : direct + indirect + admin) * num(pct.profit_pct) / 100, 2);
  return { lines, tools_cost: tools, direct_cost: direct, indirect_cost: indirect, admin_cost: admin, profit, unit_price: round(direct + indirect + admin + profit, 2) };
}
