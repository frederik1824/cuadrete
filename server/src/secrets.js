import crypto from 'node:crypto';

const PREFIX = 'enc';
const currentVersion = () => String(process.env.SECRETS_ENCRYPTION_KEY_VERSION || 'v1');

function keyFor(version) {
  const current = currentVersion();
  const name = version === current ? 'SECRETS_ENCRYPTION_KEY' : `SECRETS_ENCRYPTION_KEY_${version.toUpperCase()}`;
  const secret = process.env[name];
  if (!secret) {
    if (process.env.NODE_ENV === 'production') throw new Error(`Falta configurar ${name}.`);
    console.warn(`[secretos] ${name} no configurada; usando clave de desarrollo.`);
  }
  const value = secret || `devs-erp-secret-development-key-${version}`;
  return crypto.scryptSync(value, `devs-erp-secrets-${version}`, 32);
}

export function isEncryptedSecret(value) {
  return typeof value === 'string' && /^enc:v[\w-]+:[\w.-]+$/.test(value);
}

export function encryptSecret(value, version = currentVersion()) {
  if (value == null || value === '') return value;
  if (isEncryptedSecret(value)) return value;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFor(version), iv);
  const data = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return `${PREFIX}:${version}:${[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url')).join('.')}`;
}

export function decryptSecret(value) {
  if (value == null || value === '') return value;
  if (!isEncryptedSecret(value)) return value;
  const [, version, payload] = value.split(':');
  const [iv, tag, data] = payload.split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFor(version), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function migrateSecrets(db) {
  const companies = db.prepare('SELECT id, ecf_settings, mail_settings FROM companies').all();
  const updateEcf = db.prepare('UPDATE companies SET ecf_settings=? WHERE id=?');
  const updateMail = db.prepare('UPDATE companies SET mail_settings=? WHERE id=?');
  for (const company of companies) {
    if (company.ecf_settings) {
      const settings = JSON.parse(company.ecf_settings);
      let changed = false;
      for (const field of ['cert_p12', 'cert_password']) {
        const value = settings[field];
        if (value && (!isEncryptedSecret(value) || value.split(':')[1] !== currentVersion())) {
          settings[field] = encryptSecret(decryptSecret(value));
          changed = true;
        }
      }
      if (changed) updateEcf.run(JSON.stringify(settings), company.id);
    }
    if (company.mail_settings) {
      const settings = JSON.parse(company.mail_settings);
      const value = settings.pass;
      if (value && (!isEncryptedSecret(value) || value.split(':')[1] !== currentVersion())) {
        settings.pass = encryptSecret(decryptSecret(value));
        updateMail.run(JSON.stringify(settings), company.id);
      }
    }
  }
}

export function assertProductionConfiguration(env = process.env) {
  if (env.NODE_ENV !== 'production') return;
  const required = ['APP_URL', 'MFA_ENCRYPTION_KEY', 'SECRETS_ENCRYPTION_KEY', 'PLATFORM_ADMIN_EMAILS', 'TRUST_PROXY', 'REQUIRE_EMAIL_VERIFICATION'];
  const missing = required.filter((name) => !String(env[name] || '').trim());
  if (missing.length) throw new Error(`Configuración de producción incompleta. Faltan: ${missing.join(', ')}.`);
  if (String(env.REQUIRE_EMAIL_VERIFICATION).trim() !== '1') throw new Error('REQUIRE_EMAIL_VERIFICATION debe ser 1 en producción.');
  if (String(env.TRUST_PROXY).trim() !== 'loopback' && !/^\d+$/.test(String(env.TRUST_PROXY).trim())) throw new Error('TRUST_PROXY debe ser loopback o un número de saltos confiables en producción.');
}
