import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const script = path.join(root, 'scripts/vps-baseline.sh');

test('el baseline termina, oculta centinelas y limpia su directorio temporal', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vps-baseline-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  const temp = path.join(dir, 'tmp');
  const data = path.join(dir, 'data');
  mkdirSync(bin);
  mkdirSync(temp);
  mkdirSync(data);
  const originalPath = process.env.PATH || '/usr/bin:/bin';
  const mockDocker = path.join(bin, 'docker');
  const envFile = path.join(dir, 'docker-env.txt');
  const mockEnv = [
    'NODE_ENV=synthetic-test', 'TRUST_PROXY=loopback', 'AUTO_PURGE=0',
    'ALLOW_DEMO_REGISTER=false', 'DISABLE_COMPRESSION=true', 'REQUIRE_EMAIL_VERIFICATION=1',
    'BACKUP_ENCRYPTION_KEY=CENTINELA_SECRETO_123', 'PLATFORM_SMTP_HOST=centinela-host',
  ].join('\n');
  writeFileSync(envFile, mockEnv);
  writeFileSync(mockDocker, `#!/bin/sh\ncase "$1" in\n  info) exit 0 ;;\n  ps) case " $* " in *" -q "*) echo synthetic-container ;; *) echo cuadrate-app ;; esac ;;\n  inspect) case " $* " in *Config.Env*) cat "${envFile}" ;; *) echo '{}' ;; esac ;;\n  *) exit 0 ;;\nesac\n`);
  chmodSync(mockDocker, 0o755);
  const result = spawnSync('sh', [script], {
    cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${originalPath}`, TMPDIR: temp, CUADRATE_DATA_DIR: data,
      NODE_ENV: 'synthetic-test', BACKUP_ENCRYPTION_KEY: 'CENTINELA_SECRETO_123',
      PLATFORM_SMTP_HOST: 'centinela-host' }, timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.error, undefined);
  const output = result.stdout + result.stderr;
  assert.match(output, /=== Sistema ===/);
  for (const section of ['CPU y carga', 'Memoria y swap', 'Disco', 'Procesos', 'Red', 'Docker', 'Aplicación', 'Datos y respaldos', 'Cuenta de demostración', 'Latencia de sincronización']) assert.ok(output.includes(`=== ${section}`), section);
  assert.match(output, /NODE_ENV: synthetic-test/);
  assert.match(output, /BACKUP_ENCRYPTION_KEY: definida/);
  assert.match(output, /PLATFORM_SMTP_HOST: definida/);
  assert.doesNotMatch(output, /CENTINELA_SECRETO_123|centinela-host/);
  assert.ok(output.includes(`Directorio de prueba: ${data}/vps-baseline.`));
  assert.deepEqual(readdirSync(data), []);
  assert.deepEqual(readdirSync(temp), []);
  assert.ok(readFileSync(envFile, 'utf8').includes('CENTINELA_SECRETO_123'));
});
