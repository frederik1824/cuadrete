import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = 'http://localhost:5600';
const API_URL = 'http://localhost:4600/api';

async function getLoginToken() {
  const res = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'auditor@devs.test', password: 'prueba123' }),
  });
  const data = await res.json();
  if (!data.token) throw new Error('Login failed: ' + JSON.stringify(data));
  return data.token;
}

const VIEWPORTS = [
  { name: '1920', width: 1920, height: 1080 },
  { name: '1366', width: 1366, height: 768 },
  { name: '768', width: 768, height: 1024 },
  { name: '375', width: 375, height: 812 },
];

const ROUTES = [
  { path: '/ingresos/facturas', key: 'post-sales-invoices' },
  { path: '/ingresos/facturas/nueva', key: 'post-sales-invoice-new' },
  { path: '/ingresos/facturas/4', key: 'post-sales-invoice-view' },
  { path: '/ingresos/cotizaciones', key: 'post-sales-quotes' },
  { path: '/ingresos/ordenes', key: 'post-sales-orders' },
  { path: '/ingresos/notas-credito', key: 'post-sales-credit-notes' },
  { path: '/ingresos/notas-debito', key: 'post-sales-debit-notes' },
  { path: '/ingresos/conduces', key: 'post-sales-remissions' },
  { path: '/ingresos/pagos', key: 'post-sales-payments' },
  { path: '/ingresos/pagos/1', key: 'post-sales-payment-view' },
  { path: '/ingresos/anticipos', key: 'post-sales-advances' },
  { path: '/ingresos/recurrentes', key: 'post-sales-recurring' },
];

async function run() {
  const token = await getLoginToken();
  console.log('Login token obtained successfully.');

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();

  // Set token in localStorage
  await context.addInitScript((tok) => {
    localStorage.setItem('devs_erp_token', tok);
  }, token);

  const errors = [];
  const overflows = [];

  for (const vp of VIEWPORTS) {
    console.log(`\n--- Testing Viewport: ${vp.name} (${vp.width}x${vp.height}) ---`);
    const page = await context.newPage();
    await page.setViewportSize({ width: vp.width, height: vp.height });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore known harmless warnings if any
        if (!text.includes('favicon')) {
          errors.push(`[Console error] [${vp.name}] ${text}`);
        }
      }
    });

    page.on('pageerror', (err) => {
      errors.push(`[Page error] [${vp.name}] ${err.message}`);
    });

    for (const r of ROUTES) {
      const url = `${BASE_URL}${r.path}`;
      await page.goto(url, { waitUntil: 'networkidle' });
      await page.waitForTimeout(600); // Allow AnimatedMoney to complete smoothly

      // Check horizontal overflow
      const overflow = await page.evaluate(() => {
        const docWidth = document.documentElement.scrollWidth;
        const bodyWidth = document.body.scrollWidth;
        const winWidth = window.innerWidth;
        const maxScroll = Math.max(docWidth, bodyWidth);
        return {
          hasOverflow: maxScroll > winWidth + 2,
          maxScroll,
          winWidth,
        };
      });

      if (overflow.hasOverflow) {
        overflows.push(`Overflow on ${r.path} at ${vp.name}px: scroll=${overflow.maxScroll} > win=${overflow.winWidth}`);
      }

      // Check for undefined/NaN text
      const weirdText = await page.evaluate(() => {
        const bodyText = document.body.innerText;
        const matches = [];
        if (/\bNaN\b/.test(bodyText)) matches.push('NaN');
        if (/\bundefined\b/.test(bodyText)) matches.push('undefined');
        if (/\[object Object\]/.test(bodyText)) matches.push('[object Object]');
        return matches;
      });

      if (weirdText.length > 0) {
        errors.push(`Bad text (${weirdText.join(', ')}) on ${r.path} at ${vp.name}px`);
      }

      // Capture screenshot
      if (vp.name === '1920') {
        const outPath = `audit/screenshots/${r.key}.png`;
        await page.screenshot({ path: outPath, fullPage: false });
        console.log(`✓ Saved ${outPath}`);
      } else if (vp.name === '375') {
        const outPath = `audit/screenshots/${r.key}-375.png`;
        await page.screenshot({ path: outPath, fullPage: false });
        console.log(`✓ Saved ${outPath}`);
      }
    }

    await page.close();
  }

  await browser.close();

  console.log('\n================ AUDIT SUMMARY ================');
  console.log(`Total console/page errors: ${errors.length}`);
  errors.forEach((e) => console.log('  ❌ ' + e));

  console.log(`Total overflow occurrences: ${overflows.length}`);
  overflows.forEach((o) => console.log('  ⚠️ ' + o));

  if (errors.length === 0 && overflows.length === 0) {
    console.log('✅ ALL TESTS PASSED CLEANLY WITH ZERO OVERFLOW AND ZERO CONSOLE ERRORS!');
  }
}

run().catch((e) => {
  console.error('Fatal audit error:', e);
  process.exit(1);
});
