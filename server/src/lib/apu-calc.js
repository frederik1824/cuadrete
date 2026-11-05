// Motor de cálculo de APU (NM4). Puro: sin base de datos. Fórmulas en CUADRATE_APU_SPEC.md §2.
// Precisión completa durante el cálculo; line_cost a 4 decimales; cifras del análisis a 2 decimales.
export const RESOURCE_TYPES = ['material', 'labor', 'crew', 'equipment', 'tool', 'transport', 'subcontract'];
export const BY_QUANTITY = new Set(['material', 'tool', 'transport', 'subcontract']);
export const BY_YIELD = new Set(['labor', 'crew', 'equipment']);
export const LABOR = new Set(['labor', 'crew']);

const round = (n, d) => { const f = 10 ** d; return Math.round((n + Number.EPSILON) * f) / f; };
export const round2 = (n) => round(n, 2);
export const round4 = (n) => round(n, 4);

/** Costo de un recurso por unidad del APU. */
export function resourceCost(r) {
  if (BY_QUANTITY.has(r.type)) return round4(Number(r.quantity) * Number(r.unit_cost) * (1 + Number(r.waste_pct || 0) / 100));
  if (BY_YIELD.has(r.type)) return round4(Number(r.daily_cost) / Number(r.yield_per_day));
  throw new Error(`Tipo de recurso desconocido: ${r.type}`);
}

/**
 * Calcula el análisis completo.
 * pct = { indirect_pct, admin_pct, profit_pct, tools_pct_of_labor, profit_base: 'subtotal' | 'direct' }
 */
export function computeApu(resources, pct = {}) {
  const lines = resources.map((r) => ({ ...r, line_cost: resourceCost(r) }));
  const labor = lines.filter((l) => LABOR.has(l.type)).reduce((s, l) => s + l.line_cost, 0);
  const tools = round4((Number(pct.tools_pct_of_labor || 0) / 100) * labor);
  const direct = round2(lines.reduce((s, l) => s + l.line_cost, 0) + tools);
  const indirect = round2(direct * Number(pct.indirect_pct || 0) / 100);
  const admin = round2(direct * Number(pct.admin_pct || 0) / 100);
  const base = pct.profit_base === 'direct' ? direct : direct + indirect + admin;
  const profit = round2(base * Number(pct.profit_pct || 0) / 100);
  return { lines, tools_cost: tools, direct_cost: direct, indirect_cost: indirect, admin_cost: admin, profit, unit_price: round2(direct + indirect + admin + profit) };
}
