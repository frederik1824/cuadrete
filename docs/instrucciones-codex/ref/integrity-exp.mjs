import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRequire } from 'node:module';
const ROOT = process.argv[2];
const require = createRequire(ROOT + '/server/package.json');
const forge = require('node-forge');
const dir = mkdtempSync(path.join(tmpdir(), 'integrity-exp-'));
process.env.DB_PATH = path.join(dir, 'x.db'); process.env.ALLOW_DEMO_REGISTER = '1'; process.env.BACKUP_DIR = path.join(dir, 'bk');
const { app } = await import(ROOT + '/server/src/index.js');
const { all, get, run, insert } = await import(ROOT + '/server/src/db.js');
function request(method, url, token, body) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    Object.assign(req, { method, url, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}) } });
    const res = Object.create(app.response);
    const chunks = [];
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(n, v) { this.headers[n.toLowerCase()] = v; }, getHeader(n) { return this.headers[n.toLowerCase()]; }, removeHeader(n) { delete this.headers[n.toLowerCase()]; }, writeHead(s) { this.statusCode = s; }, write(c) { chunks.push(Buffer.from(c)); return true; },
      end(c) { if (c) chunks.push(Buffer.from(c)); const t = Buffer.concat(chunks).toString(); let d = null; try { d = JSON.parse(t); } catch {} resolve({ status: this.statusCode, data: d, body: t }); } });
    app.handle(req, res, (e) => resolve({ status: 500, data: null, body: String(e) }));
  });
}
const reg = (await request('POST', '/api/auth/register', '', { name: 'Exp', email: 'exp@test.local', password: 'secret12', company_name: 'Exp SRL', accept_terms: true, demo: true })).data;
const token = reg.token, cid = reg.user.company_id;
const client = get('SELECT id FROM contacts WHERE company_id=? AND is_client=1 AND name NOT LIKE \'Consumidor%\' ORDER BY id LIMIT 1', cid).id;
const bank = get('SELECT id FROM bank_accounts WHERE company_id=? ORDER BY id LIMIT 1', cid).id;
const item = get("SELECT id, quantity FROM items WHERE company_id=? AND type='product' AND track_inventory=1 ORDER BY id LIMIT 1", cid);
const out = (label, v) => console.log(`\n### ${label}\n${typeof v === 'string' ? v : JSON.stringify(v)}`);
const invoice = async (price = 100) => (await request('POST', '/api/sales/invoice', token, { contact_id: client, lines: [{ description: 'Servicio', quantity: 1, price }] })).data;

// E1: asignaciones duplicadas en un mismo pago
{ const inv = await invoice(100);
  const r = await request('POST', '/api/payments/in', token, { account_id: bank, contact_id: client, allocations: [{ doc_id: inv.id, amount: inv.total }, { doc_id: inv.id, amount: inv.total }] });
  const after = get('SELECT total, paid, status FROM sales_docs WHERE id=?', inv.id);
  out('E1 pago con la misma factura asignada 2 veces', { http: r.status, total: after.total, paid: after.paid, status: after.status, asignaciones: all('SELECT amount FROM payment_allocations WHERE sales_doc_id=?', inv.id).length }); }
// E2: reembolso mayor que la nota de crédito
{ const inv = await invoice(100);
  await request('POST', '/api/payments/in', token, { account_id: bank, contact_id: client, allocations: [{ doc_id: inv.id, amount: inv.total }] });
  const cn = await request('POST', '/api/sales/credit_note', token, { contact_id: client, related_id: inv.id, lines: [{ description: 'Dev', quantity: 1, price: 10 }], pos_refund: true });
  const before = get('SELECT paid FROM sales_docs WHERE id=?', inv.id).paid;
  const r = await request('POST', '/api/payments/out', token, { account_id: bank, contact_id: client, allocations: [{ refund_doc_id: cn.data?.id, amount: 5000 }] });
  out('E2 reembolso de 5000 contra una nota de crédito de ' + cn.data?.total, { nota_http: cn.status, reembolso_http: r.status, paid_factura_antes: before, paid_despues: get('SELECT paid FROM sales_docs WHERE id=?', inv.id).paid, salida_banco: all("SELECT amount FROM bank_transactions WHERE company_id=? AND ref_type='payment_out'", cid)}); }
// E3: POST duplicado de factura (sin llave de idempotencia)
{ const a = await invoice(77), b2 = await invoice(77);
  out('E3 mismo POST dos veces', { ids: [a.id, b2.id], numeros: [a.number, b2.number] }); }
// E6: anular factura: qué queda de la trazabilidad
{ const inv = (await request('POST', '/api/sales/invoice', token, { contact_id: client, lines: [{ item_id: item.id, description: 'Prod', quantity: 2, price: 50 }] })).data;
  const mov1 = all("SELECT COUNT(*) n FROM inventory_movements WHERE ref_type='sale' AND ref_id=?", inv.id)[0].n;
  const je1 = all("SELECT COUNT(*) n FROM journal_entries WHERE company_id=? AND ref_type='sales' AND ref_id=?", cid, inv.id)[0].n;
  await request('POST', `/api/sales/invoice/${inv.id}/void`, token, { reason: 'x' });
  out('E6 anular factura: filas antes -> después', { movimientos_inventario: [mov1, all("SELECT COUNT(*) n FROM inventory_movements WHERE ref_type='sale' AND ref_id=?", inv.id)[0].n], asientos: [je1, all("SELECT COUNT(*) n FROM journal_entries WHERE company_id=? AND ref_type='sales' AND ref_id=?", cid, inv.id)[0].n], estado: get('SELECT status FROM sales_docs WHERE id=?', inv.id).status }); }
// E5: recurrencia no atómica: si falla la actualización de next_date, se duplica el documento en la siguiente corrida
{ const { runDue } = await import(ROOT + '/server/src/routes/recurring.js');
  const tpl = get("SELECT id FROM number_templates WHERE company_id=? AND doc_type='invoice' AND active=1 ORDER BY is_default DESC LIMIT 1", cid).id;
  const rid = insert('recurring_docs', { company_id: cid, kind: 'invoice', contact_id: client, template_id: tpl, frequency_unit: 'month', frequency_every: 1, start_date: '2000-01-01', next_date: '2000-01-01', end_date: '2000-01-02', active: 1, data: JSON.stringify({ lines: [{ description: 'Mensual', quantity: 1, price: 10 }] }), payment_term_days: 0, generate_as: 'open', created_by: 1 });
  run("CREATE TRIGGER sim_fallo BEFORE UPDATE OF next_date ON recurring_docs BEGIN SELECT RAISE(ABORT,'fallo simulado entre la creación del documento y el avance de next_date'); END");
  runDue(); runDue();
  const n = all('SELECT COUNT(*) n FROM sales_docs WHERE recurring_id=?', rid)[0].n;
  run('DROP TRIGGER sim_fallo');
  out('E5 dos corridas del trabajo con fallo entre crear el documento y avanzar la fecha', { documentos_generados_para_la_misma_fecha: n, last_error: get('SELECT last_error FROM recurring_docs WHERE id=?', rid).last_error }); }
// E4: doble envío simultáneo de un e-CF a la DGII
{ const keys = forge.pki.rsa.generateKeyPair(2048); const c = forge.pki.createCertificate(); c.publicKey = keys.publicKey; c.serialNumber = '01'; c.validity.notBefore = new Date(Date.now() - 864e5); c.validity.notAfter = new Date(Date.now() + 864e5 * 30);
  c.setSubject([{ name: 'commonName', value: 'x' }]); c.setIssuer([{ name: 'commonName', value: 'x' }]); c.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.util.encode64(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [c], 'clave', { algorithm: '3des' })).getBytes());
  const { encryptSecret } = await import(ROOT + '/server/src/secrets.js');
  run('UPDATE companies SET rnc=?, ecf_settings=? WHERE id=?', '131000002', JSON.stringify({ enabled: true, environment: 'testecf', cert_p12: encryptSecret(p12), cert_password: encryptSecret('clave') }), cid);
  const inv = await invoice(100);
  run("UPDATE sales_docs SET ecf_status='signed', ecf_xml='<ECF/>' WHERE id=?", inv.id);
  let envios = 0; const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { await new Promise((r) => setTimeout(r, 30)); const u = String(url);
    if (u.includes('/semilla')) return new Response('<SemillaModel><valor>abc</valor></SemillaModel>', { status: 200 });
    if (u.includes('validarsemilla')) return new Response(JSON.stringify({ token: 't' }), { status: 200 });
    if (u.includes('facturaselectronicas')) { envios++; return new Response(JSON.stringify({ trackId: 'TRK' + envios }), { status: 200 }); }
    return new Response('{}', { status: 404 }); };
  const [r1, r2] = await Promise.all([request('POST', `/api/ecf/${inv.id}/send`, token, {}), request('POST', `/api/ecf/${inv.id}/send`, token, {})]);
  globalThis.fetch = realFetch;
  out('E4 dos solicitudes simultáneas de envío del mismo e-CF', { http: [r1.status, r2.status], envios_a_la_DGII: envios, estado_final: get('SELECT ecf_status, ecf_track_id FROM sales_docs WHERE id=?', inv.id) }); }
process.exit(0);
