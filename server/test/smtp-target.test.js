import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSmtpTarget } from '../src/routes/delivery.js';

async function withEnv(values, fn) {
  const before = Object.fromEntries(['NODE_ENV', 'ALLOW_PRIVATE_SMTP'].map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) value == null ? delete process.env[key] : process.env[key] = value;
  try { await fn(); } finally {
    for (const [key, value] of Object.entries(before)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
}
const smtp = (host, port = 587) => ({ host, port });

test('SMTP en producción fija el host a la IP pública ya validada', async () => withEnv({ NODE_ENV: 'production', ALLOW_PRIVATE_SMTP: undefined }, async () => {
  const target = await resolveSmtpTarget(smtp('smtp.example.test'), { lookup: async (host, opts) => {
    assert.equal(host, 'smtp.example.test'); assert.deepEqual(opts, { all: true, verbatim: true });
    return [{ address: '8.8.8.8', family: 4 }];
  } });
  assert.deepEqual(target, { host: '8.8.8.8', servername: 'smtp.example.test' });
}));

test('SMTP rechaza respuestas DNS privadas, locales, link-local, ULA y mezclas', async () => withEnv({ NODE_ENV: 'production', ALLOW_PRIVATE_SMTP: undefined }, async () => {
  for (const address of ['10.0.0.1', '127.0.0.1', '169.254.20.4', '::1', 'fe80::1', 'fd12::1']) {
    await assert.rejects(resolveSmtpTarget(smtp('smtp.example.test'), { lookup: async () => [{ address, family: address.includes(':') ? 6 : 4 }] }), (error) => error.status === 400);
  }
  await assert.rejects(resolveSmtpTarget(smtp('smtp.example.test'), { lookup: async () => [{ address: '8.8.8.8', family: 4 }, { address: '192.168.1.8', family: 4 }] }), (error) => error.status === 400);
}));

test('SMTP admite IP pública y rechaza IP privada literal en producción', async () => withEnv({ NODE_ENV: 'production', ALLOW_PRIVATE_SMTP: undefined }, async () => {
  assert.deepEqual(await resolveSmtpTarget(smtp('8.8.4.4')), { host: '8.8.4.4', servername: undefined });
  await assert.rejects(resolveSmtpTarget(smtp('127.0.0.1')), (error) => error.status === 400);
}));

test('fuera de producción y con ALLOW_PRIVATE_SMTP conserva el host original', async () => {
  await withEnv({ NODE_ENV: 'test', ALLOW_PRIVATE_SMTP: undefined }, async () => {
    assert.deepEqual(await resolveSmtpTarget(smtp('smtp.local', 2525)), { host: 'smtp.local', servername: undefined });
  });
  await withEnv({ NODE_ENV: 'production', ALLOW_PRIVATE_SMTP: '1' }, async () => {
    assert.deepEqual(await resolveSmtpTarget(smtp('127.0.0.1')), { host: '127.0.0.1', servername: undefined });
  });
});

test('SMTP conserva validación de puertos permitidos', async () => withEnv({ NODE_ENV: 'production', ALLOW_PRIVATE_SMTP: undefined }, async () => {
  await assert.rejects(resolveSmtpTarget(smtp('8.8.8.8', 2526)), /El puerto SMTP debe ser 25, 465, 587 o 2525/);
}));
