// Crea (o reutiliza) la empresa y el usuario administrador de la plataforma.
// Uso: PLATFORM_EMAIL=... PLATFORM_PASSWORD=... node scripts/provision-platform-admin.mjs
// La contraseña viaja solo por variable de entorno: no se guarda en archivos ni se imprime.
import fs from 'node:fs';
import { get, insert, run, tx, seedCompany, ensureDefaults } from '../server/src/db.js';
import { hashPassword } from '../server/src/lib.js';
import { ensureLedger } from '../server/src/ledger.js';
import { ensureCompanySubscription } from '../server/src/subscription.js';

const email = String(process.env.PLATFORM_EMAIL || '').trim().toLowerCase();
const password = String(process.env.PLATFORM_PASSWORD || '');
const name = process.env.PLATFORM_NAME || 'Administrador de plataforma';
if (!email || password.length < 8) {
  console.error('Define PLATFORM_EMAIL y PLATFORM_PASSWORD (mínimo 8 caracteres).');
  process.exit(1);
}
if (password.toLowerCase() === email) { console.error('La contraseña no puede ser igual al correo.'); process.exit(1); }

const platformEmailsDefined = Object.hasOwn(process.env, 'PLATFORM_ADMIN_EMAILS');
const platformEmails = new Set(String(process.env.PLATFORM_ADMIN_EMAILS || '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean));
if (platformEmailsDefined && !platformEmails.has(email)) {
  console.error('PLATFORM_EMAIL debe estar incluido en PLATFORM_ADMIN_EMAILS.');
  process.exit(1);
}
if (!platformEmailsDefined) console.warn('Aviso: PLATFORM_ADMIN_EMAILS no está definido; configure esta variable para reconocer la cuenta como superadministradora.');

const entity = JSON.parse(fs.readFileSync(new URL('../server/legal/entity.json', import.meta.url), 'utf8'));
if (get('SELECT id FROM users WHERE email=?', email)) {
  console.log(`El usuario ${email} ya existe; no se modificó nada.`);
  process.exit(0);
}

const passwordHash = await hashPassword(password);
const userId = tx(() => {
  const placeholders = [...platformEmails].map(() => '?').join(',');
  const existingPlatformUser = platformEmails.size
    ? get(`SELECT company_id FROM users WHERE lower(email) IN (${placeholders}) ORDER BY id LIMIT 1`, ...platformEmails)
    : null;
  const companyId = existingPlatformUser?.company_id ?? insert('companies', {
    name: entity.ENTIDAD || 'Plataforma', rnc: (entity.RNC || '').replace(/-/g, '') || null, email,
  });
  if (!existingPlatformUser) {
    seedCompany(companyId);
    ensureDefaults(companyId);
    ensureLedger(companyId);
    ensureCompanySubscription(companyId);
    // La empresa de la plataforma no debe quedar limitada por los topes del plan gratuito.
    run("UPDATE subscriptions SET plan_id=(SELECT id FROM plans WHERE code='custom') WHERE company_id=?", companyId);
  }
  const profile = get("SELECT id FROM role_profiles WHERE company_id=? AND name='Administrador'", companyId);
  return insert('users', {
    company_id: companyId, name, email, password_hash: passwordHash, role: 'admin',
    profile_id: profile?.id ?? null, email_verified_at: new Date().toISOString(),
  });
});
const platformAlreadyExisted = platformEmails.size > 0 && get(`SELECT company_id FROM users WHERE lower(email) IN (${[...platformEmails].map(() => '?').join(',')}) AND id<>? LIMIT 1`, ...platformEmails, userId);
console.log(`${platformAlreadyExisted ? 'Superadministrador creado en la empresa de plataforma existente' : 'Superadministrador creado'}: ${email} (usuario ${userId}). Debe activar el 2FA en su primer acceso y cambiar la contraseña.`);
