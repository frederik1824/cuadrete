import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderEmail, wrapPlainText, escapeHtml } from '../src/email-template.js';

const ctx = { entity: 'DEVSDESIGN SRL', year: '2026', helpUrl: 'https://app.example.test/ayuda' };

test('correo de plataforma: marca, botón, vencimiento y texto plano con el enlace primero', () => {
  const url = 'https://app.example.test/verificar-correo?token=abc&x=1';
  const { html, text } = renderEmail({ title: 'Confirma tu correo', paragraphs: ['Hola <b>mundo</b>'], button: { label: 'Confirmar', url }, note: 'Vence en 48 horas.' }, ctx);
  assert.match(html, /CUÁDRATE/); assert.match(html, /Tu negocio al día\./); assert.match(html, /Un producto de DevsDesign/);
  assert.match(html, /Centro de ayuda/); assert.match(html, /DEVSDESIGN SRL/);
  assert.ok(html.includes('href="https://app.example.test/verificar-correo?token=abc&amp;x=1"'), 'el enlace del botón está escapado');
  assert.ok(!html.includes('<b>mundo</b>'), 'el texto de párrafos se escapa (sin inyección HTML)');
  assert.match(html, /viewport/); assert.match(html, /max-width:600px/);
  assert.equal(text.match(/https?:\/\/\S+/)[0], url, 'la primera URL del texto plano es la del botón');
  assert.match(text, /Vence en 48 horas\./);
});

test('correo de plataforma: un texto plano sencillo también queda dentro del marco de marca', () => {
  const html = wrapPlainText('Primera línea\n\nSegundo párrafo con <script>alert(1)</script>', ctx);
  assert.match(html, /CUÁDRATE/); assert.ok(!html.includes('<script>')); assert.match(html, /&lt;script&gt;/);
  assert.equal(escapeHtml(`"&'`), '&quot;&amp;&#39;');
});
