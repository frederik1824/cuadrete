import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import forge from 'node-forge';

const dir = mkdtempSync(path.join(tmpdir(), 'devs-ecf-receiver-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { app } = await import('../src/index.js');
const { get, insert, run } = await import('../src/db.js');
const { signXml } = await import('../src/routes/ecf.js');
const { isValidRnc } = await import('../src/dgii.js');

async function request(url, method = 'GET', body, { token, contentType = 'application/json' } = {}) {
  return await new Promise((resolve, reject) => {
    const bytes = body == null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, {
      method, url: `/api${url}`, headers: { 'content-type': contentType, 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      socket: { remoteAddress: '127.0.0.1' }, httpVersion: '1.1',
    });
    const res = Object.create(app.response);
    Object.assign(res, {
      statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; },
      removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {},
      end(chunk) { const text = String(chunk ?? ''); let data; try { data = JSON.parse(text); } catch { data = text; } resolve({ status: this.statusCode, data, headers: this.headers }); },
    });
    app.handle(req, res, (e) => e && reject(e));
  });
}

/** Envía un XML como multipart/form-data (campo "xml"), igual que la DGII. */
const multipart = (url, xml, token) => {
  const boundary = '----devs' + Math.random().toString(16).slice(2);
  const body = `--${boundary}\r\nContent-Disposition: form-data; name="xml"; filename="doc.xml"\r\nContent-Type: text/xml\r\n\r\n${xml}\r\n--${boundary}--\r\n`;
  return request(url, 'POST', Buffer.from(body), { token, contentType: `multipart/form-data; boundary=${boundary}` });
};

function makeCert(cn) {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 365 * 864e5);
  cert.setSubject([{ name: 'commonName', value: cn }]); cert.setIssuer([{ name: 'commonName', value: cn }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.util.encode64(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], 'clave', { algorithm: '3des' })).getBytes());
  return { p12, signer: { privateKey: forge.pki.privateKeyToPem(keys.privateKey), certPem: forge.pki.certificateToPem(cert) } };
}

const ecfXml = (emisor, comprador, encf) => `<?xml version="1.0" encoding="utf-8"?><ECF><Encabezado><Version>1.0</Version><IdDoc><TipoeCF>31</TipoeCF><eNCF>${encf}</eNCF></IdDoc>`
  + `<Emisor><RNCEmisor>${emisor}</RNCEmisor><RazonSocialEmisor>Proveedor Electrónico SRL</RazonSocialEmisor><FechaEmision>01-10-2026</FechaEmision></Emisor>`
  + `<Comprador><RNCComprador>${comprador}</RNCComprador></Comprador><Totales><MontoGravadoTotal>1000.00</MontoGravadoTotal><TotalITBIS>180.00</TotalITBIS><MontoTotal>1180.00</MontoTotal></Totales></Encabezado></ECF>`;

test('servicios web del receptor: autenticación, recepción con acuse ARECF y aprobación comercial', async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const RNC = '131000002';
  let emisorRnc = 130000000;
  while (!isValidRnc(String(emisorRnc)) || String(emisorRnc) === RNC) emisorRnc++;
  emisorRnc = String(emisorRnc);

  const reg = await request('/auth/register', 'POST', { name: 'Receptor', email: 'receptor@test.local', password: 'Strong-secret-123', company_name: 'Receptor SRL', accept_terms: true });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const { token: session, user } = reg.data;
  run('UPDATE companies SET rnc=? WHERE id=?', '131-00000-2', user.company_id);
  const receptor = makeCert('Receptor');
  assert.equal((await request('/ecf/settings', 'PUT', { cert_p12: receptor.p12, cert_password: 'clave' }, { token: session })).status, 200);
  const emisor = makeCert('Emisor externo');
  const base = `/public/ecf/${RNC}/fe`;

  assert.equal((await request('/public/ecf/999999999/fe/autenticacion/api/semilla')).status, 404);

  // Semilla → firma → token
  let r = await request(`${base}/autenticacion/api/semilla`);
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /xml/);
  const seedXml = r.data;
  assert.match(seedXml, /<SemillaModel[^>]*><valor>[^<]+<\/valor><fecha>/);

  const tampered = signXml(seedXml, emisor.signer).signed.replace(/<fecha>[^<]+<\/fecha>/, '<fecha>2000-01-01T00:00:00.000Z</fecha>');
  assert.equal((await multipart(`${base}/autenticacion/api/validacioncertificado`, tampered)).status, 400, 'rechaza semilla alterada');

  r = await multipart(`${base}/autenticacion/api/validacioncertificado`, signXml(seedXml, emisor.signer).signed);
  assert.equal(r.status, 400, 'la semilla se consume al primer intento');
  r = await request(`${base}/autenticacion/api/semilla`);
  r = await multipart(`${base}/autenticacion/api/validacioncertificado`, signXml(r.data, emisor.signer).signed);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const token = r.data.token;
  assert.ok(token && r.data.expira);

  // Recepción
  const received = signXml(ecfXml(emisorRnc, RNC, 'E310000000007'), emisor.signer).signed;
  assert.equal((await multipart(`${base}/recepcion/api/ecf`, received)).status, 401, 'exige token');
  r = await multipart(`${base}/recepcion/api/ecf`, received, token);
  assert.equal(r.status, 200);
  assert.match(r.data, /<ARECF><DetalleAcusedeRecibo>.*<eNCF>E310000000007<\/eNCF><Estado>0<\/Estado><FechaHoraAcuseRecibo>/);
  assert.match(r.data, /<SignatureValue>/);

  const motive = async (xml) => (await multipart(`${base}/recepcion/api/ecf`, xml, token)).data.match(/<CodigoMotivoNoRecibido>(\d)</)?.[1];
  assert.equal(await motive(received), '3', 'duplicado');
  assert.equal(await motive(ecfXml(emisorRnc, RNC, 'E310000000008')), '2', 'sin firma');
  assert.equal(await motive(signXml(ecfXml(emisorRnc, '101000000', 'E310000000009'), emisor.signer).signed), '4', 'comprador distinto');
  assert.equal(await motive('<Factura/>'), '1', 'no es un e-CF');

  r = await request('/ecf/received', 'GET', null, { token: session });
  assert.equal(r.data.length, 1);
  assert.deepEqual({ encf: r.data[0].encf, rnc: r.data[0].rnc_emisor, status: r.data[0].status, total: r.data[0].total, date: r.data[0].date },
    { encf: 'E310000000007', rnc: emisorRnc, status: 'received', total: 1180, date: '2026-10-01' });

  // Aprobar desde la bandeja marca el recibido como aprobado
  const xml = (await request(`/ecf/received/${r.data[0].id}/xml`, 'GET', null, { token: session })).data.xml;
  const uploaded = await request('/ecf/inbox/upload', 'POST', { xml }, { token: session });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  const categoryId = get('SELECT id FROM expense_categories WHERE company_id=? LIMIT 1', user.company_id).id;
  const approved = await request('/ecf/inbox/approve', 'POST', {
    contact_id: uploaded.data.contact_id, ncf: uploaded.data.ncf, date: uploaded.data.date, subtotal: 1180, itbis: 0, total: 1180,
    items: [{ category_id: categoryId, description: 'Compra', quantity: 1, price: 1180 }],
  }, { token: session });
  assert.equal(approved.status, 201, JSON.stringify(approved.data));
  assert.equal(get('SELECT status FROM ecf_received WHERE company_id=?', user.company_id).status, 'approved');

  // Aprobación comercial de un e-CF emitido por el receptor
  const client = get('SELECT id FROM contacts WHERE company_id=? LIMIT 1', user.company_id).id;
  const docId = insert('sales_docs', { company_id: user.company_id, doc_type: 'invoice', contact_id: client, date: '2026-10-01', number: 'E310000000001', total: 100 });
  const acecf = (estado, encf = 'E310000000001') => signXml(`<?xml version="1.0" encoding="utf-8"?><ACECF><DetalleAprobacionComercial><Version>1.0</Version><RNCEmisor>${RNC}</RNCEmisor><eNCF>${encf}</eNCF><FechaEmision>01-10-2026</FechaEmision><MontoTotal>100.00</MontoTotal><RNCComprador>${emisorRnc}</RNCComprador><Estado>${estado}</Estado>${estado === 2 ? '<DetalleMotivoRechazo>Precio incorrecto</DetalleMotivoRechazo>' : ''}<FechaHoraAprobacionComercial>02-10-2026 10:00:00</FechaHoraAprobacionComercial></DetalleAprobacionComercial></ACECF>`, emisor.signer).signed;
  assert.equal((await multipart(`${base}/aprobacioncomercial/api/ecf`, acecf(2), null)).status, 401);
  r = await multipart(`${base}/aprobacioncomercial/api/ecf`, acecf(2), token);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const ev = get('SELECT event, detail FROM ecf_events WHERE sales_doc_id=?', docId);
  assert.equal(ev.event, 'Aprobación comercial: rechazado');
  assert.match(ev.detail, /Precio incorrecto/);
  assert.equal((await multipart(`${base}/aprobacioncomercial/api/ecf`, acecf(1, 'E310000000099'), token)).status, 404);
});
