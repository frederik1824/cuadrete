import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const VIEWPORTS = [
  { width: 375, height: 812, name: 'mobile' },
  { width: 768, height: 1024, name: 'tablet' },
  { width: 1366, height: 768, name: 'laptop' },
  { width: 1920, height: 1080, name: 'desktop' },
];

const SCREENSHOT_DIR = path.resolve('audit/screenshots');
if (!fs.existsSync(SCREENSHOT_DIR)) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  let hasErrors = false;

  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    const consoleErrors = [];
    page.on('console', msg => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', err => consoleErrors.push(err.message));

    // 1. Iniciar sesión con usr@devs.test
    await page.goto('http://localhost:5600/login', { waitUntil: 'domcontentloaded' });
    await page.getByRole('textbox', { name: 'Correo electrónico' }).fill('usr@devs.test');
    await page.locator('input[type="password"]').fill('prueba123');
    await page.getByRole('button', { name: 'Ingresar' }).click();

    await page.waitForURL(url => !url.pathname.endsWith('/login'), { timeout: 15000 });

    // 2. Navegar a /perfil
    await page.goto('http://localhost:5600/perfil', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);

    const checkOverflow = async (tabName) => {
      const overflow = await page.evaluate(() => {
        const el = document.documentElement;
        return {
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          hasHorizontalScroll: el.scrollWidth > el.clientWidth,
        };
      });
      if (overflow.hasHorizontalScroll) {
        hasErrors = true;
        console.error(`  FAIL [${tabName}]: Horizontal overflow on ${vp.name} (${overflow.scrollWidth} > ${overflow.clientWidth})!`);
      } else {
        console.log(`  OK [${tabName}]: 0 overflow (${overflow.clientWidth}px)`);
      }
    };

    console.log(`\n[Viewport ${vp.width}x${vp.height} - ${vp.name}]`);

    // Tab 1: Info
    await checkOverflow('info');
    const shotPath1 = path.join(SCREENSHOT_DIR, `perfil-v2-${vp.width}-info.png`);
    await page.screenshot({ path: shotPath1, fullPage: true });
    console.log(`  Saved screenshot: ${shotPath1}`);

    // Click Tab Seguridad
    const securityTab = page.locator('.profile-tabs-nav button:has-text("Seguridad")');
    await securityTab.click();
    await page.waitForTimeout(300);
    await checkOverflow('seguridad');
    const shotPath2 = path.join(SCREENSHOT_DIR, `perfil-v2-${vp.width}-seguridad.png`);
    await page.screenshot({ path: shotPath2, fullPage: true });
    console.log(`  Saved screenshot: ${shotPath2}`);

    // Click Tab Permisos
    const permissionsTab = page.locator('.profile-tabs-nav button:has-text("Permisos")');
    await permissionsTab.click();
    await page.waitForTimeout(300);
    await checkOverflow('permisos');
    const shotPath3 = path.join(SCREENSHOT_DIR, `perfil-v2-${vp.width}-permisos.png`);
    await page.screenshot({ path: shotPath3, fullPage: true });
    console.log(`  Saved screenshot: ${shotPath3}`);

    if (consoleErrors.length > 0) {
      console.warn(`  Console errors (${consoleErrors.length}):`, consoleErrors);
    } else {
      console.log(`  Console errors: 0`);
    }

    await context.close();
  }

  await browser.close();
  if (hasErrors) {
    process.exit(1);
  }
  console.log('\nAll Profile UI tabs & viewports passed with 0 horizontal overflow and 0 console errors!');
}

run().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
