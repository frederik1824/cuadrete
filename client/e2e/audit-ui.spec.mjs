#!/usr/bin/env node
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const BASE_URL = (process.env.AUDIT_URL || 'http://localhost:5600').replace(/\/$/, '');
const USER_EMAIL = process.env.AUDIT_USER_EMAIL || 'usr@devs.test';
const USER_PASS = process.env.AUDIT_USER_PASS || 'prueba123';
const CASHIER_EMAIL = process.env.AUDIT_CASHIER_EMAIL || 'caj@devs.test';
const CASHIER_PASS = process.env.AUDIT_CASHIER_PASS || 'prueba123';
const SCREENSHOT_DIR = path.resolve('audit/screenshots');

mkdirSync(SCREENSHOT_DIR, { recursive: true });

const VIEWPORTS = [
  { name: 'mobile', width: 375, height: 812 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'laptop', width: 1366, height: 768 },
  { name: 'desktop', width: 1920, height: 1080 },
];

const PUBLIC_ROUTES = [
  { path: '/login', name: 'login' },
  { path: '/registro', name: 'registro' },
  { path: '/olvidaste-contrasena', name: 'olvidaste-contrasena' },
  { path: '/restablecer', name: 'restablecer' },
  { path: '/verificar-correo', name: 'verificar-correo' },
  { path: '/aceptar-invitacion', name: 'aceptar-invitacion' },
  { path: '/', name: 'landing' },
  { path: '/precios', name: 'precios' },
  { path: '/terminos', name: 'terminos' },
  { path: '/privacidad', name: 'privacidad' },
  { path: '/cookies', name: 'cookies' },
  { path: '/tratamiento-datos', name: 'tratamiento-datos' },
  { path: '/uso-aceptable', name: 'uso-aceptable' },
  { path: '/pagos-reembolsos', name: 'pagos-reembolsos' },
  { path: '/sla', name: 'sla' },
];

const AUTH_ROUTES = [
  { path: '/', name: 'dashboard' },
  { path: '/ingresos/facturas', name: 'ventas-facturas' },
  { path: '/ingresos/facturas/nueva', name: 'ventas-facturas-nueva' },
  { path: '/ingresos/cotizaciones', name: 'ventas-cotizaciones' },
  { path: '/ingresos/cotizaciones/nueva', name: 'ventas-cotizaciones-nueva' },
  { path: '/ingresos/ordenes', name: 'ventas-ordenes' },
  { path: '/ingresos/ordenes/nueva', name: 'ventas-ordenes-nueva' },
  { path: '/ingresos/conduces', name: 'ventas-conduces' },
  { path: '/ingresos/conduces/nueva', name: 'ventas-conduces-nueva' },
  { path: '/ingresos/notas-credito', name: 'ventas-notas-credito' },
  { path: '/ingresos/notas-credito/nueva', name: 'ventas-notas-credito-nueva' },
  { path: '/ingresos/notas-debito', name: 'ventas-notas-debito' },
  { path: '/ingresos/notas-debito/nueva', name: 'ventas-notas-debito-nueva' },
  { path: '/ingresos/recurrentes', name: 'ventas-recurrentes' },
  { path: '/ingresos/recurrentes/nueva', name: 'ventas-recurrentes-nueva' },
  { path: '/ingresos/pagos', name: 'ventas-pagos' },
  { path: '/ingresos/anticipos', name: 'ventas-anticipos' },
  { path: '/gastos/facturas', name: 'compras-facturas' },
  { path: '/gastos/facturas/nueva', name: 'compras-facturas-nueva' },
  { path: '/gastos/pagos', name: 'compras-pagos' },
  { path: '/gastos/gastos-menores', name: 'compras-gastos-menores' },
  { path: '/gastos/gastos-menores/nueva', name: 'compras-gastos-menores-nueva' },
  { path: '/gastos/pagos-recurrentes', name: 'compras-pagos-recurrentes' },
  { path: '/gastos/pagos-recurrentes/nueva', name: 'compras-pagos-recurrentes-nueva' },
  { path: '/gastos/notas-debito', name: 'compras-notas-debito' },
  { path: '/gastos/ordenes', name: 'compras-ordenes' },
  { path: '/gastos/ordenes/nueva', name: 'compras-ordenes-nueva' },
  { path: '/gastos/anticipos', name: 'compras-anticipos' },
  { path: '/punto-de-venta', name: 'pos-turnos' },
  { path: '/pos', name: 'pos-caja' },
  { path: '/contactos', name: 'contactos' },
  { path: '/inventario/items', name: 'inventario-items' },
  { path: '/inventario/ajustes', name: 'inventario-ajustes' },
  { path: '/inventario/listas-precios', name: 'inventario-listas-precios' },
  { path: '/inventario/almacenes', name: 'inventario-almacenes' },
  { path: '/inventario/categorias', name: 'inventario-categorias' },
  { path: '/inventario/atributos', name: 'inventario-atributos' },
  { path: '/reportes/valor-inventario', name: 'reportes-valor-inventario' },
  { path: '/bancos', name: 'bancos' },
  { path: '/contabilidad/catalogo', name: 'contabilidad-catalogo' },
  { path: '/contabilidad/periodos', name: 'contabilidad-periodos' },
  { path: '/contabilidad/entradas', name: 'contabilidad-entradas' },
  { path: '/contabilidad/libro-diario', name: 'contabilidad-libro-diario' },
  { path: '/contabilidad/activos-fijos', name: 'contabilidad-activos-fijos' },
  { path: '/habilitacion-facturacion-electronica', name: 'ecf-habilitacion' },
  { path: '/reportes', name: 'reportes-centro' },
  { path: '/reportes/ventas-por-cliente', name: 'reportes-ventas-cliente' },
  { path: '/reportes/ventas-por-item', name: 'reportes-ventas-item' },
  { path: '/reportes/cuentas-por-cobrar', name: 'reportes-cuentas-cobrar' },
  { path: '/reportes/cuentas-por-pagar', name: 'reportes-cuentas-pagar' },
  { path: '/reportes/606', name: 'reportes-606' },
  { path: '/reportes/607', name: 'reportes-607' },
  { path: '/reportes/608', name: 'reportes-608' },
  { path: '/reportes/itbis', name: 'reportes-itbis' },
  { path: '/reportes/balance-general', name: 'reportes-balance-general' },
  { path: '/reportes/estado-de-resultados', name: 'reportes-estado-resultados' },
  { path: '/reportes/balance-comprobacion', name: 'reportes-balance-comprobacion' },
  { path: '/reportes/flujo-efectivo', name: 'reportes-flujo-efectivo' },
  { path: '/reportes/auxiliar-terceros', name: 'reportes-auxiliar-terceros' },
  { path: '/reportes/estado-cuenta-cliente', name: 'reportes-estado-cuenta-cliente' },
  { path: '/reportes/informe-contador', name: 'reportes-informe-contador' },
  { path: '/reportes/transacciones', name: 'reportes-transacciones' },
  { path: '/reportes/exportar-facturas', name: 'reportes-exportar-facturas' },
  { path: '/reportes/informe-anual', name: 'reportes-informe-anual' },
  { path: '/configuracion', name: 'configuracion' },
  { path: '/configuracion?tab=empresa', name: 'configuracion-empresa' },
  { path: '/configuracion?tab=numeraciones', name: 'configuracion-numeraciones' },
  { path: '/configuracion?tab=usuarios', name: 'configuracion-usuarios' },
  { path: '/configuracion?tab=perfiles', name: 'configuracion-perfiles' },
  { path: '/configuracion?tab=plantillas', name: 'configuracion-plantillas' },
  { path: '/configuracion?tab=correo', name: 'configuracion-correo' },
  { path: '/configuracion?tab=facturacion-electronica', name: 'configuracion-ecf' },
  { path: '/configuracion?tab=impuestos', name: 'configuracion-impuestos' },
  { path: '/configuracion?tab=retenciones', name: 'configuracion-retenciones' },
  { path: '/configuracion?tab=centros-costo', name: 'configuracion-centros-costo' },
  { path: '/configuracion?tab=almacenes', name: 'configuracion-almacenes' },
  { path: '/configuracion?tab=respaldos', name: 'configuracion-respaldos' },
  { path: '/configuracion?tab=terminos', name: 'configuracion-terminos' },
  { path: '/configuracion/importar', name: 'configuracion-importar' },
  { path: '/plan', name: 'plan' },
  { path: '/perfil', name: 'perfil' },
  { path: '/guias', name: 'guias' },
  { path: '/primeros-pasos', name: 'primeros-pasos' },
  { path: '/ayuda', name: 'ayuda' },
  { path: '/ayuda/nuevo', name: 'ayuda-nuevo' },
  { path: '/seguridad/2fa', name: 'seguridad-2fa' },
];

async function inspectPage(page) {
  return await page.evaluate(() => {
    const docEl = document.documentElement;
    const body = document.body;
    const clientWidth = docEl.clientWidth;
    const scrollWidth = Math.max(docEl.scrollWidth, body.scrollWidth);
    const hOverflow = scrollWidth - clientWidth;

    // Detectar elementos con desborde horizontal explícito
    const overflowingElements = [];
    const all = document.querySelectorAll('*');
    for (const el of all) {
      if (el.scrollWidth > el.clientWidth && el.clientWidth > 0 && !el.classList.contains('table-wrap') && !el.classList.contains('datatable-scroll')) {
        const style = window.getComputedStyle(el);
        if (style.overflowX !== 'auto' && style.overflowX !== 'scroll') {
          const rect = el.getBoundingClientRect();
          if (rect.right > window.innerWidth + 2) {
            overflowingElements.push({
              tag: el.tagName.toLowerCase(),
              className: (el.className || '').toString().slice(0, 60),
              right: Math.round(rect.right),
              windowWidth: window.innerWidth,
            });
          }
        }
      }
    }

    // Detectar textos erróneos como undefined, NaN, null, [object Object]
    const textIssues = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    const badPatterns = [
      /\bundefined\b/i,
      /\bNaN\b/,
      /\bnull\b/,
      /\[object\s+Object\]/i,
      /Error:\s*Objects\s*are\s*not\s*valid/i,
    ];
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || ['SCRIPT', 'STYLE'].includes(parent.tagName)) continue;
      const text = node.textContent.trim();
      if (!text) continue;
      for (const pat of badPatterns) {
        if (pat.test(text) && !text.includes('nulla') && !text.includes('annull')) {
          textIssues.push({
            pattern: pat.toString(),
            text: text.slice(0, 80),
            tag: parent.tagName.toLowerCase(),
          });
          break;
        }
      }
    }

    // Detectar imágenes rotas
    const brokenImages = [];
    const imgs = document.querySelectorAll('img');
    for (const img of imgs) {
      if (img.src && !img.src.startsWith('data:') && img.complete && img.naturalWidth === 0) {
        brokenImages.push(img.src.slice(0, 100));
      }
    }

    // Comprobar fondo oscuro prohibido en el contenedor principal
    const bodyBg = window.getComputedStyle(body).backgroundColor;

    return {
      clientWidth,
      scrollWidth,
      hOverflow,
      overflowingElements: overflowingElements.slice(0, 5),
      textIssues: textIssues.slice(0, 5),
      brokenImages,
      bodyBg,
    };
  });
}

async function runAudit() {
  console.log(`Iniciando Auditoría UI/UX en ${BASE_URL}...`);
  const browser = await chromium.launch({ headless: true });
  const findings = [];
  let totalChecked = 0;

  // 1. Auditar rutas públicas
  console.log(`\n=== 1. AUDITANDO RUTAS PÚBLICAS ===`);
  for (const vp of VIEWPORTS) {
    console.log(`\n--- Tamaño: ${vp.name} (${vp.width}x${vp.height}) ---`);
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await context.newPage();

    for (const r of PUBLIC_ROUTES) {
      const consoleErrors = [];
      const networkErrors = [];
      page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 200)); });
      page.on('response', (res) => { if (res.status() >= 400 && !res.url().includes('/auth/me')) networkErrors.push(`${res.status()} ${res.url()}`); });

      const url = `${BASE_URL}${r.path}`;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 12000 });
        await page.waitForTimeout(600);

        const inspection = await inspectPage(page);
        const screenshotPath = path.join(SCREENSHOT_DIR, `${r.name}-${vp.width}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: false });
        totalChecked++;

        const issues = [];
        if (inspection.hOverflow > 1) issues.push(`Desborde horizontal de ${inspection.hOverflow}px`);
        if (inspection.overflowingElements.length > 0) issues.push(`Elementos fuera del viewport: ${JSON.stringify(inspection.overflowingElements[0])}`);
        if (inspection.textIssues.length > 0) issues.push(`Textos anómalos: ${inspection.textIssues.map((t) => t.text).join('; ')}`);
        if (inspection.brokenImages.length > 0) issues.push(`Imágenes rotas: ${inspection.brokenImages.join(', ')}`);
        if (consoleErrors.length > 0) issues.push(`Errores en consola (${consoleErrors.length}): ${consoleErrors[0]}`);

        if (issues.length > 0) {
          console.log(`[HALLAZGO] ${r.path} [${vp.width}px]: ${issues.join(' | ')}`);
          findings.push({
            route: r.path,
            name: r.name,
            viewport: vp.name,
            width: vp.width,
            issues,
            screenshot: screenshotPath,
            role: 'public',
          });
        } else {
          process.stdout.write(`.`);
        }
      } catch (err) {
        console.log(`[ERROR NAV] ${r.path} [${vp.width}px]: ${err.message}`);
        findings.push({
          route: r.path,
          name: r.name,
          viewport: vp.name,
          width: vp.width,
          issues: [`Fallo de navegación: ${err.message}`],
          role: 'public',
        });
      }
    }
    await context.close();
  }

  // 2. Iniciar sesión como usr@devs.test y auditar rutas autenticadas
  console.log(`\n\n=== 2. AUDITANDO RUTAS AUTENTICADAS (Usuario Completo: ${USER_EMAIL}) ===`);
  for (const vp of VIEWPORTS) {
    console.log(`\n--- Tamaño: ${vp.name} (${vp.width}x${vp.height}) ---`);
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await context.newPage();

    // Login via UI
    await page.goto(`${BASE_URL}/login`);
    await page.fill('input[type=email]', USER_EMAIL);
    await page.fill('input[type=password]', USER_PASS);
    await page.click('button:has-text("Ingresar")');
    await page.waitForTimeout(1500);

    for (const r of AUTH_ROUTES) {
      const consoleErrors = [];
      const networkErrors = [];
      const onConsole = (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 200)); };
      const onResponse = (res) => { if (res.status() >= 400 && !res.url().includes('404')) networkErrors.push(`${res.status()} ${res.url()}`); };
      page.on('console', onConsole);
      page.on('response', onResponse);

      const url = `${BASE_URL}${r.path}`;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 12000 });
        await page.waitForTimeout(700);

        const inspection = await inspectPage(page);
        const screenshotPath = path.join(SCREENSHOT_DIR, `${r.name}-${vp.width}.png`);
        await page.screenshot({ path: screenshotPath, fullPage: false });
        totalChecked++;

        const issues = [];
        if (inspection.hOverflow > 1) issues.push(`Desborde horizontal de ${inspection.hOverflow}px`);
        if (inspection.overflowingElements.length > 0) issues.push(`Elementos fuera: ${JSON.stringify(inspection.overflowingElements[0])}`);
        if (inspection.textIssues.length > 0) issues.push(`Textos anómalos: ${inspection.textIssues.map((t) => t.text).join('; ')}`);
        if (inspection.brokenImages.length > 0) issues.push(`Imágenes rotas: ${inspection.brokenImages.join(', ')}`);
        if (consoleErrors.length > 0) issues.push(`Errores consola (${consoleErrors.length}): ${consoleErrors[0]}`);

        if (issues.length > 0) {
          console.log(`\n[HALLAZGO] ${r.path} [${vp.width}px]: ${issues.join(' | ')}`);
          findings.push({
            route: r.path,
            name: r.name,
            viewport: vp.name,
            width: vp.width,
            issues,
            screenshot: screenshotPath,
            role: 'user',
          });
        } else {
          process.stdout.write(`.`);
        }
      } catch (err) {
        console.log(`\n[ERROR NAV] ${r.path} [${vp.width}px]: ${err.message}`);
        findings.push({
          route: r.path,
          name: r.name,
          viewport: vp.name,
          width: vp.width,
          issues: [`Fallo navegación: ${err.message}`],
          role: 'user',
        });
      } finally {
        page.off('console', onConsole);
        page.off('response', onResponse);
      }
    }
    await context.close();
  }

  // 3. Probar por rol de Cajero
  console.log(`\n\n=== 3. AUDITANDO SEGURIDAD Y PERMISOS POR ROL CAJERO (${CASHIER_EMAIL}) ===`);
  const cashierContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const cashierPage = await cashierContext.newPage();
  await cashierPage.goto(`${BASE_URL}/login`);
  await cashierPage.fill('input[type=email]', CASHIER_EMAIL);
  await cashierPage.fill('input[type=password]', CASHIER_PASS);
  await cashierPage.click('button:has-text("Ingresar")');
  await cashierPage.waitForTimeout(1500);

  const restrictedRoutes = [
    '/ingresos/facturas',
    '/contabilidad/catalogo',
    '/reportes',
    '/configuracion',
  ];

  for (const r of restrictedRoutes) {
    await cashierPage.goto(`${BASE_URL}${r}`);
    await cashierPage.waitForTimeout(800);
    const currentUrl = cashierPage.url();
    const hasNoAccess = (await cashierPage.content()).includes('No tienes permiso') || (await cashierPage.content()).includes('Acceso restringido') || currentUrl.endsWith('/pos');
    if (!hasNoAccess && currentUrl.includes(r)) {
      findings.push({
        route: r,
        name: `cajero-unauthorized-${r.replace(/\//g, '-')}`,
        viewport: 'laptop',
        width: 1366,
        issues: [`El cajero pudo acceder a la ruta restringida ${r} sin ser redirigido a /pos ni ver NoAccess`],
        role: 'cashier',
      });
      console.log(`[HALLAZGO CRÍTICO] Cajero accedió indebidamente a ${r}`);
    } else {
      console.log(`✔ Restricción de Cajero efectiva en ${r} (Redirigido o Bloqueado)`);
    }
  }
  await cashierContext.close();

  await browser.close();

  // Guardar resultados JSON
  writeFileSync(path.join(SCREENSHOT_DIR, 'audit-results.json'), JSON.stringify(findings, null, 2));

  console.log(`\n\n========================================`);
  console.log(`AUDITORÍA COMPLETADA: ${totalChecked} revisiones ejecutadas.`);
  console.log(`TOTAL HALLAZGOS DETECTADOS: ${findings.length}`);
  console.log(`========================================\n`);

  return findings;
}

runAudit().catch((e) => {
  console.error('Fallo en auditoría:', e);
  process.exit(1);
});
