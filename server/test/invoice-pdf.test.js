import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(path.join(tmpdir(), 'invoice-pdf-'));
process.env.DB_PATH = path.join(dir, 'db.sqlite');
const { app } = await import('../src/index.js');
const { insert } = await import('../src/db.js');
const { salesDocPdf, invoicePdfReturnState, invoicePdfStatusLabel } = await import('../src/pdf.js');

test('el sello PDF reconoce devoluciones totales y parciales sin cambiar otros estados', () => {
  assert.equal(invoicePdfReturnState({ status: 'closed', total: 200, credited: 200 }), 'full');
  assert.equal(invoicePdfReturnState({ status: 'closed', total: 200, credited: 100 }), 'partial');
  assert.equal(invoicePdfReturnState({ status: 'closed', total: 200, credited: 0 }), 'none');
  assert.equal(invoicePdfReturnState({ status: 'void', total: 200, credited: 200 }), 'none');
  assert.equal(invoicePdfStatusLabel({ status: 'closed', total: 200, credited: 200 }), 'DEVUELTA');
  assert.equal(invoicePdfStatusLabel({ status: 'closed', total: 200, credited: 100 }), 'COBRADA');
});

function request(method, url, token, body) {
  return new Promise((resolve) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = Readable.from(payload ? [payload] : []);
    const headers = {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}),
    };
    Object.assign(req, { method, url: `/api${url}`, headers, socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(n, v) { this.headers[n] = v; }, getHeader(n) { return this.headers[n]; },
      removeHeader(n) { delete this.headers[n]; }, writeHead(s) { this.statusCode = s; }, write() {},
      end(chunk) {
        let data;
        try { data = JSON.parse(String(chunk)); } catch { data = null; }
        resolve({ status: this.statusCode, data, raw: Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk ?? '')) });
      },
    });
    app.handle(req, res, (error) => resolve({ status: 500, data: { error: String(error) } }));
  });
}

const pageCount = (pdf) => Number((pdf.toString('latin1').match(/\/Count (\d+)/) || [])[1] || 0);

test('el PDF de la factura hace crecer la tarjeta de notas y términos con su contenido', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const registered = (await request('POST', '/auth/register', '', {
    name: 'Dueña', email: 'pdf@prueba.test', password: 'clave-segura-123', company_name: 'Panadería PDF', accept_terms: true,
  })).data;
  const cid = registered.company.id;
  const client = insert('contacts', { company_id: cid, name: 'Cliente PDF' });
  const item = insert('items', { company_id: cid, name: 'Pan', price: 10, type: 'service' });
  const issue = async (terms) => (await request('POST', '/sales/invoice', registered.token, {
    contact_id: client, date: '2026-10-20', terms, notes: 'Crédito válido por 30 días',
    lines: [{ item_id: item, quantity: 2, price: 10 }],
  })).data;
  const makePdf = async (invoice) => {
    const detail = (await request('GET', `/sales/invoice/${invoice.id}`, registered.token)).data;
    return salesDocPdf(cid, detail);
  };

  const short = await makePdf(await issue('Pago contra entrega.'));
  assert.equal(short.subarray(0, 4).toString(), '%PDF');
  assert.equal(pageCount(short), 1, 'factura corta: 1 página');

  // Términos largos (≈ 1 500 caracteres): la tarjeta se estira, el texto completo cabe y sigue siendo 1 página
  const paragraph = 'El cliente se compromete a pagar el monto total dentro del plazo de crédito acordado entre las partes.';
  const medium = await makePdf(await issue(Array.from({ length: 12 }, (_, index) => `${index + 1}. ${paragraph}`).join('\n\n')));
  assert.equal(pageCount(medium), 1, 'términos largos: la tarjeta crece y sigue en 1 página');
  assert.ok(medium.length > short.length, 'el PDF contiene el texto adicional');

  // Más de una página de términos: la tarjeta pasa completa a la página siguiente en lugar de salirse del borde
  const twoPages = await makePdf(await issue(Array.from({ length: 28 }, (_, index) => `${index + 1}. ${paragraph}`).join('\n\n')));
  assert.ok(pageCount(twoPages) <= 2);

  // Un texto desmedido (más largo que una página) se recorta con puntos suspensivos en vez de desbordar o romper el PDF
  const huge = await makePdf(await issue(`${paragraph} `.repeat(400)));
  assert.equal(huge.subarray(0, 4).toString(), '%PDF');
  assert.ok(pageCount(huge) <= 2, `texto desmedido: ${pageCount(huge)} páginas`);
});
