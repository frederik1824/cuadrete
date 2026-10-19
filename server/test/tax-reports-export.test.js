import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-tax-export-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ALLOW_DEMO_REGISTER = '1';
const { app } = await import('../src/index.js');
const { get, insert } = await import('../src/db.js');

async function call(url, method = 'GET', body, token) {
  return await new Promise((resolve, reject) => {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method, url: `/api${url}`, headers: { ...(body ? { 'content-type': 'application/json', 'content-length': String(bytes.length) } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; },
      removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); },
      write() {}, end(chunk) { resolve({ response: { status: this.statusCode, headers: { get: (k) => this.headers[k.toLowerCase()] } }, text: String(chunk ?? '') }); },
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

test('exporta los formatos fiscales 606 y 607 como CSV oficial para Excel', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = await call('/auth/register', 'POST', {
    name: 'Fiscal Admin', email: 'fiscal-export@test.local', password: 'Strong-secret-123', company_name: 'Export test', accept_terms: true, demo: true,
  });
  assert.equal(registered.response.status, 201, registered.text);
  const { token, user } = JSON.parse(registered.text);
  const contact = get('SELECT id, identification, id_type FROM contacts WHERE company_id=? LIMIT 1', user.company_id);
  const expenseCategory = get('SELECT id FROM expense_categories WHERE company_id=? LIMIT 1', user.company_id);

  const purchaseId = insert('purchase_docs', {
    company_id: user.company_id, doc_type: 'bill', number: 'FC-1', ncf: 'B0100000001', contact_id: contact.id,
    date: '2026-03-12', status: 'open', subtotal: 100, discount: 0, tax: 18, total: 118,
    expense_type: '02', itbis_withheld: 1.25, isr_withheld: 2.5, itbis: 18, itbis_to_cost: 0,
  });
  insert('purchase_doc_lines', { doc_id: purchaseId, category_id: expenseCategory.id, description: 'Servicio CSV', quantity: 1, price: 100, subtotal: 100, tax_amount: 18, total: 118 });
  insert('sales_docs', {
    company_id: user.company_id, doc_type: 'invoice', number: 'B0200000001', contact_id: contact.id,
    date: '2026-03-15', status: 'closed', subtotal: 200, discount: 0, tax: 36, total: 236, paid: 236,
    income_type: '01', payment_method: 'cash', itbis: 36, itbis_withheld: 0, isr_withheld: 0, isc: 0, other_tax: 0, tip: 0,
  });

  const exp606 = await call('/reports/fiscal/606/export?period=202603', 'GET', undefined, token);
  assert.equal(exp606.response.status, 200, exp606.text);
  assert.match(exp606.response.headers.get('content-disposition'), /606_202603\.csv/);
  assert.ok(exp606.text.startsWith('\uFEFF'));
  const [header606, data606] = exp606.text.slice(1).split('\r\n');
  assert.equal(header606, 'RNC o Cedula,Tipo Id,Tipo Bienes y Servicios,NCF,NCF Modificado,Fecha Comprobante,Fecha Pago,Monto Facturado en Servicios,Monto Facturado en Bienes,Total Monto Facturado,ITBIS Facturado,ITBIS Retenido,ITBIS Sujeto a Proporcionalidad,ITBIS Llevado al Costo,ITBIS por Adelantar,ITBIS Percibido en Compras,Tipo de Retencion en Renta,Monto Retencion Renta,ISR Percibido en Compras,Forma de Pago');
  assert.match(data606, /B0100000001/);
  assert.match(data606, /100\.00/);
  assert.match(data606, /18\.00/);

  const exp607 = await call('/reports/fiscal/607/export?period=202603', 'GET', undefined, token);
  assert.equal(exp607.response.status, 200, exp607.text);
  assert.match(exp607.response.headers.get('content-disposition'), /607_202603\.csv/);
  assert.ok(exp607.text.startsWith('\uFEFF'));
  const [header607, data607] = exp607.text.slice(1).split('\r\n');
  assert.equal(header607, 'RNC o Cedula,Tipo Identificacion,Numero Comprobante Fiscal,Numero Comprobante Modificado,Tipo de Ingreso,Fecha Comprobante,Fecha Retencion,Monto Facturado,ITBIS Facturado,ITBIS Retenido por Terceros,ITBIS Percibido,Retencion Renta por Terceros,ISR Percibido,Impuesto Selectivo al Consumo,Otros Impuestos/Tasas,Monto Propina Legal,Efectivo,Cheque/Transferencia/Deposito,Tarjeta Debito/Credito,Venta a Crédito,Bonos o Certificados de Regalo,Permuta,Otras Formas de Venta');
  assert.match(data607, /B0200000001/);
  assert.match(data607, /200\.00/);
  assert.match(data607, /236\.00/);

  const invalid = await call('/reports/fiscal/606/export?period=202613', 'GET', undefined, token);
  assert.equal(invalid.response.status, 400);
});
