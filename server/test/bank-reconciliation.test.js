import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-bank-recon-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
let token, cid;

async function request(url, method = 'GET', body, auth = token, contentType = 'application/json') {
  return new Promise((resolve, reject) => {
    let bytes;
    if (typeof body === 'string') {
      bytes = Buffer.from(body);
    } else if (body) {
      bytes = Buffer.from(JSON.stringify(body));
    } else {
      bytes = Buffer.alloc(0);
    }
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method,
      url: `/api${url}`,
      headers: {
        'content-type': contentType,
        'content-length': String(bytes.length),
        ...(auth ? { authorization: `Bearer ${auth}` } : {})
      },
      socket: { remoteAddress: '127.0.0.1' },
      httpVersion: '1.1'
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      getHeader(k) { return this.headers[k]; },
      removeHeader(k) { delete this.headers[k]; },
      writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); },
      write() {},
      end(chunk) {
        try {
          resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')) });
        } catch (e) {
          reject(e);
        }
      }
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('TSK-P2-01: Asistente de conciliación bancaria con extracto CSV y auto-match', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // Registrar usuario / empresa
  const registered = await request('/auth/register', 'POST', {
    name: 'Admin Tesorería',
    email: 'treasury@test.local',
    password: 'secretPassword1',
    company_name: 'Tesorería Dominicana', accept_terms: true,
    demo: true
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  token = registered.data.token;
  cid = registered.data.user.company_id;

  const missingPaymentAccount = await request('/payments/out', 'POST', { allocations: [{ category_id: 1, amount: 10 }] });
  assert.equal(missingPaymentAccount.status, 400);
  assert.equal(missingPaymentAccount.data.error, 'Selecciona la cuenta bancaria o caja del pago.');
  const foreignPaymentAccount = await request('/payments/out', 'POST', { account_id: 999999, allocations: [{ category_id: 1, amount: 10 }] });
  assert.equal(foreignPaymentAccount.status, 400);
  assert.equal(foreignPaymentAccount.data.error, 'Selecciona la cuenta bancaria o caja del pago.');

  // 1. Crear cuenta bancaria de prueba
  const accRes = await request('/bank-accounts', 'POST', {
    name: 'Banco BHD León',
    type: 'bank',
    currency: 'DOP',
    initial_balance: 50000,
    number: '1234567890'
  });
  assert.equal(accRes.status, 201);
  const accId = accRes.data.id;

  // 2. Registrar movimientos manuales en Devs_ERP
  const m1 = await request('/bank-transactions', 'POST', {
    kind: 'deposit',
    account_id: accId,
    date: '2026-10-10',
    amount: 25000,
    description: 'Cobro de factura cliente Corp'
  });
  assert.equal(m1.status, 201);

  const m2 = await request('/bank-transactions', 'POST', {
    kind: 'withdrawal',
    account_id: accId,
    date: '2026-10-12',
    amount: 3500,
    description: 'Pago servicio internet Claro'
  });
  assert.equal(m2.status, 201);

  // Obtener transacciones generadas en la cuenta
  const initialTxs = await request(`/bank-accounts/${accId}/transactions`);
  assert.equal(initialTxs.status, 200);
  const depTx = initialTxs.data.transactions.find((x) => x.amount === 25000);
  const wthTx = initialTxs.data.transactions.find((x) => x.amount === -3500);
  assert.ok(depTx, 'Debe existir el depósito de 25,000');
  assert.ok(wthTx, 'Debe existir el retiro de -3,500');

  // 3. Subir extracto CSV al endpoint /bank-accounts/:id/statement
  // Simular fecha con variación de ±1 día y formato de banco
  const csvContent = `Fecha,Referencia/Descripción,Monto\n` +
    `2026-10-11,DEPOSITO VIA TRANSFERENCIA CORP,25000.00\n` +
    `2026-10-12,CARGO AUTOMATICO CLARO INTERNET,-3500.00\n` +
    `2026-10-13,COMISION BANCARIA NO REGISTRADA,-150.00`;

  const matchRes = await request(`/bank-accounts/${accId}/statement`, 'POST', { csv: csvContent });
  assert.equal(matchRes.status, 200, JSON.stringify(matchRes.data));
  assert.equal(matchRes.data.lines.length, 3, 'Debe procesar 3 líneas del extracto');

  // Coincidencias automáticas
  const line1 = matchRes.data.lines[0];
  assert.equal(line1.matched_id, depTx.id, 'Línea 1 debe coincidir con depósito');

  const line2 = matchRes.data.lines[1];
  assert.equal(line2.matched_id, wthTx.id, 'Línea 2 debe coincidir con retiro');

  const line3 = matchRes.data.lines[2];
  assert.equal(line3.matched_id, null, 'Línea 3 sin coincidencia');

  // 4. Conciliar en lote usando /bank-accounts/:id/reconcile-batch
  const reconcileRes = await request(`/bank-accounts/${accId}/reconcile-batch`, 'POST', {
    transaction_ids: [depTx.id, wthTx.id]
  });
  assert.equal(reconcileRes.status, 200);
  assert.equal(reconcileRes.data.reconciled, 2);

  // 5. Verificar que las transacciones quedaron marcadas como conciliadas
  const listRes = await request(`/bank-accounts/${accId}/transactions`, 'GET');
  assert.equal(listRes.status, 200);
  const updatedDep = listRes.data.transactions.find((x) => x.id === depTx.id);
  const updatedWth = listRes.data.transactions.find((x) => x.id === wthTx.id);
  assert.equal(updatedDep.reconciled, 1);
  assert.equal(updatedWth.reconciled, 1);
});
