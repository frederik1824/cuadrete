// unpagedLimit: tope del listado SIN paginar (1000 como siempre; null = sin tope, como contactos y productos,
// cuyos listados completos alimentan los selectores de los formularios).
export function parsePaging(query, { sortWhitelist, defaultOrder, maxLimit = 200, unpagedLimit = 1000 }) {
  if (query.limit === undefined) {
    const cap = unpagedLimit ? ` LIMIT ${Number(unpagedLimit)}` : '';
    return { paged: false, orderBy: `${defaultOrder}${cap}`, limit: unpagedLimit, offset: 0 };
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
