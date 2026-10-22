import { test } from 'node:test';
import assert from 'node:assert/strict';

const { sendPlatformMail } = await import('../src/mailer.js');

async function capture(env) {
  const saved = { ...process.env };
  const lines = [];
  const info = console.info;
  console.info = (...args) => lines.push(args.join(' '));
  Object.assign(process.env, { PLATFORM_SMTP_HOST: '', PLATFORM_SMTP_FROM: '', PLATFORM_SMTP_USER: '' }, env);
  try { await sendPlatformMail({ to: 'cliente@example.test', subject: 'Restablece tu contraseña', text: 'Abre https://erp.example.test/reset?token=SECRETO123' }); }
  finally { console.info = info; for (const k of Object.keys(env)) k in saved ? process.env[k] = saved[k] : delete process.env[k]; Object.assign(process.env, { PLATFORM_SMTP_HOST: saved.PLATFORM_SMTP_HOST ?? '', PLATFORM_SMTP_FROM: saved.PLATFORM_SMTP_FROM ?? '', PLATFORM_SMTP_USER: saved.PLATFORM_SMTP_USER ?? '' }); }
  return lines.join('\n');
}

test('sin SMTP en producción el log no contiene el cuerpo ni los tokens', async () => {
  const out = await capture({ NODE_ENV: 'production' });
  assert.ok(out.includes('Restablece tu contraseña'));
  assert.ok(!out.includes('SECRETO123'));
});

test('sin SMTP fuera de producción el log conserva el enlace para desarrollo', async () => {
  const out = await capture({ NODE_ENV: 'development' });
  assert.ok(out.includes('SECRETO123'));
});
