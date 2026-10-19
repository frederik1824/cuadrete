import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-ley3026-'));
process.env.DB_PATH = path.join(tempDir, 'test.db');
const { all, get, insert, run, seedCompany, ensureDefaults } = await import('../src/db.js');

const NEW_NAMES = [
  'Pagos al exterior: regalías y derechos',
  'Pagos al exterior: licencias de software, publicidad en línea y almacenamiento de datos',
];
const retentionsOf = (cid) => all('SELECT name, type, percentage FROM retentions WHERE company_id=? ORDER BY id', cid);

test('Ley 30-26: las retenciones por pagos al exterior (15 %) se cargan una sola vez por empresa', (t) => {
  t.after(() => rmSync(tempDir, { recursive: true, force: true }));
  const cid = insert('companies', { name: 'Empresa Ley 30-26' });
  seedCompany(cid);
  ensureDefaults(cid);

  const found = retentionsOf(cid).filter((row) => NEW_NAMES.includes(row.name));
  assert.equal(found.length, 2);
  assert.ok(found.every((row) => row.type === 'ISR' && row.percentage === 15));
  // La regla general anterior (27 %) se conserva.
  assert.ok(retentionsOf(cid).some((row) => row.name === 'Pagos al exterior' && row.percentage === 27));

  // Repetir el arranque no duplica.
  ensureDefaults(cid);
  assert.equal(retentionsOf(cid).filter((row) => NEW_NAMES.includes(row.name)).length, 2);

  // Si el usuario borra una, no se vuelve a crear.
  run('DELETE FROM retentions WHERE company_id=? AND name=?', cid, NEW_NAMES[0]);
  ensureDefaults(cid);
  assert.equal(retentionsOf(cid).filter((row) => NEW_NAMES.includes(row.name)).length, 1);
});

test('Ley 30-26: una empresa existente (sin la marca de actualización) recibe las nuevas retenciones sin tocar las suyas', () => {
  const cid = insert('companies', { name: 'Empresa antigua' });
  seedCompany(cid);
  ensureDefaults(cid);
  // Simula una empresa creada antes de la ley: sin las nuevas retenciones ni la marca.
  run('DELETE FROM retentions WHERE company_id=? AND name LIKE ?', cid, 'Pagos al exterior:%');
  run("DELETE FROM catalog_updates WHERE company_id=? AND key='ley-30-26-retenciones'", cid);
  run('UPDATE retentions SET percentage=12 WHERE company_id=? AND name=?', cid, 'Honorarios por servicios');
  ensureDefaults(cid);
  assert.equal(retentionsOf(cid).filter((row) => NEW_NAMES.includes(row.name)).length, 2);
  assert.equal(get('SELECT percentage FROM retentions WHERE company_id=? AND name=?', cid, 'Honorarios por servicios').percentage, 12, 'no se pisan cambios del usuario');
});

test('Ley 30-26: art. 309 (15 %) e ISC de vapeadores (55 %) se cargan una vez, junto a las tasas anteriores', () => {
  const cid = insert('companies', { name: 'Empresa art. 309' });
  seedCompany(cid);
  ensureDefaults(cid);
  const byName = (name) => get('SELECT type, percentage FROM retentions WHERE company_id=? AND name=?', cid, name);
  assert.deepEqual({ ...byName('Alquileres de personas físicas (Ley 30-26)') }, { type: 'ISR', percentage: 15 });
  assert.deepEqual({ ...byName('Honorarios por servicios de personas físicas (Ley 30-26)') }, { type: 'ISR', percentage: 15 });
  assert.equal(byName('Otras rentas (Ley 30-26)').percentage, 15);
  // Las tasas anteriores (10 %) siguen disponibles y sin cambios.
  assert.equal(byName('Honorarios por servicios').percentage, 10);
  assert.equal(byName('Alquileres').percentage, 10);
  const isc = get("SELECT type, percentage, creditable FROM taxes WHERE company_id=? AND name='ISC Cigarrillos electrónicos y vapeadores'", cid);
  assert.deepEqual({ ...isc }, { type: 'ISC', percentage: 55, creditable: 0 });
  ensureDefaults(cid);
  assert.equal(all("SELECT id FROM taxes WHERE company_id=? AND type='ISC'", cid).length, 1, 'no se duplica al repetir el arranque');
  assert.equal(all("SELECT id FROM retentions WHERE company_id=? AND name LIKE '%(Ley 30-26)' AND name NOT LIKE 'Servicios técnicos%'", cid).length, 3);
});
