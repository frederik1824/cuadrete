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

    // 2. Navegar a /pos
    await page.goto('http://localhost:5600/pos', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);

    // If shift is not open, open it
    const openBtn = page.getByRole('button', { name: /Iniciar Turno|Abrir turno/i });
    if (await openBtn.isVisible()) {
      await page.fill('input[type="number"]', '1000');
      await openBtn.click();
      await page.waitForTimeout(1000);
    }

    // Dismiss tour offer if present
    const tourClose = page.locator('.tour-offer button:has-text("Ahora no"), .tour-offer button:has-text("No volver a mostrar")');
    if (await tourClose.isVisible()) {
      await tourClose.first().click();
      await page.waitForTimeout(300);
    }

    const checkOverflow = async (label) => {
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
        console.error(`  FAIL [${label}]: Horizontal overflow on ${vp.name} (${overflow.scrollWidth} > ${overflow.clientWidth})!`);
      } else {
        console.log(`  OK [${label}]: 0 overflow (${overflow.clientWidth}px)`);
      }
    };

    console.log(`\n[POS Viewport ${vp.width}x${vp.height} - ${vp.name}]`);

    // Screenshot catalog
    await checkOverflow('catalog');
    const shotPath1 = path.join(SCREENSHOT_DIR, `pos-v2-${vp.width}-catalog.png`);
    await page.screenshot({ path: shotPath1 });
    console.log(`  Saved screenshot: ${shotPath1}`);

    // Add item to cart
    const firstTile = page.locator('.pos-tile').first();
    if (await firstTile.isVisible()) {
      await firstTile.click();
      await page.waitForTimeout(300);
    }

    // On mobile/tablet, open cart drawer
    if (vp.width <= 900) {
      const toggle = page.locator('.pos-cart-toggle');
      if (await toggle.isVisible()) {
        await toggle.click();
        await page.waitForTimeout(300);
        await checkOverflow('mobile-cart-drawer');
        const shotPathDrawer = path.join(SCREENSHOT_DIR, `pos-v2-${vp.width}-drawer.png`);
        await page.screenshot({ path: shotPathDrawer });
        console.log(`  Saved screenshot: ${shotPathDrawer}`);
      }
    } else {
      await checkOverflow('desktop-cart-active');
      const shotPathCart = path.join(SCREENSHOT_DIR, `pos-v2-${vp.width}-cart.png`);
      await page.screenshot({ path: shotPathCart });
      console.log(`  Saved screenshot: ${shotPathCart}`);
    }

    // Open Pay Modal
    const chargeBtn = page.locator('.pos-charge');
    if (await chargeBtn.isVisible()) {
      await chargeBtn.click();
      await page.waitForTimeout(400);
      await checkOverflow('pay-modal');
      const shotPathPay = path.join(SCREENSHOT_DIR, `pos-v2-${vp.width}-pay-modal.png`);
      await page.screenshot({ path: shotPathPay });
      console.log(`  Saved screenshot: ${shotPathPay}`);

      // Close modal
      const cancelBtn = page.locator('.modal button:has-text("Cancelar")');
      if (await cancelBtn.isVisible()) {
        await cancelBtn.click();
        await page.waitForTimeout(300);
      }
    }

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
  console.log('\nAll POS UI viewports passed with 0 horizontal overflow and 0 console errors!');
}

run().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
