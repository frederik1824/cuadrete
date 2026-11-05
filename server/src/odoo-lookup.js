import { isValidRnc } from './dgii.js';

const cache = new Map();
let uid = null;
let failures = 0;
let openUntil = 0;
let lastOk = null;
let lastError = null;
let sequence = 0;
const config = () => [process.env.ODOO_URL, process.env.ODOO_DB, process.env.ODOO_USER, process.env.ODOO_API_KEY];
export function odooStatus() {
  return { enabled: config().every(Boolean), breaker_open: Date.now() < openUntil,
    last_ok_at: lastOk, last_error_at: lastError, failures };
}

async function rpc(url, service, method, args, signal) {
  const id = ++sequence;
  const response = await fetch(`${url.replace(/\/+$/, '')}/jsonrpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { service, method, args }, id }),
  });
  if (!response.ok || Number(response.headers.get('content-length')) > 65536) {
    await response.body?.cancel();
    throw new Error('Odoo response rejected');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 65536) throw new Error('Odoo response rejected');
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!data || data.jsonrpc !== '2.0' || data.id !== id) throw new Error('Odoo response rejected');
  if (data.error) {
    const error = new Error('Odoo RPC failed');
    error.access = ['odoo.exceptions.AccessDenied', 'odoo.exceptions.AccessError'].includes(data.error?.data?.name);
    throw error;
  }
  if (!Object.hasOwn(data, 'result')) throw new Error('Odoo response rejected');
  return data.result;
}
const empty = (value) => value == null || value === false;
const text = (value) => empty(value) ? '' : value.trim();
const relation = (value) => empty(value) || (Array.isArray(value) && value.length === 2 && Number.isInteger(value[0]) && typeof value[1] === 'string');
// Solo caracteres de teléfono; menos de 7 dígitos se descarta.
const phoneText = (value) => {
  const phone = text(value).replace(/[^0-9+()\-. ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);
  return (phone.match(/\d/g) || []).length >= 7 ? phone : '';
};
const normalize = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function addressResult(rows) {
  if (!Array.isArray(rows) || rows.length > 3) throw new Error('Odoo response rejected');
  const addresses = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || !['street', 'street2', 'city', 'zip', 'phone'].every((key) => Object.hasOwn(row, key) && (empty(row[key]) || typeof row[key] === 'string'))
      || !['state_id', 'country_id'].every((key) => Object.hasOwn(row, key) && relation(row[key]))) throw new Error('Odoo response rejected');
    if (row.country_id && !['do', 'republica dominicana', 'dominican republic'].includes(normalize(row.country_id[1].trim()))) continue;
    const street = text(row.street), city = text(row.city);
    if (!street && !city) continue;
    addresses.push({ address: [street, text(row.street2)].filter(Boolean).join(', '), city,
      state: row.state_id ? row.state_id[1].replace(/\s*\([A-Z]{2}\)\s*$/i, '').trim() : '', phone: phoneText(row.phone) });
  }
  // Compare before truncation so different long addresses cannot become an apparent match.
  // El teléfono no cuenta para la ambigüedad de dirección; solo se devuelve si es único.
  if (!addresses.length || new Set(addresses.map(({ phone, ...value }) => JSON.stringify(value))).size !== 1) return null;
  const result = addresses[0];
  const phones = new Set(addresses.map((value) => value.phone));
  const phone = phones.size === 1 ? result.phone : '';
  return { address: result.address.slice(0, 200), city: result.city.slice(0, 80), state: result.state.slice(0, 80), phone };
}

export async function lookupOdooAddress(rnc) {
  const [url, db, user, key] = config();
  if (![url, db, user, key].every(Boolean) || !/^\d{9}$/.test(rnc) || !isValidRnc(rnc)) return null;
  const cached = cache.get(rnc);
  if (cached && cached.expires > Date.now()) {
    cache.delete(rnc); cache.set(rnc, cached);
    return cached.value;
  }
  cache.delete(rnc);
  if (Date.now() < openUntil) return null;
  // One budget also bounds authentication and a possible access-error retry together.
  const signal = AbortSignal.timeout(3000);
  try {
    const authenticate = async () => {
      uid = null;
      const result = await rpc(url, 'common', 'authenticate', [db, user, key, {}], signal);
      if (!Number.isInteger(result) || result <= 0) throw new Error('Odoo authentication failed');
      uid = result;
    };
    if (!uid) await authenticate();
    const variants = [rnc, `${rnc[0]}-${rnc.slice(1, 3)}-${rnc.slice(3, 8)}-${rnc[8]}`, `DO${rnc}`];
    const search = () => rpc(url, 'object', 'execute_kw', [db, uid, key, 'res.partner', 'search_read',
      [[['vat', 'in', variants], ['is_company', '=', true], ['active', '=', true]]],
      { fields: ['street', 'street2', 'city', 'state_id', 'zip', 'country_id', 'phone'], limit: 3 }], signal);
    let rows;
    try { rows = await search(); } catch (error) {
      if (!error.access) throw error;
      await authenticate();
      rows = await search();
    }
    const value = addressResult(rows);
    failures = 0; openUntil = 0; lastOk = new Date().toISOString();
    cache.set(rnc, { value, expires: Date.now() + (value ? 24 : 6) * 3600000 });
    if (cache.size > 5000) cache.delete(cache.keys().next().value);
    console.info('[odoo] lookup_ok', { found: Boolean(value), failures });
    return value;
  } catch {
    failures++; lastError = new Date().toISOString();
    if (failures >= 5) openUntil = Date.now() + 300000;
    console.warn('[odoo] lookup_failed', { failures, breaker_open: Date.now() < openUntil });
    return null;
  }
}
