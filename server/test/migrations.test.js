import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, runMigrations } from '../src/migrations.js';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-c8-'));
  const dbPath = path.join(dir, 'source.db');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO companies VALUES (1, \'Test\');');
  const backupDir = path.join(dir, 'backups');
  const statfs = () => ({ bsize: 4096, bavail: 100000, blocks: 100000 });
  return { dir, dbPath, db, backupDir, statfs };
}

test('base nueva fija la versión de esquema sin crear respaldo previo', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-c8-empty-'));
  const db = new DatabaseSync(path.join(dir, 'empty.db'));
  db.exec('CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT);');
  const backupDir = path.join(dir, 'backups');
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  runMigrations({ db, backupDir });
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, LATEST_SCHEMA_VERSION);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='idempotency_keys'").get());
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_idempotency_keys_created_at'").get());
  assert.ok(db.prepare("SELECT name FROM pragma_table_info('companies') WHERE name='ui_skin'").get());
  assert.equal(fs.existsSync(backupDir), false);
});

test('v5 agrega ui_skin con default y crea respaldo v5 a v9 antes de migrar', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  f.db.exec('PRAGMA user_version=5');
  const result = runMigrations({ db: f.db, backupDir: f.backupDir, migrations: MIGRATIONS.slice(0, 9), statfs: f.statfs, now: new Date('2026-10-22T12:00:00Z') });
  assert.equal(result.version, 9);
  assert.match(path.basename(result.backupPath), /^premigracion-v5-a-v9-/);
  assert.equal(f.db.prepare("SELECT ui_skin FROM companies WHERE id=1").get().ui_skin, 'default');
  runMigrations({ db: f.db, backupDir: f.backupDir, migrations: MIGRATIONS.slice(0, 9), statfs: f.statfs });
  assert.equal(fs.readdirSync(f.backupDir).filter((name) => name.startsWith('premigracion-')).length, 1);
});

test('migración 8 normaliza límites antiguos de Avanzado, conserva monto y respeta valores manuales', (t) => {
  const f = fixture();
  const logs = [];
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  f.db.exec(`CREATE TABLE plans (code TEXT PRIMARY KEY, max_invoices INTEGER, max_amount REAL, max_users INTEGER, price_usd REAL);
    INSERT INTO plans VALUES ('advanced', 5000, 12000000, 40, 300);
    PRAGMA user_version=7;`);
  runMigrations({ db: f.db, backupDir: f.backupDir, statfs: f.statfs, log: { info: (m) => logs.push(m), warn() {} } });
  assert.deepEqual({ ...f.db.prepare("SELECT max_invoices, max_amount, max_users, price_usd FROM plans WHERE code='advanced'").get() }, {
    max_invoices: null, max_amount: 12000000, max_users: null, price_usd: 300,
  });
  assert.ok(logs.some((line) => /Migración 8 \(plan-advanced-unlimited\): 1 plan\(es\) cambiado\(s\) \(filas max_users=1, max_invoices=1\)/.test(line)));
  f.db.prepare("UPDATE plans SET max_users=7 WHERE code='advanced'").run();
  runMigrations({ db: f.db, backupDir: f.backupDir, statfs: f.statfs });
  f.db.exec("UPDATE plans SET max_users=CASE code WHEN 'free' THEN 2 WHEN 'basic' THEN 5 WHEN 'pro' THEN 15 ELSE NULL END WHERE max_users IS NULL AND code<>'custom'");
  assert.equal(f.db.prepare("SELECT max_users FROM plans WHERE code='advanced'").get().max_users, 7);
});

test('migración 8 sobre base nueva no requiere tabla plans y registra cero cambios', (t) => {
  const f = fixture();
  const logs = [];
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  const result = runMigrations({ db: f.db, backupDir: f.backupDir, statfs: f.statfs, log: { info: (m) => logs.push(m), warn() {} } });
  assert.equal(result.version, LATEST_SCHEMA_VERSION);
  assert.ok(logs.some((line) => /Migración 8 .*0 filas cambiadas/.test(line)));
});

test('migración 4 agrega app_state y al reejecutar es no-op', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  f.db.exec('PRAGMA user_version=3');
  const result = runMigrations({ db: f.db, backupDir: f.backupDir, migrations: MIGRATIONS.slice(0, 9), statfs: f.statfs, now: new Date('2026-10-21T12:34:56Z') });
  assert.equal(result.version, 9);
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version, 9);
  assert.match(path.basename(result.backupPath), /^premigracion-v3-a-v9-/);
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='app_state'").get());
  runMigrations({ db: f.db, backupDir: f.backupDir, migrations: MIGRATIONS.slice(0, 9), statfs: f.statfs });
  assert.equal(fs.readdirSync(f.backupDir).filter((name) => name.startsWith('premigracion-')).length, 1);
});

test('base existente v1 conserva sus datos, crea respaldo y agrega llaves idempotentes con UNIQUE', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  f.db.exec('CREATE TABLE legacy_data (id INTEGER PRIMARY KEY, value TEXT); INSERT INTO legacy_data VALUES (1, \'keep\'); PRAGMA user_version=1;');
  const result = runMigrations({ db: f.db, backupDir: f.backupDir, migrations: MIGRATIONS.slice(0, 9), statfs: f.statfs, now: new Date('2026-10-21T12:34:56Z') });
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version, 9);
  assert.match(path.basename(result.backupPath), /^premigracion-v1-a-v9-/);
  const copy = new DatabaseSync(result.backupPath, { readOnly: true });
  assert.equal(copy.prepare('SELECT value FROM legacy_data WHERE id=1').get().value, 'keep');
  copy.close();
  assert.equal(f.db.prepare('SELECT value FROM legacy_data WHERE id=1').get().value, 'keep');
  assert.throws(() => f.db.prepare(`INSERT INTO idempotency_keys(company_id,key,route,request_hash,status)
    VALUES(1,'same-key-12345678','/sales/invoice','h','pending'),(1,'same-key-12345678','/sales/invoice','h','pending')`).run(), /UNIQUE/);
});

test('línea base avanza versión, verifica respaldo previo y conserva nombre fuera de respaldos diarios', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  const result = runMigrations({ db: f.db, backupDir: f.backupDir, statfs: f.statfs, now: new Date('2026-10-21T12:34:56Z') });
  assert.equal(result.version, LATEST_SCHEMA_VERSION);
  assert.match(path.basename(result.backupPath), new RegExp(`^premigracion-v0-a-v${LATEST_SCHEMA_VERSION}-\\d{8}-\\d{6}\\.db$`));
  assert.equal(/^devs_erp-\d{8}-\d{6}\.db$/.test(path.basename(result.backupPath)), false);
  assert.equal(fs.statSync(result.backupPath).mode & 0o777, 0o600);
  const copy = new DatabaseSync(result.backupPath, { readOnly: true });
  assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM companies').get().n, 1);
  copy.close();
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version, LATEST_SCHEMA_VERSION);
  runMigrations({ db: f.db, backupDir: f.backupDir, statfs: f.statfs });
  assert.equal(fs.readdirSync(f.backupDir).filter((name) => name.startsWith('premigracion-')).length, 1);
});

test('un fallo al limpiar respaldos previos se advierte y no invalida el nuevo respaldo ni la migración', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  const warnings = [];
  const originalRm = fs.rmSync;
  fs.rmSync = function (target, options) {
    if (String(target).includes('premigracion-prueba-antigua-')) throw new Error('limpieza denegada');
    return originalRm.call(this, target, options);
  };
  try {
    fs.mkdirSync(f.backupDir, { recursive: true });
    for (let i = 0; i < 7; i += 1) fs.writeFileSync(path.join(f.backupDir, `premigracion-prueba-antigua-${i}.db`), 'anterior');
    const result = runMigrations({ db: f.db, backupDir: f.backupDir, statfs: f.statfs, log: { info() {}, warn: (message) => warnings.push(message) } });
    assert.equal(f.db.prepare('PRAGMA user_version').get().user_version, LATEST_SCHEMA_VERSION);
    assert.equal(fs.existsSync(result.backupPath), true);
    assert.equal(fs.statSync(result.backupPath).mode & 0o777, 0o600);
    assert.match(warnings.join('\n'), /No se pudieron limpiar respaldos previos.*limpieza denegada/);
  } finally {
    fs.rmSync = originalRm;
  }
});

test('base vacía no requiere respaldo y migración fallida revierte solo su transacción con contexto', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  f.db.exec('DELETE FROM companies');
  const fail = [{ id: 1, name: 'tabla temporal', up(db) { db.exec('CREATE TABLE temporary_table (id);'); throw new Error('fallo original'); } }];
  assert.throws(() => runMigrations({ db: f.db, backupDir: f.backupDir, migrations: fail }), /1 \(tabla temporal\).*fallo original.*no requerido/);
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version, 0);
  assert.equal(f.db.prepare("SELECT name FROM sqlite_master WHERE name='temporary_table'").get(), undefined);
  assert.equal(fs.existsSync(f.backupDir) ? fs.readdirSync(f.backupDir).length : 0, 0);
});

test('migraciones pendientes hacen respaldo antes del cambio; segunda falla conserva primera y revierte segunda', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  const migrations = [
    { id: 1, name: 'primera', up(db) { db.exec('CREATE TABLE first_table (id);'); } },
    { id: 2, name: 'segunda', up(db) { db.exec('CREATE TABLE second_table (id);'); throw new Error('fallo dos'); } },
  ];
  assert.throws(() => runMigrations({ db: f.db, backupDir: f.backupDir, migrations, statfs: f.statfs }), /2 \(segunda\).*fallo dos.*premigracion-v0-a-v2-/);
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version, 1);
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE name='first_table'").get());
  assert.equal(f.db.prepare("SELECT name FROM sqlite_master WHERE name='second_table'").get(), undefined);
  assert.equal(fs.readdirSync(f.backupDir).filter((name) => name.endsWith('.db')).length, 1);
});

test('sin espacio aborta antes de migrar; versión futura avisa o falla en modo estricto', (t) => {
  const f = fixture();
  const priorStrict = process.env.STRICT_SCHEMA_VERSION;
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); if (priorStrict === undefined) delete process.env.STRICT_SCHEMA_VERSION; else process.env.STRICT_SCHEMA_VERSION = priorStrict; });
  assert.throws(() => runMigrations({ db: f.db, backupDir: f.backupDir, statfs: () => ({ bsize: 1, bavail: 1, blocks: 100 }) }), /Espacio insuficiente/);
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version, 0);
  assert.equal(fs.existsSync(f.backupDir) ? fs.readdirSync(f.backupDir).length : 0, 0);
  f.db.exec(`PRAGMA user_version=${LATEST_SCHEMA_VERSION + 1}`);
  const warnings = [];
  runMigrations({ db: f.db, backupDir: f.backupDir, log: { warn: (message) => warnings.push(message) } });
  assert.equal(warnings.length, 1);
  process.env.STRICT_SCHEMA_VERSION = '1';
  assert.throws(() => runMigrations({ db: f.db, backupDir: f.backupDir, log: { warn() {} } }), /más nuevo que el código/);
});

test('limpia solo respaldos previos antiguos y script crea copia con hash sin cambiar origen', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  fs.mkdirSync(f.backupDir, { recursive: true });
  for (let i = 0; i < 7; i += 1) {
    const name = `premigracion-prueba-${i}.db`;
    fs.writeFileSync(path.join(f.backupDir, name), 'x');
    fs.utimesSync(path.join(f.backupDir, name), new Date(1000 + i * 1000), new Date(1000 + i * 1000));
  }
  fs.writeFileSync(path.join(f.backupDir, 'otro.txt'), 'keep');
  runMigrations({ db: f.db, backupDir: f.backupDir, statfs: f.statfs });
  assert.equal(fs.readdirSync(f.backupDir).filter((name) => name.startsWith('premigracion-')).length, 5);
  assert.equal(fs.existsSync(path.join(f.backupDir, 'otro.txt')), true);

  const sourceBefore = f.db.prepare('SELECT COUNT(*) AS n FROM companies').get().n;
  const script = path.resolve('..', 'scripts', 'pre-deploy-backup.mjs');
  const run = spawnSync(process.execPath, [script, f.dbPath, '--out', f.backupDir], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const output = JSON.parse(run.stdout);
  assert.equal(output.integridad, 'ok');
  const hashLine = fs.readFileSync(`${output.archivo}.sha256`, 'utf8').trim();
  assert.equal(hashLine, `${output.sha256}  ${path.basename(output.archivo)}`);
  assert.equal(output.sha256, crypto.createHash('sha256').update(fs.readFileSync(output.archivo)).digest('hex'));
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM companies').get().n, sourceBefore);
  const missing = spawnSync(process.execPath, [script, path.join(f.dir, 'missing.db'), '--out', f.backupDir], { encoding: 'utf8' });
  assert.notEqual(missing.status, 0);
});

test('migración 5 avanza esquema 4 con respaldo previo y reejecución idempotente', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  f.db.exec('PRAGMA user_version=4');
  const result = runMigrations({ db: f.db, backupDir: f.backupDir, migrations: MIGRATIONS.slice(0, 9), statfs: f.statfs, now: new Date('2026-10-21T12:34:56Z') });
  assert.equal(result.version, 9);
  assert.match(path.basename(result.backupPath), /^premigracion-v4-a-v9-/);
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='user_notification_dismissals'").get());
  runMigrations({ db: f.db, backupDir: f.backupDir, migrations: MIGRATIONS.slice(0, 9), statfs: f.statfs });
  assert.equal(fs.readdirSync(f.backupDir).filter((name) => name.startsWith('premigracion-')).length, 1);
});

test('migración 7 actualiza una base v6, respalda antes y arranca de nuevo sin cambios', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  f.db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY, company_id INTEGER);
    CREATE TABLE contacts(id INTEGER PRIMARY KEY, company_id INTEGER);
    CREATE TABLE items(id INTEGER PRIMARY KEY, company_id INTEGER);
    CREATE TABLE sales_docs(id INTEGER PRIMARY KEY, company_id INTEGER);
    PRAGMA user_version=6;`);
  const result = runMigrations({ db: f.db, backupDir: f.backupDir, migrations: MIGRATIONS.slice(0, 9), statfs: f.statfs, now: new Date('2026-10-27T12:00:00Z') });
  assert.equal(result.version, 9);
  assert.match(path.basename(result.backupPath), /^premigracion-v6-a-v9-/);
  assert.ok(f.db.prepare("SELECT 1 FROM pragma_table_info('contacts') WHERE name='grace_days'").get());
  assert.ok(f.db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_customer_payment_reports_status'").get());
  assert.throws(() => f.db.exec("INSERT INTO item_price_tiers(company_id,item_id,min_quantity,max_quantity,price) VALUES(1,1,0,1,1)"), /CHECK constraint failed/);
  assert.throws(() => f.db.exec("INSERT INTO customer_payment_reports(company_id,doc_id,contact_id,amount,reference,date,status) VALUES(1,1,1,1,'ref','2026-01-01','invalid')"), /CHECK constraint failed/);
  const second = runMigrations({ db: f.db, backupDir: f.backupDir, migrations: MIGRATIONS.slice(0, 9), statfs: f.statfs });
  assert.equal(second.backupPath, null);
  assert.equal(fs.readdirSync(f.backupDir).filter((name) => name.startsWith('premigracion-')).length, 1);
});

test('migración 8→9: respaldo intacto, restricciones, idempotencia y segundo arranque', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modules-v8-v9-'));
  const dbPath = path.join(dir, 'v8.db'), backupDir = path.join(dir, 'backups');
  const env = { ...process.env, DB_PATH: dbPath, BACKUP_DIR: backupDir, NODE_ENV: 'test' };
  const init = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./src/index.js');const {db}=await import('./src/db.js');db.close();"], { env, encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  const db = new DatabaseSync(dbPath);
  t.after(() => { db.close(); fs.rmSync(dir, {recursive:true,force:true}); });
  // Reconstruye esquema 8 de prueba; jamás abre la base de desarrollo.
  for (const row of db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'm9_%'").all()) db.exec(`DROP TRIGGER ${row.name}`);
  for (const table of ['warehouse_transfer_lines','warehouse_transfers','loyalty_transactions','loyalty_settings','service_order_items','service_orders']) db.exec(`DROP TABLE ${table}`);
  for (const [table, cols] of Object.entries({ users:['commission_pct','commission_basis'], contacts:['loyalty_points'], pos_promotions:['fixed_discount','fixed_price','min_order_amount','description'], customer_payment_reports:['rejection_reason','resolved_at','resolved_by'] }))
    for (const col of cols) db.exec(`ALTER TABLE ${table} DROP COLUMN ${col}`);
  db.exec("INSERT INTO companies(name) VALUES('Migración temporal'); PRAGMA user_version=8;");
  const result = runMigrations({ db, backupDir, now: new Date('2026-10-30T12:00:00Z'), statfs: () => ({ bsize:4096,bavail:100000,blocks:100000 }) });
  assert.equal(result.version,LATEST_SCHEMA_VERSION);
  assert.match(path.basename(result.backupPath),new RegExp(`^premigracion-v8-a-v${LATEST_SCHEMA_VERSION}-\\d{8}-\\d{6}\\.db$`));
  const backup = new DatabaseSync(result.backupPath,{readOnly:true});
  assert.equal(backup.prepare('PRAGMA user_version').get().user_version,8);
  assert.equal(backup.prepare("SELECT name FROM sqlite_master WHERE name='service_orders'").get(),undefined);
  assert.equal(backup.prepare('PRAGMA integrity_check').get().integrity_check,'ok'); backup.close();
  assert.throws(()=>db.exec("INSERT INTO users(company_id,name,email,password_hash,role,commission_pct) VALUES(1,'X','x@test.local','x','user',101)"),/CHECK/);
  assert.throws(()=>db.exec("INSERT INTO contacts(company_id,name,loyalty_points) VALUES(1,'X',-1)"),/CHECK/);
  assert.throws(()=>db.exec("INSERT INTO loyalty_settings(company_id,point_value) VALUES(1,-1)"),/CHECK/);
  assert.throws(()=>db.exec("INSERT INTO pos_promotions(company_id,name,kind,fixed_discount) VALUES(1,'X','fixed_discount',-1)"),/CHECK/);
  db.exec("INSERT INTO pos_promotions(company_id,name,kind,fixed_discount) VALUES(1,'Válida','fixed_discount',2.55)");
  const schema = JSON.stringify(db.prepare("SELECT type,name,sql FROM sqlite_master ORDER BY type,name").all());
  MIGRATIONS.find(m=>m.id===9).up(db);
  assert.equal(JSON.stringify(db.prepare("SELECT type,name,sql FROM sqlite_master ORDER BY type,name").all()),schema);
  assert.equal(runMigrations({db,backupDir}).backupPath,null);
  const second = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./src/index.js'); const {db}=await import('./src/db.js'); console.log('SEGUNDO_ARRANQUE_VERSION='+db.prepare('PRAGMA user_version').get().user_version);db.close();"], { env, encoding:'utf8', timeout:15000 });
  assert.equal(second.status,0,second.stderr); assert.match(second.stdout,new RegExp(`SEGUNDO_ARRANQUE_VERSION=${LATEST_SCHEMA_VERSION}`));
  assert.doesNotMatch(second.stdout,/Migración 9 .* aplicada/);
  assert.equal(fs.readdirSync(backupDir).filter(n=>n.startsWith('premigracion-')).length,1);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  t.diagnostic(`Migración 8→${LATEST_SCHEMA_VERSION}: ${path.basename(result.backupPath)}; copia v8 íntegra; segundo arranque v${LATEST_SCHEMA_VERSION} sin migraciones ni respaldo adicional.`);
});

test('migración 9 protege columnas WIP preexistentes sin perder datos ni reconstruirlas', (t) => {
  const f=fixture(); t.after(()=>{f.db.close();fs.rmSync(f.dir,{recursive:true,force:true});});
  f.db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY, company_id INTEGER, commission_pct REAL, commission_basis TEXT); INSERT INTO users VALUES(1,1,12.5,'collected'); PRAGMA user_version=8;");
  runMigrations({db:f.db,backupDir:f.backupDir,statfs:f.statfs});
  assert.equal(f.db.prepare('SELECT commission_pct FROM users WHERE id=1').get().commission_pct,12.5);
  assert.throws(()=>f.db.exec('UPDATE users SET commission_pct=-1 WHERE id=1'),/CHECK/);
  assert.throws(()=>f.db.exec("UPDATE users SET commission_basis='otra' WHERE id=1"),/CHECK/);
  MIGRATIONS.find(m=>m.id===9).up(f.db);
  assert.equal(f.db.prepare('SELECT commission_pct FROM users WHERE id=1').get().commission_pct,12.5);
});

test('migración 10 y 11 crean tablas e índices para nómina y rrhh avanzado', (t) => {
  const f = fixture();
  t.after(() => { f.db.close(); fs.rmSync(f.dir, { recursive: true, force: true }); });
  f.db.exec('PRAGMA user_version=9;');
  runMigrations({ db: f.db, backupDir: f.backupDir, statfs: f.statfs });
  assert.equal(f.db.prepare('PRAGMA user_version').get().user_version, LATEST_SCHEMA_VERSION);
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='employees'").get());
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='payroll_periods'").get());
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='payroll_items'").get());
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='payroll_novelties'").get());
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='labor_settlements'").get());
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='employee_vacations'").get());
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='employee_leaves'").get());
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='employee_documents'").get());
  assert.ok(f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='employee_letters'").get());
});
