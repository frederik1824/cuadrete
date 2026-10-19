import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const ignored = /(^|\/)(node_modules|dist|\.git)(\/|$)|^server\/\.platform\.env$/;
const findings = [];
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
// Las pruebas y la suite e2e llevan contraseñas de ejemplo a propósito: solo se les aplican las reglas de claves reales.
const isTestFile = (file) => /^(server\/test|e2e|client\/e2e)\//.test(file);
const patterns = [
  { name: 'clave privada', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'clave de acceso AWS', re: /(?:AKIA|ASIA)[A-Z0-9]{16}/ },
  { name: 'token de GitHub', re: /gh[pousr]_[A-Za-z0-9_]{30,}/ },
  { name: 'token de acceso', re: /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*["']?[A-Za-z0-9_./+-]{24,}/i },
  { name: 'contraseña escrita en el código', code: true, re: /\b(?:password|passwd|secret|api_?key)\s*[:=]\s*["'][^"'\s$]{10,}["']/i },
  { name: 'contraseña en configuración', code: true, re: /\b(?:SMTP_PASS|SMTP_PASSWORD|DATABASE_PASSWORD|SECRETS_ENCRYPTION_KEY|MFA_ENCRYPTION_KEY)\s*=\s*[^\s#]{8,}/i },
];

for (const file of files) {
  if (ignored.test(file) || !fs.existsSync(file)) continue;
  let content;
  try { content = fs.readFileSync(file, 'utf8'); } catch { continue; }
  const lines = content.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (/EJEMPLO|EXAMPLE|TEST_FIXTURE|valor de prueba/i.test(line)) return;
    for (const pattern of patterns) {
      if (pattern.code && isTestFile(file)) continue;
      if (pattern.re.test(line)) findings.push(`${file}:${index + 1}: posible ${pattern.name}`);
    }
  });
}

if (findings.length) {
  console.error('Se encontraron posibles secretos en archivos rastreados:');
  for (const finding of findings) console.error(`- ${finding}`);
  process.exitCode = 1;
} else console.log(`Secret scan limpio (${files.length} archivos rastreados revisados).`);
