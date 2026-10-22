const positiveInt = (value, fallback) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
};
export const listHardCap = (defaultCap = 5000) => positiveInt(process.env.LIST_HARD_CAP, defaultCap);

// Los listados sin limit tienen un tope duro configurable. Se detecta el
// truncamiento en la ruta, donde también se conoce el COUNT aislado por empresa.
export function parsePaging(query, { sortWhitelist, defaultOrder, maxLimit = 200, unpagedLimit = 1000 }) {
  if (query.limit === undefined) {
    const limit = listHardCap(unpagedLimit);
    return { paged: false, orderBy: `${defaultOrder} LIMIT ${limit}`, limit, offset: 0 };
  }

  const parsedLimit = Number.parseInt(query.limit, 10);
  const parsedOffset = Number.parseInt(query.offset, 10);
  const limit = Math.min(maxLimit, Math.max(1, Number.isFinite(parsedLimit) ? parsedLimit : 1));
  const offset = Math.max(0, Number.isFinite(parsedOffset) ? parsedOffset : 0);
  const column = Object.hasOwn(sortWhitelist, query.sort) ? sortWhitelist[query.sort] : null;
  const dir = String(query.dir || '').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const orderBy = column ? `${column} ${dir}, ${sortWhitelist.id || 'id'} ${dir}` : defaultOrder;

  return { paged: true, limit, offset, orderBy: `${orderBy} LIMIT ? OFFSET ?` };
}

export function setPageHeaders(res, total) {
  res.set('X-Total-Count', String(total));
  res.set('Access-Control-Expose-Headers', 'X-Total-Count');
}

const warned = new Map();
export function setTruncatedHeaders(res, total, { route, companyId, limit }) {
  res.set('X-Total-Count', String(total));
  res.set('X-Truncated', 'true');
  res.set('Access-Control-Expose-Headers', 'X-Total-Count, X-Truncated');
  const key = `${route}:${companyId}`;
  const now = Date.now();
  if (now - (warned.get(key) || 0) >= 3600000) {
    warned.set(key, now);
    console.warn(`[pagination] truncated ${route} for company ${companyId}: ${total} rows, cap ${limit}`);
  }
}
