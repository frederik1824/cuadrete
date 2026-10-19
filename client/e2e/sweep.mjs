#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const BASE_URL = (process.env.SWEEP_URL || 'http://127.0.0.1:5175').replace(/\/$/, '');
const EMAIL = process.env.SWEEP_EMAIL || '';
const PASSWORD = process.env.SWEEP_PASSWORD || '';
const STATE_FILE = process.env.SWEEP_STATE || '';
const VIEWPORT = {
  width: Number(process.env.SWEEP_WIDTH) || 1366,
  height: Number(process.env.SWEEP_HEIGHT) || 900,
};
const ROUTES = [
  '/', '/ingresos/facturas', '/ingresos/facturas/4', '/ingresos/facturas/nueva', '/ingresos/recurrentes',
  '/ingresos/pagos', '/ingresos/pagos/4', '/ingresos/notas-credito', '/ingresos/notas-debito', '/ingresos/notas-debito/9',
  '/ingresos/anticipos', '/ingresos/cotizaciones', '/ingresos/conduces', '/ingresos/ordenes', '/punto-de-venta', '/pos',
  '/gastos/facturas', '/gastos/facturas/1', '/gastos/facturas/nueva', '/gastos/pagos', '/gastos/gastos-menores',
  '/gastos/pagos-recurrentes', '/gastos/notas-debito', '/gastos/ordenes', '/gastos/anticipos', '/contactos', '/contactos/3',
  '/inventario/items', '/inventario/ajustes', '/inventario/listas-precios', '/inventario/almacenes', '/inventario/categorias',
  '/inventario/atributos', '/reportes/valor-inventario', '/bancos', '/bancos/1', '/contabilidad/catalogo',
  '/contabilidad/activos-fijos', '/habilitacion-facturacion-electronica',
  '/contabilidad/periodos', '/contabilidad/entradas', '/contabilidad/libro-diario', '/reportes', '/reportes/ventas-por-cliente',
  '/reportes/cuentas-por-cobrar', '/reportes/607', '/reportes/606', '/reportes/itbis', '/reportes/balance-general',
  '/reportes/estado-de-resultados', '/reportes/balance-comprobacion', '/configuracion', '/configuracion?tab=empresa',
  '/configuracion?tab=numeraciones', '/configuracion?tab=usuarios', '/configuracion?tab=plantillas', '/configuracion?tab=correo',
  '/configuracion?tab=facturacion-electronica', '/configuracion?tab=impuestos', '/ruta-inexistente',
];

function usage() {
  console.log(`Uso: SWEEP_EMAIL=admin@empresa.test SWEEP_PASSWORD=... node client/e2e/sweep.mjs

Variables opcionales:
  SWEEP_URL       URL de Vite (por defecto ${BASE_URL})
  SWEEP_STATE     archivo de estado de Playwright ya autenticado; alternativa a usuario/contraseña
  SWEEP_WIDTH     ancho de viewport (por defecto ${VIEWPORT.width})
  SWEEP_HEIGHT    alto de viewport (por defecto ${VIEWPORT.height})`);
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  usage();
  process.exit(0);
}
function parseSweepOutput(value) {
  let parsed = value;
  if (typeof parsed === 'string') {
    let trimmed = parsed.trim();
    if (trimmed.startsWith('"')) {
      try {
        const decoded = JSON.parse(trimmed);
        if (typeof decoded === 'string') trimmed = decoded;
      } catch { /* Puede ser texto sin envolver en JSON. */ }
    }
    const prefix = trimmed.indexOf('SWEEP_RESULT:');
    parsed = prefix >= 0 ? trimmed.slice(prefix + 'SWEEP_RESULT:'.length).trim() : trimmed;
    const start = parsed.indexOf('{');
    if (start >= 0) parsed = parsed.slice(start).replace(/\s*"?\s*$/, '');
    parsed = JSON.parse(parsed);
    if (typeof parsed === 'string') parsed = JSON.parse(parsed);
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.results) || !Array.isArray(parsed.failures)) {
    throw new Error('El resultado del barrido no tiene el formato esperado.');
  }
  return parsed;
}

if (process.argv.includes('--self-test')) {
  try {
    const sample = { total: 1, clean: 1, failures: [], results: [{ route: '/', hOverflow: 0, consoleErrors: [], apiErrors: [] }] };
    const escaped = `"SWEEP_RESULT:${JSON.stringify(sample)}"`;
    const plainObject = { ...sample };
    if (parseSweepOutput(escaped).total !== 1 || parseSweepOutput(plainObject).total !== 1) throw new Error('Falló la validación del parser.');
    console.log('Self-test sweep: OK (cadena escapada y objeto plano).');
    process.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
if ((!EMAIL || !PASSWORD) && !STATE_FILE) {
  console.error('Configura SWEEP_EMAIL y SWEEP_PASSWORD, o indica un estado autenticado con SWEEP_STATE.');
  usage();
  process.exit(2);
}

const session = `erp-sweep-${process.pid}-${Date.now()}`;
const tempDir = mkdtempSync(path.join(tmpdir(), 'devs-erp-sweep-'));
const pageScript = path.join(tempDir, 'sweep-page.js');

const browserCode = `async page => {
  const base = ${JSON.stringify(BASE_URL)};
  const email = ${JSON.stringify(EMAIL)};
  const password = ${JSON.stringify(PASSWORD)};
  const routes = ${JSON.stringify(ROUTES)};
  const viewport = ${JSON.stringify(VIEWPORT)};
  const results = [];
  let errors = [];
  let apiErrors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 250)); });
  page.on('pageerror', error => errors.push('PAGEERROR ' + String(error.message).slice(0, 250)));
  page.on('response', response => {
    if (response.status() >= 400 && /\\/api(?:\\/|$)/.test(new URL(response.url()).pathname))
      apiErrors.push(response.status() + ' ' + response.request().method() + ' ' + new URL(response.url()).pathname);
  });
  await page.setViewportSize(viewport);
  if (email && password) {
    await page.goto(base + '/login', { waitUntil: 'domcontentloaded' });
    await page.getByRole('textbox', { name: 'Correo electrónico' }).fill(email);
    await page.locator('input[type="password"]').fill(password);
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await page.waitForURL(url => !url.pathname.endsWith('/login'), { timeout: 30000 });
  }
  const token = await page.evaluate(() => localStorage.getItem('devs_erp_token'));
  if (!token) throw new Error('No hay sesión autenticada. Verifica las credenciales o el archivo SWEEP_STATE.');

  for (const route of routes) {
    errors = [];
    apiErrors = [];
    try { await page.goto(base + route, { waitUntil: 'networkidle', timeout: 30000 }); }
    catch (error) { errors.push('GOTO ' + String(error.message).slice(0, 250)); }
    await page.waitForTimeout(250);
    const metrics = await page.evaluate(() => {
      const width = window.innerWidth;
      const doc = document.documentElement;
      const visible = el => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const controls = [...document.querySelectorAll('button, a[href], [role="button"]')].filter(visible);
      const inputs = [...document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select, textarea')].filter(visible);
      const noName = controls.filter(el => !(el.getAttribute('aria-label') || el.textContent.trim() || el.getAttribute('title'))).length;
      const noLabel = inputs.filter(el => !(el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.closest('label'))).length;
      return {
        hOverflow: doc.scrollWidth > width + 1 ? doc.scrollWidth - width : 0,
        noName, noLabel, buttons: controls.length, inputs: inputs.length,
      };
    });
    results.push({ route, ...metrics, consoleErrors: [...new Set(errors)].slice(0, 5), apiErrors: [...new Set(apiErrors)].slice(0, 5) });
  }
  const failures = results.filter(result => result.hOverflow > 0 || result.consoleErrors.length > 0 || result.apiErrors.length > 0);
  return 'SWEEP_RESULT:' + JSON.stringify({ total: results.length, clean: results.length - failures.length, failures, results });
}`;

function cli(args, { allowFailure = false } = {}) {
  const result = spawnSync('playwright-cli', [`-s=${session}`, ...args], { encoding: 'utf8', timeout: 10 * 60 * 1000 });
  if (result.error) throw new Error(`No se pudo ejecutar playwright-cli: ${result.error.message}`);
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  if (result.status !== 0 && !allowFailure) throw new Error(output.trim() || `playwright-cli terminó con código ${result.status}.`);
  return output;
}

try {
  writeFileSync(pageScript, browserCode, 'utf8');
  cli(['open', '--browser=chromium', `${BASE_URL}/login`]);
  if (STATE_FILE) cli(['state-load', STATE_FILE]);
  const output = cli(['--raw', 'run-code', `--filename=${pageScript}`]);
  let report;
  try { report = parseSweepOutput(output); }
  catch { throw new Error(`No se recibió el resultado estructurado del barrido. Salida de Playwright:\n${output}`); }
  console.log(`Barrido: ${report.clean}/${report.total} rutas limpias · viewport ${VIEWPORT.width}×${VIEWPORT.height}`);
  for (const item of report.failures) {
    console.error(`\n${item.route}: hOverflow=${item.hOverflow}, console.error=${item.consoleErrors.length}, API ≥400=${item.apiErrors.length}`);
    for (const error of item.consoleErrors) console.error(`  consola: ${error}`);
    for (const error of item.apiErrors) console.error(`  API: ${error}`);
  }
  const accessibility = report.results.filter(item => item.noName || item.noLabel);
  if (accessibility.length) {
    console.log(`Accesibilidad: ${accessibility.length} rutas con controles sin nombre o campos sin etiqueta (diagnóstico; no cambia el código de salida).`);
    for (const item of accessibility) console.log(`  ${item.route}: noName=${item.noName}, noLabel=${item.noLabel}`);
  }
  process.exitCode = report.failures.length ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  try { cli(['close'], { allowFailure: true }); } catch { /* limpia la sesión cuando el navegador aún existe */ }
  rmSync(tempDir, { recursive: true, force: true });
}
