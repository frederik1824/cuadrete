import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rnc-registry-'));
process.env.DB_PATH = path.join(dir, 'main.db');
process.env.BACKUP_DIR = path.join(dir, 'backups');
process.env.RNC_REGISTRY_PATH = path.join(dir, 'rnc_registry.db');
process.env.RNC_REGISTRY_MIN_ROWS = '1';
process.env.PLATFORM_ADMIN_EMAILS = '';
const { app } = await import('../src/index.js');
const { all, run, db } = await import('../src/db.js');
const { parseCsvLine, registryPath, registryStatus, lookupRegistry, reserveImport, importRegistry, registryJob } = await import('../src/rnc-registry.js');
const { EXEMPT_ROUTE_REGISTRY } = await import('../src/permissions.js');
const { createBackup } = await import('../src/backup.js');
const { setPlatformMailTransportForTests } = await import('../src/mailer.js');
setPlatformMailTransportForTests(async () => {});
const header = ['RNC', 'RAZÓN SOCIAL', 'ACTIVIDAD ECONÓMICA', 'FECHA DE INICIO OPERACIONES', 'ESTADO', 'RÉGIMEN DE PAGO'];
const row = (id = '131793916', name = 'Compañía "Peña", SRL', date = '29/02/2024') => [id, name, ' Comercio ', date, 'ACTIVO', 'NORMAL'];
const line = (fields) => fields.map((field) => `"${field.replaceAll('"', '""')}"`).join(',');
function csv(rows, encoding = 'latin1', columns = header) {
  return Buffer.from(`${encoding === 'utf8' ? '\ufeff' : ''}${[columns, ...rows].map(line).join('\n')}\n`, encoding);
}
function request(url, { method = 'GET', body, token, headers = {}, ip = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const binary = Buffer.isBuffer(body);
    const bytes = body == null ? Buffer.alloc(0) : binary ? body : Buffer.from(JSON.stringify(body));
    const req = Readable.from(bytes.length ? [bytes] : []);
    Object.assign(req, { method, url: `/api${url}`, headers: { 'content-type': binary ? 'application/octet-stream' : 'application/json', 'content-length': String(bytes.length), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, socket: { remoteAddress: ip }, httpVersion: '1.1' });
    const res = Object.create(app.response);
    Object.assign(res, { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; }, removeHeader(k) { delete this.headers[k.toLowerCase()]; }, writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}); }, write() {}, end(chunk) { try { resolve({ status: this.statusCode, data: JSON.parse(String(chunk || '{}')), headers: this.headers }); } catch (e) { reject(e); } } });
    app.handle(req, res, (error) => error && reject(error));
  });
}
function load(bytes) {
  const input = path.join(dir, `${crypto.randomUUID()}.upload`);
  fs.writeFileSync(input, bytes, { mode: 0o600 });
  reserveImport();
  return new Promise((resolve) => importRegistry({ input, sourceName: 'prueba.csv', importedBy: 42, onFinished: (result) => {
    assert.equal(fs.existsSync(input), false);
    resolve(result);
  } }));
}
async function finished() {
  const deadline = Date.now() + 20000;
  while (registryJob()?.state === 'running' && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.notEqual(registryJob()?.state, 'running', 'el worker termina');
  return registryJob();
}
const leftovers = () => fs.readdirSync(dir).filter((name) => /\.(upload|tmp)(-journal)?$/.test(name));

test('padrón DGII: importación aislada, consultas, privacidad y plataforma', async (t) => {
  t.after(async () => {
    await finished();
    fs.rmSync(registryPath(), { force: true });
    lookupRegistry('131793916'); // Cierra el lector perezoso antes de limpiar.
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await t.test('parser: comas, comillas escapadas, vacíos, tildes y ñ en ambas codificaciones', () => {
    for (const encoding of ['latin1', 'utf8']) {
      const fields = ['131793916', 'Compañía "Peña", SRL', '', '', 'ACTIVO', 'NORMAL'];
      assert.deepEqual(parseCsvLine(Buffer.from(line(fields), encoding).toString(encoding)), fields);
    }
    assert.deepEqual(parseCsvLine('a,,"",'), ['a', '', '', '']);
    assert.throws(() => parseCsvLine('"sin cierre'));
    assert.equal(lookupRegistry('131793916'), null);
    assert.equal(registryStatus().available, false);
  });
  await t.test('importación directa sin reserva inicializa el trabajo y termina en ok', async () => {
    assert.equal(registryJob(), null);
    const input = path.join(dir, 'direct.upload');
    fs.writeFileSync(input, csv([row()]));
    let initial;
    const result = await new Promise((resolve) => {
      initial = importRegistry({ input, sourceName: 'direct.csv', importedBy: 42, onFinished: resolve });
    });
    assert.equal(initial.state, 'running');
    assert.equal(initial.rows_done, 0);
    assert.ok(initial.started_at);
    assert.equal(initial.finished_at, null);
    assert.equal(result.state, 'ok');
    assert.equal(result.rows, 1);
    assert.equal(registryJob().state, 'ok');
    assert.equal(lookupRegistry('131793916').name, 'Compañía "Peña", SRL');
    assert.deepEqual(leftovers(), []);
  });
  await t.test('importación directa reinicia un trabajo terminado y admite progreso del worker', async () => {
    const input = path.join(dir, 'direct-progress.upload');
    fs.writeFileSync(input, csv(Array.from({ length: 20000 }, () => row())));
    const pending = new Promise((resolve) => importRegistry({ input, sourceName: 'direct-progress.csv', importedBy: 42, onFinished: resolve }));
    assert.equal(registryJob().state, 'running');
    assert.equal(registryJob().rows_done, 0);
    assert.equal(registryJob().finished_at, null);
    const result = await pending;
    assert.equal(result.state, 'ok');
    assert.equal(result.skipped.duplicates, 19999);
    assert.equal(registryJob().rows_done, 1);
    assert.deepEqual(leftovers(), []);
  });
  await t.test('errores de limpieza y del callback no escapan del manejador de exit', async (t) => {
    const input = path.join(dir, 'cleanup-error.upload');
    fs.writeFileSync(input, csv([row()]));
    const remove = fs.rmSync;
    const cleanupError = new Error('fallo de limpieza simulado');
    const callbackError = new Error('fallo del callback simulado');
    const errors = t.mock.method(console, 'error', () => {});
    const cleanup = t.mock.method(fs, 'rmSync', (file, options) => {
      if (file === input) throw cleanupError;
      return remove(file, options);
    });
    const result = await new Promise((resolve) => importRegistry({
      input, sourceName: 'cleanup-error.csv', importedBy: 42,
      onFinished: (result) => { resolve(result); throw callbackError; },
    }));
    assert.equal(result.state, 'ok');
    assert.equal(registryJob().state, 'ok');
    assert.deepEqual(errors.mock.calls.map(({ arguments: args }) => args[1]), [cleanupError, callbackError]);
    cleanup.mock.restore();
    fs.rmSync(input);
    assert.deepEqual(leftovers(), []);
  });
  await t.test('Latin-1: normalización, duplicados, inválidos, fechas y metadatos', async () => {
    const bytes = csv([
      row(), row('131-793916', ' Última Peña ', '31/02/2024'),
      row('40212345678', ' Persona Ñ ', ''), row('101010101', 'Otra', '00/00/0000'),
      row('12345678'), row('131793917'), row('40212345679'),
    ]);
    assert.equal((await load(bytes)).state, 'ok');
    assert.equal(lookupRegistry('131793916').name, 'Última Peña');
    assert.equal(lookupRegistry('131793916').activity, 'Comercio');
    assert.equal(lookupRegistry('131793916').start_date, null);
    assert.equal(lookupRegistry('40212345678').start_date, null);
    assert.equal(lookupRegistry('101010101').start_date, null);
    assert.equal(lookupRegistry('131793917'), null);
    assert.equal(registryStatus().rows, 3);
    assert.equal(registryStatus().encoding, 'latin1');
    assert.deepEqual(registryStatus().skipped, { invalid_length: 1, invalid_rnc: 1, invalid_cedula: 1, invalid_date: 2, duplicates: 1, malformed: 0 });
    const reader = new DatabaseSync(registryPath(), { readOnly: true });
    const meta = Object.fromEntries(reader.prepare('SELECT * FROM meta').all().map(({ key, value }) => [key, value]));
    assert.equal(meta.sha256, crypto.createHash('sha256').update(bytes).digest('hex'));
    assert.equal(meta.imported_by, '42');
    assert.equal(meta.source_name, 'prueba.csv');
    assert.ok(Number.isFinite(Date.parse(meta.imported_at)));
    assert.equal(reader.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    reader.close();
    assert.deepEqual(leftovers(), []);
  });
  await t.test('cabecera incorrecta y mínimo incumplido conservan el archivo anterior', async () => {
    const before = fs.readFileSync(registryPath());
    assert.equal((await load(csv([row()], 'latin1', ['RNC', 'Nombre']))).state, 'error');
    assert.equal(registryJob().message, 'El archivo no tiene el formato del padrón de RNC de la DGII.');
    assert.deepEqual(fs.readFileSync(registryPath()), before);
    process.env.RNC_REGISTRY_MIN_ROWS = '2';
    assert.equal((await load(csv([row()]))).state, 'error');
    assert.match(registryJob().message, /al menos 2/);
    process.env.RNC_REGISTRY_MIN_ROWS = '1';
    assert.deepEqual(fs.readFileSync(registryPath()), before);
    assert.equal(lookupRegistry('131793916').name, 'Última Peña');
    assert.deepEqual(leftovers(), []);
  });
  await t.test('UTF-8 BOM: reemplazo atómico y reapertura sin reiniciar', async () => {
    const pending = load(csv([row(), row('40212345678', 'Persona Ñ', '01/01/2048')], 'utf8'));
    assert.equal(lookupRegistry('131793916').name, 'Última Peña', 'se consulta el padrón anterior durante la importación');
    assert.equal((await pending).state, 'ok');
    assert.equal(lookupRegistry('131793916').name, 'Compañía "Peña", SRL');
    assert.equal(lookupRegistry('131793916').start_date, '2024-02-29');
    assert.equal(lookupRegistry('40212345678').start_date, null);
    assert.equal(lookupRegistry('101010101'), null);
    assert.equal(registryStatus().encoding, 'utf8');
    assert.equal(registryStatus().skipped.invalid_date, 1);
  });
  const registered = await request('/auth/register', { method: 'POST', body: { name: 'Admin', email: 'registry@test.local', password: 'Strong-secret-123', company_name: 'Empresa test', accept_terms: true, demo: false } });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const token = registered.data.token;
  await t.test('consulta autenticada: padrón, cédula, contacto, empresa y no encontrado', async () => {
    assert.equal((await request('/dgii/rnc/131793916')).status, 401);
    const found = await request('/dgii/rnc/131-793916', { token });
    assert.equal(found.status, 200);
    assert.deepEqual(found.data, { rnc: '131793916', name: 'Compañía "Peña", SRL', commercial_name: 'Compañía "Peña", SRL', status: 'ACTIVO', regime: 'NORMAL', activity: 'Comercio', start_date: '2024-02-29', source: 'dgii', registry_imported_at: registryStatus().imported_at });
    assert.equal((await request('/dgii/rnc/40212345678', { token })).data.source, 'dgii');
    assert.equal((await request('/dgii/rnc/131793917', { token })).status, 400);
    assert.equal((await request('/dgii/rnc/101010101', { token })).data.status, 'NO_ENCONTRADO');
    assert.equal((await request('/contacts', { method: 'POST', token, body: { name: 'Contacto local', id_type: 'RNC', identification: '101010101' } })).status, 201);
    assert.deepEqual((await request('/dgii/rnc/101010101', { token })).data, { rnc: '101010101', name: 'Contacto local', commercial_name: 'Contacto local', status: 'ACTIVO', regime: 'GENERAL', source: 'local' });
    run('UPDATE companies SET rnc=? WHERE id=?', '101010101', registered.data.user.company_id);
    assert.equal((await request('/dgii/rnc/101010101', { token })).data.name, 'Empresa test');
  });
  await t.test('pública: respuesta mínima, cédula rechazada, límite y registro de permisos', async () => {
    const found = await request('/public/rnc/131793916');
    assert.equal(found.status, 200);
    assert.deepEqual(found.data, { rnc: '131793916', found: true, name: 'Compañía "Peña", SRL', status: 'ACTIVO' });
    assert.deepEqual((await request('/public/rnc/101010101')).data, { rnc: '101010101', found: false, name: null, status: null });
    const person = await request('/public/rnc/40212345678');
    assert.equal(person.status, 400);
    assert.equal(person.data.error, 'La búsqueda pública solo admite RNC de empresa (9 dígitos).');
    assert.equal((await request('/public/rnc/131793917')).status, 400);
    for (let i = 0; i < 30; i++) assert.equal((await request('/public/rnc/131793916', { ip: '192.0.2.35' })).status, 200);
    const limited = await request('/public/rnc/131793916', { ip: '192.0.2.35' });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers['retry-after']) > 0);
    assert.equal(EXEMPT_ROUTE_REGISTRY.some((route) => route.method === 'GET' && route.path === '/api/public/rnc/:rnc'), false);
  });
  await t.test('plataforma: autorización, 2FA, tamaño declarado y por flujo, concurrencia, auditoría y limpieza', async () => {
    const upload = { method: 'POST', token, body: csv([row()]) };
    assert.equal((await request('/platform/rnc-registry', { token })).status, 403);
    assert.equal((await request('/platform/rnc-registry/import', upload)).status, 403);
    process.env.PLATFORM_ADMIN_EMAILS = 'registry@test.local';
    assert.equal((await request('/platform/rnc-registry/import', upload)).status, 403);
    run('UPDATE sessions SET mfa_verified_at=? WHERE user_id=?', new Date().toISOString(), registered.data.user.id);
    process.env.RNC_REGISTRY_MAX_MB = '0.0001';
    for (const headers of [{}, { 'content-length': undefined, 'transfer-encoding': 'chunked' }]) {
      assert.equal((await request('/platform/rnc-registry/import', { ...upload, headers })).status, 413);
      assert.deepEqual(leftovers(), []);
    }
    delete process.env.RNC_REGISTRY_MAX_MB;
    // La reserva debe rechazar una segunda carga incluso antes de que arranque el worker.
    reserveImport();
    assert.equal((await request('/platform/rnc-registry/import', upload)).status, 409);
    const input = path.join(dir, 'reserved.upload');
    fs.writeFileSync(input, csv([row()]));
    importRegistry({ input, sourceName: 'reserved.csv', importedBy: registered.data.user.id });
    await finished();
    const accepted = await request('/platform/rnc-registry/import', { ...upload, headers: { 'x-file-name': '../padron.csv' } });
    assert.equal(accepted.status, 202);
    assert.equal(accepted.data.state, 'running');
    assert.equal((await request('/platform/rnc-registry/import', upload)).status, 409);
    assert.equal((await finished()).state, 'ok');
    assert.deepEqual(leftovers(), []);
    const status = await request('/platform/rnc-registry', { token });
    assert.equal(status.data.rows, 1);
    assert.equal(status.data.source_name, 'padron.csv');
    assert.equal(status.data.job.state, 'ok');
    // También audita el resultado de un archivo rechazado por el worker.
    assert.equal((await request('/platform/rnc-registry/import', { ...upload, body: csv([], 'latin1', ['incorrecta']) })).status, 202);
    assert.equal((await finished()).state, 'error');
    assert.deepEqual(leftovers(), []);
    const audit = all("SELECT action,detail FROM platform_audit WHERE action LIKE 'rnc_registry.%' ORDER BY id");
    assert.deepEqual(audit.map((entry) => entry.action), ['rnc_registry.import_started', 'rnc_registry.import_finished', 'rnc_registry.import_started', 'rnc_registry.import_finished']);
    assert.equal(JSON.parse(audit[1].detail).rows, 1);
    assert.equal(JSON.parse(audit[3].detail).state, 'error');
    for (const entry of audit) {
      assert.ok('skipped' in JSON.parse(entry.detail));
      assert.doesNotMatch(entry.detail, /Peña|Persona|131793916|40212345678/);
    }
  });
  await t.test('el respaldo de la principal no incluye registry ni meta del padrón', async () => {
    assert.equal(registryStatus().available, true);
    const backup = await createBackup({ kind: 'manual' });
    assert.equal(backup.status, 'ok');
    const snapshot = new DatabaseSync(path.join(process.env.BACKUP_DIR, backup.file), { readOnly: true });
    assert.equal(snapshot.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='registry'").get(), undefined);
    snapshot.close();
  });
});
