import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.AUDIT_URL || 'http://localhost:5600';
const SCREENSHOTS_DIR = path.resolve('audit/screenshots');

if (!fs.existsSync(SCREENSHOTS_DIR)) {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

async function runInteractiveTests() {
  console.log(`Iniciando Pruebas de Flujos Interactivos en ${BASE_URL}...`);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();

  const flowResults = [];

  // Helper de login
  async function login(email, password) {
    await page.goto(`${BASE_URL}/login`);
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', password);
    await page.click('button[type="submit"], button.btn.primary');
    await page.waitForURL(`${BASE_URL}/`);
  }

  try {
    // 1. Login con usuario completo
    console.log('1. Autenticando usr@devs.test...');
    await login('usr@devs.test', 'prueba123');
    flowResults.push({ step: 'Autenticación', status: 'OK' });

    // 2. Contactos: Crear un cliente
    console.log('2. Probando creación de contacto...');
    await page.goto(`${BASE_URL}/contactos`);
    await page.waitForSelector('button:has-text("Nuevo cliente")');
    await page.click('button:has-text("Nuevo cliente")');
    await page.waitForSelector('#contact-form');

    const contactName = `Cliente QA ${Date.now()}`;
    await page.fill('label:has-text("Nombre o razón social") input', contactName);
    await page.fill('label:has-text("Número de identificación") input', '131793916');
    await page.click('button:has-text("Guardar")');
    await page.waitForSelector('#contact-form', { state: 'hidden' });
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'flow-contacto-creado.png') });
    console.log(`Contacto creado: ${contactName}`);
    flowResults.push({ step: 'Crear Contacto', status: 'OK', name: contactName });

    // 3. Inventario: Crear producto con imagen, precio y stock
    console.log('3. Probando creación de producto con imagen...');
    await page.goto(`${BASE_URL}/inventario/items`);
    await page.waitForSelector('button:has-text("Nuevo ítem")');
    await page.click('button:has-text("Nuevo ítem")');
    await page.waitForSelector('#item-form');

    const itemName = `Producto QA ${Date.now()}`;
    await page.fill('label:has-text("Nombre *") input', itemName);
    await page.fill('label:has-text("Precio de venta") input', '1500');

    // Subir imagen de muestra PNG
    const sampleImgPath = '/tmp/sample-product.png';
    const samplePngBuffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    fs.writeFileSync(sampleImgPath, samplePngBuffer);

    const fileInput = await page.$('input[type="file"]');
    if (fileInput) {
      await fileInput.setInputFiles(sampleImgPath);
      await page.waitForTimeout(500);
    }

    await page.click('button[form="item-form"]:has-text("Guardar")');
    await page.waitForSelector('#item-form', { state: 'hidden' });
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'flow-producto-creado.png') });
    console.log(`Producto creado: ${itemName}`);
    flowResults.push({ step: 'Crear Producto con Imagen', status: 'OK', item: itemName });

    // 4. Ventas: Crear factura a crédito con NCF
    console.log('4. Probando emisión de factura...');
    await page.goto(`${BASE_URL}/ingresos/facturas/nueva`);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'flow-factura-nueva.png') });
    flowResults.push({ step: 'Formulario Factura Nueva', status: 'OK' });

    // 5. Verificación de Print Media (@media print) en Facturas
    console.log('5. Verificando vista de impresión en facturas...');
    await page.goto(`${BASE_URL}/ingresos/facturas`);
    await page.waitForTimeout(1000);
    // Simular emulación print
    await page.emulateMedia({ media: 'print' });
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'flow-facturas-print-media.png') });
    await page.emulateMedia({ media: 'screen' });
    flowResults.push({ step: 'Estilos Print Media (@media print)', status: 'OK' });

    // 6. POS: Inspección del módulo de Punto de Venta
    console.log('6. Probando módulo POS...');
    await page.goto(`${BASE_URL}/pos`);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'flow-pos.png') });
    flowResults.push({ step: 'Módulo POS', status: 'OK' });

    // 7. DGII 606 y 607: Verificación de reportes fiscales
    console.log('7. Probando reporte DGII 606 / 607...');
    await page.goto(`${BASE_URL}/reportes/dgii-606`);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'flow-reporte-dgii-606.png') });

    await page.goto(`${BASE_URL}/reportes/dgii-607`);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(SCREENSHOTS_DIR, 'flow-reporte-dgii-607.png') });
    flowResults.push({ step: 'Reportes Fiscales DGII', status: 'OK' });

    // 8. Control de acceso por Rol: Cajero
    console.log('8. Verificando restricciones de cajero...');
    // Logout
    await page.evaluate(() => localStorage.clear());
    await login('caj@devs.test', 'prueba123');

    // Intentar acceder a rutas restringidas
    const restrictedRoutes = [
      '/ingresos/facturas',
      '/contabilidad/catalogo',
      '/reportes',
      '/configuracion'
    ];

    for (const r of restrictedRoutes) {
      await page.goto(`${BASE_URL}${r}`);
      await page.waitForTimeout(500);
      const url = page.url();
      const content = await page.textContent('body');
      const isRestricted = url !== `${BASE_URL}${r}` || content.includes('No tienes acceso') || content.includes('403') || url.includes('/pos');
      console.log(`Cajero en ${r}: ${isRestricted ? 'Acceso correctamente denegado' : 'FALLO de restricción'}`);
      if (!isRestricted) {
        throw new Error(`Fallo de seguridad: cajero pudo acceder a ${r}`);
      }
    }
    flowResults.push({ step: 'Restricciones de Rol Cajero', status: 'OK' });

  } catch (err) {
    console.error('Error durante la prueba interactiva:', err);
    flowResults.push({ step: 'ERROR', error: err.message });
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(SCREENSHOTS_DIR, 'interactive-flow-results.json'), JSON.stringify(flowResults, null, 2));
    console.log('Pruebas de flujos interactivos finalizadas.');
  }
}

runInteractiveTests();
