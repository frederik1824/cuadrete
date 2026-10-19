// Barrido de la auditoría. Sustituir __VW__, __VH__, __TAG__, __OUT__, __SHOTS__ y ejecutar:
// playwright-cli -s=qa run-code --filename=sweep.js   (sesión ya autenticada; ver CHECKLIST_QA_ERP.md)
async page => {
  const VW = __VW__, VH = __VH__, TAG = '__TAG__', OUT = '__OUT__', SHOTS = __SHOTS__;
  const ROUTES = [
    ['01-inicio','/'], ['02-ventas','/ingresos/facturas'], ['02-ventas','/ingresos/facturas/4'], ['02-ventas','/ingresos/facturas/nueva'],
    ['02-ventas','/ingresos/recurrentes'], ['02-ventas','/ingresos/pagos'], ['02-ventas','/ingresos/pagos/4'], ['02-ventas','/ingresos/notas-credito'],
    ['02-ventas','/ingresos/notas-debito'], ['02-ventas','/ingresos/notas-debito/9'], ['02-ventas','/ingresos/anticipos'], ['02-ventas','/ingresos/cotizaciones'],
    ['02-ventas','/ingresos/conduces'], ['02-ventas','/ingresos/ordenes'],
    ['03-pos','/punto-de-venta'], ['03-pos','/pos'],
    ['04-compras','/gastos/facturas'], ['04-compras','/gastos/facturas/1'], ['04-compras','/gastos/facturas/nueva'], ['04-compras','/gastos/pagos'],
    ['04-compras','/gastos/gastos-menores'], ['04-compras','/gastos/pagos-recurrentes'], ['04-compras','/gastos/notas-debito'], ['04-compras','/gastos/ordenes'], ['04-compras','/gastos/anticipos'],
    ['05-contactos','/contactos'], ['05-contactos','/contactos/3'],
    ['06-inventario','/inventario/items'], ['06-inventario','/inventario/ajustes'], ['06-inventario','/inventario/listas-precios'], ['06-inventario','/inventario/almacenes'],
    ['06-inventario','/inventario/categorias'], ['06-inventario','/inventario/atributos'], ['06-inventario','/reportes/valor-inventario'],
    ['07-bancos','/bancos'], ['07-bancos','/bancos/1'],
    ['08-contabilidad','/contabilidad/catalogo'], ['08-contabilidad','/contabilidad/periodos'], ['08-contabilidad','/contabilidad/entradas'], ['08-contabilidad','/contabilidad/libro-diario'],
    ['09-reportes','/reportes'], ['09-reportes','/reportes/ventas-por-cliente'], ['09-reportes','/reportes/cuentas-por-cobrar'], ['09-reportes','/reportes/607'],
    ['09-reportes','/reportes/606'], ['09-reportes','/reportes/itbis'], ['09-reportes','/reportes/balance-general'], ['09-reportes','/reportes/estado-de-resultados'], ['09-reportes','/reportes/balance-comprobacion'],
    ['10-configuracion','/configuracion'], ['10-configuracion','/configuracion?tab=empresa'], ['10-configuracion','/configuracion?tab=numeraciones'], ['10-configuracion','/configuracion?tab=usuarios'],
    ['10-configuracion','/configuracion?tab=plantillas'], ['10-configuracion','/configuracion?tab=correo'], ['10-configuracion','/configuracion?tab=facturacion-electronica'], ['10-configuracion','/configuracion?tab=impuestos'],
    ['00-acceso','/ruta-inexistente'],
  ];
  await page.setViewportSize({ width: VW, height: VH });
  const results = [];
  let errors = [], failed = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e.message).slice(0, 200)));
  page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) failed.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
  for (const [mod, path] of ROUTES) {
    errors = []; failed = [];
    const t0 = Date.now();
    await page.goto('http://localhost:5175' + path, { waitUntil: 'networkidle' }).catch((e) => errors.push('GOTO ' + e.message));
    await page.waitForTimeout(250);
    const ms = Date.now() - t0;
    const m = await page.evaluate(() => {
      const vw = window.innerWidth;
      const doc = document.documentElement;
      const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
      const offenders = [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return vis(el) && r.right > vw + 1 && getComputedStyle(el).position !== 'fixed'; })
        .filter((el, _, arr) => !arr.some((p) => p !== el && p.contains(el))).slice(0, 4)
        .map((el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}(${Math.round(el.getBoundingClientRect().right)}px)`);
      const btns = [...document.querySelectorAll('button, a[href], [role=button]')].filter(vis);
      const noName = btns.filter((b) => !(b.getAttribute('aria-label') || b.textContent.trim() || b.getAttribute('title'))).length;
      const small = btns.filter((b) => { const r = b.getBoundingClientRect(); return r.height < 24 || r.width < 24; }).length;
      const small44 = btns.filter((b) => { const r = b.getBoundingClientRect(); return r.height < 44; }).length;
      const inputs = [...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea')].filter(vis);
      const noLabel = inputs.filter((i) => !(i.labels?.length || i.getAttribute('aria-label') || i.getAttribute('aria-labelledby') || i.closest('label'))).length;
      const fonts = [...new Set([...document.querySelectorAll('body *')].filter(vis).slice(0, 1500).map((e) => getComputedStyle(e).fontFamily.split(',')[0].replace(/"/g, '').trim()))];
      const h1 = [...document.querySelectorAll('h1')].filter(vis).map((h) => h.textContent.trim().slice(0, 60));
      const truncated = [...document.querySelectorAll('td, th, .ellipsis, button, .badge')].filter(vis).filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible').length;
      const empty = !!document.querySelector('.empty');
      return { hOverflow: doc.scrollWidth > vw + 1 ? doc.scrollWidth - vw : 0, offenders, noName, small, small44, buttons: btns.length, noLabel, inputs: inputs.length, fonts, h1, truncated, empty, height: doc.scrollHeight };
    });
    let shot = null;
    if (SHOTS) {
      const file = `${OUT}/${mod}/${TAG}__${path.replace(/^\//, '').replace(/[/?=&]+/g, '_') || 'inicio'}.png`;
      await page.screenshot({ path: file, fullPage: m.height < 6000 }).catch(() => {});
      shot = file.replace(OUT + '/', '');
    }
    results.push({ mod, path, ms, ...m, errors: [...new Set(errors)].slice(0, 5), failed: [...new Set(failed)].slice(0, 5), shot });
  }
  return JSON.stringify(results);
}
